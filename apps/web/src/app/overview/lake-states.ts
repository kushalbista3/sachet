import type { LakeGeometry, LakeSummary } from '@sachet/shared';
import type { OverviewLake } from '../core/api.service';
import type { Flag } from '../core/flags';

/** Default for "not clearly seen"; the Overview uses the value the API sends (recentClearDays). */
export const RECENT_CLEAR_DAYS = 60;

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

export function conditionOf(s: Pick<LakeState, 'historyBuilt' | 'flags' | 'daysSinceLastClear'>, recentDays = RECENT_CLEAR_DAYS): LakeCondition {
  if (s.flags.length > 0) return 'flagged';
  if (!s.historyBuilt) return 'not_built';
  if (s.daysSinceLastClear === null || s.daysSinceLastClear > recentDays) return 'not_recent';
  return 'normal';
}

/** A lake's state from the Overview summary (GET /api/overview). */
export function fromOverview(o: OverviewLake, recentDays = RECENT_CLEAR_DAYS): LakeState {
  const lake: LakeSummary = { lakeId: o.lakeId, origin: o.origin, status: o.status, name: o.name, basin: o.basin, country: o.country, elevationM: o.elevationM, centroid: o.centroid };
  const partial = {
    lake, geometry: o.referenceGeometry ?? null, historyBuilt: o.historyBuilt, records: o.records,
    latest: o.latest ? { date: o.latest.date, areaM2: o.latest.areaM2, sigmaM2: o.latest.sigmaM2, bound: o.latest.bound, status: o.latest.status } : null,
    lastClear: o.lastClear, daysSinceLastClear: o.daysSinceLastClear, flags: o.flags, errors: [] as string[],
  };
  return { ...partial, condition: conditionOf(partial, recentDays) };
}
