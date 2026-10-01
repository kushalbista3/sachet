import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';

export interface CompareImage {
  src: string;
  alt: string;
  /** Short label drawn on the image, e.g. a date. */
  label: string;
}

/**
 * Two images of the same frame, one over the other, with a divider the reader moves: the earlier
 * image shows left of it, the later one right. The divider is a range input, so it works with a
 * mouse, a finger and the arrow keys.
 */
@Component({
  selector: 'sx-compare-slider',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="frame" [style.aspect-ratio]="width() + ' / ' + height()">
      <img [src]="after().src" [alt]="after().alt" [attr.width]="width()" [attr.height]="height()" />
      <img class="top" [src]="before().src" [alt]="before().alt" [attr.width]="width()" [attr.height]="height()" [style.clip-path]="'inset(0 ' + (100 - pos()) + '% 0 0)'" />
      <span class="tag left">{{ before().label }}</span>
      <span class="tag right">{{ after().label }}</span>
      <span class="divider" [style.left.%]="pos()"><span class="grip" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 7-5 5 5 5"/><path d="m15 7 5 5-5 5"/></svg>
      </span></span>
      <input type="range" min="0" max="100" step="1" [value]="pos()" (input)="pos.set(+$any($event.target).value)"
        [attr.aria-label]="'Move the divider. Left of it: ' + before().label + '. Right of it: ' + after().label + '.'" />
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .frame { position: relative; width: 100%; overflow: hidden; border-radius: var(--radius-sm); border: 1px solid var(--line); background: var(--ink); }
    img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; user-select: none; }
    .tag { position: absolute; top: var(--space-2); padding: 2px 8px; border-radius: var(--radius-sm); background: color-mix(in srgb, var(--ink) 78%, transparent); color: #fff; font: 500 var(--text-xs) / 1.5 var(--font-mono); pointer-events: none; }
    .tag.left { left: var(--space-2); }
    .tag.right { right: var(--space-2); }
    .divider { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: #fff; box-shadow: 0 0 0 1px color-mix(in srgb, var(--ink) 45%, transparent); pointer-events: none; }
    .grip { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: #fff; color: var(--ink); box-shadow: 0 1px 4px color-mix(in srgb, var(--ink) 40%, transparent); }
    input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; padding: 0; border: 0; opacity: 0; cursor: ew-resize; touch-action: pan-y; }
    .frame:has(input:focus-visible) { outline: 2px solid var(--water); outline-offset: 2px; }
  `,
})
export class CompareSlider {
  readonly before = input.required<CompareImage>();
  readonly after = input.required<CompareImage>();
  /** Pixel size of both images (they share one frame). */
  readonly width = input.required<number>();
  readonly height = input.required<number>();
  /** Divider position, percent from the left. */
  protected readonly pos = signal(50);
}
