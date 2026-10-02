import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { MeasurementReason, MeasurementStatus } from '@sachet/shared';
import { ApiService, apiErrorMessage, type CoverageResponse } from '../core/api.service';
import { REASON_LABEL, shortDate, windowLabel } from '../core/format';
import { ReferenceData, type CoverageBody, type DiscoveryCoverage, type GloComparison } from '../core/reference';
import { Icon } from '../shared/icon';
import { LakeRef } from '../shared/lake-ref';
import { EmptyState, ErrorState, Skeleton } from '../shared/states';
import { TileMap } from './tile-map';

type OutcomeGroup = 'area' | 'gap' | 'failed' | 'not_attempted';
const GROUP_LABEL: Record<OutcomeGroup, string> = {
  area: 'A measured area',
  gap: 'No clear observation',
  failed: 'Clear, but no usable result',
  not_attempted: 'Not attempted',
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const COUNT_WORD = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];

/** Which kind of outcome a stored record is, and what to call it. */
function outcome(status: MeasurementStatus, reason: MeasurementReason | null): { group: OutcomeGroup; label: string } {
  if (status === 'ok') return { group: 'area', label: 'Exact area' };
  if (status === 'partial') return { group: 'area', label: reason === 'partial_ice_cover' ? 'Lower bound: part of the lake is ice, so not open-water extent' : 'Lower bound: part of the shoreline was hidden' };
  if (status === 'not_attempted') return { group: 'not_attempted', label: 'Outside the measurement season' };
  const why = reason ? REASON_LABEL[reason] : 'no reason recorded';
  if (status === 'obscured') return { group: 'gap', label: reason === 'not_attempted_tile_cloud' ? 'the scene was almost entirely cloudy' : why };
  return { group: 'failed', label: why };
}

/**
 * Limits and coverage: where Sachet has searched for unmapped water, what it measures, which
 * known lakes it could not observe as open water, and every kind of gap. Counts come from the
 * stored records when the page opens (GET /api/coverage); the fixed facts of the two scans come
 * from a reference file built from their run reports. Nothing here is estimated or filled in.
 */
