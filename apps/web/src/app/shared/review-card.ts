import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { ReasonMark, ReviewCard as Card, Tier } from '@sachet/shared';
import { areaKm2, shortDate } from '../core/format';
import { RECENT_CLEAR_DAYS } from '../overview/lake-states';
import { Icon, type IconName } from './icon';
import { SourceLine } from './source-line';
import { StatusBadge } from './status-badge';

const MARK: Record<ReasonMark, { icon: IconName; text: string }> = {
  met: { icon: 'check', text: 'met' },
  not_met: { icon: 'x', text: 'not met' },
  yes: { icon: 'check', text: 'yes' },
  no: { icon: 'minus', text: 'no' },
  not_assessed: { icon: 'circle-slash', text: 'not assessed' },
  shown: { icon: 'info', text: 'shown' },
};
const STEPS: Record<Tier, number> = { High: 3, Medium: 2, Low: 1 };

/**
 * A review card as the API computed it: measurement confidence and review priority, each
 * High / Medium / Low with its reasons, and the last clear observation with the gap since. Tiers
 * are words with a three-step marker, never a percentage. Amber marks only High review
 * priority; nothing here is red. The component draws the card and decides nothing.
 */
@Component({
  selector: 'sx-review-card',
  imports: [Icon, SourceLine, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (t of tiers(); track t.key) {
      <section class="tier" [attr.aria-label]="t.title + ': ' + t.result.tier">
        <div class="head">
          <span class="eyebrow">{{ t.title }}</span>
          <span class="mark-tier" [class.amber]="t.key === 'priority' && t.result.tier === 'High'">
            <span class="steps" aria-hidden="true">@for (s of [1, 2, 3]; track s) { <i [class.on]="s <= STEPS[t.result.tier]"></i> }</span>{{ t.result.tier }}
          </span>
          <span class="summary">{{ sentence(t.result.summary) }}</span>
        </div>
        <ul class="reasons">
          @for (r of t.result.reasons; track r.key) {
            <li>
              <span class="mark" [attr.data-mark]="r.mark"><sx-icon [name]="MARK[r.mark].icon" [size]="13" />{{ MARK[r.mark].text }}</span>
              <span class="label">{{ r.label }}</span>
              <span class="text">{{ r.text }}</span>
            </li>
          }
        </ul>
        @if (t.key === 'priority') { <p class="scope">Review priority orders a reviewer's attention. It says nothing about whether or when a lake might drain.</p> }
      </section>
    }
    <section class="last" aria-label="Last clear observation">
      <span class="eyebrow">Last clear observation</span>
      @if (card().lastClear; as lc) {
        @if (lc.date) {
          <p class="obs">
            <time [attr.datetime]="lc.date">{{ shortDate(lc.date) }}</time>
            @if (lc.areaM2 != null) {
              <span class="num">{{ lc.bound === 'lower_bound' ? '≥ ' : '' }}{{ areaKm2(lc.areaM2) }} ± {{ sigma() }} km²</span>
              <span class="text-slate">({{ lc.bound === 'lower_bound' ? 'lower bound' : 'exact' }}{{ lc.nearResolutionLimit ? ', near resolution limit' : '' }})</span>
            } @else if (lc.note) {
              <span>{{ lc.note }}</span>
            }
          </p>
          <p class="small text-slate">{{ since() }}</p>
          @if (gap()) { <sx-status-badge class="gap" kind="no_clear_observation" [text]="'No clear observation for ' + lc.daysAgo + ' days'" /> }
          <sx-source-line sensor="S2" [sceneId]="lc.sceneIds.join(', ')" [date]="lc.date" [method]="lc.method" />
        } @else {
          <p class="obs"><sx-status-badge kind="no_clear_observation" /><span class="text-slate">{{ sentence(lc.note ?? 'no clear observation') }}</span></p>
        }
      }
    </section>
    <p class="basis">{{ basis() }}</p>
  `,
  styles: `
    :host { display: grid; gap: var(--space-3); min-width: 0; container-type: inline-size; }
    .tier, .last { display: grid; gap: 6px; min-width: 0; }
    .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px var(--space-3); }
    .mark-tier { --tone: var(--slate); display: inline-flex; align-items: center; gap: 7px; font-weight: 600; font-size: var(--text-md); color: var(--ink); }
    .mark-tier.amber { --tone: var(--review); color: color-mix(in srgb, var(--review) 72%, var(--ink)); }
    .steps { display: inline-flex; gap: 2px; }
    .steps i { width: 7px; height: 12px; border-radius: 2px; border: 1.5px solid var(--tone); background: transparent; }
    .steps i.on { background: var(--tone); }
    .summary { color: var(--slate); font-size: var(--text-sm); }
    .reasons { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; font-size: var(--text-sm); }
    .reasons li { display: grid; grid-template-columns: 104px 176px minmax(0, 1fr); gap: 0 var(--space-2); align-items: baseline; }
    .mark { display: inline-flex; align-items: center; gap: 5px; font-size: var(--text-xs); font-weight: 500; color: var(--ink); white-space: nowrap; }
    .mark sx-icon { color: var(--slate); position: relative; top: 2px; }
    .mark[data-mark='not_assessed'], .mark[data-mark='shown'] { color: var(--slate); }
    .mark[data-mark='not_assessed'] sx-icon, .mark[data-mark='shown'] sx-icon { color: var(--gap); }
    .label { color: var(--slate); }
    .text { overflow-wrap: anywhere; }
    .scope { font-size: var(--text-xs); color: var(--slate); }
    .obs { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 10px; font-size: var(--text-sm); }
    .gap { justify-self: start; }
    .obs time { font-size: var(--text-md); font-weight: 500; color: var(--ink); }
    .obs .num { font-weight: 500; }
    .basis { font: 400 var(--text-xs) / 1.5 var(--font-mono); color: var(--slate); overflow-wrap: anywhere; }
    /* In a narrow card each finding goes under its own heading line, so the text keeps the full width. */
    @container (max-width: 620px) {
      .reasons { gap: 7px; }
      .reasons li { grid-template-columns: 100px minmax(0, 1fr); }
      .reasons .label, .reasons .text { grid-column: 2; }
      .reasons .mark { grid-row: 1 / span 2; align-self: start; }
      .reasons .label { font-size: var(--text-xs); font-weight: 600; letter-spacing: 0.02em; }
    }
    /* On a phone the finding takes the whole width, under its mark and heading. */
    @container (max-width: 400px) {
      .reasons li { grid-template-columns: auto minmax(0, 1fr); }
      .reasons .mark { grid-row: auto; min-width: 86px; }
      .reasons .text { grid-column: 1 / -1; }
    }
  `,
})
export class ReviewCard {
  readonly card = input.required<Card>();

  protected readonly MARK = MARK;
  protected readonly STEPS = STEPS;
  protected readonly shortDate = shortDate;
  protected readonly areaKm2 = areaKm2;

  protected readonly tiers = computed(() => [
    { key: 'confidence', title: 'Measurement confidence', result: this.card().confidence },
    { key: 'priority', title: 'Review priority', result: this.card().priority },
  ]);
  /** The ± in the same number of decimals as the area it belongs to. */
  protected readonly sigma = computed(() => {
    const lc = this.card().lastClear;
    if (lc.areaM2 == null || lc.sigmaM2 == null) return '—';
    return (lc.sigmaM2 / 1e6).toFixed(lc.areaM2 >= 1e6 ? 2 : 3);
  });
  /** A gap is data: said in words once the last clear observation is older than the Overview's limit. */
  protected readonly gap = computed(() => (this.card().lastClear.daysAgo ?? 0) > RECENT_CLEAR_DAYS);

  /** How long ago, and for a scan candidate where the scan's imagery ends. */
  protected readonly since = computed(() => {
    const lc = this.card().lastClear;
    const ago = `${lc.daysAgo} ${lc.daysAgo === 1 ? 'day' : 'days'} ago`;
    const note = lc.areaM2 != null && lc.note ? ` ${this.sentence(lc.note)}` : '';
    return lc.imageryEnds ? `${ago}.${note} The scan's imagery ends ${shortDate(lc.imageryEnds)}; nothing later has been looked at.` : `${ago}.${note}`;
  });
  /** What the card was computed from, on one line. */
  protected readonly basis = computed(() => {
    const b = this.card().basis;
    const from = `from ${this.plain(b.method)}` + (b.rowsVersion && b.rowsVersion !== b.method ? `, rows ${this.plain(b.rowsVersion)}` : '');
    return [`Rules ${this.plain(this.card().tiersVersion)}, provisional`, `growth window ${b.window} (${this.plain(b.growthRuleSet)})`, from, ...(b.scanId ? [`scan ${b.scanId}`] : [])].join(' · ');
  });

  protected sentence(s: string): string {
    const t = s.trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.') : '';
  }
  /** "review-tiers@0.1.0" as "review-tiers 0.1.0". */
  protected plain(id: string): string {
    return id.replace('@', ' ');
  }
}
