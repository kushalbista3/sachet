import { Component, inject, signal } from '@angular/core';
import { CURRENT_METHOD } from '@sachet/shared';
import { ApiService } from '../core/api.service';
import { SCOPE_STATEMENT } from '../core/format';
import { Health } from '../health/health';

/** What Sachet measures, with which data, and what it does not do. */
@Component({
  selector: 'app-methods',
  imports: [Health],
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
  `,
})
export class Methods {
  private readonly api = inject(ApiService);
  protected readonly method = CURRENT_METHOD;
  protected readonly scope = SCOPE_STATEMENT;
  protected readonly ruleSet = signal<string | null>(null);
  protected readonly ruleSetUnknown = signal(false);

  constructor() {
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
