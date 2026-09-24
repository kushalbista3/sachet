import type { LakeGeometry, LakeSummary } from '@sachet/shared';
import { catchError, forkJoin, from, map, mergeMap, of, type Observable } from 'rxjs';
import type { ApiService } from '../core/api.service';
import type { Flag } from '../core/flags';

/** A lake counts as "not clearly seen" when its last clear observation is older than this. */
export const RECENT_CLEAR_DAYS = 60;

/**
 * A lake's history counts as built once the time series reaches back to the start of the
 * Sentinel-2 Level-2A record (first scenes in 2016). Before the background run reaches a lake it
 * has at most a few test measurements, all from 2023.
 */
const HISTORY_START_BEFORE = '2017-07-01';

export type LakeCondition = 'flagged' | 'not_recent' | 'normal' | 'not_built';

export interface LatestArea {
  date: string;
  areaM2: number;
  sigmaM2: number | null;
  bound: 'exact' | 'lower_bound';
  status: string;
}

export interface LakeState {
  lake: LakeSummary;
  geometry: LakeGeometry | null;
  historyBuilt: boolean;
  records: number;
  latest: LatestArea | null;
  lastClear: string | null;
  daysSinceLastClear: number | null;
  flags: Flag[];
  condition: LakeCondition;
  /** Parts that failed to load (shown, never read as "nothing there"). */
  errors: string[];
}

type Series = { points: { date: string; status: string; areaM2: number | null; sigmaM2: number | null; areaBound: string | null }[]; gaps: { lastClear: string | null; daysSinceLastClear: number | null } };

export function conditionOf(s: Pick<LakeState, 'historyBuilt' | 'flags' | 'daysSinceLastClear'>): LakeCondition {
  if (s.flags.length > 0) return 'flagged';
  if (!s.historyBuilt) return 'not_built';
  if (s.daysSinceLastClear === null || s.daysSinceLastClear > RECENT_CLEAR_DAYS) return 'not_recent';
  return 'normal';
}

/** Loads outline, time series and flags for each lake (read-only, four lakes at a time), emitting each as it completes. */
export function loadLakeStates(api: ApiService, lakes: LakeSummary[]): Observable<LakeState> {
  return from(lakes).pipe(
    mergeMap(
      (lake) => {
        const errors: string[] = [];
        const soft = <T>(o: Observable<T>, what: string, fallback: T) => o.pipe(catchError(() => { errors.push(what); return of(fallback); }));
        return forkJoin({
          detail: soft(api.lake(lake.lakeId).pipe(map((l) => l.referenceGeometry as LakeGeometry)), 'outline', null),
          series: soft<Series | null>(api.timeseries(lake.lakeId), 'time series', null),
          flags: soft(api.flags(lake.lakeId).pipe(map((r) => r.items.filter((f) => f.status === 'flagged_for_review'))), 'flags', [] as Flag[]),
        }).pipe(
          map(({ detail, series, flags }): LakeState => {
            const points = series?.points ?? [];
            const historyBuilt = points.some((p) => p.date < HISTORY_START_BEFORE);
            const withArea = points.filter((p) => p.areaM2 != null);
            const last = withArea.at(-1);
            const partial = {
              lake, geometry: detail, historyBuilt, records: points.length, flags, errors,
              latest: last ? { date: last.date, areaM2: last.areaM2!, sigmaM2: last.sigmaM2, bound: (last.areaBound === 'lower_bound' ? 'lower_bound' : 'exact') as LatestArea['bound'], status: last.status } : null,
              lastClear: series?.gaps.lastClear ?? null,
              daysSinceLastClear: series?.gaps.daysSinceLastClear ?? null,
            };
            return { ...partial, condition: conditionOf(partial) };
          }),
        );
      },
      4,
    ),
  );
}
