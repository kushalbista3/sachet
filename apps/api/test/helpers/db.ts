import mongoose from 'mongoose';
import { existsSync } from 'node:fs';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { LakeGeometry } from '@sachet/shared';
import { ensureCollections } from '../../src/db/mongo.js';

const HOMEBREW_MONGOD = '/opt/homebrew/bin/mongod';

/**
 * Single-node replica set (transactions need one). Uses MONGOMS_SYSTEM_BINARY when it is set,
 * else the Homebrew mongod when it exists (the Mac), else the binary mongodb-memory-server
 * downloads at install (Windows).
 */
export async function startDb(): Promise<MongoMemoryReplSet> {
  const systemBinary = process.env['MONGOMS_SYSTEM_BINARY'] ?? (existsSync(HOMEBREW_MONGOD) ? HOMEBREW_MONGOD : undefined);
  const rs = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: systemBinary ? { systemBinary } : {},
  });
  await mongoose.connect(rs.getUri(), { dbName: 'sachet_test' });
  await ensureCollections();
  return rs;
}

export async function stopDb(rs: MongoMemoryReplSet): Promise<void> {
  await mongoose.disconnect();
  await rs.stop();
}

export async function clearDb(): Promise<void> {
  const db = mongoose.connection.db!;
  for (const name of ['lakes', 'measurements', 'candidates', 'lineage_events', 'growth_flags', 'measurement_marks', 'measurement_geometries', 'method_configs', 'analysis_regions', 'discovery_scans', 'discovery_dates', 'discovery_body_sets', 'discovery_bodies', 'reviews', 'candidate_diagnostics']) await db.collection(name).deleteMany({});
}

/**
 * SYNTHETIC test geometry near 0°N 0°E (open ocean): not a real lake or place.
 * An axis-aligned square with the given centre and half-width in degrees.
 */
export function square(cx: number, cy: number, half: number): LakeGeometry {
  return {
    type: 'Polygon',
    coordinates: [[[cx - half, cy - half], [cx + half, cy - half], [cx + half, cy + half], [cx - half, cy + half], [cx - half, cy - half]]],
  };
}

export function rect(x0: number, y0: number, x1: number, y1: number): LakeGeometry {
  return { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] };
}

/** A clear observation fixture with full provenance fields (values are synthetic). */
export function clearObservation(geometry: LakeGeometry, acquiredAt: string, sceneId: string) {
  return {
    sensor: 'S2' as const,
    acquiredAt,
    sceneId,
    areaM2: 50_000,
    uncertainty: { pixelCount: 500, resolutionM: 10, areaUncertaintyM2: 4_000, nearResolutionLimit: false },
    threshold: { index: 'NDWI' as const, value: 0.1, method: 'otsu' as const, bufferM: 150 },
    method: { name: 'test-fixture', version: '0.0.0', params: { synthetic: true } },
    maskedFractions: { cloud: 0, cloudShadow: 0, snowIce: 0, terrainShadow: 0, noData: 0, layover: null, radarShadow: null },
    cloudFraction: 0,
    status: 'ok' as const,
    reason: null,
    flags: { touchesBufferEdge: false, touchesMask: false, indexDisagreement: false },
    waterGeometry: geometry,
  };
}

/** Inserts an INVENTORY lake with synthetic provenance, through the same registry helpers as the loader. */
export async function createInventoryLake(lakeId: string, geometry: LakeGeometry, extra: Record<string, unknown> = {}) {
  const { LakeModel } = await import('../../src/models/lake.model.js');
  const { registryGeometryFields } = await import('../../src/services/registry.service.js');
  const sourceDate = new Date('2020-01-01T00:00:00Z');
  return LakeModel.create({
    lakeId,
    origin: 'INVENTORY',
    status: 'ACTIVE',
    ...registryGeometryFields(geometry),
    referenceGeometrySource: { kind: 'inventory', ref: lakeId, date: sourceDate },
    inventory: { source: 'synthetic test inventory', sourceFeatureId: lakeId, sourceDate, loadedAt: new Date(), loadRunId: 'test' },
    discovery: null,
    ...extra,
  });
}
