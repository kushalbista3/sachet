import { Router } from 'express';
import { HttpError } from '../http/errors.js';
import { LakeModel } from '../models/lake.model.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { lineageOf } from '../services/lineage.service.js';
import { measureLakeS2, parseDate, requireMongo } from '../services/measurement.service.js';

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
  res.json({ total, skip, limit, items });
});

lakesRouter.get('/:lakeId', async (req, res) => {
  requireMongo();
  const lake = await LakeModel.findOne({ lakeId: req.params.lakeId }, { _id: 0, monitoredRegion: 0 }).lean();
  if (!lake) throw new HttpError(404, 'lake_not_found', `No lake with lakeId "${req.params.lakeId}"`);
  res.json(lake);
});

/** Summary list; full provenance and polygon via GET /api/measurements/:id. */
lakesRouter.get('/:lakeId/measurements', async (req, res) => {
  requireMongo();
  const items = await MeasurementModel.find({ 'meta.lakeId': req.params.lakeId }, { waterGeometry: 0, 'method.params': 0 })
    .sort({ acquiredAt: -1 })
    .lean();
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
