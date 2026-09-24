import { Component, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import type { LakeListResponse } from '@sachet/shared';
import { ApiService, apiErrorMessage } from '../core/api.service';
import { ORIGIN_LABEL } from '../core/format';
import { Icon } from '../shared/icon';
import { LakeRef } from '../shared/lake-ref';
import { EmptyState, ErrorState, Skeleton } from '../shared/states';

@Component({
  selector: 'app-lakes',
  imports: [DecimalPipe, Icon, EmptyState, ErrorState, Skeleton, LakeRef],
  template: `
    <div class="page">
      <div class="page-head">
        <h1>Lakes</h1>
        <p>Every lake Sachet monitors: inventory lakes and discoveries confirmed by a reviewer. Select a lake to see its evidence.</p>
      </div>
      <section class="card">
        @if (error()) {
          <sx-error-state title="Lake list unavailable" [message]="error()!" [retryable]="true" (retry)="load()" />
        } @else if (list(); as l) {
          @if (l.total === 0) {
            <sx-empty-state title="No lakes in the registry" icon="waves">
              <p>The registry holds inventory lakes and reviewed discoveries. Load a real glacial lake inventory with <code>npm run load:inventory</code> to seed it. No lakes are shown until then.</p>
            </sx-empty-state>
          } @else {
            <p class="small text-slate">{{ l.total }} lakes{{ l.total > l.items.length ? ' (showing ' + l.items.length + ')' : '' }}</p>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Lake</th><th>Origin</th><th>Basin</th><th class="num">Elevation (m)</th><th>Status</th></tr></thead>
                <tbody>
                  @for (lake of l.items; track lake.lakeId) {
                    <tr>
                      <td>
                        <sx-lake-ref [lakeId]="lake.lakeId" [knownName]="lake.name ?? null" />
                        @if (!lake.name) { <span class="small text-slate unnamed">No name in the inventory</span> }
                      </td>
                      <td>{{ ORIGIN_LABEL[lake.origin] }}</td>
                      <td>{{ lake.basin ?? '—' }}</td>
                      <td class="num">{{ lake.elevationM != null ? (lake.elevationM | number: '1.0-0') : '—' }}</td>
                      <td>
                        @if (lake.status === 'RETIRED') { <span class="st"><sx-icon name="archive" [size]="14" />Retired (merged/split)</span> }
                        @else { <span class="st"><sx-icon name="circle-check" [size]="14" />Monitored</span> }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        } @else {
          <sx-skeleton [widths]="['100%', '100%', '100%', '100%', '100%', '100%']" [height]="18" />
        }
      </section>
    </div>
  `,
  styles: `.st { display: inline-flex; align-items: center; gap: 5px; color: var(--slate); } .unnamed { margin-left: 8px; }`,
})
export class Lakes {
  private readonly api = inject(ApiService);
  protected readonly list = signal<LakeListResponse | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ORIGIN_LABEL = ORIGIN_LABEL;

  constructor() {
    this.load();
  }

  protected load(): void {
    this.error.set(null);
    this.api.lakes().subscribe({ next: (l) => this.list.set(l), error: (e: unknown) => this.error.set(apiErrorMessage(e)) });
  }
}
