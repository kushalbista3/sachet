import { Router } from 'express';
import { HttpError } from '../http/errors.js';
import { LakeModel } from '../models/lake.model.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { CURRENT_METHOD, isGrowthEligible, reasonsOf } from '@sachet/shared';
import { gapSummary } from '../analysis/growth.js';
import { GROWTH_CONFIG } from '../analysis/config.js';
import { GrowthFlagModel } from '../models/growthFlag.model.js';
import { invalidMarks } from '../models/measurementMark.model.js';
import { lakeCard } from '../services/card.service.js';
import { currentSeries } from '../services/growth.service.js';
import { lineageOf } from '../services/lineage.service.js';
import { withLakeName } from '../registry/lakeNames.js';
import { measureLakeS2, parseDate, requireMongo } from '../services/measurement.service.js';
import { listReviews, reviewMatchesFlag } from '../services/review.service.js';

export const lakesRouter = Router();

const LIST_FIELDS = { _id: 0, lakeId: 1, origin: 1, status: 1, name: 1, basin: 1, country: 1, elevationM: 1, centroid: 1 };

/** All registry lakes, any origin. ?status=ACTIVE|RETIRED and ?origin=... filter. */
lakesRouter.get('/', async (req, res) => {
  requireMongo();
  const filter: Record<string, string> = {};
  for (const k of ['status', 'origin'] as const) if (typeof req.query[k] === 'string') filter[k] = req.query[k];
  const limit = Math.min(Math.max(Number(req.query['limit']) || 500, 1), 5000);
  const skip = Math.max(Number(req.query['skip']) || 0, 0);
  const [items, total] = await Promise.all([
    LakeModel.find(filter, LIST_FIELDS).sort({ lakeId: 1 }).skip(skip).limit(limit).lean(),
    LakeModel.countDocuments(filter),
  ]);
  res.json({ total, skip, limit, items: items.map((l) => withLakeName(l)) });
});

lakesRouter.get('/:lakeId', async (req, res) => {
  requireMongo();
  const lake = await LakeModel.findOne({ lakeId: req.params.lakeId }, { _id: 0, monitoredRegion: 0 }).lean();
  if (!lake) throw new HttpError(404, 'lake_not_found', `No lake with lakeId "${req.params.lakeId}"`);
  res.json(withLakeName(lake));
});

/** Summary list; full provenance and polygon via GET /api/measurements/:id. */
lakesRouter.get('/:lakeId/measurements', async (req, res) => {
  requireMongo();
  const [rows, invalid] = await Promise.all([
    MeasurementModel.find({ 'meta.lakeId': req.params.lakeId }, { waterGeometry: 0, geometryStored: 0, 'method.params': 0, otherParts: 0 }).lean(),
    invalidMarks(req.params.lakeId),
  ]);
  // Sorted in Node (see currentSeries); invalid marks are attached, never hidden from the audit view.
  const items = rows
    .map((m) => ({ ...m, reasons: reasonsOf(m as never), invalid: invalid.get(String(m._id)) ?? null }))
    .sort((a, b) => new Date(b.acquiredAt).getTime() - new Date(a.acquiredAt).getTime());
  res.json({ items });
});

lakesRouter.post('/:lakeId/measurements', async (req, res) => {
  const body = (req.body ?? {}) as { date?: unknown; sensor?: unknown };
  if (body.sensor !== undefined && body.sensor !== 'S2') {
    throw new HttpError(400, 'unsupported_sensor', 'Only sensor "S2" is implemented');
  }
  const date = parseDate(body.date);
  const result = await measureLakeS2(req.params.lakeId, date);
  res.status(result.created ? 201 : 200).json(result);
});

lakesRouter.get('/:lakeId/lineage', async (req, res) => {
  requireMongo();
  if (!(await LakeModel.exists({ lakeId: req.params.lakeId }))) {
    throw new HttpError(404, 'lake_not_found', `No lake with lakeId "${req.params.lakeId}"`);
  }
  res.json({ items: await lineageOf(req.params.lakeId) });
});

/** Time series: current method only (older records stay stored, but are excluded). Gaps are listed, never filled. */
lakesRouter.get('/:lakeId/timeseries', async (req, res) => {
  requireMongo();
  const [exists, series] = await Promise.all([LakeModel.exists({ lakeId: req.params.lakeId }), currentSeries(req.params.lakeId)]);
  if (!exists) throw new HttpError(404, 'lake_not_found', `No lake with lakeId "${req.params.lakeId}"`);
  const points = series.map((m) => ({
    id: String(m._id),
    date: m.acquiredAt,
    sceneId: m.sceneId,
    status: m.status,
    reason: m.reason,
    reasons: reasonsOf(m as never),
    areaM2: m.areaM2,
    sigmaM2: m.uncertainty?.areaUncertaintyM2 ?? null,
    areaBound: m.areaBound ?? null,
    nearResolutionLimit: m.uncertainty?.nearResolutionLimit ?? null,
    degraded: m.quality?.degraded ?? null,
    growthEligible: isGrowthEligible({ ...m, method: CURRENT_METHOD } as never),
  }));
  const clear = points.filter((p) => p.status === 'ok' || p.status === 'partial').map((p) => new Date(p.date));
  res.json({ method: CURRENT_METHOD, points, gaps: gapSummary(clear, new Date()) });
});

/** Change signals flagged for review (never a ranking or a likelihood). */
lakesRouter.get('/:lakeId/flags', async (req, res) => {
  requireMongo();
  // Current flags by default; ?all=1 also returns superseded and reviewed ones (audit view).
  const scope = { $or: [{ lakeId: req.params.lakeId }, { lakeId: null, 'evidence.seenFromLake': req.params.lakeId }] };
  const filter: Record<string, unknown> = req.query['all'] === '1' ? scope : { ...scope, status: 'flagged_for_review' };
  const [items, reviews] = await Promise.all([
    GrowthFlagModel.find(filter, { 'evidence.geometry': 0 }).sort({ periodStart: 1 }).lean(),
    listReviews({ lakeId: req.params.lakeId }),
  ]);
  // A review names a flag by its content (flag ids change on every growth run): attach by that.
  res.json({ ruleSet: GROWTH_CONFIG.ruleSet, items: items.map((f) => ({ ...f, reviews: reviews.filter((r) => reviewMatchesFlag(r as never, f)) })) });
});

/** The lake's review card: measurement confidence, review priority, last clear observation. */
lakesRouter.get('/:lakeId/card', async (req, res) => {
  requireMongo();
  res.json(await lakeCard(req.params.lakeId));
});
