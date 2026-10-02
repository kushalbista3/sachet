import { Component, computed, inject, signal } from '@angular/core';
import { CANDIDATE_INVENTORY_LABEL, type CandidateCardItem, type CandidateStatus } from '@sachet/shared';
import { ApiService, apiErrorMessage, type ReviewTarget } from '../core/api.service';
import { areaKm2, shortDate } from '../core/format';
import { ReferenceData } from '../core/reference';
import type { BadgeKind } from '../shared/badges';
import { LakeRef } from '../shared/lake-ref';
import { ReviewActions } from '../shared/review-actions';
import { ReviewCard } from '../shared/review-card';
import { EmptyState, ErrorState, Skeleton } from '../shared/states';
import { StatusBadge } from '../shared/status-badge';

const STATUS_BADGE: Record<CandidateStatus, BadgeKind> = { PENDING: 'under_review', CONFIRMED: 'confirmed', DISMISSED: 'dismissed' };
const TYPE_LABEL: Record<string, string> = { STABLE_NEW: 'Stable new water', EMERGING: 'Emerging water' };

type InventoryFilter = 'all' | 'unmapped' | 'glo';
type ReviewFilter = 'all' | 'reviewed' | 'not';
const INVENTORY: { key: InventoryFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'unmapped', label: "Not in GLO or Sachet's registry" },
  { key: 'glo', label: 'Known lake in GLO' },
];
const REVIEW: { key: ReviewFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'reviewed', label: 'Reviewed' },
  { key: 'not', label: 'Not reviewed' },
];

/** A candidate from any source other than a scan that matched a GLO lake counts as not mapped (as in the API's review order). */
const inventoryOf = (i: CandidateCardItem): Exclude<InventoryFilter, 'all'> => (i.candidate.discovery?.inventory === 'in_glo_not_registry' ? 'glo' : 'unmapped');
/** Reviewed = at least one review record. */
const reviewOf = (i: CandidateCardItem): Exclude<ReviewFilter, 'all'> => (i.reviews.length ? 'reviewed' : 'not');

/**
 * Water bodies a scan found outside the registry, each as a review card: measurement confidence,
 * review priority, the last clear observation, the review record and the review actions. The
 * list keeps the API's review order, which is not a ranking.
 */
