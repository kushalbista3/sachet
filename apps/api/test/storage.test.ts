/** Measurement storage: shared config/regions by content hash, rounding, and migration of old records. */
import mongoose from 'mongoose';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { BUCKET_SPAN_SECONDS, MeasurementModel, raiseBucketSpan } from '../src/models/measurement.model.js';
import { MeasurementGeometryModel } from '../src/models/measurementGeometry.model.js';
import { AnalysisRegionsModel, MethodConfigModel } from '../src/models/methodRefs.model.js';
import { attachGeometry, canonical, expectedFull, migrateLake, resolveParams, roundGeometry, roundedFull, saveMeasurement } from '../src/storage/measurementStorage.js';
import { ensureCollections } from '../src/db/mongo.js';
import { clearDb, startDb, stopDb } from './helpers/db.js';

let rs: MongoMemoryReplSet;
beforeAll(async () => { rs = await startDb(); });
afterAll(async () => stopDb(rs));
beforeEach(async () => clearDb());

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
    otherParts: [{ partIndex: 1, pixelCount: 3, areaM2: 300, waterGeometry: poly(0.02) }],
  };
}

describe('rounding', () => {
  test('coordinates are rounded to 6 decimals, structure unchanged', () => {
    const r = roundGeometry(poly(0)) as { coordinates: number[][][] };
    expect(r.coordinates[0]![0]).toEqual([0.123457, 0]);
    expect(r.coordinates[0]![2]).toEqual([0.124457, 0.001]);
  });
});

/** A stored record reconstructed the way the API does it. */
async function reconstructed(id: unknown) {
  const d = await mongoose.connection.db!.collection('measurements').findOne({ _id: id as never });
  const [full] = await attachGeometry([d!]);
  const { geometryStored: _g, ...rest } = full!;
  return { ...rest, method: { ...full!['method'], params: await resolveParams(full!['method'].params) } };
}
const expectedOf = (rec: ReturnType<typeof oldRecord>) => expectedFull(rec as never, rec.method.params);

describe('saving', () => {
  test('shared config/regions stored once; polygons stored separately; the record keeps only per-scene data', async () => {
    await saveMeasurement(oldRecord('L', 1) as never);
    await saveMeasurement(oldRecord('L', 2) as never);
    expect(await MethodConfigModel.countDocuments()).toBe(1);
    expect(await AnalysisRegionsModel.countDocuments()).toBe(1);
    expect(await MeasurementGeometryModel.countDocuments()).toBe(2);
    const stored = await MeasurementModel.findOne({ sceneId: 'scene-1' }).lean();
    expect(Object.keys(stored!.method.params as object).sort()).toEqual(['methodConfigRef', 'otsu', 'regionsRef', 'scene', 'stoppedAt']);
    expect(stored!.waterGeometry).toBeNull();
    expect(stored!.geometryStored).toBe(true);
    expect(stored!.otherParts[0]).toMatchObject({ partIndex: 1, areaM2: 300, waterGeometry: null });
  });

  test('a saved record reconstructs to the full original (coordinates rounded to 6 decimals)', async () => {
    const rec = oldRecord('L', 3);
    const doc = await saveMeasurement(rec as never);
    const got = await reconstructed(doc._id);
    // Saving applies schema defaults (e.g. carriedFrom: null); everything else must match exactly.
    const { geometryStored: _g, ...withDefaults } = new MeasurementModel({ ...roundedFull(rec as never), _id: doc._id }).toObject() as Record<string, unknown>;
    expect(canonical(got)).toBe(canonical({ ...withDefaults, method: expectedOf(rec).method }));
    expect((got['waterGeometry'] as { coordinates: number[][][] }).coordinates[0]![0]).toEqual([0.125457, 0]);
  });

  test('the area rules still apply to the full record; a refused record leaves no polygon behind', async () => {
    const bad = { ...oldRecord('L', 4), threshold: null };
    await expect(saveMeasurement(bad as never)).rejects.toThrow(/requires areaM2/);
    const noPoly = { ...oldRecord('L', 4), waterGeometry: null, otherParts: [] };
    await expect(saveMeasurement(noPoly as never)).rejects.toThrow(/waterGeometry/);
    expect(await MeasurementGeometryModel.countDocuments()).toBe(0);
    expect(await MeasurementModel.countDocuments()).toBe(0);
  });

  test('attachGeometry fails loudly when a stored polygon is missing', async () => {
    const doc = await saveMeasurement(oldRecord('L', 5) as never);
    await MeasurementGeometryModel.deleteOne({ _id: doc._id });
    await expect(attachGeometry([(await MeasurementModel.findById(doc._id).lean()) as never])).rejects.toThrow(/not found in measurement_geometries/);
  });
});

