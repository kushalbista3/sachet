/**
 * What Sachet has looked at and what it could not see, from stored data only (read-only):
 *   tiles    the most recent complete discovery scan of each tile (the scan record itself)
 *   records  every current-method measurement record counted by outcome (areas and every kind of gap)
 *   lakes    per registry lake: clear observations, last clear observation, longest gap, and
 *            whether the growth rules can compute a rate (and why not)
 * Nothing is interpolated and nothing is estimated here.
 */
import { CURRENT_METHOD } from '@sachet/shared';
import { GROWTH_CONFIG, GROWTH_PARAMS, REVIEW_TIER_PARAMS } from '../analysis/config.js';
import { gapSummary } from '../analysis/growth.js';
import { DiscoveryScanModel } from '../models/discoveryScan.model.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { MeasurementMarkModel } from '../models/measurementMark.model.js';
import { allLakeEvaluations } from './card.service.js';

interface ScanRow {
  _id: unknown; tileId: string; bbox: number[]; configVersion: string; period: { start: string; end: string }; finishedAt: Date;
  dates: number | null; used: number | null; skippedCloudy: number | null; followed: number; candidates: number; queued: number; unmapped: number; merged: number | null;
  removedByFilter: Record<string, number> | null;
  glo: { inTile: number | null; found: number | null; survived: number | null; minAreaKm2: number | null; missed: { gloId: string; lon: number; lat: number; maxAreaKm2: number; fate?: string }[] | null } | null;
  registry: { inTile: number | null; found: number | null } | null;
}

/** Per tile, its most recent complete scan: the longest imagery period, then the latest to finish. */
async function tileScans() {
  const rows = await DiscoveryScanModel.aggregate<ScanRow>([
    { $match: { finishedAt: { $ne: null }, error: null, 'bodies.followed.0': { $exists: true } } },
    {
      $project: {
        tileId: 1, bbox: 1, configVersion: 1, period: 1, finishedAt: 1,
        dates: '$scenes.dates', used: '$scenes.used', skippedCloudy: '$scenes.skippedCloudy',
        followed: { $size: '$bodies.followed' }, candidates: { $size: '$candidates' },
        queued: { $size: { $filter: { input: '$candidates', as: 'c', cond: { $ne: [{ $ifNull: ['$$c.candidateId', null] }, null] } } } },
        unmapped: { $size: { $filter: { input: '$candidates', as: 'c', cond: { $eq: ['$$c.inventory', 'not_in_glo_or_registry'] } } } },
        merged: '$bodies.merged', removedByFilter: '$bodies.removedByFilter',
        glo: { inTile: '$bodies.locatingCheck.glo.inTile', found: '$bodies.locatingCheck.glo.found', survived: '$bodies.locatingCheck.glo.survived', minAreaKm2: '$bodies.locatingCheck.glo.minAreaKm2', missed: '$bodies.locatingCheck.glo.missed' },
        registry: { inTile: '$bodies.locatingCheck.registry.inTile', found: '$bodies.locatingCheck.registry.found' },
      },
    },
  ]);
  const best = new Map<string, ScanRow>();
  for (const r of rows) {
    const b = best.get(r.tileId);
    if (!b || r.period.end > b.period.end || (r.period.end === b.period.end && r.finishedAt > b.finishedAt)) best.set(r.tileId, r);
  }
  return [...best.values()].sort((a, b) => a.tileId.localeCompare(b.tileId)).map((r) => ({
    scanId: String(r._id), tileId: r.tileId, bbox: r.bbox, rules: r.configVersion, period: r.period, finishedAt: r.finishedAt.toISOString(),
    scansOfTile: rows.filter((x) => x.tileId === r.tileId).length,
    dates: r.dates, datesUsed: r.used, datesSkippedCloudy: r.skippedCloudy, bodies: r.merged, followed: r.followed,
    candidates: r.candidates, unmapped: r.unmapped, inReviewQueue: r.queued, removedByFilter: r.removedByFilter ?? {},
    glo: r.glo ? { minAreaKm2: r.glo.minAreaKm2, inTile: r.glo.inTile, located: r.glo.found, notLocated: (r.glo.missed ?? []).map((m) => ({ gloId: m.gloId, lon: m.lon, lat: m.lat, maxAreaKm2: m.maxAreaKm2 })) } : null,
    registryLakesInTile: r.registry?.inTile ?? null,
  }));
}

/** Every current-method record by status and reason (records marked invalid left out). */
async function recordOutcomes() {
  const invalid = (await MeasurementMarkModel.find({ kind: 'invalid' }, { measurementId: 1 }).lean()).map((x) => x.measurementId);
  const groups = await MeasurementModel.aggregate<{ _id: { status: string; reason: string | null }; n: number }>([
    { $match: { 'method.name': CURRENT_METHOD.name, 'method.version': CURRENT_METHOD.version, _id: { $nin: invalid } } },
    { $group: { _id: { status: '$status', reason: { $ifNull: ['$reason', null] } }, n: { $sum: 1 } } },
  ]).allowDiskUse(true);
  const outcomes = groups.map((g) => ({ status: g._id.status, reason: g._id.reason, records: g.n })).sort((a, b) => b.records - a.records);
  return { total: outcomes.reduce((a, o) => a + o.records, 0), markedInvalid: invalid.length, outcomes };
}

export async function coverageSummary(now = new Date()) {
  const [tiles, records, lakes] = await Promise.all([tileScans(), recordOutcomes(), allLakeEvaluations(now)]);
  const rows = lakes.map((l) => {
    const trend = l.evaluation.confidence.reasons.find((r) => r.key === 'trend')!;
    const gaps = gapSummary(l.clearDates, now);
    return {
      lakeId: l.lake.lakeId, name: l.lake.name ?? null, origin: l.lake.origin,
      areas: l.facts.areas.length, exactAreas: l.facts.areas.filter((a) => a.exact).length,
      hasRate: l.evaluation.trend.slopeKm2PerYear != null, qualifyingYears: l.evaluation.trend.qualifyingYears, trend: trend.text,
      confidence: l.evaluation.confidence.tier,
      clearObservations: gaps.clearObservations, lastClear: gaps.lastClear, daysSinceLastClear: gaps.daysSinceLastClear, longestGap: gaps.longestGap,
    };
  });
  return {
    generatedAt: now.toISOString(),
    method: `${CURRENT_METHOD.name}@${CURRENT_METHOD.version}`,
    growthRuleSet: GROWTH_CONFIG.ruleSet,
    tiersVersion: REVIEW_TIER_PARAMS.version,
    /** The growth rules' window, e.g. "2021–2025". */
    window: lakes[0]?.evaluation.window ?? `${now.getUTCFullYear() - GROWTH_PARAMS.sustainedYears}–${now.getUTCFullYear() - 1}`,
    tiles,
    records,
    lakes: { total: rows.length, withoutRate: rows.filter((r) => !r.hasRate).length, rows },
  };
}

/** Short in-process cache: the summary changes only when a run stores new records or a scan finishes. */
const CACHE_MS = 60_000;
let cached: { at: number; value: Awaited<ReturnType<typeof coverageSummary>> } | null = null;
export async function coverageSummaryCached(now = new Date()) {
  if (cached && now.getTime() - cached.at < CACHE_MS) return cached.value;
  const value = await coverageSummary(now);
  cached = { at: now.getTime(), value };
  return value;
}
export function clearCoverageCache(): void {
  cached = null;
}