@Component({
  selector: 'app-coverage',
  imports: [RouterLink, DecimalPipe, Icon, LakeRef, EmptyState, ErrorState, Skeleton, TileMap],
  template: `
    <div class="page">
      <div class="page-head">
        <h1>Limits and coverage</h1>
        <p>Where Sachet has looked, what it measured, and what it could not see. Counts are read from the stored records when this page opens. The fixed facts about the scans come from their run reports, named under each table.</p>
      </div>

      <!-- 1 -->
      <section class="card">
        <h2>1. Where Sachet has searched for unmapped water</h2>
        @if (ref(); as r) {
          <p class="lead">{{ countWord(r.tiles.length) }} test {{ r.tiles.length === 1 ? 'area' : 'areas' }}, each a tile of {{ r.limits.tileSizeDeg }}° by {{ r.limits.tileSizeDeg }}°, about {{ tileKm().w }} × {{ tileKm().h }} km. Nothing else has been searched.</p>
        } @else if (refError()) {
          <sx-error-state title="The scan facts could not be loaded" [message]="refError()!" [retryable]="true" (retry)="loadRef()" />
        } @else {
          <sx-skeleton [widths]="['70%']" [height]="16" />
        }
        @if (liveError()) {
          <sx-error-state title="The stored scan records could not be read" [message]="liveError()!" [retryable]="true" (retry)="loadLive()" />
        } @else if (live(); as l) {
          @if (l.tiles.length === 0) {
            <sx-empty-state title="No scan record is stored" icon="scan-search"><p>No discovery scan has finished, so no area has been searched.</p></sx-empty-state>
          } @else {
            <div class="table-wrap">
              <table>
                <thead><tr><th>Test area</th><th>Imagery</th><th class="num">Dates used</th><th class="num">Water bodies followed</th><th class="num">Flagged by the rules</th><th class="num">Not in GLO or the registry</th><th class="wide">Sent to review</th></tr></thead>
                <tbody>
                  @for (t of l.tiles; track t.tileId) {
                    <tr>
                      <td class="id">{{ areaName(t.tileId) }}<div class="small text-slate mono">{{ t.tileId }}</div></td>
                      <td class="id"><time>{{ shortDate(t.period.start) }}</time> to<br /><time>{{ shortDate(t.period.end) }}</time></td>
                      <td class="num">{{ t.datesUsed | number }}@if (t.dates != null) { <span class="text-slate"> of {{ t.dates | number }}</span> }</td>
                      <td class="num">{{ t.followed | number }}</td>
                      <td class="num">{{ t.candidates | number }}</td>
                      <td class="num">{{ t.unmapped | number }}</td>
                      <td>
                        @if (t.inReviewQueue > 0) { <span class="num">{{ t.inReviewQueue }}</span> in the review queue: <a routerLink="/candidates">Candidates</a> }
                        @else { None. A test run: nothing from it was sent to review, and none of it has been reviewed. }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <sx-tile-map [areas]="mapAreas()" />
            <p class="source">
              Source: stored scan records, the most recent complete scan of each tile (<code>{{ scanIds() }}</code>), rules <code>{{ plain(l.tiles[0]!.rules) }}</code>, read <time>{{ stamp(l.generatedAt) }}</time> UTC.
              "Flagged by the rules" is a screening result, not a finding: see <a routerLink="/candidates">Candidates</a>. Dates used leaves out scenes that were almost entirely cloudy.
            </p>
          }
        } @else {
          <sx-skeleton [widths]="['100%', '100%']" [height]="18" />
        }
      </section>

      <!-- 2 -->
      <section class="card">
        @if (liveError()) {
          <h2>2. The identified glacial lakes</h2>
          <sx-error-state title="The lake records could not be read" [message]="liveError()!" [retryable]="true" (retry)="loadLive()" />
        } @else if (live(); as l) {
          <h2>2. The {{ l.lakes.total }} identified glacial lakes</h2>
          <p class="prose-line">These lakes are measured, not searched for: Sachet re-measures each lake of the ICIMOD (2020) inventory inside its own search region, on every available clear May–November Sentinel-2 observation.</p>
          @if (l.lakes.total === 0) {
            <sx-empty-state title="No lake is loaded" icon="waves"><p>The lake registry is empty, so nothing has been measured.</p></sx-empty-state>
          } @else {
            <h3><span class="num">{{ l.lakes.withoutRate }}</span> of <span class="num">{{ l.lakes.total }}</span> lakes have no growth rate under the {{ l.window }} rule</h3>
            <p class="small text-slate prose-line">
              The growth rule that raises flags (<code>{{ plain(l.growthRuleSet) }}</code>) looks only at the seasons {{ l.window }} and needs enough qualifying years among them. For these lakes it cannot say whether the lake is growing. That is a limit of the record, not a statement about the lake.
              @if (comparisonNote(); as c) { The comparison with the Glacial Lake Observatory uses other years ({{ c.years }}) and cannot compute a rate for <span class="num">{{ c.cannotCompute }}</span> lakes; <span class="num">{{ c.alsoHere }}</span> of those are among the lakes below. <a routerLink="/methods">Methods &amp; sources</a> }
            </p>
            <div class="table-wrap scroll">
              <table>
                <thead><tr><th>Lake</th><th class="num">Exact areas</th><th class="num">All areas</th><th class="wide">Why there is no rate</th><th>Measurement confidence</th></tr></thead>
                <tbody>
                  @for (r of noRate(); track r.lakeId) {
                    <tr>
                      <td><sx-lake-ref [lakeId]="r.lakeId" [knownName]="r.name" /></td>
                      <td class="num">{{ r.exactAreas }}</td>
                      <td class="num">{{ r.areas }}</td>
                      <td>{{ r.why }}</td>
                      <td>{{ r.confidence }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <p class="source">Source: stored records that carry a measured area, method <code>{{ plain(l.method) }}</code>, read <time>{{ stamp(l.generatedAt) }}</time> UTC. Areas are May–November open-water areas; an exact area is one that is not a lower bound. Tier rules <code>{{ plain(l.tiersVersion) }}</code>, provisional. Listed by lake ID.</p>
          }
        } @else {
          <h2>2. The identified glacial lakes</h2>
          <sx-skeleton [widths]="['60%', '100%', '100%']" [height]="16" />
        }
      </section>

      <!-- 3 -->
      <section class="card">
        <h2>3. Known lakes Sachet could not observe as open water</h2>
        @if (refError()) {
          <sx-error-state title="The scan facts could not be loaded" [message]="refError()!" [retryable]="true" (retry)="loadRef()" />
        } @else if (ref(); as r) {
          @for (t of r.tiles; track t.tileId) {
            @if (t.glo.notRefound; as missed) {
              <h3>{{ t.name }}: <span class="num">{{ missed.length }}</span> of <span class="num">{{ t.glo.of }}</span> known lakes not re-found</h3>
              <p class="small text-slate prose-line">
                The scan was run without the lake inventory and then checked against the <span class="num">{{ t.glo.of }}</span> lakes of the Glacial Lake Observatory (GLO) larger than {{ t.glo.minAreaKm2 }} km² in this area. It put a water body on {{ t.glo.located === t.glo.inTile ? 'every one of them' : t.glo.located + ' of them' }}, and re-found <span class="num">{{ t.glo.refound }}</span>: those it flagged for review, or they are registry lakes. For the others it did not see open water in enough years. Counts are dates out of the <span class="num">{{ t.datesUsed }}</span> the scan used.
              </p>
              @if (example(); as ex) {
                <p class="callout"><sx-icon name="snowflake" [size]="18" /><span><b>Example.</b>&ngsp;<span class="mono">{{ ex.gloId }}</span>: {{ lower(ex.reasonText) }}</span></p>
              }
              <div class="table-wrap">
                <table>
                  <thead><tr><th>GLO lake</th><th class="num">Largest area, km²</th><th class="num">Elevation, m</th><th class="wide">What the stored rows show</th><th class="wide">Recorded reason</th></tr></thead>
                  <tbody>
                    @for (m of missed; track m.gloId) {
                      <tr>
                        <td class="mono id">{{ m.gloId }}</td>
                        <td class="num">{{ m.maxAreaKm2.toFixed(3) }}</td>
                        <td class="num">{{ m.elevationM | number }}</td>
                        <td>@for (b of atCentre(m.bodies); track b.id) { <div><span class="mono">{{ b.id }}</span>: {{ seen(b) }}</div> }</td>
                        <td>{{ m.reasonText }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else if (t.glo.notLocated; as none) {
              <h3>{{ t.name }}: <span class="num">{{ none.length }}</span> of <span class="num">{{ t.glo.inTile }}</span> known lakes not located</h3>
              <p class="small prose-line">
                The scan put a water body on <span class="num">{{ t.glo.located }}</span> of the <span class="num">{{ t.glo.inTile }}</span> GLO lakes larger than {{ t.glo.minAreaKm2 }} km² in this area.
                @for (n of none; track n.gloId) { <span class="mono">{{ n.gloId }}</span> ({{ n.maxAreaKm2.toFixed(3) }} km², {{ n.elevationM | number }} m) was not located at all. }
                <span class="text-slate">How many of the located lakes were flagged for review has not been counted for this area, so no re-found figure is given.</span>
              </p>
            }
          }
          <p class="source">
            Source: run reports of the two scans, rules <code>{{ plain(r.rules) }}</code>, collected in <a href="/reference/discovery-coverage.json" target="_blank" rel="noopener">discovery-coverage.json</a> (built <time>{{ stamp(r.builtAt) }}</time> UTC; each report is named there with its checksum).
            The reason is the one recorded when the scan was analysed; the counts beside it are from the scan's stored rows. GLO: {{ r.gloSource }}.
          </p>
        } @else {
          <sx-skeleton [widths]="['50%', '100%', '100%']" [height]="16" />
        }
      </section>

      <!-- 4 -->
      <section class="card">
        <h2>4. Cloud and winter ice</h2>
        <p class="prose-line">A gap is shown as a gap. Nothing is filled in between observations.</p>
        @if (liveError()) {
          <sx-error-state title="The stored records could not be read" [message]="liveError()!" [retryable]="true" (retry)="loadLive()" />
        } @else if (live(); as l) {
          @if (l.records.total === 0) {
            <sx-empty-state title="No record is stored" icon="calendar-days"><p>No measurement run has stored a record yet.</p></sx-empty-state>
          } @else {
            <h3>Every stored record, by what it shows</h3>
            <div class="table-wrap">
              <table class="outcomes">
                <thead><tr><th class="wide">Outcome</th><th class="num">Records</th><th class="share">Share of all records</th></tr></thead>
                <tbody>
                  @for (g of outcomes(); track g.group) {
                    <tr class="group"><td>{{ g.label }}</td><td class="num">{{ g.records | number }}</td><td class="share"><div class="sharebar"><span class="track"><span class="bar" [attr.data-group]="g.group" [style.width.%]="g.share"></span></span><span class="num pc">{{ g.share | number: '1.1-1' }}%</span></div></td></tr>
                    @for (o of g.rows; track o.label) {
                      <tr class="detail"><td>{{ o.label }}</td><td class="num">{{ o.records | number }}</td><td></td></tr>
                    }
                  }
                </tbody>
              </table>
            </div>
            <p class="source">Source: <span class="num">{{ l.records.total | number }}</span> stored records of method <code>{{ plain(l.method) }}</code>, one per lake and scene date, read <time>{{ stamp(l.generatedAt) }}</time> UTC{{ invalidNote() }}. A record with no area says why; it is never counted as an observation of the lake.</p>

            <h3>Each lake's last clear observation and longest gap</h3>
            <div class="table-wrap scroll">
              <table>
                <thead><tr><th>Lake</th><th class="num">Clear observations</th><th class="mid">Last clear observation</th><th class="wide">Longest gap</th></tr></thead>
                <tbody>
                  @for (r of l.lakes.rows; track r.lakeId) {
                    <tr>
                      <td><sx-lake-ref [lakeId]="r.lakeId" [knownName]="r.name" /></td>
                      <td class="num">{{ r.clearObservations | number }}</td>
                      <td>@if (r.lastClear) { <time>{{ shortDate(r.lastClear) }}</time><span class="text-slate"> · <span class="num">{{ r.daysSinceLastClear }}</span> days ago</span> } @else { <span class="text-slate">No clear observation</span> }</td>
                      <td>@if (r.longestGap.days) { <span class="num">{{ r.longestGap.days | number }}</span> days<span class="text-slate"> · <time>{{ shortDate(r.longestGap.from) }}</time> to <time>{{ shortDate(r.longestGap.to) }}</time></span> } @else { <span class="text-slate">—</span> }</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <p class="source">Source: the same records. A clear observation is a record with a measured area, in any month. The longest gap is the longest stretch between two of them; winters, when the lake is frozen or not measured, are part of it. Listed by lake ID.</p>
          }
        } @else {
          <sx-skeleton [widths]="['100%', '100%', '100%']" [height]="16" />
        }
      </section>

      <!-- 5 -->
      <section class="card">
        <h2>5. Debris-covered glaciers</h2>
        <div class="prose">
          <p>Sachet's growth label for a scan candidate needs visible ice@if (ref(); as r) { within {{ r.limits.glacierAdjacencyM }} m of the water}, as its sign that the water lies beside a glacier. Ice covered by rock debris does not look like ice from above, so the rule does not see it.</p>
          <p class="callout"><sx-icon name="scan-search" [size]="18" /><span><b>A documented blind spot.</b> Sachet's growth label cannot fire for a lake on a debris-covered glacier, because the rule looks for visible ice. In the Purepu case the lake was still flagged for review as <code>STABLE_NEW</code> throughout. <a routerLink="/purepu">Purepu case study</a></span></p>
          <p class="small text-slate">On a review card this reads "no visible ice nearby (debris-covered ice is not detected)". It is never a statement that no glacier is there. Registry lakes are not assessed for glacier contact at all: the inventory has no such field.</p>
        </div>
      </section>

      <!-- 6 -->
      <section class="card">
        <h2>6. Not covered at all</h2>
        <ul class="limits">
          <li>Anywhere outside the test areas in section 1. No other ground has been searched for unmapped water.</li>
          @if (ref(); as r) {
            <li>Ground below {{ r.limits.minElevationM | number }} m, and water bodies above {{ r.limits.maxElevationM | number }} m: the scan does not look there.</li>
            <li>Water smaller than {{ r.limits.minAreaKm2 }} km²: the scan does not follow it.</li>
            <li>{{ offSeason() }}: no decision uses those months. Water seen then is ice-covered extent, and the lakes are not measured outside {{ season() }}.</li>
          }
          <li>Radar. Sentinel-1 is not used yet, so a cloudy monsoon stays a gap.</li>
          <li>Rock or ice avalanches, landslide dams and slope failures. The August 2026 Rasuwa flood was a rock-and-ice avalanche that dammed the Lhende Khola, not a glacial lake outburst. This system would not have caught it.</li>
          <li>Scheduled runs. There are none yet: every run so far was started by hand, so the latest observation is as recent as the latest run.</li>
          <li>Depth, volume, the dam and the slopes above a lake. Sachet measures surface area only, and it gives no estimate of whether or when a lake might drain.</li>
        </ul>
      </section>
    </div>
  `,
  styles: `
    h3 { margin-top: var(--space-2); }
    .lead { font-size: var(--text-lg); line-height: 1.45; max-width: 78ch; }
    .prose-line { max-width: 84ch; }
    .source { font-size: var(--text-xs); color: var(--slate); max-width: 110ch; overflow-wrap: anywhere; }
    .scroll { max-height: 430px; overflow-y: auto; border: 1px solid var(--line); border-radius: var(--radius-sm); }
    .scroll thead th { position: sticky; top: 0; z-index: 1; }
    td.num, td.id { white-space: nowrap; }
    /* Columns of prose keep a readable width; on a narrow screen the table scrolls inside its own box. */
    th.wide { min-width: 250px; }
    th.mid { min-width: 190px; }
    .callout { display: flex; gap: var(--space-3); align-items: flex-start; padding: var(--space-3) var(--space-4); border: 1px solid var(--line); border-left: 3px solid var(--water); border-radius: 0 var(--radius-sm) var(--radius-sm) 0; background: color-mix(in srgb, var(--water) 5%, var(--surface)); font-size: var(--text-sm); max-width: 90ch; }
    .callout sx-icon { color: var(--water); margin-top: 2px; }
    .outcomes tr.group td { font-weight: 600; background: color-mix(in srgb, var(--line) 22%, var(--surface)); }
    .outcomes tr.detail td:first-child { padding-left: var(--space-5); color: var(--slate); }
    .outcomes tr.detail td:first-child::first-letter { text-transform: uppercase; }
    .share { width: 34%; min-width: 150px; }
    .sharebar { display: flex; align-items: center; gap: var(--space-2); }
    .track { flex: 1; height: 10px; border-radius: 2px; background: color-mix(in srgb, var(--line) 55%, var(--surface)); }
    .bar { display: block; height: 10px; min-width: 2px; border-radius: 2px; background: var(--slate); }
    .bar[data-group='area'] { background: var(--water); }
    .bar[data-group='gap'] { background: var(--gap); }
    .pc { font-size: var(--text-xs); font-weight: 400; color: var(--slate); min-width: 44px; text-align: right; }
    .limits { margin: 0; padding-left: 1.1em; display: grid; gap: var(--space-2); max-width: 84ch; font-size: var(--text-sm); }
  `,
})
export class Coverage {
  private readonly api = inject(ApiService);
  private readonly refs = inject(ReferenceData);

