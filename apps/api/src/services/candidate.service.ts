/**
 * Candidates: detected water bodies not in the registry, awaiting human review.
 * Ingestion (called by the discovery scanner, Phase 3), dismissal with suppression,
 * and promotion to a DISCOVERED lake with its observation history carried over.
 */
import mongoose from 'mongoose';
import type { CandidateObservation, CandidateStatus, CandidateType, FilterResult, LakeGeometry, Sensor } from '@sachet/shared';
import { DISCOVERED_ID_PREFIX } from '@sachet/shared';
import { env } from '../config/env.js';
import { HttpError } from '../http/errors.js';
import { CandidateModel } from '../models/candidate.model.js';
import { LakeModel } from '../models/lake.model.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { saveMeasurement } from '../storage/measurementStorage.js';
import { evaluateSuppression, type SuppressionConfig } from '../registry/geometry.js';
import { findRegistryLakesAt, registryGeometryFields } from './registry.service.js';

export type DetectionObservation = Omit<CandidateObservation, 'suppressed' | 'suppression'>;

export interface Detection {
  observation: DetectionObservation;
  type: CandidateType;
  filterResults: FilterResult[];
}

export type IngestOutcome =
  | { outcome: 'registry_lake'; lakeIds: string[] }
  | { outcome: 'confirmed_candidate'; candidateId: string }
  | { outcome: 'suppressed'; candidateId: string; areaChange: number; iou: number }
  | { outcome: 'appended'; candidateId: string }
  | { outcome: 'duplicate'; candidateId: string }
  | { outcome: 'created'; candidateId: string; resurfacedFrom: string[] };

export function suppressionConfig(): SuppressionConfig {
  return { maxAreaChange: env.DISMISSAL_AREA_CHANGE, minIou: env.DISMISSAL_MIN_IOU };
}

export function discoveredLakeId(candidateId: string): string {
  return `${DISCOVERED_ID_PREFIX}${candidateId}`;
}

function requireText(v: unknown, field: string): string {
  if (typeof v !== 'string' || v.trim() === '') throw new HttpError(400, 'invalid_review', `${field} is required`);
  return v.trim();
}

const intersecting = (geometry: LakeGeometry) => ({ $geoIntersects: { $geometry: geometry } });

/**
 * Routes one detection. Order: registry → confirmed candidate → dismissed (suppression)
 * → pending candidate → new candidate. A detection must carry a water polygon.
 */
export async function ingestDetection(d: Detection, cfg: SuppressionConfig = suppressionConfig()): Promise<IngestOutcome> {
  const obs = d.observation;
  const geometry = obs.waterGeometry;
  if (!geometry || (obs.status !== 'ok' && obs.status !== 'partial')) {
    throw new HttpError(400, 'invalid_detection', 'A detection must be an ok/partial observation with a water polygon');
  }

  const registry = await findRegistryLakesAt(geometry);
  if (registry.length) return { outcome: 'registry_lake', lakeIds: registry.map((r) => r.lakeId) };

  const confirmed = await CandidateModel.findOne({ status: 'CONFIRMED', geometry: intersecting(geometry) }, { _id: 1 }).lean();
  if (confirmed) return { outcome: 'confirmed_candidate', candidateId: String(confirmed._id) };

  const dismissed = await CandidateModel.find({ status: 'DISMISSED', dismissedGeometry: intersecting(geometry) }).sort({ _id: 1 }).lean();
  const evaluated = dismissed.map((c) => ({ c, e: evaluateSuppression(geometry, c.dismissedGeometry as LakeGeometry, cfg) }));
  const match = evaluated.filter((x) => x.e.suppress).sort((a, b) => b.e.iou - a.e.iou)[0];
  if (match) {
    const suppression = { areaChange: match.e.areaChange, iou: match.e.iou };
    await CandidateModel.updateOne(
      { _id: match.c._id, 'observations.sceneId': { $ne: obs.sceneId } },
      { $push: { observations: { ...obs, suppressed: true, suppression } } },
      { runValidators: true },
    );
    return { outcome: 'suppressed', candidateId: String(match.c._id), ...suppression };
  }
  const resurfacedFrom = evaluated.filter((x) => x.e.overlaps).map((x) => String(x.c._id));

  const pending = await CandidateModel.findOne({ status: 'PENDING', geometry: intersecting(geometry) }).sort({ firstDetectedAt: 1, _id: 1 });
  if (pending) {
    if (pending.observations.some((o) => o.sceneId === obs.sceneId)) return { outcome: 'duplicate', candidateId: String(pending._id) };
    pending.observations.push({ ...obs, suppressed: false, suppression: null });
    const at = new Date(obs.acquiredAt);
    if (at < pending.firstDetectedAt) pending.firstDetectedAt = at;
    if (at >= pending.lastDetectedAt) {
      pending.lastDetectedAt = at;
      pending.geometry = geometry as never;
      pending.type = d.type;
      pending.filterResults = d.filterResults as never;
    }
    for (const id of resurfacedFrom) if (!pending.resurfacedFrom.includes(id)) pending.resurfacedFrom.push(id);
    await pending.save();
    return { outcome: 'appended', candidateId: String(pending._id) };
  }

  const created = await CandidateModel.create({
    geometry,
    firstDetectedAt: obs.acquiredAt,
    lastDetectedAt: obs.acquiredAt,
    type: d.type,
    filterResults: d.filterResults,
    observations: [{ ...obs, suppressed: false, suppression: null }],
    status: 'PENDING',
    resurfacedFrom,
  });
  return { outcome: 'created', candidateId: String(created._id), resurfacedFrom };
}

