import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { catchError, from, map, mergeMap, of, toArray } from 'rxjs';
import { ApiService, apiErrorMessage } from '../core/api.service';
import { FLAG_LABEL } from '../core/format';
import { StatusBadge } from '../shared/status-badge';
import { EmptyState, ErrorState, Skeleton } from '../shared/states';

interface QueueItem {
  id: string;
  lakeId: string;
  lakeName: string | null;
  type: string;
  reason: string;
  periodStart: string;
  periodEnd: string;
  ruleSet: string;
  method: string;
}

/**
 * Change signals waiting for a person, across all lakes. Built from each lake's existing
 * flags endpoint (read-only, four lakes at a time). Order is by lake ID, never by growth.
 */
@Component({
  selector: 'app-review',
  imports: [RouterLink, DatePipe, StatusBadge, EmptyState, ErrorState, Skeleton],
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
            <div class="table-wrap">
              <table>
                <thead><tr><th>Status</th><th>Lake</th><th>Signal</th><th>Period (UTC)</th><th>Evidence</th><th>Rule set · method</th></tr></thead>
                <tbody>
                  @for (f of list; track f.id) {
                    <tr>
                      <td><sx-status-badge kind="flagged_for_review" /></td>
                      <td><a [routerLink]="['/lakes', f.lakeId]"><code>{{ f.lakeId }}</code></a>@if (f.lakeName) { <div class="small text-slate">{{ f.lakeName }}</div> }</td>
                      <td>{{ FLAG_LABEL[f.type] ?? f.type }}</td>
                      <td class="nowrap"><time>{{ f.periodStart | date: 'yyyy-MM-dd' : 'UTC' }}</time> – <time>{{ f.periodEnd | date: 'yyyy-MM-dd' : 'UTC' }}</time></td>
                      <td class="reason">{{ f.reason }}</td>
                      <td class="small nowrap"><code>{{ f.ruleSet }}</code><br /><code class="text-slate">{{ f.method }}</code></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        } @else {
          <p class="small text-slate">Checking each lake's flags…</p>
          <sx-skeleton [widths]="['100%', '100%', '100%']" [height]="18" />
        }
      </section>
    </div>
  `,
  styles: `.nowrap { white-space: nowrap; } .reason { max-width: 56ch; font-size: var(--text-sm); color: var(--slate); }`,
})
export class Review {
  private readonly api = inject(ApiService);
  protected readonly FLAG_LABEL = FLAG_LABEL;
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
                      .map((f): QueueItem => ({
                        id: f._id, lakeId: lake.lakeId, lakeName: lake.name ?? null, type: f.type, reason: f.reasons[0] ?? '',
                        periodStart: f.periodStart, periodEnd: f.periodEnd, ruleSet: r.ruleSet, method: `${f.method.name} ${f.method.version}`,
                      })),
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
            this.items.set(batches.flat().sort((a, b) => a.lakeId.localeCompare(b.lakeId) || a.periodStart.localeCompare(b.periodStart)));
          });
      },
      error: (e: unknown) => this.error.set(apiErrorMessage(e)),
    });
  }
}
