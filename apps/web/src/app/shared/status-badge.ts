import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { BADGES, type BadgeKind } from './badges';
import { Icon } from './icon';

/** A status as icon + text, tinted with its token. Colour never carries the meaning alone. */
@Component({
  selector: 'sx-status-badge',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-tone]': 'spec().tone', '[attr.title]': 'title()' },
  template: `<sx-icon [name]="spec().icon" [size]="spec().icon === 'circle' ? 10 : 14" [filled]="!!spec().filled" /><span>{{ text() ?? spec().label }}</span>`,
  styles: `
    :host {
      --tone: var(--slate);
      display: inline-flex; align-items: center; gap: 6px;
      padding: 2px 8px 2px 7px; border-radius: 999px;
      font: 500 var(--text-xs) / 1.5 var(--font-text); white-space: nowrap;
      color: color-mix(in srgb, var(--tone) 82%, var(--ink));
      background: color-mix(in srgb, var(--tone) 10%, var(--surface));
      border: 1px solid color-mix(in srgb, var(--tone) 35%, var(--surface));
    }
    :host sx-icon { color: var(--tone); }
    :host([data-tone='water']) { --tone: var(--water); }
    :host([data-tone='gap']) { --tone: var(--gap); }
    :host([data-tone='slate']) { --tone: var(--slate); }
    :host([data-tone='review']) { --tone: var(--review); }
    :host([data-tone='confirmed']) { --tone: var(--confirmed); }
  `,
})
export class StatusBadge {
  readonly kind = input.required<BadgeKind>();
  /** Optional override of the label (e.g. a more specific reason); the icon and tone stay. */
  readonly text = input<string | null>(null);
  readonly title = input<string | null>(null);
  protected readonly spec = computed(() => BADGES[this.kind()]);
}