  protected readonly shortDate = shortDate;
  protected readonly live = signal<CoverageResponse | null>(null);
  protected readonly liveError = signal<string | null>(null);
  protected readonly ref = signal<DiscoveryCoverage | null>(null);
  protected readonly refError = signal<string | null>(null);
  private readonly comparison = signal<GloComparison | null>(null);

  /** The mean tile size in whole kilometres (a quarter-degree is narrower further north). */
  protected readonly tileKm = computed(() => {
    const t = this.ref()?.tiles ?? [];
    const mean = (xs: number[]) => Math.round(xs.reduce((a, x) => a + x, 0) / Math.max(1, xs.length));
    return { w: mean(t.map((x) => x.widthKm)), h: mean(t.map((x) => x.heightKm)) };
  });
  /** The tiles the stored scan records name, with the test area's name where the reference file has one. */
  protected readonly mapAreas = computed(() => (this.live()?.tiles ?? []).map((t) => ({ name: this.areaName(t.tileId), bbox: t.bbox })));

  /** Lakes with no growth rate, by lake ID, each with the reason in words. */
  protected readonly noRate = computed(() =>
    (this.live()?.lakes.rows ?? [])
      .filter((r) => !r.hasRate)
      .map((r) => {
        const why = r.trend.includes(': ') ? r.trend.slice(r.trend.indexOf(': ') + 2) : r.trend;
        return { ...r, why: why.charAt(0).toUpperCase() + why.slice(1) };
      }),
  );

