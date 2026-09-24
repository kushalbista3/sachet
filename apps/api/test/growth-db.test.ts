/** Growth flags storage and the new-water rule against a synthetic registry. */
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { GrowthFlagModel } from '../src/models/growthFlag.model.js';
import { MeasurementModel } from '../src/models/measurement.model.js';
import { newWaterCheck, runGrowthAnalysis } from '../src/services/growth.service.js';
import { clearDb, createInventoryLake, square, startDb, stopDb } from './helpers/db.js';
import mongoose from 'mongoose';

let rs: MongoMemoryReplSet;
beforeAll(async () => { rs = await startDb(); });
afterAll(async () => stopDb(rs));
beforeEach(async () => { await clearDb(); await mongoose.connection.db!.collection('growth_flags').deleteMany({}); });

const m = (lakeId: string, iso: string, km2: number, version = '1.2.0', name = 's2-mndwi-otsu') => ({
  meta: { lakeId, sensor: 'S2' }, acquiredAt: new Date(iso + 'T05:00:00Z'), sceneId: 's' + iso + version, areaM2: km2 * 1e6,
  uncertainty: { pixelCount: km2 * 1e4, resolutionM: 10, edgeResolutionM: 20, areaUncertaintyM2: 10000, nearResolutionLimit: false },
  threshold: { index: 'MNDWI', value: 0.2, method: 'otsu', bufferM: 150 },
  method: { name, version, params: {} },
  maskedFractions: { cloud: 0, cloudShadow: 0, snowIce: 0, terrainShadow: 0, noData: 0, layover: null, radarShadow: null },
  status: 'ok', reason: null, flags: { touchesBufferEdge: false, touchesMask: false, indexDisagreement: false },
  waterGeometry: square(0, 0, 0.001), areaBound: 'exact',
});

describe('invalid records are kept but excluded', () => {
  test('currentSeries skips a record marked invalid; the record stays stored', async () => {
    const { currentSeries } = await import('../src/services/growth.service.js');
    await MeasurementModel.insertMany([m('X', '2023-10-05', 1.0), m('X', '2023-10-15', 1.0)]);
    const [first] = await MeasurementModel.find({ 'meta.lakeId': 'X' }).sort({ acquiredAt: 1 }).lean();
    const { MeasurementMarkModel } = await import('../src/models/measurementMark.model.js');
    await MeasurementMarkModel.create({ measurementId: first!._id, lakeId: 'X', kind: 'invalid', reason: 'catalog footprint error — not an observation of this lake', markedAt: new Date(), markedBy: 'test' });
    await expect(MeasurementMarkModel.create({ measurementId: first!._id, lakeId: 'X', kind: 'invalid', reason: 'again', markedAt: new Date(), markedBy: 'test' })).rejects.toThrow(/duplicate/);
    expect((await currentSeries('X')).map((r) => r.acquiredAt.toISOString().slice(0, 10))).toEqual(['2023-10-15']);
    expect(await MeasurementModel.countDocuments({ 'meta.lakeId': 'X' })).toBe(2);
  });
});

describe('new water is judged against the registry', () => {
  test('water inside a registry lake’s monitored region is not new; water far away is', async () => {
    await createInventoryLake('INV', square(0, 0, 0.002));
    const r = await newWaterCheck([
      { measurementId: 'a', date: new Date(), geometry: square(0.004, 0, 0.001) },
      { measurementId: 'b', date: new Date(), geometry: square(0.5, 0, 0.001) },
      { measurementId: 'c', date: new Date(), geometry: square(0.8, 0, 0.0002) }, // below the minimum size
    ]);
    expect(r.checked.map((c) => c.registryLakes)).toEqual([['INV'], []]);
    expect(r.outside.map((o) => o.measurementId)).toEqual(['b']);
  });
});

describe('growth analysis stores flags for review', () => {
  test('a confirmed jump is stored with its reason; re-running replaces unreviewed flags; old methods are ignored', async () => {
    await createInventoryLake('L', square(0, 0, 0.002));
    const docs = [];
    for (let y = 2018; y <= 2022; y++) docs.push(m('L', `${y}-10-05`, 1.0), m('L', `${y}-10-15`, 1.0));
    docs.push(m('L', '2023-10-05', 1.0), m('L', '2023-10-15', 1.3), m('L', '2023-10-25', 1.3));
    docs.push(m('L', '2023-10-20', 5.0, '1.0.0', 's2-ndwi-otsu')); // older method: must not count
    await MeasurementModel.insertMany(docs);

    const r1 = await runGrowthAnalysis('L');
    expect(r1.series.records).toBe(13);
    const jumps = await GrowthFlagModel.find({ lakeId: 'L', type: 'sudden_jump' }).lean();
    expect(jumps).toHaveLength(1);
    expect(jumps[0]!.status).toBe('flagged_for_review');
    expect(jumps[0]!.reasons[0]).toMatch(/above the same-season maximum/);
    expect(JSON.stringify(jumps[0])).not.toMatch(/warning|prediction|imminent|risk score|will burst/i);

    await runGrowthAnalysis('L');
    expect(await GrowthFlagModel.countDocuments({ lakeId: 'L', type: 'sudden_jump' })).toBe(1);
  });
});
