import { Router } from 'express';
import { s2SceneTiles } from '../ee/earthEngine.service.js';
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
  res.json(await load(req.params.id));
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
