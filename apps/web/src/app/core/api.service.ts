import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { type Observable, shareReplay } from 'rxjs';
import type { Flag, FlagsResponse } from './flags';
import type {
  Candidate,
  CandidateCardsResponse,
  CandidateStatus,
  HealthResponse,
  LakeGeometry,
  MeasurementReason,
  MeasurementStatus,
  Lake,
  LakeCardResponse,
  LakeListResponse,
  LakeSummary,
  MeasureResponse,
  Measurement,
  MeasurementListResponse,
  Review,
  ReviewAction,
  SceneImagery,
  Tier,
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
    return this.http.get<TimeSeriesResponse>(`/api/lakes/${encodeURIComponent(lakeId)}/timeseries`);
  }

  /** Open flags; with `all`, also reviewed and superseded ones (the audit history). */
  flags(lakeId: string, all = false) {
    return this.http.get<FlagsResponse>(`/api/lakes/${encodeURIComponent(lakeId)}/flags`, all ? { params: { all: '1' } } : {});
  }

  /** Measured water outlines of one record. */
  geometry(id: string) {
    return this.http.get<{ id: string; waterGeometry: LakeGeometry | null; otherParts: { partIndex: number; waterGeometry: LakeGeometry | null }[] }>(`/api/measurements/${id}/geometry`);
  }

  /** Everything the Overview page needs, in one request (lakes, outlines, statuses, open flags). */
  overview() {
    return this.http.get<OverviewResponse>('/api/overview');
  }

  /** When the most recent measurement was stored. */
  status() {
    return this.http.get<{ latestMeasurementStored: LatestStored | null }>('/api/status');
  }

  /** Candidates without their observation arrays (the list endpoint omits them). */
  candidates(status?: CandidateStatus) {
    return this.http.get<{ items: Omit<Candidate, 'observations'>[] }>('/api/candidates', status ? { params: { status } } : {});
  }

  imagery(id: string) {
    return this.http.get<SceneImagery>(`/api/measurements/${id}/imagery`);
  }

  /** Every candidate with its review card and its review records, in review order (not a ranking). */
  candidateCards() {
    return this.http.get<CandidateCardsResponse>('/api/candidates/cards');
  }

  /** A lake's review card, with the review records of its flags. */
  lakeCard(lakeId: string) {
    return this.http.get<LakeCardResponse>(`/api/lakes/${encodeURIComponent(lakeId)}/card`);
  }

  /** What has been scanned and measured, and every kind of gap (from stored data). */
  coverage() {
    return this.http.get<CoverageResponse>('/api/coverage');
  }

  /**
   * Records one review action. Needs the review password (added by the interceptor while the
   * viewer is unlocked); the API refuses it otherwise.
   */
  review(subject: ReviewTarget, action: ReviewAction, reviewer: string, text: string) {
    return this.http.post<{ review: Review }>('/api/reviews', { subject, action, reviewer, text });
  }
}

/** What a review action is about: a candidate, or one open flag of a lake. */
export type ReviewTarget = { kind: 'candidate'; candidateId: string } | { kind: 'growth_flag'; flagId: string };

export interface CoverageTile {
  scanId: string;
  tileId: string;
  bbox: [number, number, number, number];
  rules: string;
  period: { start: string; end: string };
  finishedAt: string;
  scansOfTile: number;
  dates: number | null;
  datesUsed: number | null;
  datesSkippedCloudy: number | null;
  bodies: number | null;
  followed: number;
  candidates: number;
  unmapped: number;
  inReviewQueue: number;
  removedByFilter: Record<string, number>;
  glo: { minAreaKm2: number | null; inTile: number | null; located: number | null; notLocated: { gloId: string; lon: number; lat: number; maxAreaKm2: number }[] } | null;
  registryLakesInTile: number | null;
}

export interface CoverageLake {
  lakeId: string;
  name: string | null;
  origin: string;
  areas: number;
  exactAreas: number;
  hasRate: boolean;
  qualifyingYears: number;
  /** The trend check's finding in words, e.g. "no growth rate under the 2021–2025 rule: …". */
  trend: string;
  confidence: Tier;
  clearObservations: number;
  lastClear: string | null;
  daysSinceLastClear: number | null;
  longestGap: { days: number; from: string | null; to: string | null };
}

export interface CoverageResponse {
  generatedAt: string;
  method: string;
  growthRuleSet: string;
  tiersVersion: string;
  /** The growth rules' window, e.g. "2021–2025". */
  window: string;
  tiles: CoverageTile[];
  records: { total: number; markedInvalid: number; outcomes: { status: MeasurementStatus; reason: MeasurementReason | null; records: number }[] };
  lakes: { total: number; withoutRate: number; rows: CoverageLake[] };
}

/** One point of the current-method time series (chart fields only). */
export interface SeriesPoint {
  id: string;
  date: string;
  sceneId: string;
  status: MeasurementStatus;
  reason: MeasurementReason | null;
  reasons: MeasurementReason[];
  areaM2: number | null;
  sigmaM2: number | null;
  areaBound: 'exact' | 'lower_bound' | null;
  nearResolutionLimit: boolean | null;
  degraded: boolean | null;
  growthEligible: boolean;
}

export interface TimeSeriesResponse {
  method: { name: string; version: string };
  points: SeriesPoint[];
  gaps: { clearObservations: number; longestGap: { days: number; from: string | null; to: string | null }; lastClear: string | null; daysSinceLastClear: number | null };
}

export interface LatestStored {
  storedAt: string;
  measurementId: string;
  lakeId: string;
  acquiredAt: string;
  sceneId: string;
  method: { name: string; version: string };
}

export interface OverviewLake {
  lakeId: string;
  origin: LakeSummary['origin'];
  status: LakeSummary['status'];
  name: string | null;
  nameSource: string | null;
  basin: string | null;
  country: string | null;
  elevationM: number | null;
  centroid: LakeSummary['centroid'];
  referenceGeometry: LakeGeometry;
  records: number;
  firstRecord: string | null;
  historyBuilt: boolean;
  lastClear: string | null;
  daysSinceLastClear: number | null;
  latest: { measurementId: string; date: string; areaM2: number; sigmaM2: number | null; bound: 'exact' | 'lower_bound'; status: string; reason: string | null; sceneId: string } | null;
  flags: Flag[];
}

export interface OverviewResponse {
  generatedAt: string;
  method: { name: string; version: string };
  recentClearDays: number;
  historyBuiltBefore: string;
  latestMeasurementStored: LatestStored | null;
  candidates: { total: number };
  cachedForSeconds: number;
  lakes: OverviewLake[];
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
