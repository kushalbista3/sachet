import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Icon } from '../shared/icon';

export interface AxisMark {
  /** UTC date, YYYY-MM-DD. */
  date: string;
  title: string;
}

const DAY = 86_400_000;
const utc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

/**
 * The Purepu time axis: proportional time, so years with no image stay visibly empty. Two
 * series that are never joined: images of the look-ahead test (before the line) and images of
 * the full record (after it). The vertical line stands at the END of the look-ahead's last day,
 * so every image that test used lies before it.
 */
@Component({
  selector: 'app-timeline-axis',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul class="legend">
      <li><i class="m la"></i>Look-ahead test: images shown</li>
      <li><i class="m full"></i>Full record: images shown</li>
      <li><i class="m none"></i>Image with no measurement</li>
      <li><sx-icon name="flag" [size]="12" class="flag-i" />Flagged for review</li>
      <li><i class="m ev"></i>Lake drained (published)</li>
    </ul>
    <div class="axis" role="img" [attr.aria-label]="summary()">
      <div class="plot">
        @for (y of years(); track y.year) { <i class="ytick" [style.left.%]="y.at"></i> }
        <i class="base"></i>
        @for (m of at(lookAhead()); track m.date) { <b class="m la" [style.left.%]="m.at" [title]="m.title"></b> }
        @for (m of at(full()); track m.date) { <b class="m full" [style.left.%]="m.at" [title]="m.title"></b> }
        @for (m of at(noMeasurement()); track m.date) { <b class="m none" [style.left.%]="m.at" [title]="m.title"></b> }
        <span class="up flag" [style.left.%]="pct(flagDate())" [title]="flagTitle()"><sx-icon name="flag" [size]="14" /></span>
        <span class="up" [style.left.%]="pct(eventDate())" [title]="eventTitle()"><b class="m ev"></b></span>
      </div>
      <div class="years">@for (y of years(); track y.year) { <span [style.left.%]="y.at">{{ y.year }}</span> }</div>
      <i class="cut" [style.left.%]="cutAt()"></i>
      <p class="cut-label" [style.width.%]="cutAt()"><span class="num">{{ cutDay() }}</span> {{ cutLabel() }}</p>
    </div>
  `,
  styles: `
    :host { display: grid; gap: var(--space-3); min-width: 0; }
    .legend { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 4px var(--space-4); font-size: var(--text-xs); color: var(--slate); }
    .legend li { display: inline-flex; align-items: center; gap: 6px; }
    .legend .m { position: static; transform: none; }
    .flag-i, .flag { color: var(--review); }
    .axis { position: relative; padding-bottom: 2px; }
    .plot { position: relative; height: 48px; }
    .base { position: absolute; left: 0; right: 0; top: 34px; border-top: 2px solid var(--line); }
    .ytick { position: absolute; top: 28px; height: 14px; border-left: 1px solid var(--line); }
    .m { position: absolute; top: 35px; transform: translate(-50%, -50%); display: block; width: 10px; height: 10px; box-sizing: border-box; }
    .m.la { border-radius: 50%; background: var(--water); border: 1.5px solid #fff; }
    .m.full { width: 9px; height: 9px; background: var(--water); border: 1.5px solid #fff; border-radius: 1px; }
    .m.none { border-radius: 50%; background: var(--surface); border: 2px solid var(--gap); }
    .m.ev { width: 9px; height: 9px; background: var(--ink); transform: translate(-50%, -50%) rotate(45deg); }
    .legend .m.ev { transform: rotate(45deg); }
    .up { position: absolute; top: 0; height: 34px; width: 0; border-left: 1px solid color-mix(in srgb, var(--slate) 55%, transparent); }
    .up sx-icon { position: absolute; top: 0; left: 2px; }
    .up .m.ev { top: 6px; left: 0; }
    .years { position: relative; height: 18px; font: 400 var(--text-xs) / 18px var(--font-mono); color: var(--slate); }
    /* each label starts at its year's tick, so the line at 1 June 2023 never crosses "2023" */
    .years span { position: absolute; padding-left: 3px; }
    /* The line runs through the plot, skips the row of year labels (so it never strikes "2023" out) and continues as the label's right edge. */
    .cut { position: absolute; top: 0; height: 48px; margin-left: -2px; border-left: 2px solid var(--ink); }
    .cut-label { box-sizing: border-box; padding: 2px 8px 2px 0; border-right: 2px solid var(--ink); text-align: right; font-size: var(--text-sm); font-weight: 500; text-wrap: balance; }
    .cut-label .num { display: block; font-weight: 400; font-size: var(--text-xs); color: var(--slate); }
  `,
})
export class TimelineAxis {
  readonly lookAhead = input.required<AxisMark[]>();
  readonly full = input.required<AxisMark[]>();
  readonly noMeasurement = input<AxisMark[]>([]);
  readonly firstYear = input.required<number>();
  readonly lastYear = input.required<number>();
  readonly flagDate = input.required<string>();
  readonly flagTitle = input('');
  readonly eventDate = input.required<string>();
  readonly eventTitle = input('');
  /** The last day the look-ahead test could use; the line is drawn at the end of that day. */
  readonly cutLastDay = input.required<string>();
  readonly cutDay = input.required<string>();
  readonly cutLabel = input.required<string>();

  private readonly start = computed(() => Date.UTC(this.firstYear(), 0, 1));
  private readonly span = computed(() => Date.UTC(this.lastYear() + 1, 0, 1) - this.start());
  protected pct(iso: string): number {
    return ((utc(iso) - this.start()) / this.span()) * 100;
  }
  protected at(marks: AxisMark[]) {
    return marks.map((m) => ({ ...m, at: this.pct(m.date) }));
  }
  protected readonly cutAt = computed(() => ((utc(this.cutLastDay()) + DAY - this.start()) / this.span()) * 100);
  protected readonly years = computed(() => {
    const out: { year: number; at: number }[] = [];
    for (let y = this.firstYear(); y <= this.lastYear(); y++) out.push({ year: y, at: this.pct(`${y}-01-01`) });
    return out;
  });
  protected readonly summary = computed(() =>
    `Time axis, ${this.firstYear()} to ${this.lastYear()}. Look-ahead test images: ${this.lookAhead().map((m) => m.title).join('; ')}. ${this.flagTitle()}. ` +
    `${this.cutDay()}: ${this.cutLabel()} Full record images: ${this.full().map((m) => m.title).join('; ')}. ${this.eventTitle()}. ` +
    (this.noMeasurement().length ? `Image with no measurement: ${this.noMeasurement().map((m) => m.title).join('; ')}.` : ''));
}
