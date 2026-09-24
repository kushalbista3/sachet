import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { LakeListResponse } from '@sachet/shared';
import { ApiService, apiErrorMessage } from '../core/api.service';
import { ORIGIN_LABEL } from '../core/format';

@Component({
  selector: 'app-lakes',
  imports: [RouterLink],
  template: `
    <section class="card">
      <h2>Lakes</h2>
      @if (error()) {
        <p class="muted">Lake list unavailable: {{ error() }}</p>
      } @else if (list(); as l) {
        @if (l.total === 0) {
          <p><strong>No lakes in the registry.</strong></p>
          <p class="muted">
            The registry holds inventory lakes and reviewed discoveries. Load a real glacial lake
            inventory with <code>npm run load:inventory</code> to seed it. No lakes are shown until then.
          </p>
        } @else {
          <p class="muted">{{ l.total }} lakes in the registry{{ l.total > l.items.length ? ' (showing ' + l.items.length + ')' : '' }}.</p>
          <table>
            <thead><tr><th>Lake ID</th><th>Name</th><th>Origin</th><th>Basin</th><th>Status</th></tr></thead>
            <tbody>
              @for (lake of l.items; track lake.lakeId) {
                <tr>
                  <td><a [routerLink]="['/lakes', lake.lakeId]">{{ lake.lakeId }}</a></td>
                  <td>{{ lake.name ?? '—' }}</td>
                  <td>{{ ORIGIN_LABEL[lake.origin] }}</td>
                  <td>{{ lake.basin ?? '—' }}</td>
                  <td [class.muted]="lake.status === 'RETIRED'">{{ lake.status === 'RETIRED' ? 'Retired (merged/split)' : 'Active' }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
      } @else {
        <p class="muted">Loading…</p>
      }
    </section>
  `,
})
export class Lakes {
  private readonly api = inject(ApiService);
  protected readonly list = signal<LakeListResponse | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ORIGIN_LABEL = ORIGIN_LABEL;

  constructor() {
    this.api.lakes().subscribe({
      next: (l) => this.list.set(l),
      error: (e: unknown) => this.error.set(apiErrorMessage(e)),
    });
  }
}
