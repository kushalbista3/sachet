import { Component, computed, inject, input, signal } from '@angular/core';
import { DatePipe, DecimalPipe, JsonPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import type { Lake, Measurement, MeasurementSummary, SceneImagery } from '@sachet/shared';
import { ApiService, apiErrorMessage } from '../core/api.service';
import { CURRENT_METHOD_LABEL, FLAG_LABEL, ORIGIN_LABEL, REASON_LABEL, STATUS_LABEL, km2, pct, referenceSourceLabel } from '../core/format';
import { LakeMap } from './lake-map';

type FullMeasurement = Measurement & { _id: string };

@Component({
  selector: 'app-lake-detail',
  imports: [LakeMap, DatePipe, DecimalPipe, JsonPipe, RouterLink],
  templateUrl: './lake-detail.html',
  styleUrl: './lake-detail.css',
})
export class LakeDetail {
  private readonly api = inject(ApiService);
  /** Bound from the route parameter. */
  readonly lakeId = input.required<string>();

  protected readonly lake = signal<Lake | null>(null);
  protected readonly lakeError = signal<string | null>(null);
  protected readonly items = signal<MeasurementSummary[]>([]);
  protected readonly selected = signal<FullMeasurement | null>(null);
  protected readonly imagery = signal<SceneImagery | null>(null);
  protected readonly imageryError = signal<string | null>(null);
  protected readonly date = signal('');
  protected readonly busy = signal(false);
  protected readonly notice = signal<string | null>(null);

  protected readonly STATUS_LABEL = STATUS_LABEL;
  protected readonly REASON_LABEL = REASON_LABEL;
  protected readonly ORIGIN_LABEL = ORIGIN_LABEL;
  protected readonly FLAG_LABEL = FLAG_LABEL;
  protected readonly CURRENT_METHOD_LABEL = CURRENT_METHOD_LABEL;
  protected readonly flagItems = signal<{ _id: string; type: string; reasons: string[]; periodStart: string; periodEnd: string }[]>([]);
  protected readonly gaps = signal<{ clearObservations: number; longestGap: { days: number; from: string | null; to: string | null }; lastClear: string | null; daysSinceLastClear: number | null } | null>(null);
  protected readonly referenceSourceLabel = referenceSourceLabel;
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
    this.api.flags(this.lakeId()).subscribe({ next: (r) => this.flagItems.set(r.items), error: () => this.flagItems.set([]) });
    this.api.timeseries(this.lakeId()).subscribe({ next: (r) => this.gaps.set(r.gaps), error: () => this.gaps.set(null) });
  }

  private loadList(selectId?: string): void {
    this.api.measurements(this.lakeId()).subscribe({
      next: (r) => {
        this.items.set(r.items);
        const id = selectId ?? r.items[0]?._id;
        if (id && !this.selected()) this.select(id);
        else if (selectId) this.select(selectId);
      },
      error: (e: unknown) => this.notice.set(apiErrorMessage(e)),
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

  protected onDate(ev: Event): void {
    this.date.set((ev.target as HTMLInputElement).value);
  }
}
