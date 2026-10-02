import { Router } from 'express';
import { coverageSummaryCached } from '../services/coverage.service.js';
import { requireMongo } from '../services/measurement.service.js';
import { latestMeasurementStored, overviewSummaryCached } from '../services/overview.service.js';

/** Read-only summaries: GET /api/overview (all lakes, one request), GET /api/status, GET /api/coverage. */
export const overviewRouter = Router();

overviewRouter.get('/overview', async (_req, res) => {
  requireMongo();
  res.json(await overviewSummaryCached());
});

overviewRouter.get('/status', async (_req, res) => {
  requireMongo();
  res.json({ latestMeasurementStored: await latestMeasurementStored() });
});

/** What has been scanned and measured, and every kind of gap, from stored data. */
overviewRouter.get('/coverage', async (_req, res) => {
  requireMongo();
  res.json(await coverageSummaryCached());
});
