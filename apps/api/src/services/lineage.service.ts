/**
 * Merge / split lineage. A reviewed event creates DERIVED lakes and retires the
 * parents; both sides reference each other and the event. Measurements are never
 * rewritten: each lake's history stays under its own lakeId.
 *
 * Child outlines must come from an observed polygon (a measurement's waterGeometry,
 * or a candidate's detected outline), never drawn by hand.
 */
import { attachGeometry } from '../storage/measurementStorage.js';
import mongoose from 'mongoose';
import type { GeometrySourceRef, LakeGeometry, ReferenceGeometrySource } from '@sachet/shared';
import { DERIVED_ID_PREFIX } from '@sachet/shared';
import { HttpError } from '../http/errors.js';
import { CandidateModel } from '../models/candidate.model.js';
import { LakeModel } from '../models/lake.model.js';
import { LineageEventModel } from '../models/lineageEvent.model.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { intersectionAreaM2 } from '../registry/geometry.js';
import { parseDate } from './measurement.service.js';
import { registryGeometryFields } from './registry.service.js';

interface ResolvedGeometry {
  geometry: LakeGeometry;
  source: ReferenceGeometrySource;
  ref: GeometrySourceRef;
}

function requireText(v: unknown, field: string): string {
  if (typeof v !== 'string' || v.trim() === '') throw new HttpError(400, 'invalid_lineage', `${field} is required`);
  return v.trim();
}

/** Resolve a geometry reference to an observed polygon. `allowedLakeIds` limits whose measurements may be used. */
async function resolveGeometry(ref: unknown, allowedLakeIds: string[]): Promise<ResolvedGeometry> {
  const r = (ref ?? {}) as Record<string, unknown>;
  if (typeof r['measurementId'] === 'string') {
    const id = r['measurementId'];
    if (!mongoose.isValidObjectId(id)) throw new HttpError(400, 'invalid_id', `Invalid measurement id ${id}`);
    const found = await MeasurementModel.findById(id).lean();
    const m = found ? ((await attachGeometry([found as unknown as Record<string, unknown>]))[0] as unknown as typeof found) : null;
    if (!m) throw new HttpError(404, 'measurement_not_found', `No measurement ${id}`);
    if (!allowedLakeIds.includes(m.meta.lakeId)) {
      throw new HttpError(400, 'invalid_geometry_source', `Measurement ${id} belongs to ${m.meta.lakeId}, not to a parent lake`);
    }
    if (!m.waterGeometry) throw new HttpError(400, 'invalid_geometry_source', `Measurement ${id} has no water polygon (status ${m.status})`);
    return {
      geometry: m.waterGeometry as LakeGeometry,
      source: { kind: 'measurement', ref: id, date: new Date(m.acquiredAt).toISOString() },
      ref: { measurementId: id },
    };
  }
  if (typeof r['candidateId'] === 'string') {
    const id = r['candidateId'];
    if (!mongoose.isValidObjectId(id)) throw new HttpError(400, 'invalid_id', `Invalid candidate id ${id}`);
    const c = await CandidateModel.findById(id).lean();
    if (!c) throw new HttpError(404, 'candidate_not_found', `No candidate ${id}`);
    return {
      geometry: c.geometry as LakeGeometry,
      source: { kind: 'candidate', ref: id, date: new Date(c.lastDetectedAt).toISOString() },
      ref: { candidateId: id },
    };
  }
  throw new HttpError(400, 'invalid_geometry_source', 'Each geometry source must be {measurementId} or {candidateId}');
}

async function loadActiveParents(lakeIds: string[]) {
  const parents = await LakeModel.find({ lakeId: { $in: lakeIds } }).lean();
  for (const id of lakeIds) {
    const p = parents.find((x) => x.lakeId === id);
    if (!p) throw new HttpError(404, 'lake_not_found', `No lake ${id}`);
    if (p.status !== 'ACTIVE') throw new HttpError(409, 'lake_retired', `Lake ${id} is already retired`);
  }
  return lakeIds.map((id) => parents.find((x) => x.lakeId === id)!);
}

function requireOverlap(child: LakeGeometry, parent: { lakeId: string; monitoredRegion: unknown }, label: string) {
  if (intersectionAreaM2(child, parent.monitoredRegion as LakeGeometry) <= 0) {
    throw new HttpError(400, 'no_overlap', `${label} does not overlap lake ${parent.lakeId}`);
  }
}

/** Attribute shared by every parent, else null (never guessed). */
function common<T>(values: (T | null | undefined)[]): T | null {
  const first = values[0] ?? null;
  return values.every((v) => (v ?? null) === first) ? first : null;
}

export interface LineageResult {
  eventId: string;
  children: string[];
  retired: string[];
}

