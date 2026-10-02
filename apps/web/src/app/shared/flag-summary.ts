import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import type { Flag } from '../core/flags';
import { FLAG_LABEL, humanizeRuleText, windowLabel } from '../core/format';
import { StatusBadge } from './status-badge';

/**
 * A flag for review: key facts first (rate, 95% interval, years used), the window and
 * exclusions on a second line, and the rule itself behind "How this rule works".
 */
@Component({
  selector: 'sx-flag-summary',
  imports: [StatusBadge, DatePipe, DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="head">
      <sx-status-badge kind="flagged_for_review" />
      <strong>{{ label() }}</strong>
      <span class="period"><time>{{ flag().periodStart | date: 'yyyy-MM-dd' : 'UTC' }}</time> – <time>{{ flag().periodEnd | date: 'yyyy-MM-dd' : 'UTC' }}</time></span>
    </div>
    @if (sustained(); as s) {
      <p class="facts">
        <span class="fact"><span class="num">{{ s.slope >= 0 ? '+' : '' }}{{ s.slope | number: '1.3-3' }} km²/yr</span></span>
        <span class="fact">95% interval <span class="num">{{ s.ci[0] | number: '1.3-3' }} to {{ s.ci[1] | number: '1.3-3' }}</span></span>
        @if (s.rel !== null) { <span class="fact"><span class="num">{{ s.rel * 100 | number: '1.1-1' }}%</span> per year</span> }
        <span class="fact">years used <span class="num">{{ s.used.join(', ') }}</span></span>
      </p>
      <p class="context">
        {{ s.window }} median lake area, {{ s.span }}.
        @for (x of s.excluded; track x.year) { {{ x.year }} left out ({{ x.why }}). }
        @if (s.firstFired) { The rule would first have fired as of {{ s.firstFired }}. }
      </p>
      <details>
        <summary>How this rule works</summary>
        <p>{{ s.rule }}</p>
        <p class="meta">Rule set <code>{{ flag().ruleSet }}</code> · method <code>{{ flag().method.name }} {{ flag().method.version }}</code> · all thresholds provisional</p>
      </details>
    } @else {
      <p class="context">{{ reason() }}</p>
      <p class="meta">Rule set <code>{{ flag().ruleSet }}</code> · method <code>{{ flag().method.name }} {{ flag().method.version }}</code></p>
    }
  `,
  styles: `
    :host { display: grid; gap: 6px; padding: var(--space-3); border: 1px solid color-mix(in srgb, var(--review) 30%, var(--surface)); border-radius: var(--radius); background: color-mix(in srgb, var(--review) 4%, var(--surface)); }
    .head { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
    .period { font-size: var(--text-xs); color: var(--slate); }
    .facts { font-size: var(--text-sm); color: var(--ink); display: flex; flex-wrap: wrap; gap: 2px 0; }
    .fact { white-space: nowrap; }
    .fact:not(:last-child)::after { content: '·'; color: var(--gap); margin: 0 8px; }
    .facts .num { font-weight: 500; }
    .context { font-size: var(--text-sm); color: var(--slate); }
    details { font-size: var(--text-sm); color: var(--slate); }
    details p { margin-top: 6px; max-width: 72ch; }
    .meta { font-size: var(--text-xs); color: var(--slate); }
  `,
})
export class FlagSummary {
  readonly flag = input.required<Flag>();
  protected readonly label = computed(() => FLAG_LABEL[this.flag().type] ?? humanizeRuleText(this.flag().type));
  protected readonly reason = computed(() => humanizeRuleText(this.flag().reasons[0] ?? ''));

  protected readonly sustained = computed(() => {
    const f = this.flag();
    const e = f.evidence;
    if (f.type !== 'sustained_growth' || e.slopeKm2PerYear == null || !e.ci95 || !e.years?.length) return null;
    const t = f.thresholds as Record<string, number>;
    const years = e.years;
    const window = windowLabel(e.window, e.months);
    return {
      slope: e.slopeKm2PerYear,
      ci: e.ci95,
      rel: e.relativeRatePerYear ?? null,
      used: years.filter((y) => y.qualifies).map((y) => y.year),
      excluded: years.filter((y) => !y.qualifies).map((y) => ({ year: y.year, why: y.excludedBecause === 'mostly_lower_bounds' ? `only ${y.nExact} of ${y.n} scenes exact; the rest are lower bounds` : `only ${y.n} usable scenes` })),
      window,
      span: `${years[0]!.year}–${years.at(-1)!.year}`,
      firstFired: e.firstYearRuleFired ?? null,
      rule:
        `Each year's ${window} median area is one point. A year counts only with at least ${t['minScenesPerSeasonYear']} usable scenes, at least ${Math.round((t['minExactShare'] ?? 0) * 100)}% of them exact (not lower bounds). ` +
        `Over a ${t['sustainedYears']}-year window, at least ${t['sustainedMinYearsWithData']} such years are needed. The slope is the Theil–Sen median of pairwise slopes; its 95% interval comes from resampling whole years (${t['bootstrapResamples']} resamples, fixed seed). ` +
        `A flag needs a slope of at least ${Math.round((t['sustainedMinRelRatePerYear'] ?? 0) * 100)}% of the lake's area per year and at least ${t['sustainedMinAbsRateKm2']} km² per year, with the interval above zero. ` +
        `Growth is a signal for review. It says nothing about whether or when a lake might drain.`,
    };
  });
}