@Component({
  selector: 'app-candidates',
  imports: [StatusBadge, EmptyState, ErrorState, Skeleton, LakeRef, ReviewCard, ReviewActions],
  template: `
    <div class="page">
      <div class="page-head">
        <h1>Candidates</h1>
        <p class="note">Candidates are screening results. Each one is a place where Sachet's scan saw water-like pixels in several years. A person reviews every one before anything is said about it. Example: in the Imja test area the scan flagged 5 water bodies that neither GLO nor Sachet's registry maps. A reviewer checked the images and the spectra, and all 5 were snow or ice, not open water.</p>
        <p class="small text-slate">Each card carries two separate tiers, High, Medium or Low, with their reasons: measurement confidence (how far the stored areas can be relied on) and review priority (how soon a person should look). They are never combined, and the rules are provisional. GLO is the Glacial Lake Observatory, 2017–2024; other inventories are not checked.</p>
      </div>

      @if (error() && !items()) {
        <section class="card"><sx-error-state title="Candidates unavailable" [message]="error()!" [retryable]="true" (retry)="load()" /></section>
      } @else if (items(); as all) {
        @if (all.length === 0) {
          <section class="card">
            <sx-empty-state title="No candidates in the review queue" icon="scan-search">
              <p>No scan has sent a water body for review. Nothing is shown until one has.</p>
            </sx-empty-state>
          </section>
        } @else {
          <section class="card filters" aria-label="Filters">
            <div class="group" role="group" aria-label="Inventory">
              <span class="eyebrow">Inventory</span>
              @for (o of INVENTORY; track o.key) {
                <button type="button" [attr.aria-pressed]="inventory() === o.key" (click)="inventory.set(o.key)">{{ o.label }} <span class="num">{{ counts().inventory[o.key] }}</span></button>
              }
            </div>
            <div class="group" role="group" aria-label="Review">
              <span class="eyebrow">Review</span>
              @for (o of REVIEW; track o.key) {
                <button type="button" [attr.aria-pressed]="review() === o.key" (click)="review.set(o.key)">{{ o.label }} <span class="num">{{ counts().review[o.key] }}</span></button>
              }
            </div>
            <p class="small text-slate order">Showing <span class="num">{{ shown().length }}</span> of <span class="num">{{ all.length }}</span>. Water that neither GLO nor Sachet's registry maps comes first, then lakes GLO already maps; oldest first within each. This order is for review, not a ranking.</p>
            @if (error()) { <sx-error-state title="The list could not be refreshed" [message]="error()!" [retryable]="true" (retry)="load()" /> }
          </section>

          @if (shown().length === 0) {
            <section class="card">
              <sx-empty-state title="No candidate matches these filters" icon="scan-search">
                <p>The review queue holds {{ all.length }} {{ all.length === 1 ? 'candidate' : 'candidates' }}; none of them is both of the kinds selected.</p>
                <p><button type="button" (click)="inventory.set('all'); review.set('all')">Show all</button></p>
              </sx-empty-state>
            </section>
          } @else {
            <div class="cards">
              @for (v of shown(); track v.id) {
                <article class="card candidate">
                  <header>
                    <div class="title">
                      <h2>@if (v.item.bodyId) { <span class="mono">{{ v.item.bodyId }}</span><span class="sep"> · </span> }{{ v.area }}</h2>
                      <sx-status-badge [kind]="STATUS_BADGE[v.item.candidate.status]" />
                    </div>
                    <p class="sub">
                      <span>{{ TYPE_LABEL[v.item.candidate.type] ?? v.item.candidate.type }}</span>
                      @if (v.item.candidate.discovery?.elevationM != null) { <span class="sep">·</span><span><span class="num">{{ v.elevation }}</span> m</span> }
                      <span class="sep">·</span><span>centre <span class="mono">{{ v.centre }}</span></span>
                    </p>
                    <p class="sub">
                      @if (v.item.candidate.discovery; as d) {
                        <span class="inv">{{ INVENTORY_LABEL[d.inventory] }}</span>
                        @if (d.glo; as g) { <span class="inv">GLO lake <span class="mono">{{ g.gloId }}</span>, up to <span class="num">{{ g.maxAreaKm2.toFixed(3) }} km²</span> in {{ g.years[0] }}–{{ g.years.at(-1) }}</span> }
                        <span class="inv">Largest May–November area in the scan <span class="num">{{ areaKm2(d.maxAreaM2) }} km²</span></span>
                      } @else {
                        <span>Not from a discovery scan</span>
                      }
                    </p>
                    @if (v.item.candidate.promotion; as p) { <p class="sub">Now in the registry as <sx-lake-ref [lakeId]="p.lakeId" /></p> }
                  </header>

                  <sx-review-card [card]="v.item.card" />

                  @if (v.item.candidate.discovery?.summary; as s) {
                    <details class="seen">
                      <summary>What the scan saw</summary>
                      <dl class="facts">
                        <dt>May–November water</dt>
                        <dd><span class="num">{{ s.exactSeasonWaterScenes ?? s.waterScenes }}</span> exact dates@if (s.seasonWaterScenes != null && s.exactSeasonWaterScenes != null) { , <span class="num">{{ s.seasonWaterScenes - s.exactSeasonWaterScenes }}</span> lower bounds }; years {{ s.yearsWithWater.join(', ') || 'none' }}</dd>
                        <dt>First and last water</dt>
                        <dd>@if (s.firstWater) { <time>{{ shortDate(s.firstWater) }}</time> to <time>{{ shortDate(s.lastWater) }}</time> } @else { none }</dd>
                        @if (s.iceCoveredScenes != null) { <dt>December–April</dt><dd><span class="num">{{ s.iceCoveredScenes }}</span> dates of ice-covered extent (not open water; decides nothing)</dd> }
                        <dt>No clear observation</dt>
                        <dd><span class="num">{{ s.obscuredScenes }}</span> obscured, <span class="num">{{ s.frozenScenes }}</span> frozen, <span class="num">{{ s.partlyFrozenScenes }}</span> partly frozen, <span class="num">{{ s.notSeparableScenes }}</span> not separable@if (s.noResultScenes) { , <span class="num">{{ s.noResultScenes }}</span> with no result }</dd>
                      </dl>
                    </details>
                  }

                  <sx-review-actions [target]="v.target" [reviews]="v.item.reviews" [decided]="v.item.candidate.status === 'PENDING' ? null : v.item.candidate.status" (recorded)="load()" />
                </article>
              }
            </div>
          }
        }
      } @else {
        <section class="card"><sx-skeleton [widths]="['40%', '100%', '100%', '70%']" [height]="18" /></section>
      }
    </div>
  `,
  styles: `
    .note { color: var(--ink); max-width: 84ch; }
    .page-head p { max-width: 84ch; }
    .filters { gap: var(--space-3); }
    .group { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .group .eyebrow { min-width: 78px; }
    .group button { padding: 6px var(--space-3); }
    .group button .num { color: var(--slate); margin-left: 2px; }
    .group button[aria-pressed='true'] { border-color: var(--water); background: color-mix(in srgb, var(--water) 9%, var(--surface)); box-shadow: inset 0 0 0 1px var(--water); }
    .group button[aria-pressed='true'] .num { color: var(--ink); }
    .order { max-width: 100ch; }
    .cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); align-items: start; }
    .candidate { gap: var(--space-3); }
    header { display: grid; gap: 3px; min-width: 0; }
    .title { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); }
    .sub { display: flex; flex-wrap: wrap; gap: 0 6px; font-size: var(--text-sm); color: var(--slate); overflow-wrap: anywhere; }
    .sep { color: var(--gap); }
    .inv { flex-basis: 100%; }
    .seen dl { margin-top: var(--space-2); }
    @media (max-width: 1100px) { .cards { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class Candidates {
  private readonly api = inject(ApiService);
  private readonly refs = inject(ReferenceData);

  protected readonly STATUS_BADGE = STATUS_BADGE;
  protected readonly TYPE_LABEL = TYPE_LABEL;
  protected readonly INVENTORY_LABEL = CANDIDATE_INVENTORY_LABEL;
  protected readonly INVENTORY = INVENTORY;
  protected readonly REVIEW = REVIEW;
  protected readonly areaKm2 = areaKm2;
  protected readonly shortDate = shortDate;

  /** null while the first load is running. A later reload keeps the list on screen. */
  protected readonly items = signal<CandidateCardItem[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly inventory = signal<InventoryFilter>('all');
  protected readonly review = signal<ReviewFilter>('all');
  /** Tile id to the name the coverage page gives that test area; the tile id is shown until it is known. */
  private readonly areaNames = signal<Map<string, string>>(new Map());

  /** Each option's count, given what the other filter has selected. */
  protected readonly counts = computed(() => {
    const all = this.items() ?? [];
    const inv = this.inventory(), rev = this.review();
    const count = <K extends string>(keys: K[], of: (i: CandidateCardItem) => string, other: (i: CandidateCardItem) => boolean) =>
      Object.fromEntries(keys.map((k) => [k, all.filter((i) => other(i) && (k === 'all' || of(i) === k)).length])) as Record<K, number>;
    return {
      inventory: count(INVENTORY.map((o) => o.key), inventoryOf, (i) => rev === 'all' || reviewOf(i) === rev),
      review: count(REVIEW.map((o) => o.key), reviewOf, (i) => inv === 'all' || inventoryOf(i) === inv),
    };
  });

  /** The cards to draw, in the API's order. */
  protected readonly shown = computed(() => {
    const inv = this.inventory(), rev = this.review(), names = this.areaNames();
    return (this.items() ?? [])
      .filter((i) => (inv === 'all' || inventoryOf(i) === inv) && (rev === 'all' || reviewOf(i) === rev))
      .map((item) => {
        const id = String(item.candidate._id);
        const target: ReviewTarget = { kind: 'candidate', candidateId: id };
        return {
          id, item, target,
          area: item.tileId ? (names.get(item.tileId) ?? `tile ${item.tileId}`) : 'Candidate',
          elevation: item.candidate.discovery?.elevationM?.toLocaleString('en-US') ?? '',
          centre: this.centre(item),
        };
      });
  });

  constructor() {
    this.load();
    this.refs.discoveryCoverage().subscribe({ next: (c) => this.areaNames.set(new Map(c.tiles.map((t) => [t.tileId, t.name]))), error: () => undefined });
  }

  /** Mean of the outer ring's vertices of the latest outline (display only), as "lat, lon". */
  private centre(i: CandidateCardItem): string {
    const g = i.candidate.geometry;
    const ring = (g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0]?.[0]) ?? [];
    if (!ring.length) return '—';
    const x = ring.reduce((a, p) => a + p[0]!, 0) / ring.length, y = ring.reduce((a, p) => a + p[1]!, 0) / ring.length;
    return `${Math.abs(y).toFixed(4)}° ${y >= 0 ? 'N' : 'S'}, ${Math.abs(x).toFixed(4)}° ${x >= 0 ? 'E' : 'W'}`;
  }

  protected load(): void {
    this.error.set(null);
    this.api.candidateCards().subscribe({ next: (r) => this.items.set(r.items), error: (e: unknown) => this.error.set(apiErrorMessage(e)) });
  }
}
