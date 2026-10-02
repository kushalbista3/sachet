import express from 'express';
import { env } from './config/env.js';
import { errorHandler } from './http/errors.js';
import { createReviewGuard } from './http/reviewGuard.js';
import { candidatesRouter } from './routes/candidates.routes.js';
import { healthRouter } from './routes/health.routes.js';
import { lineageRouter } from './routes/lineage.routes.js';
import { lakesRouter } from './routes/lakes.routes.js';
import { measurementsRouter } from './routes/measurements.routes.js';
import { overviewRouter } from './routes/overview.routes.js';
import { reviewsRouter } from './routes/reviews.routes.js';

export interface AppOptions {
  /** The review password (default: REVIEW_PASSWORD from the environment). Undefined = view-only. */
  reviewPassword?: string | undefined;
}

export function createApp(options: AppOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Read-only by default: every request under /api that is not a read needs the review password.
  // The guard reads only the request line and one header, so it runs before any body is parsed.
  const guard = createReviewGuard('reviewPassword' in options ? options.reviewPassword : env.REVIEW_PASSWORD);
  app.use('/api', guard.guard);
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/health', healthRouter);
  app.use('/api/lakes', lakesRouter);
  app.use('/api/measurements', measurementsRouter);
  app.use('/api/candidates', candidatesRouter);
  app.use('/api/lineage', lineageRouter);
  app.use('/api', reviewsRouter(guard));
  app.use('/api', overviewRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));
  app.use(errorHandler);
  return app;
}