  /** The GLO comparison's own count for its own years, and how many of those lakes are also without a rate here. */
  protected readonly comparisonNote = computed(() => {
    const c = this.comparison(), l = this.live();
    if (!c || !l) return null;
    const here = new Set(l.lakes.rows.filter((r) => !r.hasRate).map((r) => r.lakeId));
    const cannot = c.rows.filter((r) => r.verdict === 'insufficient Sachet years');
    return { years: c.years, cannotCompute: c.counts.cannotCompute, alsoHere: cannot.filter((r) => here.has(r.lakeId)).length };
  });

  /** The lake whose only water-like dates are in winter, as the example of a known lake that was not observed. */
  protected readonly example = computed(() => this.ref()?.tiles.flatMap((t) => t.glo.notRefound ?? []).find((m) => m.reason === 'winter_only') ?? null);

  /** Stored records grouped by kind of outcome, each group with its share of all records. */
  protected readonly outcomes = computed(() => {
    const rec = this.live()?.records;
    if (!rec) return [];
    const groups = new Map<OutcomeGroup, { label: string; records: number }[]>();
    for (const o of rec.outcomes) {
      const { group, label } = outcome(o.status, o.reason);
      groups.set(group, [...(groups.get(group) ?? []), { label, records: o.records }]);
    }
    return (['area', 'gap', 'failed', 'not_attempted'] as OutcomeGroup[])
      .filter((g) => groups.has(g))
      .map((group) => {
        const rows = groups.get(group)!.sort((a, b) => b.records - a.records);
        const records = rows.reduce((a, r) => a + r.records, 0);
        return { group, label: GROUP_LABEL[group], rows, records, share: (records / rec.total) * 100 };
      });
  });

