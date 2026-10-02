import { Router } from 'express';
import mongoose from 'mongoose';
import { HttpError } from '../http/errors.js';
import type { ReviewGuard } from '../http/reviewGuard.js';
import { listReviews, reviewCandidate, reviewFlag } from '../services/review.service.js';
import { requireMongo } from '../services/measurement.service.js';

/**
 * Review actions (append-only records) and the read-only switch.
 *   GET  /api/review/status   is a review password set on this server? (never anything about it)
 *   POST /api/review/unlock   204 when the password in the header is right; does nothing else
 *   GET  /api/reviews         ?candidateId= or ?lakeId=: the subject's reviews, oldest first
 *   POST /api/reviews         { subject: { kind: 'candidate', candidateId } | { kind: 'growth_flag', flagId }, action, reviewer, text }
 * Every POST has already passed the review guard in app.ts.
 */
export function reviewsRouter(guard: ReviewGuard): Router {
  const r = Router();

  r.get('/review/status', (_req, res) => {
    res.json({ configured: guard.configured });
  });

  r.post('/review/unlock', (_req, res) => {
    res.status(204).end();
  });

  r.get('/reviews', async (req, res) => {
    requireMongo();
    const { candidateId, lakeId } = req.query as Record<string, unknown>;
    if (typeof candidateId === 'string' && candidateId) {
      if (!mongoose.isValidObjectId(candidateId)) throw new HttpError(400, 'invalid_id', 'Invalid candidate id');
      res.json({ items: await listReviews({ candidateId }) });
    } else if (typeof lakeId === 'string' && lakeId) {
      res.json({ items: await listReviews({ lakeId }) });
    } else {
      throw new HttpError(400, 'invalid_query', 'Give candidateId or lakeId');
    }
  });

  r.post('/reviews', async (req, res) => {
    requireMongo();
    const b = (req.body ?? {}) as { subject?: { kind?: unknown; candidateId?: unknown; flagId?: unknown }; action?: unknown; reviewer?: unknown; text?: unknown };
    const s = b.subject ?? {};
    if (s.kind === 'candidate' && typeof s.candidateId === 'string') {
      res.status(201).json(await reviewCandidate(s.candidateId, b.action, b.reviewer, b.text));
    } else if (s.kind === 'growth_flag' && typeof s.flagId === 'string') {
      res.status(201).json(await reviewFlag(s.flagId, b.action, b.reviewer, b.text));
    } else {
      throw new HttpError(400, 'invalid_review', 'subject must be { kind: "candidate", candidateId } or { kind: "growth_flag", flagId }');
    }
  });

  return r;
}
