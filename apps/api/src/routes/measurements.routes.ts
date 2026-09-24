import { Router } from 'express';
import { reasonsOf } from '@sachet/shared';
import { s2SceneTiles } from '../ee/earthEngine.service.js';
import { MeasurementMarkModel } from '../models/measurementMark.model.js';
import { attachGeometry, resolveParams } from '../storage/measurementStorage.js';
import { HttpError } from '../http/errors.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { parseObjectId, requireMongo } from '../services/measurement.service.js';

export const measurementsRouter = Router();

async function load(id: string) {
  requireMongo();
  const m = await MeasurementModel.findById(parseObjectId(id)).lean();
  if (!m) throw new HttpError(404, 'measurement_not_found', 'No such measurement');
  return m;
}

measurementsRouter.get('/:id', async (req, res) => {
  const m = await load(req.params.id);
  const mark = await MeasurementMarkModel.findOne({ measurementId: m._id, kind: 'invalid' }, { _id: 0, reason: 1, markedAt: 1, markedBy: 1 }).lean();
  // Full provenance: shared method config and analysis regions are resolved from their references.
  const params = await resolveParams((m.method?.params ?? {}) as Record<string, unknown>);
  const [full] = await attachGeometry([m as unknown as Record<string, unknown>]);
  const { geometryStored: _stored, ...rest } = full!;
  res.json({ ...rest, method: { ...m.method, params }, reasons: reasonsOf(m as never), invalid: mark ?? null });
});

/** Water polygons of one record (the time-series endpoint omits them to stay fast). */
measurementsRouter.get('/:id/geometry', async (req, res) => {
  requireMongo();
  const found = await MeasurementModel.findById(parseObjectId(req.params.id), { waterGeometry: 1, geometryStored: 1, otherParts: 1, acquiredAt: 1, 'meta.lakeId': 1 }).lean();
  if (!found) throw new HttpError(404, 'measurement_not_found', 'No such measurement');
  const [m] = (await attachGeometry([found as unknown as Record<string, unknown>])) as unknown as (typeof found)[];
  res.json({ id: req.params.id, lakeId: m!.meta.lakeId, acquiredAt: m!.acquiredAt, waterGeometry: m!.waterGeometry ?? null, otherParts: m!.otherParts ?? [] });
});

/** Fresh EE tile URLs for the measurement's own scene (they expire; do not cache). */
measurementsRouter.get('/:id/imagery', async (req, res) => {
  const m = await load(req.params.id);
  if (m.meta.sensor !== 'S2') throw new HttpError(400, 'unsupported_sensor', 'Imagery is implemented for S2 only');
  try {
    res.json({ measurementId: req.params.id, sceneId: m.sceneId, ...(await s2SceneTiles(m.sceneId)) });
  } catch (err) {
    throw new HttpError(502, 'earth_engine_error', err instanceof Error ? err.message : String(err));
  }
});
