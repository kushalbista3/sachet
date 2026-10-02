/**
 * Read-only summaries for the Overview page and the top bar. One aggregation over the current-
 * method time series gives every lake's record count, first record, last clear observation and
 * latest measured area; open flags and lake outlines come from their own collections.
 */
import mongoose from 'mongoose';
import { CURRENT_METHOD } from '@sachet/shared';
import { CandidateModel } from '../models/candidate.model.js';
import { GrowthFlagModel } from '../models/growthFlag.model.js';
import { LakeModel } from '../models/lake.model.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { MeasurementMarkModel } from '../models/measurementMark.model.js';
import { ReviewModel } from '../models/review.model.js';
import { withLakeName } from '../registry/lakeNames.js';

/** A lake is "not clearly seen" when its last clear observation is older than this. */
export const RECENT_CLEAR_DAYS = 60;
/** A history counts as built once it reaches back before this date (Level-2A starts in 2016). */
export const HISTORY_BUILT_BEFORE = '2017-07-01';
const DAY = 86_400_000;

export interface LatestStored {
  storedAt: string;
  measurementId: string;
  lakeId: string;
  acquiredAt: string;
  sceneId: string;
  method: { name: string; version: string };
}

/** The most recently stored measurement (by its ObjectId creation time), or null when none exist. */
export async function latestMeasurementStored(): Promise<LatestStored | null> {
  const [top] = await MeasurementModel.aggregate<{ maxId: mongoose.Types.ObjectId }>([{ $group: { _id: null, maxId: { $max: '$_id' } } }]);
  if (!top?.maxId) return null;
  const m = await MeasurementModel.findById(top.maxId, { meta: 1, acquiredAt: 1, sceneId: 1, method: { name: 1, version: 1 } }).lean();
  if (!m) return null;
  return {
    storedAt: top.maxId.getTimestamp().toISOString(),
    measurementId: String(top.maxId),
    lakeId: m.meta.lakeId,
    acquiredAt: new Date(m.acquiredAt).toISOString(),
    sceneId: m.sceneId,
    method: { name: m.method.name, version: m.method.version },
  };
}

type PerLake = {
  _id: string;
  records: number;
  first: Date;
  lastClear: Date | null;
  latest: { d: Date; a: number; s: number | null; b: string | null; st: string; r: string | null; id: mongoose.Types.ObjectId; sc: string } | null;
};

export async function overviewSummary(now = new Date()) {
  const invalid = (await MeasurementMarkModel.find({ kind: 'invalid' }, { measurementId: 1 }).lean()).map((x) => x.measurementId);
  const [lakes, per, flags, candidates, latestStored, flagReviews] = await Promise.all([
    LakeModel.find({}, { _id: 0, lakeId: 1, origin: 1, status: 1, name: 1, basin: 1, country: 1, elevationM: 1, centroid: 1, referenceGeometry: 1 }).sort({ lakeId: 1 }).lean(),
    MeasurementModel.aggregate<PerLake>([
      { $match: { 'method.name': CURRENT_METHOD.name, 'method.version': CURRENT_METHOD.version, _id: { $nin: invalid } } },
      { $project: { lakeId: '$meta.lakeId', acquiredAt: 1, areaM2: 1, status: 1, reason: 1, areaBound: 1, sceneId: 1, sigma: '$uncertainty.areaUncertaintyM2' } },
      {
        $group: {
          _id: '$lakeId',
          records: { $sum: 1 },
          first: { $min: '$acquiredAt' },
          lastClear: { $max: { $cond: [{ $in: ['$status', ['ok', 'partial']] }, '$acquiredAt', null] } },
          areas: { $push: { $cond: [{ $ne: ['$areaM2', null] }, { d: '$acquiredAt', a: '$areaM2', s: '$sigma', b: '$areaBound', st: '$status', r: '$reason', id: '$_id', sc: '$sceneId' }, '$$REMOVE'] } },
        },
      },
      { $project: { records: 1, first: 1, lastClear: 1, latest: { $last: { $sortArray: { input: '$areas', sortBy: { d: 1 } } } } } },
    ]).allowDiskUse(true),
    GrowthFlagModel.find({ status: 'flagged_for_review' }, { 'evidence.geometry': 0 }).lean(),
    CandidateModel.countDocuments({}),
    latestMeasurementStored(),
    ReviewModel.find({ 'subject.kind': 'growth_flag' }).sort({ recordedAt: 1, _id: 1 }).lean(),
  ]);
  const byLake = new Map(per.map((p) => [p._id, p]));
  // Each open flag with its reviews (a review names a flag by its content: lake, type, rule set, period).
  const iso = (d: Date | string) => new Date(d).toISOString();
  const reviewsOf = (f: (typeof flags)[number]) =>
    flagReviews.filter((r) => r.subject.lakeId === f.lakeId && r.subject.flag?.type === f.type && r.subject.flag.ruleSet === f.ruleSet && iso(r.subject.flag.periodStart) === iso(f.periodStart) && iso(r.subject.flag.periodEnd) === iso(f.periodEnd));
  const flagsByLake = new Map<string, ((typeof flags)[number] & { reviews: typeof flagReviews })[]>();
  for (const f of flags) if (f.lakeId) flagsByLake.set(f.lakeId, [...(flagsByLake.get(f.lakeId) ?? []), { ...f, reviews: reviewsOf(f) }]);

  return {
    generatedAt: now.toISOString(),
    method: CURRENT_METHOD,
    recentClearDays: RECENT_CLEAR_DAYS,
    historyBuiltBefore: HISTORY_BUILT_BEFORE,
    latestMeasurementStored: latestStored,
    candidates: { total: candidates },
    lakes: lakes.map((l) => {
      const p = byLake.get(l.lakeId);
      const lastClear = p?.lastClear ? new Date(p.lastClear) : null;
      return {
        ...withLakeName(l),
        records: p?.records ?? 0,
        firstRecord: p ? new Date(p.first).toISOString() : null,
        historyBuilt: !!p && new Date(p.first).toISOString() < HISTORY_BUILT_BEFORE,
        lastClear: lastClear ? lastClear.toISOString().slice(0, 10) : null,
        daysSinceLastClear: lastClear ? Math.floor((now.getTime() - lastClear.getTime()) / DAY) : null,
        latest: p?.latest
          ? { measurementId: String(p.latest.id), date: new Date(p.latest.d).toISOString(), areaM2: p.latest.a, sigmaM2: p.latest.s ?? null, bound: p.latest.b === 'lower_bound' ? 'lower_bound' : 'exact', status: p.latest.st, reason: p.latest.r, sceneId: p.latest.sc }
          : null,
        flags: flagsByLake.get(l.lakeId) ?? [],
      };
    }),
  };
}

/** Short in-process cache: the summary changes only when a run stores new records. */
const CACHE_MS = 30_000;
let cached: { at: number; value: Awaited<ReturnType<typeof overviewSummary>> } | null = null;
export async function overviewSummaryCached(now = new Date()) {
  if (cached && now.getTime() - cached.at < CACHE_MS) return { ...cached.value, cachedForSeconds: Math.round((now.getTime() - cached.at) / 1000) };
  const value = await overviewSummary(now);
  cached = { at: now.getTime(), value };
  return { ...value, cachedForSeconds: 0 };
}
export function clearOverviewCache(): void {
  cached = null;
}
