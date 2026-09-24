import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import type { Candidate, CandidateStatus } from '@sachet/shared';
import { ApiService, apiErrorMessage } from '../core/api.service';
import type { BadgeKind } from '../shared/badges';
import { StatusBadge } from '../shared/status-badge';
import { LakeRef } from '../shared/lake-ref';
import { EmptyState, ErrorState, Skeleton } from '../shared/states';

const STATUS_BADGE: Record<CandidateStatus, BadgeKind> = { PENDING: 'under_review', CONFIRMED: 'confirmed', DISMISSED: 'dismissed' };
const TYPE_LABEL: Record<string, string> = { STABLE_NEW: 'Stable new water', EMERGING: 'Emerging water' };

/** Water bodies found outside the registry, waiting for (or after) a person's review. */
@Component({
  selector: 'app-candidates',
  imports: [DatePipe, StatusBadge, EmptyState, ErrorState, Skeleton, LakeRef],
  template: `
    <div class="page">
      <div class="page-head">
        <h1>Candidates</h1>
        <p>Water bodies detected outside the lake registry. A person confirms or dismisses each one; a confirmed candidate joins the registry and is monitored like any inventory lake.</p>
      </div>
      <section class="card">
        @if (error()) {
          <sx-error-state title="Candidates unavailable" [message]="error()!" [retryable]="true" (retry)="load()" />
        } @else if (items(); as list) {
          @if (list.length === 0) {
            <sx-empty-state title="No candidates yet" icon="scan-search">
              <p>The discovery scanner has not run, so no unmapped water has been sent for review. Nothing is shown until it has.</p>
            </sx-empty-state>
          } @else {
            <div class="table-wrap">
              <table>
                <thead><tr><th>Status</th><th>Type</th><th>First detected (UTC)</th><th>Last detected (UTC)</th><th>Review</th></tr></thead>
                <tbody>
                  @for (c of list; track c._id) {
                    <tr>
                      <td><sx-status-badge [kind]="STATUS_BADGE[c.status]" /></td>
                      <td>{{ TYPE_LABEL[c.type] ?? c.type }}</td>
                      <td><time>{{ c.firstDetectedAt | date: 'yyyy-MM-dd' : 'UTC' }}</time></td>
                      <td><time>{{ c.lastDetectedAt | date: 'yyyy-MM-dd' : 'UTC' }}</time></td>
                      <td class="small text-slate">
                        @if (c.reviewer) { {{ c.reviewer }}, <time>{{ c.reviewedAt | date: 'yyyy-MM-dd' : 'UTC' }}</time>: {{ c.reason }} }
                        @else { Not reviewed yet }
                        @if (c.promotion) { · lake <sx-lake-ref [lakeId]="c.promotion.lakeId" /> }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        } @else {
          <sx-skeleton [widths]="['100%', '100%', '100%']" [height]="18" />
        }
      </section>
    </div>
  `,
})
export class Candidates {
  private readonly api = inject(ApiService);
  protected readonly STATUS_BADGE = STATUS_BADGE;
  protected readonly TYPE_LABEL = TYPE_LABEL;
  protected readonly items = signal<Omit<Candidate, 'observations'>[] | null>(null);
  protected readonly error = signal<string | null>(null);

  constructor() {
    this.load();
  }

  protected load(): void {
    this.error.set(null);
    this.api.candidates().subscribe({ next: (r) => this.items.set(r.items), error: (e: unknown) => this.error.set(apiErrorMessage(e)) });
  }
}
