/**
 * Reviews of candidates and lake flags (append-only; see review.model.ts). A review record is
 * only ever inserted: it never changes an earlier one and never touches the evidence it is about.
 *
 * Actions on a candidate:
 *   confirm           the candidate joins the registry as a DISCOVERED lake (promoteCandidate)
 *   dismiss           the candidate is dismissed, with a reason (dismissCandidate)
 *   needs_more_data   recorded only: the candidate stays PENDING, so a later detection still
 *                     joins it (a new status would make ingestion open a second candidate)
 *   note              recorded only
 * Actions on a lake flag (confirm, dismiss, needs_more_data, note) are recorded only: the flag
 * document is never changed or deleted by a review. A growth run deletes and re-creates open
 * flags, so the review names the flag by its content and keeps a copy of its evidence.
 */
import mongoose from 'mongoose';
import type { ReviewAction, ReviewSubject } from '@sachet/shared';
import { REVIEW_ACTIONS } from '@sachet/shared';
import { HttpError } from '../http/errors.js';
import { CandidateModel } from '../models/candidate.model.js';
import { DiscoveryScanModel } from '../models/discoveryScan.model.js';
import { GrowthFlagModel } from '../models/growthFlag.model.js';
import { ReviewModel } from '../models/review.model.js';
import { dismissCandidate, promoteCandidate, scanBodyOf } from './candidate.service.js';
import { clearCoverageCache } from './coverage.service.js';
import { clearOverviewCache } from './overview.service.js';

export interface NewReview {
  subject: ReviewSubject;
  action: ReviewAction;
  reviewer: unknown;
  /** The note, or the reason for the action. */
  text: unknown;
  /** When the review took place; defaults to the time of recording. */
  reviewedAt?: Date;
  evidence?: Record<string, unknown> | null;
  snapshot?: Record<string, unknown> | null;
  recordedBy: 'api' | 'script';
}

function requireText(v: unknown, field: string): string {
  if (typeof v !== 'string' || v.trim() === '') throw new HttpError(400, 'invalid_review', `${field} is required`);
  return v.trim();
}
const requireAction = (a: unknown): ReviewAction => {
  if (!REVIEW_ACTIONS.includes(a as ReviewAction)) throw new HttpError(400, 'invalid_review', `action must be one of ${REVIEW_ACTIONS.join(', ')}`);
  return a as ReviewAction;
};

/** Adds one review record. Nothing else is written or changed. */
export async function addReview(r: NewReview, now = new Date()) {
  requireAction(r.action);
  const reviewer = requireText(r.reviewer, 'reviewer');
  const text = requireText(r.text, r.action === 'note' ? 'note text' : 'reason');
  if (r.subject.kind === 'candidate' && !r.subject.candidateId) throw new HttpError(400, 'invalid_review', 'a candidate review names the candidate');
  if (r.subject.kind === 'growth_flag' && (!r.subject.lakeId || !r.subject.flag)) throw new HttpError(400, 'invalid_review', 'a flag review names the lake and the flag');
  const reviewedAt = r.reviewedAt ?? now;
  if (Number.isNaN(reviewedAt.getTime()) || reviewedAt.getTime() > now.getTime()) throw new HttpError(400, 'invalid_review', 'the review date must be a date that is not in the future');
  const created = await ReviewModel.create({
    subject: r.subject, action: r.action, reviewer, reviewedAt, recordedAt: now, text,
    evidence: r.evidence ?? null, snapshot: r.snapshot ?? null, recordedBy: r.recordedBy,
  });
  return created.toObject();
}

/** A subject's reviews in the order they were recorded (oldest first). */
export async function listReviews(of: { candidateId: string } | { lakeId: string }) {
  const filter = 'candidateId' in of ? { 'subject.candidateId': of.candidateId } : { 'subject.lakeId': of.lakeId };
  return ReviewModel.find(filter).sort({ recordedAt: 1, _id: 1 }).lean();
}

/** The scan body a candidate was queued from, read from its own observations and the scan record. */
async function bodyOfCandidate(candidateId: string): Promise<ReviewSubject['body']> {
  const c = await CandidateModel.findById(candidateId, { 'observations.method': 1 }).lean();
  const ids = (c?.observations ?? []).map((o) => scanBodyOf(o as never)).filter((b): b is { scanId: string; bodyId: string } => !!b);
  const last = ids.at(-1);
  if (!last || !mongoose.isValidObjectId(last.scanId)) return null;
  const scan = (await DiscoveryScanModel.findById(last.scanId, { 'bodies.followed': 1 }).lean()) as unknown as { bodies?: { followed?: { id: string; bodyKey: string }[] } } | null;
  const bodyKey = scan?.bodies?.followed?.find((f) => f.id === last.bodyId)?.bodyKey;
  return bodyKey ? { scanId: last.scanId, bodyId: last.bodyId, bodyKey } : null;
}

