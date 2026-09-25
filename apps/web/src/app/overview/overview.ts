import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { CURRENT_METHOD, type Candidate, type LakeListResponse } from '@sachet/shared';
import { ApiService, apiErrorMessage } from '../core/api.service';
import { SCOPE_STATEMENT, km2, windowLabel } from '../core/format';
import { Health } from '../health/health';
import { Icon } from '../shared/icon';
import { MetricCard } from '../shared/metric-card';
import { ErrorState, Skeleton } from '../shared/states';
import { StatusBadge } from '../shared/status-badge';
import { RECENT_CLEAR_DAYS, fromOverview, type LakeState } from './lake-states';
import { OverviewMap } from './overview-map';

const ALL = '';

@Component({
  selector: 'app-overview',
  imports: [RouterLink, DatePipe, DecimalPipe, Health, MetricCard, ErrorState, Skeleton, StatusBadge, Icon, OverviewMap],
  templateUrl: './overview.html',
  styleUrl: './overview.css',
})
export class Overview {
  private readonly api = inject(ApiService);
  protected readonly method = CURRENT_METHOD;
  protected readonly scope = SCOPE_STATEMENT;
  protected readonly RECENT_CLEAR_DAYS = RECENT_CLEAR_DAYS;
  protected readonly km2 = km2;
  protected readonly windowLabel = windowLabel;

  protected readonly list = signal<LakeListResponse | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly states = signal<ReadonlyMap<string, LakeState>>(new Map());
  protected readonly candidates = signal<Omit<Candidate, 'observations'>[]>([]);
  protected readonly candidatesError = signal<string | null>(null);
  protected readonly basin = signal(ALL);
  protected readonly country = signal(ALL);
  protected readonly selectedId = signal<string | null>(null);

  /** Filter options from the registry itself. */
  protected readonly basins = computed(() => [...new Set((this.list()?.items ?? []).map((l) => l.basin).filter((b): b is string => !!b))].sort());
  protected readonly countries = computed(() => [...new Set((this.list()?.items ?? []).map((l) => l.country).filter((c): c is string => !!c))].sort());

  /** Lakes passing the filters (whether or not their details have loaded). */
  protected readonly filtered = computed(() =>
    (this.list()?.items ?? []).filter((l) => (this.basin() === ALL || l.basin === this.basin()) && (this.country() === ALL || l.country === this.country())),
  );
  protected readonly filteredStates = computed(() => this.filtered().map((l) => this.states().get(l.lakeId)).filter((s): s is LakeState => !!s));
  protected readonly loaded = computed(() => this.filteredStates().length);
  protected readonly allLoaded = computed(() => this.list() !== null && this.loaded() === this.filtered().length);
  protected readonly fitKey = computed(() => `${this.basin()}|${this.country()}|${this.allLoaded()}`);

  protected readonly counts = computed(() => {
    const f = this.filtered();
    const s = this.filteredStates();
    return {
      total: f.length,
      active: f.filter((x) => x.status === 'ACTIVE').length,
      retired: f.filter((x) => x.status === 'RETIRED').length,
      discovered: f.filter((x) => x.origin === 'DISCOVERED').length,
      flagged: s.filter((x) => x.flags.length > 0).length,
      notRecent: s.filter((x) => x.historyBuilt && (x.daysSinceLastClear === null || x.daysSinceLastClear > RECENT_CLEAR_DAYS)).length,
      built: s.filter((x) => x.historyBuilt).length,
      notBuilt: s.filter((x) => !x.historyBuilt).length,
      failed: s.filter((x) => x.errors.length > 0).length,
    };
  });
  protected readonly filterLabel = computed(() => [this.basin() && `${this.basin()} basin`, this.country() && this.country()].filter(Boolean).join(', ') || 'all lakes');

  protected readonly selected = computed(() => (this.selectedId() ? (this.states().get(this.selectedId()!) ?? null) : null));
  protected readonly selectedSummary = computed(() => (this.selectedId() ? (this.list()?.items.find((l) => l.lakeId === this.selectedId()) ?? null) : null));
  /** Sustained-growth evidence of the selected lake, when it has an open flag. */
  protected readonly growth = computed(() => {
    const f = this.selected()?.flags.find((x) => x.type === 'sustained_growth' && x.evidence.slopeKm2PerYear != null);
    if (!f) return null;
    const e = f.evidence;
    return { slope: e.slopeKm2PerYear!, ci: e.ci95 ?? null, rel: e.relativeRatePerYear ?? null, window: windowLabel(e.window, e.months), years: (e.years ?? []).filter((y) => y.qualifies).map((y) => y.year) };
  });

  constructor() {
    this.load();
    this.api.candidates().subscribe({ next: (r) => this.candidates.set(r.items), error: (e: unknown) => this.candidatesError.set(apiErrorMessage(e)) });
  }

  /** One request (GET /api/overview) gives every lake with its outline, status and open flags. */
  protected load(): void {
    this.error.set(null);
    this.api.overview().subscribe({
      next: (o) => {
        const states = o.lakes.map((l) => fromOverview(l, o.recentClearDays));
        this.list.set({ total: states.length, skip: 0, limit: states.length, items: states.map((s) => s.lake) });
        this.states.set(new Map(states.map((s) => [s.lake.lakeId, s])));
      },
      error: (e: unknown) => this.error.set(apiErrorMessage(e)),
    });
  }

  protected onBasin(ev: Event): void {
    this.basin.set((ev.target as HTMLSelectElement).value);
    this.dropHiddenSelection();
  }

  protected onCountry(ev: Event): void {
    this.country.set((ev.target as HTMLSelectElement).value);
    this.dropHiddenSelection();
  }

  private dropHiddenSelection(): void {
    if (this.selectedId() && !this.filtered().some((l) => l.lakeId === this.selectedId())) this.selectedId.set(null);
  }
}
