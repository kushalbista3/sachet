import { Router } from 'express';
import type { HealthResponse } from '@sachet/shared';
import { isMongoConnected, mongoStatus } from '../db/mongo.js';
import { checkCollections, earthEngineHealth } from '../ee/earthEngine.service.js';
import { LakeModel } from '../models/lake.model.js';

export const healthRouter = Router();

/** Always 200: reports each component's status honestly instead of failing the request. */
healthRouter.get('/', async (_req, res) => {
  const earthEngine = await earthEngineHealth();
  const collections = earthEngine.reachable ? await checkCollections() : [];

  let lakeCount: number | null = null;
  if (isMongoConnected()) {
    try {
      lakeCount = await LakeModel.estimatedDocumentCount();
    } catch {
      lakeCount = null;
    }
  }

  const body: HealthResponse = {
    api: 'ok',
    mongo: mongoStatus(),
    earthEngine,
    collections,
    lakeCount,
    checkedAt: new Date().toISOString(),
  };
  res.json(body);
});
