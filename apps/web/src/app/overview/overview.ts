import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CURRENT_METHOD, type LakeListResponse } from '@sachet/shared';
import { ApiService, apiErrorMessage } from '../core/api.service';
import { SCOPE_STATEMENT } from '../core/format';
import { Health } from '../health/health';
import { MetricCard } from '../shared/metric-card';
import { ErrorState } from '../shared/states';

@Component({
  selector: 'app-overview',
  imports: [RouterLink, Health, MetricCard, ErrorState],
  template: `
    <div class="page">
      <div class="page-head">
        <h1>Overview</h1>
        <p>Satellite screening of glacial lakes in the Nepal-relevant Himalaya. Every figure links back to the observation it came from.</p>
      </div>

      @if (error()) {
        <sx-error-state title="Lake registry unavailable" [message]="error()!" [retryable]="true" (retry)="load()" />
      }
      <div class="metrics">
        <sx-metric-card label="Lakes in the registry" icon="waves" [value]="list()?.total ?? null" [loading]="!list() && !error()">
          Inventory lakes and reviewed discoveries · <a routerLink="/lakes">Lakes</a>
        </sx-metric-card>
        <sx-metric-card label="Monitored (active)" icon="circle-check" [value]="counts()?.active ?? null" [loading]="!list() && !error()">
          {{ counts() ? counts()!.retired + ' retired after a merge or split' : '' }}
        </sx-metric-card>
        <sx-metric-card label="Discovered lakes" icon="badge-check" [value]="counts()?.discovered ?? null" [loading]="!list() && !error()">
          Found outside the inventory and confirmed by a reviewer · <a routerLink="/candidates">Candidates</a>
        </sx-metric-card>
        <sx-metric-card label="Current method" icon="layers" [value]="method.version">
          <code>{{ method.name }}</code> · <a routerLink="/methods">Methods &amp; sources</a>
        </sx-metric-card>
      </div>

      <div class="cols">
        <section class="card">
          <h2>What Sachet is and is not</h2>
          <div class="prose small">
            @for (line of scope; track $index) { <p>{{ line }}</p> }
          </div>
        </section>
        <section class="card">
          <h2>System status</h2>
          <app-health view="status" />
        </section>
      </div>
    </div>
  `,
  styles: `
    .metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-4); }
    .cols { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: var(--space-4); align-items: start; }
  `,
})
export class Overview {
  private readonly api = inject(ApiService);
  protected readonly method = CURRENT_METHOD;
  protected readonly scope = SCOPE_STATEMENT;
  protected readonly list = signal<LakeListResponse | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly counts = computed(() => {
    const l = this.list();
    if (!l) return null;
    // Counts from the returned page; the API returns up to 500 lakes, and total covers all of them.
    return {
      active: l.items.filter((x) => x.status === 'ACTIVE').length,
      retired: l.items.filter((x) => x.status === 'RETIRED').length,
      discovered: l.items.filter((x) => x.origin === 'DISCOVERED').length,
    };
  });

  constructor() {
    this.load();
  }

  protected load(): void {
    this.error.set(null);
    this.api.lakes().subscribe({ next: (l) => this.list.set(l), error: (e: unknown) => this.error.set(apiErrorMessage(e)) });
  }
}