  protected readonly scanIds = computed(() => (this.live()?.tiles ?? []).map((t) => t.scanId).join(', '));
  protected readonly invalidNote = computed(() => {
    const n = this.live()?.records.markedInvalid ?? 0;
    return n ? `; ${n} ${n === 1 ? 'record' : 'records'} marked invalid left out` : '';
  });

  protected readonly season = computed(() => windowLabel(null, this.ref()?.limits.decisionSeasonMonths));
  /** The months outside the decision season, e.g. "December–April". */
  protected readonly offSeason = computed(() => {
    const m = this.ref()?.limits.decisionSeasonMonths ?? [];
    if (!m.length) return '';
    return `${MONTHS[m.at(-1)! % 12]}–${MONTHS[(m[0]! + 10) % 12]}`;
  });

  constructor() {
    this.loadLive();
    this.loadRef();
    this.refs.gloComparison().subscribe({ next: (c) => this.comparison.set(c), error: () => undefined });
  }

  protected loadLive(): void {
    this.liveError.set(null);
    this.api.coverage().subscribe({ next: (c) => this.live.set(c), error: (e: unknown) => this.liveError.set(apiErrorMessage(e)) });
  }

  protected loadRef(): void {
    this.refError.set(null);
    this.refs.discoveryCoverage(true).subscribe({ next: (r) => this.ref.set(r), error: (e: unknown) => this.refError.set(apiErrorMessage(e)) });
  }

