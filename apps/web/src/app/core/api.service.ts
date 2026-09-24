import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { type Observable, shareReplay } from 'rxjs';
import type { FlagsResponse } from './flags';
import type {
  Candidate,
  CandidateStatus,
  HealthResponse,
  Lake,
  LakeListResponse,
  MeasureResponse,
  Measurement,
  MeasurementListResponse,
  SceneImagery,
} from '@sachet/shared';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  private health$?: Observable<HealthResponse>;

  /** System health (checks MongoDB and Earth Engine, so it can be slow). Shared across pages until refreshed. */
  health(refresh = false): Observable<HealthResponse> {
    if (refresh || !this.health$) this.health$ = this.http.get<HealthResponse>('/api/health').pipe(shareReplay({ bufferSize: 1, refCount: false }));
    return this.health$;
  }

  lakes() {
    return this.http.get<LakeListResponse>('/api/lakes');
  }

  lake(lakeId: string) {
    return this.http.get<NamedLake>(`/api/lakes/${encodeURIComponent(lakeId)}`);
  }

  measurements(lakeId: string) {
    return this.http.get<MeasurementListResponse>(`/api/lakes/${encodeURIComponent(lakeId)}/measurements`);
  }

  measure(lakeId: string, date: string) {
    return this.http.post<MeasureResponse>(`/api/lakes/${encodeURIComponent(lakeId)}/measurements`, { date, sensor: 'S2' });
  }

  measurement(id: string) {
    return this.http.get<Measurement & { _id: string }>(`/api/measurements/${id}`);
  }

  timeseries(lakeId: string) {
    return this.http.get<{
      method: { name: string; version: string };
      points: { id: string; date: string; status: string; reason: string | null; areaM2: number | null; sigmaM2: number | null; areaBound: string | null; growthEligible: boolean }[];
      gaps: { clearObservations: number; longestGap: { days: number; from: string | null; to: string | null }; lastClear: string | null; daysSinceLastClear: number | null };
    }>(`/api/lakes/${encodeURIComponent(lakeId)}/timeseries`);
  }

  flags(lakeId: string) {
    return this.http.get<FlagsResponse>(`/api/lakes/${encodeURIComponent(lakeId)}/flags`);
  }

  /** Candidates without their observation arrays (the list endpoint omits them). */
  candidates(status?: CandidateStatus) {
    return this.http.get<{ items: Omit<Candidate, 'observations'>[] }>('/api/candidates', status ? { params: { status } } : {});
  }

  imagery(id: string) {
    return this.http.get<SceneImagery>(`/api/measurements/${id}/imagery`);
  }
}

/** A lake as the API serves it: the name may come from a sourced names file (nameSource). */
export type NamedLake = Lake & { nameSource?: string | null };

/** Human-readable message from an API error response. */
export function apiErrorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { message?: string; error?: string } | null;
    return body?.message ?? body?.error ?? err.message;
  }
  return err instanceof Error ? err.message : String(err);
}
