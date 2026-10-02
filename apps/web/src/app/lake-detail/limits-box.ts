import { Component, computed, input } from '@angular/core';
import type { SeriesPoint, TimeSeriesResponse } from '../core/api.service';
import type { GloLake } from '../core/reference';
import { Icon } from '../shared/icon';

/** What this lake's record cannot tell you, from its own data plus the method's fixed limits. */
@Component({
  selector: 'app-limits-box',
  imports: [Icon],
  template: `
    <div class="head"><sx-icon name="info" [size]="16" /><h2>What this record cannot tell you</h2></div>
    <ul>
      @for (l of lines(); track $index) { <li>{{ l }}</li> }
    </ul>
  `,
  styles: `
    :host { display: grid; gap: var(--space-3); }
    .head { display: flex; align-items: center; gap: var(--space-2); color: var(--slate); }
    .head h2 { color: var(--ink); }
    ul { margin: 0; padding-left: 1.1em; display: grid; gap: var(--space-2); font-size: var(--text-sm); color: var(--ink); }
  `,
})
export class LimitsBox {
  readonly points = input<SeriesPoint[]>([]);
  readonly gaps = input<TimeSeriesResponse['gaps'] | null>(null);
  readonly glo = input<GloLake | null>(null);
  readonly hasFlag = input(false);

  protected readonly lines = computed(() => {
    const pts = [...this.points()].sort((a, b) => a.date.localeCompare(b.date));
    const withArea = pts.filter((p) => p.areaM2 != null);
    const out: string[] = [
      'It measures surface area only. It says nothing about depth, volume, the strength of the moraine dam, or what could trigger an outburst.',
      'It cannot say when anything might happen: outburst triggers act over hours, satellites pass every few days.',
      'It cannot see rock or ice avalanches, landslide dams or slope failures above the lake.',
    ];
    if (pts.length) {
      const first = pts[0]!.date.slice(0, 10);
      const early = withArea.filter((p) => p.date < '2019-01-01').length;
      out.push(`The Sentinel-2 record starts ${first}. Before 2019 there are only ${early} measurements with an area, so early years are thin.`);
    }
    if (pts.some((p) => p.status === 'not_attempted')) {
      out.push('December to April is not measured (outside May–November), so winter change is not tracked here.');
    }
    const lower = withArea.filter((p) => p.areaBound === 'lower_bound').length;
    if (withArea.length) {
      out.push(`${Math.round((lower / withArea.length) * 100)}% of the measured areas are lower bounds: part of the shoreline was hidden by snow, ice, cloud or shadow, so the true area was at least that.`);
      const sig = withArea.map((p) => (p.sigmaM2 ?? 0) / 1e6).sort((a, b) => a - b);
      const med = sig[Math.floor(sig.length / 2)]!;
      out.push(`Each area carries about ± ${med.toFixed(3)} km² (10 m pixels, edge set by 20 m SWIR). A change smaller than that between two scenes is not detectable.`);
    }
    const g = this.gaps();
    if (g && g.longestGap.days > 0) out.push(`The longest stretch with no clear observation was ${g.longestGap.days} days (${g.longestGap.from} to ${g.longestGap.to}). Nothing is interpolated across gaps.`);
    const glo = this.glo();
    if (glo?.years.length) out.push(`The GLO reference covers ${glo.years[0]!.year}–${glo.years.at(-1)!.year} only, from yearly composites with a different method; small offsets from single-scene areas are expected.`);
    out.push(
      this.hasFlag()
        ? 'A growth flag says where to look. Lake growth says nothing about whether or when a lake might drain.'
        : 'No flag means only that the rules found no qualifying change in the clear scenes. It is not a statement about the lake\'s safety.',
    );
    return out;
  });
}
