import { Component, inject, signal } from '@angular/core';
import { ApiService } from '../core/api.service';

@Component({
  selector: 'app-lakes',
  template: `
    <section class="card">
      <h2>Lakes</h2>
      @if (lakeCount() === null) {
        <p class="muted">Lake count unavailable — the database is not connected.</p>
      } @else if (lakeCount() === 0) {
        <p><strong>No lake inventory loaded.</strong></p>
        <p class="muted">
          Lakes appear here only after a real glacial lake inventory is loaded with
          <code>npm run load:inventory</code>. No lakes are shown until then.
        </p>
      } @else {
        <p>{{ lakeCount() }} lakes loaded from the supplied inventory.</p>
      }
    </section>
  `,
})
export class Lakes {
  private readonly api = inject(ApiService);
  protected readonly lakeCount = signal<number | null>(null);

  constructor() {
    this.api.health().subscribe({
      next: (h) => this.lakeCount.set(h.lakeCount),
      error: () => this.lakeCount.set(null),
    });
  }
}
