import { Component } from '@angular/core';
import { EmptyState } from '../shared/states';

/** Observation coverage. No endpoint serves it yet, so nothing is drawn. */
@Component({
  selector: 'app-coverage',
  imports: [EmptyState],
  template: `
    <div class="page">
      <div class="page-head">
        <h1>Coverage</h1>
        <p>How often each lake had a clear observation, and where the gaps are.</p>
      </div>
      <section class="card">
        <sx-empty-state title="Coverage view not built yet" icon="calendar-days">
          <p>This page will show, for each lake and month, how many dates gave a clear observation, a lower bound, no clear observation, or were not attempted.</p>
          <p>No coverage data is shown until that view exists. Each lake's page already states its clear observations and its longest gap.</p>
        </sx-empty-state>
      </section>
    </div>
  `,
})
export class Coverage {}