/**
 * One review action on a candidate. confirm and dismiss change the candidate's state first
 * (one-way, PENDING only), then the record is added; needs_more_data and note only add a record,
 * whatever the candidate's state. Returns the stored review and what the action did.
 */
export async function reviewCandidate(candidateId: string, action: unknown, reviewer: unknown, text: unknown, now = new Date()) {
  const act = requireAction(action);
  const who = requireText(reviewer, 'reviewer');
  const why = requireText(text, act === 'note' ? 'note text' : 'reason');
  if (!mongoose.isValidObjectId(candidateId)) throw new HttpError(400, 'invalid_id', 'Invalid candidate id');
  if (!(await CandidateModel.exists({ _id: candidateId }))) throw new HttpError(404, 'candidate_not_found', 'No such candidate');
  const body = await bodyOfCandidate(candidateId);
  let result: Record<string, unknown> | null = null;
  if (act === 'confirm') {
    const promotion = await promoteCandidate(candidateId, who, why);
    result = { promotion };
    // Confirming a candidate whose promotion had already finished changes nothing, and adds no second record.
    if (!promotion.created) {
      const earlier = await ReviewModel.findOne({ 'subject.candidateId': candidateId, action: 'confirm' }).sort({ recordedAt: 1, _id: 1 }).lean();
      if (earlier) return { review: earlier, ...result };
    }
  } else if (act === 'dismiss') { await dismissCandidate(candidateId, who, why); result = { dismissed: true }; }
  const review = await addReview({ subject: { kind: 'candidate', candidateId, body, lakeId: null, flag: null }, action: act, reviewer: who, text: why, evidence: result, recordedBy: 'api' }, now);
  // A confirm adds a lake and a dismiss changes the queue: the cached summaries are stale.
  clearOverviewCache();
  clearCoverageCache();
  return { review, ...(result ?? {}) };
}

/** One review action on a lake flag: a record only; the flag itself is left exactly as it is. */
export async function reviewFlag(flagId: string, action: unknown, reviewer: unknown, text: unknown, now = new Date()) {
  const act = requireAction(action);
  const who = requireText(reviewer, 'reviewer');
  const why = requireText(text, act === 'note' ? 'note text' : 'reason');
  if (!mongoose.isValidObjectId(flagId)) throw new HttpError(400, 'invalid_id', 'Invalid flag id');
  const f = await GrowthFlagModel.findById(flagId, { 'evidence.geometry': 0 }).lean();
  if (!f) throw new HttpError(404, 'flag_not_found', 'No such flag (a growth run re-creates open flags: reload the page)');
  const lakeId = f.lakeId ?? ((f.evidence as { seenFromLake?: string } | null)?.seenFromLake ?? null);
  if (!lakeId) throw new HttpError(409, 'flag_without_lake', 'This flag names no lake');
  const review = await addReview({
    subject: { kind: 'growth_flag', candidateId: null, body: null, lakeId, flag: { type: f.type, ruleSet: f.ruleSet, periodStart: f.periodStart.toISOString(), periodEnd: f.periodEnd.toISOString() } },
    action: act, reviewer: who, text: why,
    snapshot: { flagId: String(f._id), status: f.status, reasons: f.reasons, evidence: f.evidence as Record<string, unknown>, thresholds: f.thresholds as Record<string, unknown>, method: f.method, createdAt: (f as { createdAt?: Date }).createdAt ?? null },
    recordedBy: 'api',
  }, now);
  clearOverviewCache(); // the Overview summary carries each open flag's reviews
  return { review };
}

/** Does this review of the lake's flags speak about this flag? (Same type, rule set and period.) */
export function reviewMatchesFlag(r: { subject: { flag?: { type: string; ruleSet: string; periodStart: Date | string; periodEnd: Date | string } | null } }, f: { type: string; ruleSet: string; periodStart: Date | string; periodEnd: Date | string }): boolean {
  const iso = (d: Date | string) => new Date(d).toISOString();
  const k = r.subject.flag;
  return !!k && k.type === f.type && k.ruleSet === f.ruleSet && iso(k.periodStart) === iso(f.periodStart) && iso(k.periodEnd) === iso(f.periodEnd);
}
