import { Component, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import type { HealthResponse } from '@sachet/shared';
import { ApiService, apiErrorMessage } from '../core/api.service';
import { Icon } from '../shared/icon';
import { ErrorState, Skeleton } from '../shared/states';

const ROLE_LABEL: Record<string, string> = {
  'sentinel2:l2a': 'Sentinel-2 Level-2A (optical, 10 m)',
  'sentinel2:cloudscoreplus': 'Cloud Score+ for Sentinel-2 (cloud mask)',
  'sentinel1:grd': 'Sentinel-1 GRD (radar)',
  'landsat9:c2l2': 'Landsat 9, Collection 2 Level-2',
  'landsat8:c2l2': 'Landsat 8, Collection 2 Level-2',
  'landsat7:c2l2': 'Landsat 7, Collection 2 Level-2',
  'landsat5:c2l2': 'Landsat 5, Collection 2 Level-2',
  'dem:copernicus-glo30': 'Copernicus DEM GLO-30 (terrain)',
  'dem:nasadem': 'NASADEM (terrain)',
  'flow:merit-hydro': 'MERIT Hydro (flow direction)',
  'flow:hydrosheds-03dir': 'HydroSHEDS 3″ flow direction',
};

/**
 * System status from GET /api/health. `view="status"`: API, MongoDB and Earth Engine
 * connectivity. `view="datasets"`: the Earth Engine datasets and whether this project can read them.
 */
@Component({
  selector: 'app-health',
  imports: [DatePipe, Icon, ErrorState, Skeleton],
  template: `
    @if (error()) {
      <sx-error-state title="System status unavailable" [message]="error()!" [retryable]="true" (retry)="refresh(true)" />
    } @else if (health(); as h) {
      @if (view() === 'status') {
        <dl class="facts">
          <dt>API</dt>
          <dd><span class="st up"><sx-icon name="circle-check" [size]="14" />Reachable</span></dd>
          <dt>MongoDB</dt>
          <dd>
            @if (!h.mongo.configured) { <span class="st"><sx-icon name="circle-slash" [size]="14" />Not configured</span> }
            @else if (h.mongo.connected) { <span class="st up"><sx-icon name="circle-check" [size]="14" />Connected</span> <code>{{ h.mongo.dbName }}</code> }
            @else { <span class="st down"><sx-icon name="octagon-alert" [size]="14" />Not connected</span> {{ h.mongo.error }} }
          </dd>
          <dt>Earth Engine</dt>
          <dd>
            @if (!h.earthEngine.configured) { <span class="st"><sx-icon name="circle-slash" [size]="14" />Not configured</span> }
            @else if (h.earthEngine.reachable) { <span class="st up"><sx-icon name="circle-check" [size]="14" />Reachable</span> project <code>{{ h.earthEngine.project }}</code> }
            @else { <span class="st down"><sx-icon name="octagon-alert" [size]="14" />Unreachable</span> {{ h.earthEngine.error }} }
          </dd>
        </dl>
      } @else {
        @if (h.collections.length === 0) {
          <p class="text-slate small">Datasets not checked: Earth Engine is not reachable.</p>
        } @else {
          <div class="table-wrap">
            <table>
              <thead><tr><th>Role</th><th>Earth Engine asset</th><th>Access</th></tr></thead>
              <tbody>
                @for (c of h.collections; track c.assetId) {
                  <tr>
                    <td>{{ roleLabel(c.key) }}</td>
                    <td><code>{{ c.assetId }}</code></td>
                    <td>
                      @if (c.accessible) { <span class="st up"><sx-icon name="circle-check" [size]="14" />Readable</span> <span class="text-slate">{{ c.assetType }}</span> }
                      @else { <span class="st down"><sx-icon name="octagon-alert" [size]="14" />No access</span> {{ c.error }} }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      }
      <p class="checked small text-slate">
        Checked <time>{{ h.checkedAt | date: 'yyyy-MM-dd HH:mm' : 'UTC' }} UTC</time>
        <button type="button" (click)="refresh(true)" [disabled]="loading()"><sx-icon name="refresh-cw" [size]="13" />{{ loading() ? 'Checking…' : 'Re-check' }}</button>
      </p>
    } @else {
      <sx-skeleton [widths]="['40%', '65%', '55%']" />
      <p class="small text-slate">Checking MongoDB and Earth Engine. This can take a while.</p>
    }
  `,
  styles: `
    :host { display: grid; gap: var(--space-3); }
    .st { display: inline-flex; align-items: center; gap: 5px; font-weight: 500; margin-right: 6px; color: var(--slate); }
    .st.up { color: var(--ink); } .st.up sx-icon { color: var(--slate); }
    .st.down, .st.down sx-icon { color: var(--error); }
    .checked { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
  `,
})
export class Health {
  /** Dataset role in words; unknown roles are shown as they are. */
  protected readonly roleLabel = (key: string) => ROLE_LABEL[key] ?? key;
  private readonly api = inject(ApiService);
  readonly view = input<'status' | 'datasets'>('status');
  protected readonly health = signal<HealthResponse | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    this.refresh(false);
  }

  protected refresh(force: boolean): void {
    this.loading.set(true);
    this.error.set(null);
    if (force) this.health.set(null);
    this.api.health(force).subscribe({
      next: (h) => {
        this.health.set(h);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.health.set(null);
        this.error.set(apiErrorMessage(e));
        this.loading.set(false);
      },
    });
  }
}
