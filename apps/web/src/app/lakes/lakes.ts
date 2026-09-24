import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { LakeListResponse } from '@sachet/shared';
import { ApiService, apiErrorMessage } from '../core/api.service';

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
          <p><strong>No lake inventory loaded.</strong></p>
          <p class="muted">
            Lakes appear here only after a real glacial lake inventory is loaded with
            <code>npm run load:inventory</code>. No lakes are shown until then.
          </p>
        } @else {
          <p class="muted">{{ l.total }} lakes from the supplied inventory{{ l.total > l.items.length ? ' (showing ' + l.items.length + ')' : '' }}.</p>
          <table>
            <thead><tr><th>Lake ID</th><th>Name</th><th>Basin</th><th>Elevation (m)</th><th>Source</th></tr></thead>
            <tbody>
              @for (lake of l.items; track lake.lakeId) {
                <tr>
                  <td><a [routerLink]="['/lakes', lake.lakeId]">{{ lake.lakeId }}</a></td>
                  <td>{{ lake.name ?? '—' }}</td>
                  <td>{{ lake.basin ?? '—' }}</td>
                  <td>{{ lake.elevationM ?? '—' }}</td>
                  <td>{{ lake.source }}</td>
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

  constructor() {
    this.api.lakes().subscribe({
      next: (l) => this.list.set(l),
      error: (e: unknown) => this.error.set(apiErrorMessage(e)),
    });
  }
}
