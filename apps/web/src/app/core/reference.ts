import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { type Observable, map, shareReplay } from 'rxjs';

export interface GloYear {
  year: number;
  areaKm2: number;
  uncertaintyKm2: number;
  window: [string, string];
  outlier: boolean;
}

export interface GloLake {
  gloId: string;
  otherGloIdsInOutline: string[];
  years: GloYear[];
}

interface GloFile {
  source: string;
  citation: string;
  file: string;
  matching: string;
  extractedAt: string;
  lakes: Record<string, GloLake>;
}

export interface GloComparison {
  ranAt: string;
  years: string;
  method: string;
  source: string;
  counts: { compared: number; agree: number; disagree: number; cannotCompute: number; cannotComputeShorelineHidden: number; cannotComputeNearResolutionLimit: number };
  rows: { lakeId: string; name: string | null; verdict: string; reason: 'shoreline_usually_hidden' | 'near_resolution_limit' | null; diff: number | null; combined: number | null; sachet: { slope: number | null; ci95: [number, number] | null }; glo: { slope: number; ci95: [number, number] } | null }[];
}

/** One scan body's dates by state, out of the dates the scan used (each date has exactly one state). */
export interface CoverageBody {
  id: string;
  /** Distance from the GLO lake's centre to the body's outline (0 = the centre lies inside it). */
  distanceM: number;
  removedBy: string;
  yearsWithWater: number[];
  dates: { exactSeasonWater: number; lowerBoundSeasonWater: number; iceCoveredWinter: number; frozen: number; partlyFrozen: number; obscured: number; notSeparable: number; noResult: number; clearNoWater: number };
}

/** A GLO lake the scan did not re-find, with the reason recorded when the scan was analysed. */
export interface CoverageMissedLake {
  gloId: string;
  lon: number;
  lat: number;
  maxAreaKm2: number;
  elevationM: number;
  reason: 'not_separable' | 'merged_body' | 'frozen' | 'no_water_under_current_rules' | 'winter_only';
  reasonText: string;
  reasonSource: string;
  bodies: CoverageBody[];
}

export interface CoverageArea {
  name: string;
  tileId: string;
  bbox: [number, number, number, number];
  scanId: string;
  sentToReview: boolean;
  widthKm: number;
  heightKm: number;
  datesUsed: number;
  glo: {
    minAreaKm2: number;
    matchBufferM: number;
    inTile: number;
    located: number;
    refound?: number;
    of?: number;
    notRefound?: CoverageMissedLake[];
    notLocated?: { gloId: string; lon: number; lat: number; maxAreaKm2: number; elevationM: number }[];
  };
}

/** public/reference/discovery-coverage.json (built by scripts/reference/build-discovery-coverage.mjs). */
export interface DiscoveryCoverage {
  builtAt: string;
  note: string;
  gloSource: string;
  rules: string;
  sources: { file: string; sha256?: string; lines?: string; what: string }[];
  limits: { tileSizeDeg: number; minElevationM: number; maxElevationM: number; minAreaKm2: number; decisionSeasonMonths: number[]; glacierAdjacencyM: number };
  tiles: CoverageArea[];
}

/**
 * Independent reference data shipped with the viewer (public/reference). GLO yearly lake areas
 * (Rawlins et al. 2025), matched to registry lakes by outline; see the file for the method.
 */
@Injectable({ providedIn: 'root' })
export class ReferenceData {
  private readonly http = inject(HttpClient);
  private glo$?: Observable<GloFile>;
  private coverage$?: Observable<DiscoveryCoverage>;

  private gloFile(): Observable<GloFile> {
    this.glo$ ??= this.http.get<GloFile>('/reference/glo-yearly-areas.json').pipe(shareReplay({ bufferSize: 1, refCount: false }));
    return this.glo$;
  }

  /** Sachet vs GLO growth-rate comparison, as published by `npm run compare-glo -- --publish`. */
  gloComparison(): Observable<GloComparison> {
    return this.http.get<GloComparison>('/reference/glo-comparison.json');
  }

  /** Where the discovery scan has looked, its limits, and the known lakes it did not re-find (from run reports). */
  discoveryCoverage(refresh = false): Observable<DiscoveryCoverage> {
    if (refresh || !this.coverage$) this.coverage$ = this.http.get<DiscoveryCoverage>('/reference/discovery-coverage.json').pipe(shareReplay({ bufferSize: 1, refCount: false }));
    return this.coverage$;
  }

  /** GLO yearly areas for a lake plus the file's provenance, or null years when it has no match. */
  glo(lakeId: string): Observable<{ lake: GloLake | null; source: string; citation: string; matching: string }> {
    return this.gloFile().pipe(map((f) => ({ lake: f.lakes[lakeId] ?? null, source: f.source, citation: f.citation, matching: f.matching })));
  }
}
