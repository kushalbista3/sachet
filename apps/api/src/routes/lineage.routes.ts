import { Router } from 'express';
import { mergeLakes, splitLake } from '../services/lineage.service.js';
import { requireMongo } from '../services/measurement.service.js';

// The reviewer's name is free text. Both routes have passed the review guard (app.ts): without
// the review password the API is view-only.
export const lineageRouter = Router();

lineageRouter.post('/merge', async (req, res) => {
  requireMongo();
  const b = (req.body ?? {}) as Record<string, unknown>;
  res.status(201).json(
    await mergeLakes({
      parentLakeIds: b['parentLakeIds'],
      geometrySource: b['geometrySource'],
      effectiveDate: b['effectiveDate'],
      reviewer: b['reviewer'],
      reason: b['reason'],
    }),
  );
});

lineageRouter.post('/split', async (req, res) => {
  requireMongo();
  const b = (req.body ?? {}) as Record<string, unknown>;
  res.status(201).json(
    await splitLake({
      parentLakeId: b['parentLakeId'],
      childGeometrySources: b['childGeometrySources'],
      effectiveDate: b['effectiveDate'],
      reviewer: b['reviewer'],
      reason: b['reason'],
    }),
  );
});