async function loadCandidate(candidateId: string) {
  if (!mongoose.isValidObjectId(candidateId)) throw new HttpError(400, 'invalid_id', 'Invalid candidate id');
  const c = await CandidateModel.findById(candidateId);
  if (!c) throw new HttpError(404, 'candidate_not_found', 'No such candidate');
  return c;
}

/** PENDING → DISMISSED. The outline at dismissal is kept for suppression. */
export async function dismissCandidate(candidateId: string, reviewer: unknown, reason: unknown) {
  const who = requireText(reviewer, 'reviewer');
  const why = requireText(reason, 'reason');
  const c = await loadCandidate(candidateId);
  if (c.status !== 'PENDING') throw new HttpError(409, 'not_pending', `Candidate is ${c.status}`);
  const r = await CandidateModel.updateOne(
    { _id: c._id, status: 'PENDING' },
    { $set: { status: 'DISMISSED', reviewer: who, reviewedAt: new Date(), reason: why, dismissedGeometry: c.geometry } },
  );
  if (r.modifiedCount !== 1) throw new HttpError(409, 'not_pending', 'Candidate was reviewed concurrently');
  return CandidateModel.findById(c._id).lean();
}

export interface PromotionResult {
  lakeId: string;
  /** False when the promotion had already completed. */
  created: boolean;
  carriedMeasurements: number;
}

/**
 * PENDING → CONFIRMED → DISCOVERED lake, in resumable steps (time-series writes
 * cannot join a transaction). Re-running completes a half-finished promotion and
 * uses the originally recorded reviewer and reason.
 */
export async function promoteCandidate(candidateId: string, reviewer: unknown, reason: unknown): Promise<PromotionResult> {
  let c = await loadCandidate(candidateId);
  if (c.status === 'DISMISSED') throw new HttpError(409, 'dismissed', 'Dismissed candidates cannot be confirmed');

  if (c.status === 'PENDING') {
    const who = requireText(reviewer, 'reviewer');
    const why = requireText(reason, 'reason');
    const now = new Date();
    const r = await CandidateModel.updateOne(
      { _id: c._id, status: 'PENDING' },
      {
        $set: {
          status: 'CONFIRMED',
          reviewer: who,
          reviewedAt: now,
          reason: why,
          promotion: { lakeId: discoveredLakeId(String(c._id)), startedAt: now, completedAt: null },
        },
      },
    );
    if (r.modifiedCount !== 1) throw new HttpError(409, 'not_pending', 'Candidate was reviewed concurrently');
    c = await loadCandidate(candidateId);
  }

  const promotion = c.promotion!;
  if (promotion.completedAt) {
    const carried = await MeasurementModel.countDocuments({ 'meta.lakeId': promotion.lakeId, 'carriedFrom.candidateId': String(c._id) });
    return { lakeId: promotion.lakeId, created: false, carriedMeasurements: carried };
  }

  // Step 2: the lake (idempotent by lakeId).
  if (!(await LakeModel.exists({ lakeId: promotion.lakeId }))) {
    await LakeModel.create({
      lakeId: promotion.lakeId,
      origin: 'DISCOVERED',
      status: 'ACTIVE',
      name: null,
      ...registryGeometryFields(c.geometry as LakeGeometry),
      referenceGeometrySource: { kind: 'candidate', ref: String(c._id), date: c.lastDetectedAt },
      basin: null,
      country: null,
      elevationM: null,
      inventory: null,
      discovery: {
        candidateId: String(c._id),
        firstDetectedAt: c.firstDetectedAt,
        // Set together with status CONFIRMED in step 1 (enforced by the candidate schema).
        reviewer: c.reviewer!,
        reviewedAt: c.reviewedAt!,
        reason: c.reason!,
      },
      lineage: { mergedFrom: [], splitFrom: null, mergedInto: null, splitInto: [], eventIds: [] },
    });
  }

  // Step 3: carry over observations as measurements (skip any already carried).
  let carried = 0;
  for (const o of c.observations) {
    if (o.suppressed) continue;
    const key = { 'meta.lakeId': promotion.lakeId, sceneId: o.sceneId, 'method.name': o.method.name, 'method.version': o.method.version };
    if (!(await MeasurementModel.exists(key))) {
      const { sensor, suppressed: _s, suppression: _x, ...rest } = o.toObject() as Record<string, unknown> & { sensor: Sensor };
      await saveMeasurement({
        ...rest,
        meta: { lakeId: promotion.lakeId, sensor },
        carriedFrom: { candidateId: String(c._id), promotedAt: promotion.startedAt },
      } as never);
    }
    carried++;
  }

  // Step 4: done.
  await CandidateModel.updateOne({ _id: c._id }, { $set: { 'promotion.completedAt': new Date() } });
  return { lakeId: promotion.lakeId, created: true, carriedMeasurements: carried };
}

/**
 * Candidates without observations, in review order (not a ranking): water not in GLO or Sachet's registry
 * first (candidates from other sources count as such), then lakes GLO already maps; within each,
 * EMERGING before STABLE_NEW (alphabetical on type), then oldest first.
 */
export async function listCandidates(status?: CandidateStatus) {
  return CandidateModel.aggregate([
    { $match: status ? { status } : {} },
    { $project: { observations: 0 } },
    { $addFields: { inGlo: { $cond: [{ $eq: ['$discovery.inventory', 'in_glo_not_registry'] }, 1, 0] } } },
    { $sort: { inGlo: 1, type: 1, firstDetectedAt: 1, _id: 1 } },
    { $limit: 1000 },
    { $project: { inGlo: 0 } },
  ]);
}
