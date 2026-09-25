import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { CANDIDATE_INVENTORY_LABEL, type Candidate } from '@sachet/shared';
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
  imports: [DatePipe, RouterLink, FlagSummary, LakeRef, EmptyState, ErrorState, Skeleton],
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
      <section class="card">
        <h2>New water to review</h2>
        <p class="small text-slate">Water bodies found outside the registry by the discovery scan: water not in GLO (Glacial Lake Observatory 2017–2024) or Sachet's registry first (other inventories not checked), then lakes GLO already maps; emerging before stable within each. This order is for review, not a ranking. A person confirms or dismisses each on the <a routerLink="/candidates">Candidates</a> page.</p>
        @if (candError()) {
          <sx-error-state title="Candidates unavailable" [message]="candError()!" [retryable]="true" (retry)="loadCandidates()" />
        } @else if (candidates(); as cs) {
          @if (cs.length === 0) {
            <sx-empty-state title="No new water waiting for review" icon="scan-search">
              <p>No discovery candidate is pending review.</p>
            </sx-empty-state>
          } @else {
            <ol class="queue">
              @for (c of cs; track c._id) {
                <li>
                  <div class="lake">{{ c.type === 'EMERGING' ? 'Emerging water' : 'Stable new water' }}
                    @if (c.discovery; as d) { · <span class="mono">{{ (d.maxAreaM2 / 1e6).toFixed(3) }} km²</span> · {{ INVENTORY_LABEL[d.inventory] }}@if (d.glo) { (<span class="mono">{{ d.glo.gloId }}</span>)} }
                  </div>
                  <div class="small text-slate">First detected <time>{{ c.firstDetectedAt | date: 'yyyy-MM-dd' : 'UTC' }}</time>, last <time>{{ c.lastDetectedAt | date: 'yyyy-MM-dd' : 'UTC' }}</time> · Not reviewed yet</div>
                </li>
              }
            </ol>
          }
        } @else {
          <sx-skeleton [widths]="['100%', '100%']" [height]="18" />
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

  protected readonly INVENTORY_LABEL = CANDIDATE_INVENTORY_LABEL;
  protected readonly candidates = signal<Omit<Candidate, 'observations'>[] | null>(null);
  protected readonly candError = signal<string | null>(null);

  constructor() {
    this.load();
    this.loadCandidates();
  }

  /** Pending candidates in the API's order (not in GLO or Sachet's registry first, then EMERGING first, then oldest first). */
  protected loadCandidates(): void {
    this.candError.set(null);
    this.candidates.set(null);
    this.api.candidates('PENDING').subscribe({ next: (r) => this.candidates.set(r.items), error: (e: unknown) => this.candError.set(apiErrorMessage(e)) });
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
