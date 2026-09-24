import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Icon, type IconName } from './icon';
import { Skeleton } from './states';

/**
 * One figure with its label, unit and provenance. A missing value shows "—", never an
 * invented number. Provenance (a SourceLine or a note) is projected below the value.
 */
@Component({
  selector: 'sx-metric-card',
  imports: [Icon, Skeleton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="label">@if (icon()) { <sx-icon [name]="icon()!" [size]="14" /> }{{ label() }}</div>
    @if (loading()) {
      <sx-skeleton [widths]="['45%']" [height]="26" />
    } @else {
      <div class="value"><span class="num">{{ value() ?? '—' }}</span>@if (unit() && value() != null) { <span class="unit">{{ unit() }}</span> }</div>
    }
    <div class="foot"><ng-content /></div>
  `,
  styles: `
    :host { display: grid; gap: var(--space-2); align-content: start; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: var(--space-4); box-shadow: var(--shadow); min-width: 0; }
    .label { display: flex; align-items: center; gap: 6px; font-size: var(--text-xs); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--slate); }
    .value { display: flex; align-items: baseline; gap: 6px; }
    .value .num { font-size: var(--text-xl); font-weight: 500; color: var(--ink); }
    .unit { font-size: var(--text-sm); color: var(--slate); }
    .foot { font-size: var(--text-xs); color: var(--slate); line-height: 1.5; min-width: 0; }
    .foot:empty { display: none; }
  `,
})
export class MetricCard {
  readonly label = input.required<string>();
  readonly value = input<string | number | null>(null);
  readonly unit = input<string | null>(null);
  readonly icon = input<IconName | null>(null);
  readonly loading = input(false);
}
