/** Measurement storage: shared config/regions by content hash, rounding, and migration of old records. */
import mongoose from 'mongoose';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { MeasurementModel } from '../src/models/measurement.model.js';
import { AnalysisRegionsModel, MethodConfigModel } from '../src/models/methodRefs.model.js';
import { canonical, expectedResolved, migrateLake, resolveParams, roundGeometry, saveMeasurement } from '../src/storage/measurementStorage.js';
import { clearDb, startDb, stopDb } from './helpers/db.js';

let rs: MongoMemoryReplSet;
beforeAll(async () => { rs = await startDb(); });
afterAll(async () => stopDb(rs));
beforeEach(async () => {
  await clearDb();
  for (const c of ['method_configs', 'analysis_regions', 'measurements_backup_test']) await mongoose.connection.db!.collection(c).deleteMany({});
});

// SYNTHETIC geometry near 0°N 0°E with long decimals (not a real place).
const poly = (dx: number) => ({ type: 'Polygon', coordinates: [[[0.123456789 + dx, 0.000000449], [0.124456789 + dx, 0.0000004], [0.124456789 + dx, 0.001000451], [0.123456789 + dx, 0.000000449]]] });
/** A record in the OLD shape: shared config and regions inside method.params. */
function oldRecord(lakeId: string, day: number) {
  return {
    meta: { lakeId, sensor: 'S2' }, acquiredAt: new Date(Date.UTC(2023, 9, day, 5)), sceneId: `scene-${day}`,
    areaM2: 1e6, uncertainty: { pixelCount: 1e4, resolutionM: 10, edgeResolutionM: 20, areaUncertaintyM2: 1e4, nearResolutionLimit: false },
    threshold: { index: 'MNDWI', value: 0.2, method: 'otsu', bufferM: 150 },
    method: { name: 's2-mndwi-otsu', version: '1.2.0', params: {
      collection: 'COPERNICUS/S2_SR_HARMONIZED', cloudMask: { band: 'cs_cdf', clearMin: 0.6 }, dem: 'COPERNICUS/DEM/GLO30',
      constants: { resolutionM: 10 }, thresholdsConfig: { note: 'x'.repeat(2000) }, rules: { nirSnowIce: true, degradedSwir: true },
      primaryIndex: 'MNDWI', crossCheckIndex: 'NDWI', maskedFractionsZone: 'referenceZone',
      buffers: { searchBufferM: 1000 }, regions: { searchRegion: poly(0), lakeZone: poly(0.01) }, referenceParts: { mainIndex: 0 },
      scene: { productId: `p-${day}` }, otsu: { MNDWI: { threshold: 0.2 } }, stoppedAt: 'complete',
    } },
    maskedFractions: { cloud: 0, cloudShadow: 0, snowIce: 0, terrainShadow: 0, noData: 0, layover: null, radarShadow: null },
    status: 'ok', reason: null, reasons: [], flags: { touchesBufferEdge: false, touchesMask: false, indexDisagreement: false },
    waterGeometry: poly(0.002), areaBound: 'exact',
  };
}

describe('rounding', () => {
  test('coordinates are rounded to 6 decimals, structure unchanged', () => {
    const r = roundGeometry(poly(0)) as { coordinates: number[][][] };
    expect(r.coordinates[0]![0]).toEqual([0.123457, 0]);
    expect(r.coordinates[0]![2]).toEqual([0.124457, 0.001]);
  });
});

describe('shared config and regions', () => {
  test('are stored once and referenced; the record keeps only per-scene parameters', async () => {
    await saveMeasurement(oldRecord('L', 1) as never);
    await saveMeasurement(oldRecord('L', 2) as never);
    expect(await MethodConfigModel.countDocuments()).toBe(1);
    expect(await AnalysisRegionsModel.countDocuments()).toBe(1);
    const stored = await MeasurementModel.findOne({ sceneId: 'scene-1' }).lean();
    const p = stored!.method.params as Record<string, unknown>;
    expect(Object.keys(p).sort()).toEqual(['methodConfigRef', 'otsu', 'regionsRef', 'scene', 'stoppedAt']);
  });

  test('a saved record resolves to its full original parameters (regions rounded)', async () => {
    const rec = oldRecord('L', 3);
    await saveMeasurement(rec as never);
    const stored = await MeasurementModel.findOne({ sceneId: 'scene-3' }).lean();
    expect(canonical(await resolveParams(stored!.method.params as never))).toBe(canonical(expectedResolved(rec.method.params)));
  });
});

describe('migration of old records', () => {
  test('an old record and its migrated form resolve to the same method parameters; _ids, backup and idempotence', async () => {
    const coll = mongoose.connection.db!.collection('measurements');
    await coll.insertMany([oldRecord('M', 5), oldRecord('M', 6)]);
    const before = await coll.find({ 'meta.lakeId': 'M' }).sort({ acquiredAt: 1 }).toArray();

    const dry = await migrateLake('M', { backupCollection: 'measurements_backup_test', dryRun: true });
    expect(dry).toMatchObject({ records: 2, migrated: 2, dryRun: true });
    expect(dry.bytesAfter).toBeLessThan(dry.bytesBefore);
    expect(await mongoose.connection.db!.collection('measurements_backup_test').countDocuments()).toBe(0); // dry run writes nothing

    const r = await migrateLake('M', { backupCollection: 'measurements_backup_test', dryRun: false });
    expect(r).toMatchObject({ records: 2, migrated: 2, configs: 1, regionSets: 1 });
    const after = await coll.find({ 'meta.lakeId': 'M' }).sort({ acquiredAt: 1 }).toArray();
    expect(after.map((d) => String(d._id))).toEqual(before.map((d) => String(d._id)));
    for (let i = 0; i < before.length; i++) {
      const oldResolved = await resolveParams(before[i]!['method'].params); // old shape: no refs, resolves to itself
      const newResolved = await resolveParams(after[i]!['method'].params);
      expect(canonical(newResolved)).toBe(canonical(expectedResolved(oldResolved)));
      // The only difference is coordinate rounding (<= 5e-7 degrees).
      const a = (oldResolved['regions'] as { searchRegion: { coordinates: number[][][] } }).searchRegion.coordinates[0]!.flat();
      const b = (newResolved['regions'] as { searchRegion: { coordinates: number[][][] } }).searchRegion.coordinates[0]!.flat();
      a.forEach((v, j) => expect(Math.abs(v - b[j]!)).toBeLessThanOrEqual(5e-7));
    }
    expect(await mongoose.connection.db!.collection('measurements_backup_test').countDocuments({ 'meta.lakeId': 'M' })).toBe(2);
    expect(await migrateLake('M', { backupCollection: 'measurements_backup_test', dryRun: false })).toMatchObject({ migrated: 0, alreadySlim: 2 });
  });
});
