import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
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

  health() {
    return this.http.get<HealthResponse>('/api/health');
  }

  lakes() {
    return this.http.get<LakeListResponse>('/api/lakes');
  }

  lake(lakeId: string) {
    return this.http.get<Lake>(`/api/lakes/${encodeURIComponent(lakeId)}`);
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
      points: { id: string; date: string; status: string; reason: string | null; areaM2: number | null; areaBound: string | null; growthEligible: boolean }[];
      gaps: { clearObservations: number; longestGap: { days: number; from: string | null; to: string | null }; lastClear: string | null; daysSinceLastClear: number | null };
    }>(`/api/lakes/${encodeURIComponent(lakeId)}/timeseries`);
  }

  flags(lakeId: string) {
    return this.http.get<{
      ruleSet: string;
      items: { _id: string; type: string; status: string; reasons: string[]; periodStart: string; periodEnd: string; method: { name: string; version: string } }[];
    }>(`/api/lakes/${encodeURIComponent(lakeId)}/flags`);
  }

  imagery(id: string) {
    return this.http.get<SceneImagery>(`/api/measurements/${id}/imagery`);
  }
}

/** Human-readable message from an API error response. */
export function apiErrorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { message?: string; error?: string } | null;
    return body?.message ?? body?.error ?? err.message;
  }
  return err instanceof Error ? err.message : String(err);
}
