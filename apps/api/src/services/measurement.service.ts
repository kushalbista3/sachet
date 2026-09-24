/**
 * Orchestrates one Sentinel-2 measurement: lake lookup → scene search (EE) →
 * "already measured?" check → measurement (EE) → validated insert.
 * Never recomputes a scene already measured with the same method version.
 */
import area from '@turf/area';
import mongoose from 'mongoose';
import type { LakeGeometry } from '@sachet/shared';
import { isMongoConnected } from '../db/mongo.js';
import { ensureEarthEngine, findS2ScenesForLake, measureS2, S2_METHOD_VERSION } from '../ee/earthEngine.service.js';
import { HttpError } from '../http/errors.js';
import { LakeModel } from '../models/lake.model.js';
import { MeasurementModel } from '../models/measurement.model.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function requireMongo(): void {
  if (!isMongoConnected()) throw new HttpError(503, 'database_unavailable', 'MongoDB is not connected');
}

export function parseDate(date: unknown): string {
  const t = typeof date === 'string' && DATE_RE.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  // Round-trip check rejects dates the parser silently rolls over (e.g. 2024-02-30).
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== date) {
    throw new HttpError(400, 'invalid_date', 'date must be a real calendar date, YYYY-MM-DD (UTC)');
  }
  if (t > Date.now()) throw new HttpError(400, 'invalid_date', 'date is in the future');
  return date;
}

export interface MeasureResult {
  created: boolean;
  measurement: Record<string, unknown>;
}

export async function measureLakeS2(lakeId: string, date: string): Promise<MeasureResult> {
  requireMongo();
  const lake = await LakeModel.findOne({ lakeId }).lean();
  if (!lake) throw new HttpError(404, 'lake_not_found', `No lake with lakeId "${lakeId}"`);

  try {
    await ensureEarthEngine();
  } catch (err) {
    throw new HttpError(503, 'earth_engine_unavailable', err instanceof Error ? err.message : String(err));
  }

  const seedGeometry = lake.seedGeometry as unknown as LakeGeometry;
  const input = { lakeId, seedGeometry, seedAreaM2: area({ type: 'Feature', properties: {}, geometry: seedGeometry }) };

  const search = await findS2ScenesForLake(input, date).catch(eeFailure);
  if (!search.chosen) {
    // No acquisition that day is not an observation gap to record: there is no scene.
    throw new HttpError(404, 'no_acquisition', `No Sentinel-2 L2A acquisition over this lake on ${date} (UTC)`, { date });
  }

  const existing = await MeasurementModel.findOne({
    'meta.lakeId': lakeId,
    sceneId: search.chosen.sceneId,
    'method.version': S2_METHOD_VERSION,
  }).lean();
  if (existing) return { created: false, measurement: existing as Record<string, unknown> };

  const record = await measureS2(input, search).catch(eeFailure);
  const doc = await MeasurementModel.create(record);
  return { created: true, measurement: doc.toObject() as Record<string, unknown> };
}

function eeFailure(err: unknown): never {
  // Infrastructure / computation errors are not observations; nothing is stored.
  throw new HttpError(502, 'earth_engine_error', err instanceof Error ? err.message : String(err));
}

export function parseObjectId(id: string): mongoose.Types.ObjectId {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(400, 'invalid_id', 'Invalid measurement id');
  return new mongoose.Types.ObjectId(id);
}
