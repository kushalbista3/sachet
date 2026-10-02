import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CandidateCardItem, ReviewCard as Card } from '@sachet/shared';
import { catchError, forkJoin, map, of } from 'rxjs';
import { ApiService, apiErrorMessage, type ReviewTarget } from '../core/api.service';
import type { Flag } from '../core/flags';
import { FlagSummary } from '../shared/flag-summary';
import { LakeRef } from '../shared/lake-ref';
import { ReviewActions } from '../shared/review-actions';
import { ReviewCard } from '../shared/review-card';
import { EmptyState, ErrorState, Skeleton } from '../shared/states';

interface QueueLake {
  lakeId: string;
  lakeName: string | null;
  /** The lake's review card; null when it could not be read (said on the page, never hidden). */
  card: Card | null;
  flags: { flag: Flag; target: ReviewTarget }[];
}

/**
 * Change signals waiting for a person: every lake with an open flag, with its review card, the
 * flag's evidence in short and the review actions. One request gives every open flag (the
 * Overview summary); each flagged lake's card is then read on its own. Lakes are listed by lake
 * ID: never by growth, and never by a tier.
 */
@Component({
  selector: 'app-review',
  imports: [RouterLink, FlagSummary, LakeRef, ReviewCard, ReviewActions, EmptyState, ErrorState, Skeleton],
  template: `
    <div class="page">
      <div class="page-head">
        <h1>Review queue</h1>
        <p>Change signals flagged for review. A flag tells a person where to look. It says nothing about whether or when a lake might drain, and nothing is issued automatically. Lakes are listed by lake ID, not ranked.</p>
      </div>

      @if (error() && !lakes()) {
        <section class="card"><sx-error-state title="Review queue unavailable" [message]="error()!" [retryable]="true" (retry)="load()" /></section>
      } @else if (lakes(); as list) {
        <p class="small text-slate">
          <span class="num">{{ checked() }}</span> lakes checked; <span class="num">{{ list.length }}</span> {{ list.length === 1 ? 'has' : 'have' }} an open flag.
          @if (error()) { <span class="text-error">The list could not be refreshed: {{ error() }}</span> }
        </p>
        @if (list.length === 0) {
          <section class="card">
            <sx-empty-state title="Nothing flagged for review" icon="inbox">
              <p>No lake has an open change signal under the current rule set.</p>
            </sx-empty-state>
          </section>
        } @else {
          @for (q of list; track q.lakeId) {
            <article class="card lake">
              <h2><sx-lake-ref [lakeId]="q.lakeId" [knownName]="q.lakeName" /></h2>
              @if (q.card) {
                <sx-review-card [card]="q.card" />
              } @else {
                <sx-error-state title="This lake's review card could not be read" message="Its flag is shown below. Open the lake's page for its full record." />
              }
              @for (f of q.flags; track f.flag._id) {
                <div class="flag">
                  <sx-flag-summary [flag]="f.flag" />
                  <sx-review-actions [target]="f.target" [reviews]="f.flag.reviews ?? []" (recorded)="load()" />
                </div>
              }
            </article>
          }
        }
      } @else {
        <section class="card">
          <p class="small text-slate">Reading the open flags…</p>
          <sx-skeleton [widths]="['100%', '100%', '100%']" [height]="18" />
        </section>
      }

      <section class="card">
        <h2>New water to review</h2>
        @if (candError()) {
          <sx-error-state title="Candidates unavailable" [message]="candError()!" [retryable]="true" (retry)="loadCandidates()" />
        } @else if (candidates(); as c) {
          @if (c.pending === 0) {
            <sx-empty-state title="No new water waiting for review" icon="scan-search">
              <p>No candidate from a discovery scan is under review.</p>
            </sx-empty-state>
          } @else {
            <p>
              <span class="num">{{ c.pending }}</span> {{ c.pending === 1 ? 'candidate is' : 'candidates are' }} under review:
              <span class="num">{{ c.unmapped }}</span> that neither GLO nor Sachet's registry maps (<span class="num">{{ c.unmappedReviewed }}</span> with a review record) and
              <span class="num">{{ c.glo }}</span> at lakes GLO already maps (<span class="num">{{ c.gloReviewed }}</span> with a review record).
            </p>
            <p class="small text-slate">A candidate is a screening result. A person reviews each one on the <a routerLink="/candidates">Candidates</a> page, where every card shows its measurement confidence, its review priority and its last clear observation.</p>
          }
        } @else {
          <sx-skeleton [widths]="['80%', '60%']" [height]="16" />
        }
      </section>
    </div>
  `,
  styles: `
    .lake { gap: var(--space-4); }
    .lake h2 { font-size: var(--text-lg); }
    .flag { display: grid; gap: var(--space-3); }
  `,
})
export class Review {
  private readonly api = inject(ApiService);

  /** null while the first load is running. A later reload keeps the list on screen. */
  protected readonly lakes = signal<QueueLake[] | null>(null);
  protected readonly checked = signal(0);
  protected readonly error = signal<string | null>(null);

  private readonly cards = signal<CandidateCardItem[] | null>(null);
  protected readonly candError = signal<string | null>(null);
  protected readonly candidates = computed(() => {
    const items = this.cards();
    if (!items) return null;
    const pending = items.filter((i) => i.candidate.status === 'PENDING');
    const glo = pending.filter((i) => i.candidate.discovery?.inventory === 'in_glo_not_registry');
    const unmapped = pending.filter((i) => i.candidate.discovery?.inventory !== 'in_glo_not_registry');
    const reviewed = (xs: CandidateCardItem[]) => xs.filter((i) => i.reviews.length > 0).length;
    return { pending: pending.length, glo: glo.length, gloReviewed: reviewed(glo), unmapped: unmapped.length, unmappedReviewed: reviewed(unmapped) };
  });

  constructor() {
    this.load();
    this.loadCandidates();
  }

  protected loadCandidates(): void {
    this.candError.set(null);
    this.api.candidateCards().subscribe({ next: (r) => this.cards.set(r.items), error: (e: unknown) => this.candError.set(apiErrorMessage(e)) });
  }

  protected load(): void {
    this.error.set(null);
    this.api.overview().subscribe({
      next: (o) => {
        this.checked.set(o.lakes.length);
        const flagged = o.lakes.filter((l) => l.flags.length > 0).sort((a, b) => a.lakeId.localeCompare(b.lakeId));
        if (!flagged.length) {
          this.lakes.set([]);
          return;
        }
        forkJoin(
          flagged.map((l) =>
            this.api.lakeCard(l.lakeId).pipe(
              map((r) => r.card),
              catchError(() => of(null)),
              map((card): QueueLake => ({
                lakeId: l.lakeId, lakeName: l.name ?? null, card,
                flags: [...l.flags].sort((a, b) => a.periodStart.localeCompare(b.periodStart)).map((flag) => ({ flag, target: { kind: 'growth_flag', flagId: flag._id } })),
              })),
            ),
          ),
        ).subscribe((list) => this.lakes.set(list));
      },
      error: (e: unknown) => this.error.set(apiErrorMessage(e)),
    });
  }
}
