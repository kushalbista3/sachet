import { Injectable, inject, signal } from '@angular/core';
import type { LakeSummary } from '@sachet/shared';
import { ApiService } from './api.service';

/** Lake names by ID, loaded once from GET /api/lakes, so any lake reference can show "Name (ID)". */
@Injectable({ providedIn: 'root' })
export class LakeDirectory {
  private readonly api = inject(ApiService);
  private readonly byId = signal<ReadonlyMap<string, LakeSummary> | null>(null);
  private requested = false;

  /** The lake's name, or null when it has none (or the directory has not loaded). */
  name(lakeId: string): string | null {
    this.load();
    return this.byId()?.get(lakeId)?.name ?? null;
  }

  private load(): void {
    if (this.requested) return;
    this.requested = true;
    this.api.lakes().subscribe({ next: (l) => this.byId.set(new Map(l.items.map((x) => [x.lakeId, x]))), error: () => (this.requested = false) });
  }
}
