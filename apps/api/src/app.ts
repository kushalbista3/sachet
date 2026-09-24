import express from 'express';
import { healthRouter } from './routes/health.routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/health', healthRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
  return app;
}
