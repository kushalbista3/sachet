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

/**
 * Independent reference data shipped with the viewer (public/reference). GLO yearly lake areas
 * (Rawlins et al. 2025), matched to registry lakes by outline; see the file for the method.
 */
@Injectable({ providedIn: 'root' })
export class ReferenceData {
  private readonly http = inject(HttpClient);
  private glo$?: Observable<GloFile>;

  private gloFile(): Observable<GloFile> {
    this.glo$ ??= this.http.get<GloFile>('/reference/glo-yearly-areas.json').pipe(shareReplay({ bufferSize: 1, refCount: false }));
    return this.glo$;
  }

  /** Sachet vs GLO growth-rate comparison, as published by `npm run compare-glo -- --publish`. */
  gloComparison(): Observable<GloComparison> {
    return this.http.get<GloComparison>('/reference/glo-comparison.json');
  }

  /** GLO yearly areas for a lake plus the file's provenance, or null years when it has no match. */
  glo(lakeId: string): Observable<{ lake: GloLake | null; source: string; citation: string; matching: string }> {
    return this.gloFile().pipe(map((f) => ({ lake: f.lakes[lakeId] ?? null, source: f.source, citation: f.citation, matching: f.matching })));
  }
}
