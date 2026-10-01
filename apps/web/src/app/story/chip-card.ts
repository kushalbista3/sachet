import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { StoryChip } from '@sachet/shared';
import { SourceLine } from '../shared/source-line';
import { StatusBadge } from '../shared/status-badge';
import { StoryData, chipArea, longDate } from './story-data';

/**
 * One saved Sentinel-2 image chip with what it shows: the date, the area with its ±, an
 * approximate football-pitch equivalent, status badges, a projected note and the scene it came
 * from. An image with no measurement says so instead of showing a number.
 */
@Component({
  selector: 'sx-chip-card',
  imports: [SourceLine, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <figure>
      <img [src]="src()" [alt]="alt()" [attr.width]="chip().widthPx" [attr.height]="chip().heightPx" loading="lazy" decoding="async" />
      <figcaption>
        <time [attr.datetime]="chip().date">{{ date() }}</time>
        @if (area(); as a) {
          <p class="area num">{{ lower() ? 'at least ' : '' }}{{ a.km2 }} ± {{ a.sigma }} km²</p>
          <p class="pitch">{{ lower() ? 'at least about' : 'about' }} <span class="num">{{ a.pitches }}</span> football pitches</p>
        } @else {
          <p class="area none">No Sachet measurement</p>
        }
        @if (flagged() || near()) {
          <div class="tags">
            @if (flagged()) { <sx-status-badge kind="flagged_for_review" /> }
            @if (near()) { <sx-status-badge kind="near_resolution_limit" title="The water is small next to the satellite's 10 m pixels, so the ± is large." /> }
          </div>
        }
        <div class="note"><ng-content /></div>
        <sx-source-line sensor="S2" [sceneId]="chip().sceneIds.join(', ')" [date]="chip().date" [method]="method()" />
      </figcaption>
    </figure>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    figure { margin: 0; display: grid; gap: var(--space-2); }
    img { display: block; width: 100%; height: auto; border-radius: var(--radius-sm); border: 1px solid var(--line); background: var(--ink); }
    figcaption { display: grid; gap: 4px; min-width: 0; }
    time { font-size: var(--text-sm); font-weight: 500; }
    .area { font-size: var(--text-md); font-weight: 500; }
    .area.none { font-family: var(--font-text); color: var(--slate); }
    .pitch { font-size: var(--text-sm); color: var(--slate); }
    .tags { display: flex; flex-wrap: wrap; gap: 4px; }
    .note { font-size: var(--text-sm); }
    .note:empty { display: none; }
  `,
})
export class ChipCard {
  private readonly story = inject(StoryData);
  readonly chip = input.required<StoryChip>();
  readonly alt = input.required<string>();
  /** Decimals of km² (3 for small water bodies, 2 where the ± is about 0.1 km²). */
  readonly digits = input(3);
  /** Print the area as "at least" although the scan's own observation is exact (see the note). */
  readonly atLeast = input(false);
  readonly flagged = input(false);

  protected readonly src = computed(() => this.story.src(this.chip()));
  protected readonly date = computed(() => longDate(this.chip().date));
  protected readonly area = computed(() => chipArea(this.chip(), this.digits()));
  protected readonly lower = computed(() => {
    const c = this.chip();
    return this.atLeast() || (c.kind !== 'image-only' && c.bound === 'lower_bound');
  });
  protected readonly near = computed(() => {
    const c = this.chip();
    return c.kind !== 'image-only' && c.nearResolutionLimit;
  });
  protected readonly method = computed(() => {
    const c = this.chip();
    if (c.kind === 'image-only') return null;
    const [name, version] = c.method.split('@');
    return name && version ? { name, version } : null;
  });
}
