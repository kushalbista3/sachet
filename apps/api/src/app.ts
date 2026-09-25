import express from 'express';
import { errorHandler } from './http/errors.js';
import { candidatesRouter } from './routes/candidates.routes.js';
import { healthRouter } from './routes/health.routes.js';
import { lineageRouter } from './routes/lineage.routes.js';
import { lakesRouter } from './routes/lakes.routes.js';
import { measurementsRouter } from './routes/measurements.routes.js';
import { overviewRouter } from './routes/overview.routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/health', healthRouter);
  app.use('/api/lakes', lakesRouter);
  app.use('/api/measurements', measurementsRouter);
  app.use('/api/candidates', candidatesRouter);
  app.use('/api/lineage', lineageRouter);
  app.use('/api', overviewRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));
  app.use(errorHandler);
  return app;
}
