import { Router } from 'express';
import mongoose from 'mongoose';
import { CANDIDATE_STATUSES, type CandidateStatus } from '@sachet/shared';
import { HttpError } from '../http/errors.js';
import { CandidateModel } from '../models/candidate.model.js';
import { listCandidates } from '../services/candidate.service.js';
import { candidateCards } from '../services/card.service.js';
import { requireMongo } from '../services/measurement.service.js';
import { reviewCandidate } from '../services/review.service.js';

// The reviewer's name is free text. Every POST has passed the review guard (app.ts): without the
// review password the API is view-only.
export const candidatesRouter = Router();

candidatesRouter.get('/', async (req, res) => {
  requireMongo();
  const status = req.query['status'] as CandidateStatus | undefined;
  if (status !== undefined && !CANDIDATE_STATUSES.includes(status)) {
    throw new HttpError(400, 'invalid_status', `status must be one of ${CANDIDATE_STATUSES.join(', ')}`);
  }
  const items = await listCandidates(status);
  res.json({ items });
});

/** Every candidate with its review card (confidence, priority, last clear observation) and its reviews. */
candidatesRouter.get('/cards', async (_req, res) => {
  requireMongo();
  res.json(await candidateCards());
});

candidatesRouter.get('/:id', async (req, res) => {
  requireMongo();
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(400, 'invalid_id', 'Invalid candidate id');
  const c = await CandidateModel.findById(req.params.id).lean();
  if (!c) throw new HttpError(404, 'candidate_not_found', 'No such candidate');
  res.json(c);
});

// Both go through reviewCandidate, so every decision also leaves an append-only review record.
candidatesRouter.post('/:id/confirm', async (req, res) => {
  requireMongo();
  const { reviewer, reason } = (req.body ?? {}) as Record<string, unknown>;
  const r = await reviewCandidate(req.params.id, 'confirm', reviewer, reason);
  const promotion = (r as { promotion?: { created: boolean } }).promotion;
  res.status(promotion?.created ? 201 : 200).json(promotion);
});

candidatesRouter.post('/:id/dismiss', async (req, res) => {
  requireMongo();
  const { reviewer, reason } = (req.body ?? {}) as Record<string, unknown>;
  await reviewCandidate(req.params.id, 'dismiss', reviewer, reason);
  res.json(await CandidateModel.findById(req.params.id).lean());
});