  /** The test area's name from the reference file, or the tile id until it is known. */
  protected areaName(tileId: string): string {
    return this.ref()?.tiles.find((t) => t.tileId === tileId)?.name ?? `Tile ${tileId}`;
  }

  protected countWord(n: number): string {
    return COUNT_WORD[n] ?? String(n);
  }

  /** The bodies that lie at the lake's centre (a body a little way off is not the lake's own). */
  protected atCentre(bodies: CoverageBody[]): CoverageBody[] {
    return bodies.filter((b) => b.distanceM === 0);
  }

  /** A body's dates by state, in words; states with no date are left out. */
  protected seen(b: CoverageBody): string {
    const d = b.dates;
    const parts: [number, string][] = [
      [d.exactSeasonWater, 'exact May–November water'], [d.lowerBoundSeasonWater, 'lower-bound May–November water'], [d.iceCoveredWinter, 'December–April water (ice-covered extent)'],
      [d.notSeparable, 'not separable'], [d.frozen, 'frozen'], [d.partlyFrozen, 'partly frozen'], [d.obscured, 'obscured'], [d.clearNoWater, 'clear with no water'], [d.noResult, 'no result'],
    ];
    return parts.filter(([n]) => n > 0).map(([n, what]) => `${n} ${what}`).join(', ');
  }

  protected lower(s: string): string {
    return s.charAt(0).toLowerCase() + s.slice(1);
  }
  /** "review-tiers@0.1.0" as "review-tiers 0.1.0". */
  protected plain(id: string): string {
    return id.replace('@', ' ');
  }
  /** "2026-10-02 03:33" from an ISO time. */
  protected stamp(iso: string): string {
    return iso.slice(0, 16).replace('T', ' ');
  }
}