async function applyEvent(
  type: 'MERGE' | 'SPLIT',
  parentIds: string[],
  children: ResolvedGeometry[],
  inherited: { basin: string | null; country: string | null },
  effectiveDate: Date,
  reviewer: string,
  reason: string,
): Promise<LineageResult> {
  const eventId = new mongoose.Types.ObjectId();
  const childIds = children.map((_, i) => `${DERIVED_ID_PREFIX}${eventId.toHexString()}-${i + 1}`);

  await mongoose.connection.transaction(async (session) => {
    await LineageEventModel.create(
      [
        {
          _id: eventId,
          type,
          parents: parentIds,
          children: childIds,
          childGeometrySources: children.map((c) => c.ref),
          effectiveDate,
          reviewer,
          reason,
        },
      ],
      { session },
    );
    await LakeModel.create(
      children.map((c, i) => ({
        lakeId: childIds[i],
        origin: 'DERIVED',
        status: 'ACTIVE',
        name: null,
        ...registryGeometryFields(c.geometry),
        referenceGeometrySource: c.source,
        basin: inherited.basin,
        country: inherited.country,
        elevationM: null,
        inventory: null,
        discovery: null,
        lineage: {
          mergedFrom: type === 'MERGE' ? parentIds : [],
          splitFrom: type === 'SPLIT' ? parentIds[0] : null,
          mergedInto: null,
          splitInto: [],
          eventIds: [eventId.toHexString()],
        },
      })),
      { session, ordered: true },
    );
    for (const p of parentIds) {
      const r = await LakeModel.updateOne(
        { lakeId: p, status: 'ACTIVE' },
        {
          $set: {
            status: 'RETIRED',
            retiredAt: effectiveDate,
            retiredByEventId: eventId.toHexString(),
            ...(type === 'MERGE' ? { 'lineage.mergedInto': childIds[0] } : { 'lineage.splitInto': childIds }),
          },
          $push: { 'lineage.eventIds': eventId.toHexString() },
        },
        { session },
      );
      if (r.modifiedCount !== 1) throw new HttpError(409, 'lake_retired', `Lake ${p} was retired concurrently`);
    }
  });
  return { eventId: eventId.toHexString(), children: childIds, retired: parentIds };
}

/** Two or more ACTIVE lakes became one water body. */
export async function mergeLakes(input: {
  parentLakeIds: unknown;
  geometrySource: unknown;
  effectiveDate: unknown;
  reviewer: unknown;
  reason: unknown;
}): Promise<LineageResult> {
  const reviewer = requireText(input.reviewer, 'reviewer');
  const reason = requireText(input.reason, 'reason');
  const effectiveDate = new Date(`${parseDate(input.effectiveDate)}T00:00:00Z`);
  const ids = Array.isArray(input.parentLakeIds) ? [...new Set(input.parentLakeIds.map(String))] : [];
  if (ids.length < 2) throw new HttpError(400, 'invalid_lineage', 'A merge needs at least two distinct parent lakes');

  const parents = await loadActiveParents(ids);
  const child = await resolveGeometry(input.geometrySource, ids);
  for (const p of parents) requireOverlap(child.geometry, p, 'Merged outline');
  const inherited = { basin: common(parents.map((p) => p.basin)), country: common(parents.map((p) => p.country)) };
  return applyEvent('MERGE', ids, [child], inherited, effectiveDate, reviewer, reason);
}

/** One ACTIVE lake became two or more water bodies. */
export async function splitLake(input: {
  parentLakeId: unknown;
  childGeometrySources: unknown;
  effectiveDate: unknown;
  reviewer: unknown;
  reason: unknown;
}): Promise<LineageResult> {
  const reviewer = requireText(input.reviewer, 'reviewer');
  const reason = requireText(input.reason, 'reason');
  const effectiveDate = new Date(`${parseDate(input.effectiveDate)}T00:00:00Z`);
  const parentId = requireText(input.parentLakeId, 'parentLakeId');
  const sources = Array.isArray(input.childGeometrySources) ? input.childGeometrySources : [];
  if (sources.length < 2) throw new HttpError(400, 'invalid_lineage', 'A split needs at least two child outlines');

  const [parent] = await loadActiveParents([parentId]);
  const children: ResolvedGeometry[] = [];
  for (const [i, s] of sources.entries()) {
    const c = await resolveGeometry(s, [parentId]);
    requireOverlap(c.geometry, parent!, `Child outline ${i + 1}`);
    children.push(c);
  }
  for (let i = 0; i < children.length; i++) {
    for (let j = i + 1; j < children.length; j++) {
      if (intersectionAreaM2(children[i]!.geometry, children[j]!.geometry) > 0) {
        throw new HttpError(400, 'overlapping_children', `Child outlines ${i + 1} and ${j + 1} overlap; a split must produce separate water bodies`);
      }
    }
  }
  return applyEvent('SPLIT', [parentId], children, { basin: parent!.basin ?? null, country: parent!.country ?? null }, effectiveDate, reviewer, reason);
}

/** Every lineage event involving the lake, oldest first. */
export async function lineageOf(lakeId: string) {
  return LineageEventModel.find({ $or: [{ parents: lakeId }, { children: lakeId }] }).sort({ effectiveDate: 1, _id: 1 }).lean();
}
