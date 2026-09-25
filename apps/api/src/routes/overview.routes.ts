import { Router } from 'express';
import { requireMongo } from '../services/measurement.service.js';
import { latestMeasurementStored, overviewSummaryCached } from '../services/overview.service.js';

/** Read-only summaries: GET /api/overview (all lakes, one request) and GET /api/status. */
export const overviewRouter = Router();

overviewRouter.get('/overview', async (_req, res) => {
  requireMongo();
  res.json(await overviewSummaryCached());
});

overviewRouter.get('/status', async (_req, res) => {
  requireMongo();
  res.json({ latestMeasurementStored: await latestMeasurementStored() });
});
