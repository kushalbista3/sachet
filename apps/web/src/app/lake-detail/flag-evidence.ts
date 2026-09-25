import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import type { LakeGeometry, SceneImagery } from '@sachet/shared';
import { catchError, forkJoin, of } from 'rxjs';
import { ApiService, type SeriesPoint } from '../core/api.service';
import type { Flag } from '../core/flags';
import { FLAG_LABEL } from '../core/format';
import { SourceLine } from '../shared/source-line';
import { EvidenceMap, type EvidenceOutline } from './evidence-map';

interface Scene {
  point: SeriesPoint;
  outline: LakeGeometry | null;
  imagery: SceneImagery | null;
  error: string | null;
}

/**
 * Before/after evidence for one flag: the earliest and latest usable scene inside the flag's
 * period (exact areas preferred), each with its measured outline, next to the ICIMOD reference outline.
 */
@Component({
  selector: 'app-flag-evidence',
  imports: [DatePipe, DecimalPipe, EvidenceMap, SourceLine],
  host: { '[attr.aria-busy]': 'loading() ? "true" : null' },
  template: `
    <div class="head">
      <h3>{{ label() }}: <time>{{ flag().periodStart | date: 'yyyy-MM-dd' : 'UTC' }}</time> to <time>{{ flag().periodEnd | date: 'yyyy-MM-dd' : 'UTC' }}</time></h3>
      @if (pair(); as p) {
        <p class="small text-slate">
          Measured area <span class="num">{{ km2(p.first.point) }}</span> → <span class="num">{{ km2(p.last.point) }}</span> km²
          ({{ delta() >= 0 ? '+' : '' }}<span class="num">{{ delta() | number: '1.3-3' }}</span> km² between these two scenes).
          Two single scenes, shown as evidence; the flag itself uses yearly medians.
        </p>
      }
    </div>
    @if (!candidates().length) {
      <p class="small text-slate">No usable scene inside this flag's period.</p>
    } @else {
      <div class="panels">
        <figure>
          <app-evidence-map [terrain]="true" [outlines]="refOnly()" [frame]="frame()" />
          <figcaption>
            <b>Reference outline</b>
            <span class="small">{{ referenceLabel() }}</span>
          </figcaption>
        </figure>
        @for (s of scenes(); track s.point.id; let i = $index) {
          <figure>
            <app-evidence-map [imagery]="s.imagery?.trueColor ?? null" [imageryAttribution]="'Copernicus Sentinel-2 L2A, scene ' + s.point.sceneId" [outlines]="outlinesFor(s)" [frame]="frame()" />
            <figcaption>
              <b>{{ i === 0 ? 'Earliest' : 'Latest' }} usable scene · <time>{{ s.point.date | date: 'd MMM yyyy' : 'UTC' }}</time></b>
              <span class="small"><span class="num">{{ km2(s.point) }} ± {{ (s.point.sigmaM2 ?? 0) / 1e6 | number: '1.3-3' }}</span> km² · {{ s.point.areaBound === 'lower_bound' ? 'lower bound' : 'exact' }}</span>
              <sx-source-line sensor="S2" [sceneId]="s.point.sceneId" [date]="s.point.date" [method]="method()" />
              @if (s.error) { <span class="small text-error">{{ s.error }}</span> }
            </figcaption>
          </figure>
        }
      </div>
      <p class="key small text-slate">
        <span><i class="sw ref"></i>ICIMOD (2020) reference outline</span>
        <span><i class="sw water"></i>Measured water outline on that date</span>
        <span>Imagery: the scene itself (true colour); the reference panel uses a terrain basemap.</span>
      </p>
    }
  `,
  styles: `
    :host { display: grid; gap: var(--space-3); }
    .head { display: grid; gap: 4px; }
    .panels { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); }
    figure { margin: 0; display: grid; gap: 6px; min-width: 0; align-content: start; }
    figcaption { display: grid; gap: 2px; font-size: var(--text-sm); }
    .key { display: flex; flex-wrap: wrap; gap: 4px 16px; }
    .key span { display: inline-flex; align-items: center; gap: 6px; }
    .sw { display: inline-block; width: 16px; height: 0; border-top: 2px solid; }
    .sw.ref { border-color: var(--reference); border-top-style: dashed; }
    .sw.water { border-color: var(--water); }
  `,
})
export class FlagEvidence {
  private readonly api = inject(ApiService);
  readonly flag = input.required<Flag>();
  readonly points = input.required<SeriesPoint[]>();
  readonly reference = input.required<LakeGeometry>();
  readonly referenceLabel = input<string>('ICIMOD (2020) inventory');

  protected readonly label = computed(() => FLAG_LABEL[this.flag().type] ?? this.flag().type);
  protected readonly method = computed(() => this.flag().method);

  /** Usable scenes in the period: growth-eligible with an area; exact ones preferred. */
  protected readonly candidates = computed(() => {
    const f = this.flag();
    const inPeriod = this.points().filter((p) => p.growthEligible && p.areaM2 != null && p.date >= f.periodStart && p.date <= f.periodEnd).sort((a, b) => a.date.localeCompare(b.date));
    const exact = inPeriod.filter((p) => p.areaBound !== 'lower_bound' && p.status === 'ok');
    return exact.length >= 2 ? exact : inPeriod;
  });

  protected readonly scenes = signal<Scene[]>([]);
  protected readonly pair = computed(() => (this.scenes().length === 2 ? { first: this.scenes()[0]!, last: this.scenes()[1]! } : null));
  protected readonly delta = computed(() => {
    const p = this.pair();
    return p ? (p.last.point.areaM2! - p.first.point.areaM2!) / 1e6 : 0;
  });

  /** True until every scene has its outline and imagery (or an error). */
  protected readonly loading = computed(() => this.scenes().some((s) => !s.error && (!s.imagery || !s.outline)));
  protected readonly frame = computed<LakeGeometry[]>(() => [this.reference(), ...this.scenes().map((s) => s.outline).filter((g): g is LakeGeometry => !!g)]);
  protected readonly refOnly = computed<EvidenceOutline[]>(() => [{ geometry: this.reference(), token: '--reference', weight: 2.5 }]);

  constructor() {
    effect(() => {
      const c = this.candidates();
      if (!c.length) return;
      const chosen = c.length === 1 ? [c[0]!] : [c[0]!, c.at(-1)!];
      untracked(() => {
        this.scenes.set(chosen.map((point) => ({ point, outline: null, imagery: null, error: null })));
        chosen.forEach((point, i) => {
          forkJoin({
            geom: this.api.geometry(point.id).pipe(catchError(() => of(null))),
            img: this.api.imagery(point.id).pipe(catchError(() => of(null))),
          }).subscribe(({ geom, img }) => {
            this.scenes.update((list) => list.map((s, j) => (j === i ? { ...s, outline: geom?.waterGeometry ?? null, imagery: img, error: !geom ? 'Outline unavailable' : !img ? 'Scene imagery unavailable' : null } : s)));
          });
        });
      });
    });
  }

  protected outlinesFor(s: Scene): EvidenceOutline[] {
    const out: EvidenceOutline[] = [{ geometry: this.reference(), token: '--reference', dashed: true, weight: 1.5 }];
    if (s.outline) out.push({ geometry: s.outline, token: '--water', weight: 2 });
    return out;
  }

  protected km2(p: SeriesPoint): string {
    return p.areaM2 == null ? '—' : (p.areaM2 / 1e6).toFixed(3);
  }
}
