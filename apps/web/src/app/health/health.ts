import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import type { HealthResponse } from '@sachet/shared';
import { ApiService } from '../core/api.service';

@Component({
  selector: 'app-health',
  imports: [DatePipe],
  templateUrl: './health.html',
  styleUrl: './health.css',
})
export class Health {
  private readonly api = inject(ApiService);
  protected readonly health = signal<HealthResponse | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    this.refresh();
  }

  protected refresh(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.health().subscribe({
      next: (h) => {
        this.health.set(h);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.health.set(null);
        this.error.set(e instanceof Error ? e.message : 'API unreachable');
        this.loading.set(false);
      },
    });
  }
}
