import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, afterNextRender, computed, input, output, signal, viewChild } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import type { SeriesPoint } from '../core/api.service';
import { REASON_LABEL, STATUS_LABEL } from '../core/format';
import type { GloYear } from '../core/reference';

/** A stretch without a clear observation at least this long is drawn as a gap band. */
const GAP_MIN_DAYS = 30;
const DAY = 86_400_000;
const H = 340;
const M = { l: 56, r: 16, t: 26, b: 34 };

type Kind = 'exact' | 'lower' | 'unused';
interface Plotted { p: SeriesPoint; t: number; km2: number; sigma: number; kind: Kind; x: number; y: number }
interface Band { from: number; to: number; x0: number; x1: number; days: number; counts: [string, number][]; open: boolean }

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * Area history: every current-method measurement with an area, GLO yearly reference areas,
 * and the gaps between clear observations with what filled them. Hover for details.
 */
@Component({
  selector: 'app-area-chart',
  imports: [DatePipe, DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="legend small">
      <span><svg width="12" height="12"><circle cx="6" cy="6" r="4" class="exact" /></svg>Exact area</span>
      <span><svg width="12" height="12"><circle cx="6" cy="6" r="4" class="lower" /></svg>Lower bound (part of the shoreline hidden)</span>
      @if (showUnused()) {
        <span><svg width="12" height="12"><rect x="2.5" y="2.5" width="7" height="7" class="unused" /></svg>Not used for growth (degraded, near resolution limit or partial ice)</span>
      } @else if (unusedCount()) {
        <span class="hidden-note"><span class="num">{{ unusedCount() }}</span> measurements not used for growth are hidden</span>
      }
      @if (glo()?.length) { <span><svg width="14" height="12"><path d="M7 1 L12 6 L7 11 L2 6 Z" class="glo" /></svg>GLO yearly area, May–November (reference)</span> }
      <span><i class="band-sw"></i>No clear observation for {{ gapMin }}+ days</span>
      <span><i class="band-sw unfinished"></i>Season not finished</span>
    </div>
    @if (unusedCount()) {
      <label class="toggle small">
        <input type="checkbox" [checked]="showUnused()" (change)="showUnused.set($any($event.target).checked)" />
        Show measurements not used for growth <span class="text-slate">(degraded, near resolution limit or partial ice; {{ unusedCount() }})</span>
      </label>
    }
    <div class="wrap" #wrap>
      <svg [attr.width]="w()" [attr.height]="H" role="img" [attr.aria-label]="aria()" (pointermove)="hover($event)" (pointerleave)="tip.set(null)" (click)="clickPoint()">
        <!-- gap bands -->
        @for (b of bands(); track b.from) {
          <rect [attr.x]="b.x0" [attr.y]="M.t" [attr.width]="b.x1 - b.x0" [attr.height]="H - M.t - M.b" class="band" [class.hot]="tip()?.band === b" />
        }
        <!-- unfinished season -->
        @if (unfinished(); as u) {
          <rect [attr.x]="u.x0" [attr.y]="M.t" [attr.width]="u.x1 - u.x0" [attr.height]="H - M.t - M.b" class="unfinished" />
          <text [attr.x]="u.x1" [attr.y]="M.t - 8" text-anchor="end" class="note">{{ u.year }} season not finished</text>
        }
        <!-- grid and axes -->
        @for (t of yTicks(); track t.v) {
          <line [attr.x1]="M.l" [attr.x2]="w() - M.r" [attr.y1]="t.y" [attr.y2]="t.y" class="grid" />
          <text [attr.x]="M.l - 8" [attr.y]="t.y + 4" text-anchor="end" class="tick">{{ t.v | number: '1.1-1' }}</text>
        }
        @for (t of xTicks(); track t.year) {
          <line [attr.x1]="t.x" [attr.x2]="t.x" [attr.y1]="H - M.b" [attr.y2]="H - M.b + 4" class="axis" />
          <text [attr.x]="t.mid" [attr.y]="H - M.b + 18" text-anchor="middle" class="tick">{{ t.year }}</text>
        }
        <line [attr.x1]="M.l" [attr.x2]="w() - M.r" [attr.y1]="H - M.b" [attr.y2]="H - M.b" class="axis" />
        <text [attr.x]="12" [attr.y]="M.t + (H - M.t - M.b) / 2" [attr.transform]="'rotate(-90 12 ' + (M.t + (H - M.t - M.b) / 2) + ')'" text-anchor="middle" class="tick">Area (km²)</text>
        <!-- GLO reference -->
        @for (g of gloMarks(); track g.year) {
          <line [attr.x1]="g.x0" [attr.x2]="g.x1" [attr.y1]="g.y" [attr.y2]="g.y" class="glo-span" />
          <line [attr.x1]="g.x" [attr.x2]="g.x" [attr.y1]="g.yHi" [attr.y2]="g.yLo" class="glo-span" />
          <path [attr.d]="'M' + g.x + ' ' + (g.y - 6) + ' L' + (g.x + 6) + ' ' + g.y + ' L' + g.x + ' ' + (g.y + 6) + ' L' + (g.x - 6) + ' ' + g.y + ' Z'" class="glo" />
        }
        <!-- measurements: uncertainty then markers -->
        @for (q of plotted(); track q.p.id) {
          @if (q.kind === 'exact') { <line [attr.x1]="q.x" [attr.x2]="q.x" [attr.y1]="y(q.km2 + q.sigma)" [attr.y2]="y(q.km2 - q.sigma)" class="err" /> }
        }
        @for (q of plotted(); track q.p.id) {
          @if (q.kind === 'unused') { <rect [attr.x]="q.x - 3" [attr.y]="q.y - 3" width="6" height="6" class="unused" /> }
          @else { <circle [attr.cx]="q.x" [attr.cy]="q.y" [attr.r]="q.kind === 'exact' ? 3.2 : 3.6" [class]="q.kind" /> }
        }
        @if (tip()?.point; as q) { <circle [attr.cx]="q.x" [attr.cy]="q.y" r="7" class="focus" /> }
      </svg>
      @if (tip(); as t) {
        <div class="tip" [style.left.px]="t.left" [style.top.px]="t.top">
          @if (t.point; as q) {
            <b>{{ q.t | date: 'd MMM yyyy' : 'UTC' }}</b>
            <div class="row"><span>Area</span><span class="num">{{ q.kind === 'lower' ? '≥ ' : '' }}{{ q.km2 | number: '1.3-3' }} ± {{ q.sigma | number: '1.3-3' }} km²</span></div>
            <div class="row"><span>Status</span><span>{{ q.kind === 'exact' ? 'Exact' : q.kind === 'lower' ? 'Lower bound' : 'Not used for growth' }}</span></div>
            @if (q.kind === 'unused') { <div class="why">{{ unusedWhy(q.p) }}</div> }
            <div class="scene">{{ q.p.sceneId }}</div>
            <div class="why">Select to show this scene on the map</div>
          } @else if (t.band; as b) {
            <b>No clear observation for {{ b.days }} days</b>
            <div class="why">{{ iso(b.from) }} to {{ b.open ? 'now' : iso(b.to) }}</div>
            @if (b.counts.length) {
              @for (c of b.counts; track c[0]) { <div class="row"><span>{{ c[0] }}</span><span class="num">{{ c[1] }}</span></div> }
            } @else {
              <div class="why">No Sentinel-2 scene on record in this period.</div>
            }
          }
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); min-width: 0; }
    .legend { display: flex; flex-wrap: wrap; gap: 4px 16px; color: var(--slate); }
    .legend span { display: inline-flex; align-items: center; gap: 6px; }
    .hidden-note { color: var(--slate); font-style: italic; }
    .toggle { display: inline-flex; align-items: center; gap: 6px; width: fit-content; cursor: pointer; }
    .toggle input { margin: 0; accent-color: var(--water); }
    .band-sw { display: inline-block; width: 14px; height: 10px; background: color-mix(in srgb, var(--gap) 22%, transparent); border: 1px solid color-mix(in srgb, var(--gap) 50%, transparent); }
    .band-sw.unfinished { background: repeating-linear-gradient(45deg, color-mix(in srgb, var(--slate) 22%, transparent) 0 3px, transparent 3px 6px); }
    .wrap { position: relative; width: 100%; min-width: 0; overflow: hidden; }
    svg { display: block; overflow: visible; cursor: crosshair; }
    .grid { stroke: var(--line); stroke-width: 1; }
    .axis { stroke: var(--slate); stroke-width: 1; }
    .tick, .note { fill: var(--slate); font: 400 11px var(--font-mono); }
    .note { font-family: var(--font-text); font-weight: 500; }
    .band { fill: color-mix(in srgb, var(--gap) 16%, transparent); }
    .band.hot { fill: color-mix(in srgb, var(--gap) 30%, transparent); }
    .unfinished { fill: color-mix(in srgb, var(--slate) 10%, transparent); stroke: color-mix(in srgb, var(--slate) 40%, transparent); stroke-dasharray: 3 3; }
    .err { stroke: color-mix(in srgb, var(--water) 30%, transparent); stroke-width: 1; }
    circle.exact { fill: var(--water); stroke: var(--surface); stroke-width: 0.8; }
    circle.lower { fill: var(--surface); stroke: var(--water); stroke-width: 1.5; }
    rect.unused { fill: var(--surface); stroke: var(--gap); stroke-width: 1.3; }
    .glo { fill: var(--reference); stroke: var(--surface); stroke-width: 1; }
    .glo-span { stroke: var(--reference); stroke-width: 1.5; opacity: 0.8; }
    .focus { fill: none; stroke: var(--ink); stroke-width: 1.5; }
    .tip { position: absolute; z-index: 5; pointer-events: none; min-width: 210px; max-width: 300px; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-sm); box-shadow: 0 4px 14px color-mix(in srgb, var(--ink) 14%, transparent); padding: 8px 10px; font-size: var(--text-xs); display: grid; gap: 3px; }
    .tip .row { display: flex; justify-content: space-between; gap: 12px; }
    .tip .why { color: var(--slate); }
    .tip .scene { font-family: var(--font-mono); color: var(--slate); overflow-wrap: anywhere; }
  `,
})
export class AreaChart implements OnDestroy {
  readonly points = input.required<SeriesPoint[]>();
  readonly glo = input<GloYear[] | null>(null);
  readonly now = input<Date>(new Date());
  readonly seasonMonths = input<number[]>([5, 6, 7, 8, 9, 10, 11]);
  readonly pick = output<string>();

  protected readonly H = H;
  protected readonly M = M;
  protected readonly gapMin = GAP_MIN_DAYS;
  protected readonly iso = iso;
  private readonly wrapEl = viewChild.required<ElementRef<HTMLDivElement>>('wrap');
  protected readonly w = signal(900);
  private observer?: ResizeObserver;
  protected readonly tip = signal<{ left: number; top: number; point?: Plotted; band?: Band } | null>(null);

  constructor() {
    afterNextRender(() => {
      this.observer = new ResizeObserver(([e]) => this.w.set(Math.max(320, Math.floor(e!.contentRect.width))));
      this.observer.observe(this.wrapEl().nativeElement);
    });
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }

  private readonly sorted = computed(() => [...this.points()].sort((a, b) => a.date.localeCompare(b.date)));
  private readonly t0 = computed(() => Date.UTC(new Date(this.sorted()[0]?.date ?? this.now()).getUTCFullYear(), 0, 1));
  private readonly t1 = computed(() => Date.UTC(this.now().getUTCFullYear() + 1, 0, 1));
  protected x(t: number): number {
    return M.l + ((t - this.t0()) / (this.t1() - this.t0())) * (this.w() - M.l - M.r);
  }
  private readonly yDomain = computed(() => {
    const show = this.showUnused();
    const vals = this.sorted().filter((p) => p.areaM2 != null && (show || p.growthEligible)).map((p) => p.areaM2! / 1e6);
    for (const g of this.glo() ?? []) vals.push(g.areaKm2 - g.uncertaintyKm2, g.areaKm2 + g.uncertaintyKm2);
    if (!vals.length) return [0, 1] as const;
    const lo = Math.min(...vals), hi = Math.max(...vals), pad = Math.max(0.02, (hi - lo) * 0.06);
    return [Math.floor((lo - pad) * 10) / 10, Math.ceil((hi + pad) * 10) / 10] as const;
  });
  protected y(v: number): number {
    const [lo, hi] = this.yDomain();
    return H - M.b - ((v - lo) / (hi - lo)) * (H - M.t - M.b);
  }

  /** Measurements not used for growth are hidden unless the reader asks for them. */
  protected readonly showUnused = signal(false);
  protected readonly unusedCount = computed(() => this.sorted().filter((p) => p.areaM2 != null && !p.growthEligible).length);

  protected readonly plotted = computed<Plotted[]>(() => {
    this.w();
    const show = this.showUnused();
    return this.sorted().filter((p) => p.areaM2 != null && (show || p.growthEligible)).map((p) => {
      const t = Date.parse(p.date);
      const km2 = p.areaM2! / 1e6;
      const kind: Kind = !p.growthEligible ? 'unused' : p.areaBound === 'lower_bound' || p.status === 'partial' ? 'lower' : 'exact';
      return { p, t, km2, sigma: (p.sigmaM2 ?? 0) / 1e6, kind, x: this.x(t), y: this.y(km2) };
    });
  });

  protected readonly bands = computed<Band[]>(() => {
    this.w();
    const all = this.sorted();
    const clear = all.filter((p) => p.areaM2 != null).map((p) => Date.parse(p.date));
    // Gaps start at the first scene on record: nothing before it is a gap in this record.
    const edges = [Date.parse(all[0]?.date ?? new Date(this.t0()).toISOString()), ...clear];
    const out: Band[] = [];
    const nowT = this.now().getTime();
    const push = (from: number, to: number, open: boolean) => {
      const days = Math.round((to - from) / DAY);
      if (days < GAP_MIN_DAYS) return;
      const counts = new Map<string, number>();
      for (const p of all) {
        const t = Date.parse(p.date);
        if (t <= from || t >= to || p.areaM2 != null) continue;
        const label = p.status === 'not_attempted' ? 'Not attempted (outside May–November)' : p.reason === 'not_attempted_tile_cloud' ? 'Not attempted (scene almost fully cloudy)' : capital(p.reason ? REASON_LABEL[p.reason] : STATUS_LABEL[p.status]);
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
      out.push({ from, to, x0: this.x(from), x1: this.x(to), days, counts: [...counts].sort((a, b) => b[1] - a[1]), open });
    };
    for (let i = 1; i < edges.length; i++) push(edges[i - 1]!, edges[i]!, false);
    if (clear.length) push(clear.at(-1)!, nowT, true);
    return out;
  });

  /** The rest of the current May–November window, which has not happened yet. */
  protected readonly unfinished = computed(() => {
    this.w();
    const now = this.now();
    const y = now.getUTCFullYear();
    const months = this.seasonMonths();
    const end = Date.UTC(y, Math.max(...months), 1);
    if (now.getTime() >= end) return null;
    return { year: y, x0: this.x(Math.max(now.getTime(), Date.UTC(y, Math.min(...months) - 1, 1))), x1: this.x(end) };
  });

  protected readonly gloMarks = computed(() => {
    this.w();
    return (this.glo() ?? []).map((g) => {
      const a = Date.parse(g.window[0]), b = Date.parse(g.window[1]);
      return { year: g.year, x0: this.x(a), x1: this.x(b), x: this.x((a + b) / 2), y: this.y(g.areaKm2), yHi: this.y(g.areaKm2 + g.uncertaintyKm2), yLo: this.y(g.areaKm2 - g.uncertaintyKm2), g };
    });
  });

  protected readonly yTicks = computed(() => {
    this.w();
    const [lo, hi] = this.yDomain();
    const step = hi - lo > 1.2 ? 0.2 : 0.1;
    const out: { v: number; y: number }[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push({ v, y: this.y(v) });
    return out;
  });

  protected readonly xTicks = computed(() => {
    this.w();
    const out: { year: number; x: number; mid: number }[] = [];
    for (let y = new Date(this.t0()).getUTCFullYear(); y < new Date(this.t1()).getUTCFullYear(); y++) out.push({ year: y, x: this.x(Date.UTC(y, 0, 1)), mid: this.x(Date.UTC(y, 6, 1)) });
    return out;
  });

  protected readonly aria = computed(() => `Lake area history: ${this.plotted().length} measurements with an area, ${this.bands().length} gaps of ${GAP_MIN_DAYS} days or more.`);

  protected unusedWhy(p: SeriesPoint): string {
    if (p.reason === 'partial_ice_cover') return 'Part of the lake is ice: not open-water extent.';
    if (p.degraded) return 'Degraded: haze, thin cloud, floating ice or sediment raised SWIR over the water.';
    if (p.nearResolutionLimit) return 'Near the resolution limit.';
    return 'Excluded from the growth rules.';
  }

  protected hover(ev: PointerEvent): void {
    const rect = (ev.currentTarget as SVGElement).getBoundingClientRect();
    const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
    let best: Plotted | undefined;
    let bestD = 12;
    for (const q of this.plotted()) {
      const d = Math.hypot(q.x - mx, q.y - my);
      if (d < bestD) { bestD = d; best = q; }
    }
    const place = (x: number, y: number) => ({ left: Math.min(x + 14, this.w() - 300), top: Math.max(0, y - 10) });
    if (best) { this.tip.set({ ...place(best.x, best.y), point: best }); return; }
    const band = my > M.t && my < H - M.b ? this.bands().find((b) => mx >= b.x0 && mx <= b.x1) : undefined;
    this.tip.set(band ? { ...place(mx, my), band } : null);
  }

  // Clicking a point shows its scene on the map.
  protected clickPoint(): void {
    const p = this.tip()?.point;
    if (p) this.pick.emit(p.p.id);
  }
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
