import { Component, computed, inject, signal } from '@angular/core';
import { CURRENT_METHOD } from '@sachet/shared';
import { ApiService, apiErrorMessage } from '../core/api.service';
import { ReferenceData, type GloComparison } from '../core/reference';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { LakeRef } from '../shared/lake-ref';
import { ErrorState, Skeleton } from '../shared/states';
import { SCOPE_STATEMENT } from '../core/format';
import { Health } from '../health/health';

/** What Sachet measures, with which data, and what it does not do. */
@Component({
  selector: 'app-methods',
  imports: [Health, DatePipe, DecimalPipe, RouterLink, LakeRef, ErrorState, Skeleton],
  template: `
    <div class="page">
      <div class="page-head">
        <h1>Methods &amp; sources</h1>
        <p>The method and rule versions behind every number, the data they use, and the limits of what Sachet can say.</p>
      </div>

      <div class="cols">
        <section class="card">
          <h2>Current versions</h2>
          <dl class="facts">
            <dt>Area method</dt><dd><code>{{ method.name }} {{ method.version }}</code></dd>
            <dt>Growth rules</dt>
            <dd>
              @if (ruleSet()) { <code>{{ ruleSet() }}</code> } @else if (ruleSetUnknown()) { <span class="text-slate">not available (no lake to read it from)</span> } @else { <span class="text-slate">loading…</span> }
            </dd>
            <dt>Status</dt><dd>All thresholds are provisional and recorded with every measurement and flag.</dd>
          </dl>
        </section>

        <section class="card">
          <h2>What Sachet is and is not</h2>
          <div class="prose small">
            @for (line of scope; track $index) { <p>{{ line }}</p> }
          </div>
        </section>
      </div>

      <div class="cols">
        <section class="card">
          <h2>Limits</h2>
          @if (comparison(); as c) {
            <ul class="refs small">
              <li>
                In the comparison with the Glacial Lake Observatory ({{ c.years }}), growth can't yet be computed for <b class="num">{{ c.counts.cannotCompute }}</b> of <span class="num">{{ c.counts.compared }}</span> lakes:
                <span class="num">{{ c.counts.cannotComputeShorelineHidden }}</span> whose shoreline is usually partly hidden (for example by a glacier front or mountain shadow), so almost every clear scene is only a lower bound,
                and <span class="num">{{ c.counts.cannotComputeNearResolutionLimit }}</span> small lakes whose measurements are all near the sensor's resolution limit.
              </li>
              <li>Lakes with a hidden shoreline are often the fastest-growing ones. A way to give them upper as well as lower bounds has been tested and deferred (docs/experiments).</li>
              <li>The growth rule that raises flags looks at a shorter window, the last five finished seasons, so more lakes have no rate under it. <a routerLink="/coverage">Limits and coverage</a> lists them with the reason for each.</li>
              <li>Growth is a signal for review. It says nothing about whether or when a lake might drain.</li>
            </ul>
          } @else if (comparisonError()) {
            <sx-error-state title="Comparison unavailable" [message]="comparisonError()!" />
          } @else { <sx-skeleton [widths]="['90%', '70%']" /> }
        </section>

        <section class="card">
          <h2>Comparison with the Glacial Lake Observatory</h2>
          @if (comparison(); as c) {
            <p class="summary">
              Compared for <b class="num">{{ c.counts.compared }}</b> lakes ({{ c.years }}):
              <b class="num">{{ c.counts.agree }}</b> agree within uncertainty,
              <b class="num">{{ c.counts.disagree }}</b> {{ c.counts.disagree === 1 ? 'differs' : 'differ' }}{{ marginal() ? ' marginally' : '' }},
              <b class="num">{{ c.counts.cannotCompute }}</b> can't be computed yet.
            </p>
            @for (r of disagreements(); track r.lakeId) {
              <p class="small">
                <sx-lake-ref [lakeId]="r.lakeId" [knownName]="r.name" />: Sachet <span class="num">{{ r.sachet.slope | number: '1.4-4' }}</span>, GLO <span class="num">{{ r.glo?.slope | number: '1.4-4' }}</span> km²/yr;
                difference <span class="num">{{ r.diff | number: '1.4-4' }}</span> against a combined uncertainty of <span class="num">{{ r.combined | number: '1.4-4' }}</span>.
              </p>
            }
            <p class="small text-slate">{{ c.method }} Source: {{ c.source }}. Computed <time>{{ c.ranAt | date: 'yyyy-MM-dd' : 'UTC' }}</time> by <code>npm run compare-glo</code>.</p>
          } @else if (comparisonError()) {
            <sx-error-state title="Comparison unavailable" [message]="comparisonError()!" />
          } @else { <sx-skeleton [widths]="['90%', '70%']" /> }
        </section>
      </div>

      <section class="card">
        <h2>Earth Engine datasets</h2>
        <app-health view="datasets" />
      </section>

      <section class="card">
        <h2>Reference data and citations</h2>
        <ul class="refs small">
          <li>ICIMOD (2020). Potentially dangerous glacial lakes in the Koshi, Gandaki, and Karnali river basins of Nepal, the Tibet Autonomous Region of China, and India. Kathmandu: ICIMOD. Seed outlines for the lake registry.</li>
          <li>Rawlins, L., Watson, C. S., Bhambri, R., Khadka, N., &amp; Chand, M. B. (2025). Glacial Lake Observatory (GLO) dataset. Zenodo, doi:10.5281/zenodo.17802333, CC BY 4.0. Independent yearly areas used for comparison.</li>
          <li>Kahn et al. (2026), arXiv 2608.12422. Lake growth does not predict which lake bursts; flags are a signal for review, never a ranking.</li>
        </ul>
      </section>
    </div>
  `,
  styles: `
    .cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--space-4); align-items: start; }
    .refs { margin: 0; padding-left: 1.1em; display: grid; gap: var(--space-2); max-width: 90ch; }
    .summary { font-size: var(--text-md); }
  `,
})
export class Methods {
  private readonly api = inject(ApiService);
  protected readonly method = CURRENT_METHOD;
  protected readonly scope = SCOPE_STATEMENT;
  protected readonly ruleSet = signal<string | null>(null);
  protected readonly ruleSetUnknown = signal(false);
  private readonly refs = inject(ReferenceData);
  protected readonly comparison = signal<GloComparison | null>(null);
  protected readonly comparisonError = signal<string | null>(null);
  protected readonly disagreements = computed(() => (this.comparison()?.rows ?? []).filter((r) => r.verdict === 'disagree'));
  /** "Marginally": every disagreement exceeds its combined uncertainty by less than a quarter. */
  protected readonly marginal = computed(() => this.disagreements().length > 0 && this.disagreements().every((r) => r.diff != null && r.combined != null && Math.abs(r.diff) <= 1.25 * r.combined));

  constructor() {
    this.refs.gloComparison().subscribe({ next: (c) => this.comparison.set(c), error: (e: unknown) => this.comparisonError.set(apiErrorMessage(e)) });
    // The rule-set id travels with every flags response; read it from the first lake.
    this.api.lakes().subscribe({
      next: (l) => {
        const first = l.items[0];
        if (!first) return this.ruleSetUnknown.set(true);
        this.api.flags(first.lakeId).subscribe({ next: (r) => this.ruleSet.set(r.ruleSet), error: () => this.ruleSetUnknown.set(true) });
      },
      error: () => this.ruleSetUnknown.set(true),
    });
  }
}
