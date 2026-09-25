import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { CANDIDATE_INVENTORY_LABEL, type Candidate, type CandidateStatus } from '@sachet/shared';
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
        <p class="small text-slate">Listed water not in GLO (Glacial Lake Observatory 2017–2024) or Sachet's registry first (other inventories are not checked), then lakes GLO already maps but Sachet's registry does not. Within each: emerging water (on or next to glacier ice, recently growing), then stable new water, oldest first. This order is for review, not a ranking: neither label says whether or when a lake could burst.</p>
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
                <thead><tr><th>Status</th><th>Type</th><th>Centre (lon, lat)</th><th class="num">Largest area</th><th>Scenes seen</th><th>Latest water run</th><th>Inventory</th><th>Review</th></tr></thead>
                <tbody>
                  @for (c of list; track c._id) {
                    <tr>
                      <td><sx-status-badge [kind]="STATUS_BADGE[c.status]" /></td>
                      <td>{{ TYPE_LABEL[c.type] ?? c.type }}
                        <div class="small text-slate">first <time>{{ c.firstDetectedAt | date: 'yyyy-MM-dd' : 'UTC' }}</time>, last <time>{{ c.lastDetectedAt | date: 'yyyy-MM-dd' : 'UTC' }}</time></div>
                      </td>
                      <td class="mono">{{ centre(c) }}@if (c.discovery?.elevationM != null) {<div class="small text-slate">{{ c.discovery!.elevationM }} m</div>}</td>
                      <td class="num mono">@if (c.discovery) { {{ (c.discovery.maxAreaM2 / 1e6).toFixed(3) }} km² } @else { — }</td>
                      <td class="small">
                        @if (c.discovery; as d) {
                          <span class="mono">{{ d.summary.waterScenes }}</span> open water ·
                          <span class="mono">{{ d.summary.frozenScenes }}</span> frozen ·
                          <span class="mono">{{ d.summary.partlyFrozenScenes }}</span> partly frozen
                          <div class="text-slate"><span class="mono">{{ d.summary.obscuredScenes + d.summary.notSeparableScenes }}</span> no clear observation · years with water {{ d.summary.yearsWithWater.join(', ') || '—' }}</div>
                        } @else { — }
                      </td>
                      <td class="small">
                        @if (c.discovery?.summary?.run; as r) {
                          @if (r.length) {
                            <span class="mono">{{ r.length }}</span> scenes, <time>{{ r.from }}</time> to <time>{{ r.to }}</time>
                            <div class="text-slate mono">{{ ((r.firstAreaM2 ?? 0) / 1e6).toFixed(3) }} → {{ ((r.lastAreaM2 ?? 0) / 1e6).toFixed(3) }} km² (± {{ ((r.combinedSigmaM2 ?? 0) / 1e6).toFixed(3) }})</div>
                          } @else { — }
                        } @else { — }
                      </td>
                      <td class="small">
                        @if (!c.discovery) { — }
                        @else if (c.discovery?.glo; as g) { {{ INVENTORY_LABEL[c.discovery!.inventory] }}<div class="text-slate">GLO <span class="mono">{{ g.gloId }}</span></div><div class="text-slate">years {{ g.years.join(', ') }} · up to <span class="mono">{{ g.maxAreaKm2.toFixed(3) }}</span> km² · centre <span class="mono">{{ g.distanceM }}</span> m away</div> }
                        @else { {{ INVENTORY_LABEL[c.discovery!.inventory] }}<div class="text-slate">GLO 2017–2024 checked; other inventories not checked</div> }
                      </td>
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
  protected readonly INVENTORY_LABEL = CANDIDATE_INVENTORY_LABEL;
  protected readonly items = signal<Omit<Candidate, 'observations'>[] | null>(null);
  protected readonly error = signal<string | null>(null);

  constructor() {
    this.load();
  }

  /** Mean of the outer ring's vertices of the latest outline (display only). */
  protected centre(c: Omit<Candidate, 'observations'>): string {
    const g = c.geometry;
    const ring = (g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0]?.[0]) ?? [];
    if (!ring.length) return '—';
    const x = ring.reduce((a, p) => a + p[0]!, 0) / ring.length, y = ring.reduce((a, p) => a + p[1]!, 0) / ring.length;
    return `${x.toFixed(4)}, ${y.toFixed(4)}`;
  }

  protected load(): void {
    this.error.set(null);
    this.api.candidates().subscribe({ next: (r) => this.items.set(r.items), error: (e: unknown) => this.error.set(apiErrorMessage(e)) });
  }
}
