import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { catchError, from, map, mergeMap, of, toArray } from 'rxjs';
import { ApiService, apiErrorMessage } from '../core/api.service';
import type { Flag } from '../core/flags';
import { FlagSummary } from '../shared/flag-summary';
import { LakeRef } from '../shared/lake-ref';
import { EmptyState, ErrorState, Skeleton } from '../shared/states';

interface QueueItem {
  lakeId: string;
  lakeName: string | null;
  flag: Flag;
}

/**
 * Change signals waiting for a person, across all lakes. Built from each lake's existing
 * flags endpoint (read-only, four lakes at a time). Order is by lake ID, never by growth.
 */
@Component({
  selector: 'app-review',
  imports: [FlagSummary, LakeRef, EmptyState, ErrorState, Skeleton],
  template: `
    <div class="page">
      <div class="page-head">
        <h1>Review queue</h1>
        <p>Change signals flagged for review. A flag tells a person where to look; growth does not say whether or when a lake will burst, and nothing is alerted automatically. Items are listed by lake ID, not ranked.</p>
      </div>
      <section class="card">
        @if (error()) {
          <sx-error-state title="Review queue unavailable" [message]="error()!" [retryable]="true" (retry)="load()" />
        } @else if (items(); as list) {
          <p class="small text-slate">
            {{ checked() }} lakes checked{{ failed().length ? '; ' + failed().length + ' could not be read (' + failed().join(', ') + ')' : '' }}.
          </p>
          @if (list.length === 0) {
            <sx-empty-state title="Nothing flagged for review" icon="inbox">
              <p>No lake currently has an open change signal under the current rule set.</p>
            </sx-empty-state>
          } @else {
            <ol class="queue">
              @for (q of list; track q.flag._id) {
                <li>
                  <div class="lake"><sx-lake-ref [lakeId]="q.lakeId" [knownName]="q.lakeName" /></div>
                  <sx-flag-summary [flag]="q.flag" />
                </li>
              }
            </ol>
          }
        } @else {
          <p class="small text-slate">Checking each lake's flags…</p>
          <sx-skeleton [widths]="['100%', '100%', '100%']" [height]="18" />
        }
      </section>
    </div>
  `,
  styles: `
    .queue { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-4); }
    .queue li { display: grid; gap: var(--space-2); }
    .lake { font-size: var(--text-md); }
  `,
})
export class Review {
  private readonly api = inject(ApiService);
  protected readonly items = signal<QueueItem[] | null>(null);
  protected readonly failed = signal<string[]>([]);
  protected readonly error = signal<string | null>(null);
  private readonly lakeCount = signal(0);
  protected readonly checked = computed(() => this.lakeCount() - this.failed().length);

  constructor() {
    this.load();
  }

  protected load(): void {
    this.error.set(null);
    this.items.set(null);
    this.failed.set([]);
    this.api.lakes().subscribe({
      next: (l) => {
        this.lakeCount.set(l.items.length);
        const failed: string[] = [];
        from(l.items)
          .pipe(
            mergeMap(
              (lake) =>
                this.api.flags(lake.lakeId).pipe(
                  map((r) =>
                    r.items
                      .filter((f) => f.status === 'flagged_for_review')
                      .map((f): QueueItem => ({ lakeId: lake.lakeId, lakeName: lake.name ?? null, flag: f })),
                  ),
                  catchError(() => {
                    failed.push(lake.lakeId);
                    return of([] as QueueItem[]);
                  }),
                ),
              4,
            ),
            toArray(),
          )
          .subscribe((batches) => {
            this.failed.set(failed.sort());
            this.items.set(batches.flat().sort((a, b) => a.lakeId.localeCompare(b.lakeId) || a.flag.periodStart.localeCompare(b.flag.periodStart)));
          });
      },
      error: (e: unknown) => this.error.set(apiErrorMessage(e)),
    });
  }
}
