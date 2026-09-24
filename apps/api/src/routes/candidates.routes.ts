import { Router } from 'express';
import mongoose from 'mongoose';
import { CANDIDATE_STATUSES, type CandidateStatus } from '@sachet/shared';
import { HttpError } from '../http/errors.js';
import { CandidateModel } from '../models/candidate.model.js';
import { dismissCandidate, promoteCandidate } from '../services/candidate.service.js';
import { requireMongo } from '../services/measurement.service.js';

// Reviewer is free text: there is no authentication yet, so any API caller can review.
export const candidatesRouter = Router();

candidatesRouter.get('/', async (req, res) => {
  requireMongo();
  const status = req.query['status'] as CandidateStatus | undefined;
  if (status !== undefined && !CANDIDATE_STATUSES.includes(status)) {
    throw new HttpError(400, 'invalid_status', `status must be one of ${CANDIDATE_STATUSES.join(', ')}`);
  }
  const items = await CandidateModel.find(status ? { status } : {}, { observations: 0 }).sort({ firstDetectedAt: 1 }).limit(1000).lean();
  res.json({ items });
});

candidatesRouter.get('/:id', async (req, res) => {
  requireMongo();
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(400, 'invalid_id', 'Invalid candidate id');
  const c = await CandidateModel.findById(req.params.id).lean();
  if (!c) throw new HttpError(404, 'candidate_not_found', 'No such candidate');
  res.json(c);
});

candidatesRouter.post('/:id/confirm', async (req, res) => {
  requireMongo();
  const { reviewer, reason } = (req.body ?? {}) as Record<string, unknown>;
  const result = await promoteCandidate(req.params.id, reviewer, reason);
  res.status(result.created ? 201 : 200).json(result);
});

candidatesRouter.post('/:id/dismiss', async (req, res) => {
  requireMongo();
  const { reviewer, reason } = (req.body ?? {}) as Record<string, unknown>;
  res.json(await dismissCandidate(req.params.id, reviewer, reason));
});
