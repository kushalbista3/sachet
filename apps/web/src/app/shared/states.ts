import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Icon, type IconName } from './icon';

/** Nothing to show yet, and why. Body text is projected. */
@Component({
  selector: 'sx-empty-state',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<sx-icon [name]="icon()" [size]="22" /><div class="t"><p class="title">{{ title() }}</p><div class="body"><ng-content /></div></div>`,
  styles: `
    :host { display: flex; gap: var(--space-3); align-items: flex-start; padding: var(--space-4); border: 1px dashed var(--line); border-radius: var(--radius); background: color-mix(in srgb, var(--paper) 60%, var(--surface)); }
    sx-icon { color: var(--gap); margin-top: 1px; }
    .t { display: grid; gap: var(--space-1); min-width: 0; }
    .title { font-weight: 600; }
    .body { color: var(--slate); font-size: var(--text-sm); max-width: 72ch; display: grid; gap: var(--space-2); }
  `,
})
export class EmptyState {
  readonly title = input.required<string>();
  readonly icon = input<IconName>('info');
}

/** A system error (API, network). Uses the error colour, which is never used for hazard. */
@Component({
  selector: 'sx-error-state',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'alert' },
  template: `<sx-icon name="octagon-alert" [size]="20" />
    <div class="t">
      <p class="title">{{ title() }}</p>
      <p class="msg">{{ message() }}</p>
    </div>
    @if (retryable()) { <button type="button" (click)="retry.emit()"><sx-icon name="refresh-cw" [size]="14" />Retry</button> }`,
  styles: `
    :host { display: flex; gap: var(--space-3); align-items: flex-start; padding: var(--space-3) var(--space-4); border: 1px solid color-mix(in srgb, var(--error) 35%, var(--surface)); border-radius: var(--radius); background: color-mix(in srgb, var(--error) 5%, var(--surface)); }
    sx-icon { color: var(--error); }
    .t { display: grid; gap: 2px; flex: 1; min-width: 0; }
    .title { font-weight: 600; color: var(--error); }
    .msg { color: var(--slate); font-size: var(--text-sm); overflow-wrap: anywhere; }
  `,
})
export class ErrorState {
  readonly title = input('Could not load this');
  readonly message = input.required<string>();
  readonly retryable = input(false);
  readonly retry = output<void>();
}

/** Loading placeholder shapes (no content, no numbers). */
@Component({
  selector: 'sx-skeleton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-busy': 'true', 'aria-label': 'Loading' },
  template: `@for (w of widths(); track $index) { <span class="bar" [style.width]="w" [style.height.px]="height()"></span> }`,
  styles: `
    :host { display: grid; gap: var(--space-2); }
    .bar { display: block; border-radius: var(--radius-sm); background: linear-gradient(90deg, color-mix(in srgb, var(--line) 70%, var(--surface)) 0%, color-mix(in srgb, var(--line) 30%, var(--surface)) 50%, color-mix(in srgb, var(--line) 70%, var(--surface)) 100%); background-size: 200% 100%; animation: shimmer 1.4s linear infinite; }
    @keyframes shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }
    @media (prefers-reduced-motion: reduce) { .bar { animation: none; } }
  `,
})
export class Skeleton {
  /** One bar per entry, e.g. ['60%', '90%', '40%']. */
  readonly widths = input<string[]>(['70%', '95%', '55%']);
  readonly height = input(12);
}