describe('time-series buckets', () => {
  test('a new collection uses a 365-day bucket span; an older 30-day collection is raised', async () => {
    const opts = async () => ((await mongoose.connection.db!.listCollections({ name: 'measurements' }).toArray())[0] as { options: { timeseries: Record<string, unknown> } }).options.timeseries;
    expect((await opts())['bucketMaxSpanSeconds']).toBe(BUCKET_SPAN_SECONDS);
    await mongoose.connection.db!.dropCollection('measurements');
    await mongoose.connection.db!.createCollection('measurements', { timeseries: { timeField: 'acquiredAt', metaField: 'meta', granularity: 'hours' } });
    expect((await opts())['bucketMaxSpanSeconds']).toBe(2_592_000);
    const r = await raiseBucketSpan();
    expect(r.after).toMatchObject({ bucketMaxSpanSeconds: BUCKET_SPAN_SECONDS, bucketRoundingSeconds: BUCKET_SPAN_SECONDS });
    await ensureCollections();
  });
});

describe('migration', () => {
  const coll = () => mongoose.connection.db!.collection('measurements');

  test('old records (inline params and polygons) and params-slim records with inline polygons both migrate; verified; idempotent', async () => {
    const a = oldRecord('M', 5), b = oldRecord('M', 6);
    await coll().insertMany([a, b]);
    // A record in the intermediate form (params already split, polygon inline), as on Atlas after the first migration.
    const c = oldRecord('M', 7);
    const { stored } = await import('../src/storage/measurementStorage.js').then((m) => m.toStored(c as never));
    await import('../src/storage/measurementStorage.js').then((m) => m.saveMeasurement({ ...oldRecord('X', 9) } as never)); // creates the shared docs
    await coll().insertOne({ ...stored, waterGeometry: roundGeometry(c.waterGeometry), otherParts: c.otherParts.map((o) => ({ ...o, waterGeometry: roundGeometry(o.waterGeometry) })), geometryStored: false });
    const originals = await coll().find({ 'meta.lakeId': 'M' }).toArray();

    const dry = await migrateLake('M', originals, { dryRun: true });
    expect(dry).toMatchObject({ records: 3, migrated: 3, polygonsMoved: 3, dryRun: true });
    expect(await MeasurementGeometryModel.countDocuments({ lakeId: 'M' })).toBe(0);

    const r = await migrateLake('M', originals, { dryRun: false });
    expect(r).toMatchObject({ records: 3, migrated: 3, polygonsMoved: 3, verifiedAfterWrite: 3 });
    expect((await coll().find({ 'meta.lakeId': 'M' }).toArray()).map((d) => String(d._id)).sort()).toEqual(originals.map((d) => String(d._id)).sort());
    // An old record and its migrated form reconstruct to the same record and method parameters.
    for (const [rec, orig] of [[a, originals.find((o) => o['sceneId'] === 'scene-5')!], [b, originals.find((o) => o['sceneId'] === 'scene-6')!]] as const) {
      const got = await reconstructed(orig._id);
      expect(canonical(got)).toBe(canonical({ ...expectedOf(rec), _id: orig._id }));
      expect(canonical(got['method'].params)).toBe(canonical(expectedOf(rec).method.params));
    }
    expect(canonical(await reconstructed(originals.find((o) => o['sceneId'] === 'scene-7')!._id))).toBe(canonical({ ...expectedOf(c), _id: originals.find((o) => o['sceneId'] === 'scene-7')!._id }));
    expect(await migrateLake('M', await coll().find({ 'meta.lakeId': 'M' }).toArray(), { dryRun: false })).toMatchObject({ migrated: 0, alreadySlim: 3 });
  });

  test('roundedFull only changes coordinates', () => {
    const rec = oldRecord('Z', 1);
    const r = roundedFull(rec as never) as typeof rec;
    expect({ ...r, waterGeometry: null, otherParts: null }).toEqual({ ...rec, waterGeometry: null, otherParts: null });
  });
});
