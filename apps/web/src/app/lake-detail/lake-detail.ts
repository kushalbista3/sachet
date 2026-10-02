import { Component, computed, inject, input, signal } from '@angular/core';
import { DatePipe, DecimalPipe, JsonPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import type { Lake, Measurement, MeasurementSummary, ReviewCard as Card, SceneImagery } from '@sachet/shared';
import { ApiService, apiErrorMessage, type NamedLake, type ReviewTarget, type SeriesPoint, type TimeSeriesResponse } from '../core/api.service';
import { ReviewAccess } from '../core/review-access';
import { ReferenceData, type GloLake } from '../core/reference';
import { windowLabel } from '../core/format';
import type { Flag } from '../core/flags';
import { CURRENT_METHOD_LABEL, ORIGIN_LABEL, REASON_LABEL, STATUS_LABEL, km2, pct, referenceSourceLabel, referenceSourceShort } from '../core/format';
import { LakeRef } from '../shared/lake-ref';
import { BADGES } from '../shared/badges';
import { measurementBadges } from '../shared/badges';
import { Icon } from '../shared/icon';
import { ReviewActions } from '../shared/review-actions';
import { ReviewCard } from '../shared/review-card';
import { SourceLine } from '../shared/source-line';
import { EmptyState, ErrorState, Skeleton } from '../shared/states';
import { StatusBadge } from '../shared/status-badge';
import { LakeMap } from './lake-map';
import { AreaChart } from './area-chart';
import { FlagEvidence } from './flag-evidence';
import { FlagRecord } from './flag-record';
import { LimitsBox } from './limits-box';
import { MeasurementsTable } from './measurements-table';

type FullMeasurement = Measurement & { _id: string };

@Component({
  selector: 'app-lake-detail',
  imports: [LakeMap, DatePipe, DecimalPipe, JsonPipe, RouterLink, Icon, StatusBadge, SourceLine, EmptyState, ErrorState, Skeleton, LakeRef, AreaChart, FlagEvidence, FlagRecord, LimitsBox, MeasurementsTable, ReviewCard, ReviewActions],
  templateUrl: './lake-detail.html',
  styleUrl: './lake-detail.css',
})
export class LakeDetail {
  private readonly api = inject(ApiService);
  private readonly refs = inject(ReferenceData);
  /** Actions (measuring a date, reviewing a flag) are disabled until the viewer is unlocked. */
  protected readonly access = inject(ReviewAccess);
  /** Bound from the route parameter. */
  readonly lakeId = input.required<string>();

  protected readonly lake = signal<NamedLake | null>(null);
  protected readonly lakeError = signal<string | null>(null);
  protected readonly items = signal<MeasurementSummary[]>([]);
  protected readonly listLoading = signal(true);
  protected readonly badgesFor = measurementBadges;
  protected readonly selected = signal<FullMeasurement | null>(null);
  protected readonly imagery = signal<SceneImagery | null>(null);
  protected readonly imageryError = signal<string | null>(null);
  protected readonly date = signal('');
  protected readonly busy = signal(false);
  protected readonly notice = signal<string | null>(null);

  protected readonly STATUS_LABEL = STATUS_LABEL;
  protected readonly REASON_LABEL = REASON_LABEL;
  protected readonly ORIGIN_LABEL = ORIGIN_LABEL;
  protected readonly CURRENT_METHOD_LABEL = CURRENT_METHOD_LABEL;
  /** null while loading; errors are shown, never read as "no flags". */
  protected readonly flagItems = signal<Flag[] | null>(null);
  protected readonly flagsError = signal<string | null>(null);
  /** Each open flag with what a review action on it is about. */
  protected readonly flagViews = computed(() => (this.flagItems() ?? []).map((flag) => ({ flag, target: { kind: 'growth_flag', flagId: flag._id } as ReviewTarget })));
  /** The lake's review card (measurement confidence, review priority, last clear observation). */
  protected readonly card = signal<Card | null>(null);
  protected readonly cardError = signal<string | null>(null);
  protected readonly gaps = signal<TimeSeriesResponse['gaps'] | null>(null);
  /** Current-method series (chart fields). null while loading. */
  protected readonly series = signal<SeriesPoint[] | null>(null);
  /** Earlier flags kept for the audit trail (superseded or reviewed). */
  protected readonly pastFlags = signal<Flag[]>([]);
  protected readonly glo = signal<{ lake: GloLake | null; source: string; citation: string; matching: string } | null>(null);
  protected readonly now = new Date();
  /** Growth rate, when a current sustained-growth flag records one. */
  protected readonly growth = computed(() => {
    const f = (this.flagItems() ?? []).find((x) => x.type === 'sustained_growth' && x.evidence.slopeKm2PerYear != null);
    if (!f) return null;
    const e = f.evidence;
    return { slope: e.slopeKm2PerYear!, ci: e.ci95 ?? null, rel: e.relativeRatePerYear ?? null, window: windowLabel(e.window, e.months), years: (e.years ?? []).filter((y) => y.qualifies).map((y) => y.year), ruleSet: f.ruleSet };
  });
  protected readonly seriesCounts = computed(() => {
    const s = this.series() ?? [];
    const area = s.filter((p) => p.areaM2 != null);
    return { records: s.length, exact: area.filter((p) => p.growthEligible && p.areaBound !== 'lower_bound' && p.status === 'ok').length, lower: area.filter((p) => p.growthEligible && (p.areaBound === 'lower_bound' || p.status === 'partial')).length, unused: area.filter((p) => !p.growthEligible).length, noArea: s.length - area.length };
  });
  protected readonly gapsError = signal<string | null>(null);
  protected readonly referenceSourceLabel = referenceSourceLabel;
  protected readonly referenceSourceShort = referenceSourceShort;
  protected readonly BADGES = BADGES;

  /** Records with a measured area that is not marked invalid, newest first. */
  protected readonly usable = computed(() => this.items().filter((m) => m.areaM2 != null && !m.invalid));
  /** Position of the selected record among the usable ones (-1 when a non-usable date is shown). */
  protected readonly usableIndex = computed(() => this.usable().findIndex((m) => m._id === this.selected()?._id));
  protected readonly km2 = km2;
  protected readonly pct = pct;
  protected readonly today = new Date().toISOString().slice(0, 10);

  protected readonly params = computed(() => (this.selected()?.method.params ?? {}) as Record<string, any>);

  ngOnInit(): void {
    this.api.lake(this.lakeId()).subscribe({
      next: (l) => this.lake.set(l),
      error: (e: unknown) => this.lakeError.set(apiErrorMessage(e)),
    });
    this.loadList();
    this.loadFlags();
    this.loadCard();
    this.api.timeseries(this.lakeId()).subscribe({
      next: (r) => {
        this.gaps.set(r.gaps);
        this.series.set(r.points);
      },
      error: (e: unknown) => this.gapsError.set(apiErrorMessage(e)),
    });
    this.refs.glo(this.lakeId()).subscribe({ next: (g) => this.glo.set(g), error: () => this.glo.set(null) });
  }

  /** Open and earlier flags, each with its review records. Called again after a review is recorded. */
  protected loadFlags(): void {
    this.flagsError.set(null);
    this.api.flags(this.lakeId(), true).subscribe({
      next: (r) => {
        this.flagItems.set(r.items.filter((f) => f.status === 'flagged_for_review'));
        this.pastFlags.set(r.items.filter((f) => f.status !== 'flagged_for_review').sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')));
      },
      error: (e: unknown) => this.flagsError.set(apiErrorMessage(e)),
    });
  }

  protected loadCard(): void {
    this.cardError.set(null);
    this.api.lakeCard(this.lakeId()).subscribe({ next: (r) => this.card.set(r.card), error: (e: unknown) => this.cardError.set(apiErrorMessage(e)) });
  }

  private loadList(selectId?: string): void {
    this.api.measurements(this.lakeId()).subscribe({
      next: (r) => {
        this.items.set(r.items);
        this.listLoading.set(false);
        // Open on the latest scene with a usable measurement, not merely the latest scene.
        const id = selectId ?? (r.items.find((m) => m.areaM2 != null && !m.invalid) ?? r.items[0])?._id;
        if (id && !this.selected()) this.select(id);
        else if (selectId) this.select(selectId);
      },
      error: (e: unknown) => {
        this.listLoading.set(false);
        this.notice.set(apiErrorMessage(e));
      },
    });
  }

  protected select(id: string): void {
    this.imagery.set(null);
    this.imageryError.set(null);
    this.api.measurement(id).subscribe({
      next: (m) => {
        this.selected.set(m);
        this.api.imagery(id).subscribe({
          next: (img) => this.imagery.set(img),
          error: (e: unknown) => this.imageryError.set(apiErrorMessage(e)),
        });
      },
      error: (e: unknown) => this.notice.set(apiErrorMessage(e)),
    });
  }

  protected measure(): void {
    const date = this.date();
    if (!date) return;
    this.busy.set(true);
    this.notice.set(null);
    this.api.measure(this.lakeId(), date).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.notice.set(r.created ? `Measured scene ${r.measurement.sceneId}.` : `Scene ${r.measurement.sceneId} was already measured with this method version; showing the stored record.`);
        this.loadList(r.measurement._id);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.notice.set(apiErrorMessage(e));
      },
    });
  }

  /** Step to an earlier (+1) or later (-1) usable measurement. */
  protected step(delta: number): void {
    const u = this.usable();
    const i = this.usableIndex();
    const next = i < 0 ? u.find((m) => m.acquiredAt < (this.selected()?.acquiredAt ?? '')) : u[i + delta];
    if (next) this.select(next._id);
  }

  protected onPick(ev: Event): void {
    const id = (ev.target as HTMLSelectElement).value;
    if (id) this.select(id);
  }

  protected onDate(ev: Event): void {
    this.date.set((ev.target as HTMLInputElement).value);
  }
}
