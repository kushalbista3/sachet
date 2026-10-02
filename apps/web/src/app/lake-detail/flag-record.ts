import { Component, computed, input } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import type { SeriesPoint } from '../core/api.service';
import type { Flag } from '../core/flags';
import { windowLabel } from '../core/format';
import { FlagSummary } from '../shared/flag-summary';
import { Icon } from '../shared/icon';

/**
 * One flag in full: the rule that fired (summary + "How this rule works"), the measurements it
 * used (per year, and each scene behind the yearly medians), and its review status.
 */
@Component({
  selector: 'app-flag-record',
  imports: [DatePipe, DecimalPipe, FlagSummary, Icon],
  template: `
    <sx-flag-summary [flag]="flag()" />
    <dl class="facts">
      <dt>Review status</dt>
      <dd>
        @switch (flag().status) {
          @case ('flagged_for_review') {
            @if (flag().reviews?.length; as n) { <span class="st"><sx-icon name="file-text" [size]="13" />{{ n }} review {{ n === 1 ? 'record' : 'records' }}</span> <span class="text-slate">The flag stays open. A review is a record; it does not change the flag or its evidence.</span> }
            @else { <span class="st"><sx-icon name="clock" [size]="13" />Not reviewed yet</span> <span class="text-slate">No review has been recorded for this flag.</span> }
          }
          @case ('reviewed') { <span class="st"><sx-icon name="badge-check" [size]="13" />Reviewed</span> }
          @case ('superseded') { <span class="st"><sx-icon name="archive" [size]="13" />Superseded</span> <span class="text-slate">by rule set <code>{{ flag().supersededByRuleSet }}</code> on <time>{{ flag().supersededAt | date: 'yyyy-MM-dd' : 'UTC' }}</time></span> }
        }
      </dd>
      <dt>Raised</dt>
      <dd><time>{{ flag().createdAt | date: 'yyyy-MM-dd HH:mm' : 'UTC' }}</time> UTC · rule set <code>{{ flag().ruleSet }}</code> · method <code>{{ flag().method.name }} {{ flag().method.version }}</code></dd>
    </dl>
    @if (years(); as ys) {
      <div class="used">
        <p class="eyebrow">Measurements used</p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>{{ window() }}</th><th class="num">Scenes</th><th class="num">Exact</th><th class="num">Median km²</th><th>Used in the slope</th></tr></thead>
            <tbody>
              @for (y of ys; track y.year) {
                <tr>
                  <td class="num">{{ y.year }}</td>
                  <td class="num">{{ y.n }}</td>
                  <td class="num">{{ y.nExact }}</td>
                  <td class="num">{{ y.medianKm2 | number: '1.3-3' }}</td>
                  <td>{{ y.qualifies ? 'Yes' : y.excludedBecause === 'mostly_lower_bounds' ? 'No: mostly lower bounds' : 'No: too few scenes' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (scenes().length) {
          <details>
            <summary>The {{ scenes().length }} scenes behind these medians</summary>
            <div class="table-wrap scenes">
              <table>
                <thead><tr><th>Date (UTC)</th><th class="num">Area km²</th><th>Bound</th><th>Scene</th></tr></thead>
                <tbody>
                  @for (p of scenes(); track p.id) {
                    <tr><td><time>{{ p.date | date: 'yyyy-MM-dd' : 'UTC' }}</time></td><td class="num">{{ p.areaM2! / 1e6 | number: '1.3-3' }} ± {{ (p.sigmaM2 ?? 0) / 1e6 | number: '1.3-3' }}</td><td>{{ p.areaBound === 'lower_bound' ? 'Lower bound' : 'Exact' }}</td><td><code>{{ p.sceneId }}</code></td></tr>
                  }
                </tbody>
              </table>
            </div>
          </details>
        }
      </div>
    }
  `,
  styles: `
    :host { display: grid; gap: var(--space-3); }
    .st { display: inline-flex; align-items: center; gap: 5px; font-weight: 500; margin-right: 6px; }
    .used { display: grid; gap: var(--space-2); }
    .scenes { max-height: 280px; overflow-y: auto; margin-top: var(--space-2); }
  `,
})
export class FlagRecord {
  readonly flag = input.required<Flag>();
  readonly points = input<SeriesPoint[]>([]);

  protected readonly window = computed(() => windowLabel(this.flag().evidence.window, this.flag().evidence.months));
  protected readonly years = computed(() => (this.flag().evidence.years?.length ? this.flag().evidence.years! : null));

  /** Growth-eligible scenes with an area inside the window months of the years the flag lists. */
  protected readonly scenes = computed(() => {
    const e = this.flag().evidence;
    const months = e.months ?? [];
    const years = new Set((e.years ?? []).map((y) => y.year));
    if (!months.length || !years.size) return [];
    return this.points()
      .filter((p) => p.growthEligible && p.areaM2 != null && years.has(Number(p.date.slice(0, 4))) && months.includes(Number(p.date.slice(5, 7))))
      .sort((a, b) => a.date.localeCompare(b.date));
  });
}
