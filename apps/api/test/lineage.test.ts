import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { LakeModel } from '../src/models/lake.model.js';
import { LineageEventModel } from '../src/models/lineageEvent.model.js';
import { MeasurementModel } from '../src/models/measurement.model.js';
import { lineageOf, mergeLakes, splitLake } from '../src/services/lineage.service.js';
import { measureLakeS2 } from '../src/services/measurement.service.js';
import { clearDb, clearObservation, createInventoryLake, rect, square, startDb, stopDb } from './helpers/db.js';

let rs: MongoMemoryReplSet;
beforeAll(async () => {
  rs = await startDb();
});
afterAll(async () => stopDb(rs));
beforeEach(clearDb);

async function measurementOf(lakeId: string, geometry: ReturnType<typeof square> | null, scene: string, date = '2025-08-01T05:00:00Z') {
  const o = clearObservation(geometry ?? square(0, 0, 0.001), date, scene);
  const { sensor, ...rest } = o;
  const doc = geometry
    ? { ...rest, meta: { lakeId, sensor } }
    : { ...rest, meta: { lakeId, sensor }, status: 'obscured', reason: 'cloud', areaM2: null, uncertainty: null, waterGeometry: null };
  const m = await MeasurementModel.create(doc);
  return String(m._id);
}

/** Two small lakes ~200 m apart and one observed polygon spanning both (synthetic). */
async function twoLakesAndMergedPolygon() {
  await createInventoryLake('A', square(1, 0, 0.0005), { basin: 'B1', country: 'C1' });
  await createInventoryLake('B', square(1.0025, 0, 0.0005), { basin: 'B1', country: 'C2' });
  const merged = rect(0.9995, -0.0005, 1.003, 0.0005);
  const mA = await measurementOf('A', merged, 'merge-scene');
  return { mA };
}

describe('merge', () => {
  test('creates one DERIVED lake with mergedFrom; parents are RETIRED with mergedInto; history untouched', async () => {
    const { mA } = await twoLakesAndMergedPolygon();
    const before = await MeasurementModel.find({ 'meta.lakeId': 'A' }).lean();

    const r = await mergeLakes({ parentLakeIds: ['A', 'B'], geometrySource: { measurementId: mA }, effectiveDate: '2025-08-01', reviewer: 'reviewer-c', reason: 'lakes joined' });
    expect(r.children).toHaveLength(1);
    expect(r.children[0]).toMatch(/^SX-[0-9a-f]{24}-1$/);

    const child = (await LakeModel.findOne({ lakeId: r.children[0] }).lean())!;
    expect(child).toMatchObject({ origin: 'DERIVED', status: 'ACTIVE', inventory: null, discovery: null, basin: 'B1', country: null });
    expect(child.lineage).toMatchObject({ mergedFrom: ['A', 'B'], splitFrom: null, eventIds: [r.eventId] });
    expect(child.referenceGeometrySource).toMatchObject({ kind: 'measurement', ref: mA });

    for (const p of ['A', 'B']) {
      const parent = (await LakeModel.findOne({ lakeId: p }).lean())!;
      expect(parent).toMatchObject({ status: 'RETIRED', retiredByEventId: r.eventId });
      expect(parent.lineage.mergedInto).toBe(r.children[0]);
      expect(parent.origin).toBe('INVENTORY');
      expect(parent.retiredAt!.toISOString()).toBe('2025-08-01T00:00:00.000Z');
    }
    expect(await MeasurementModel.find({ 'meta.lakeId': 'A' }).lean()).toEqual(before);

    const events = await lineageOf('A');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'MERGE', parents: ['A', 'B'], children: r.children, reviewer: 'reviewer-c' });
    expect(await lineageOf(r.children[0]!)).toHaveLength(1);
  });

  test('refuses retired parents', async () => {
    const { mA } = await twoLakesAndMergedPolygon();
    await mergeLakes({ parentLakeIds: ['A', 'B'], geometrySource: { measurementId: mA }, effectiveDate: '2025-08-01', reviewer: 'r', reason: 'x' });
    await expect(mergeLakes({ parentLakeIds: ['A', 'B'], geometrySource: { measurementId: mA }, effectiveDate: '2025-08-02', reviewer: 'r', reason: 'x' })).rejects.toMatchObject({ status: 409 });
  });

  test('refuses a geometry that is not an observed polygon of a parent', async () => {
    await twoLakesAndMergedPolygon();
    await createInventoryLake('Z', square(1.5, 0, 0.0005));
    const other = await measurementOf('Z', rect(0.9995, -0.0005, 1.003, 0.0005), 'z-scene');
    await expect(mergeLakes({ parentLakeIds: ['A', 'B'], geometrySource: { measurementId: other }, effectiveDate: '2025-08-01', reviewer: 'r', reason: 'x' })).rejects.toMatchObject({ code: 'invalid_geometry_source' });
    const obscured = await measurementOf('A', null, 'cloudy');
    await expect(mergeLakes({ parentLakeIds: ['A', 'B'], geometrySource: { measurementId: obscured }, effectiveDate: '2025-08-01', reviewer: 'r', reason: 'x' })).rejects.toMatchObject({ code: 'invalid_geometry_source' });
    await expect(mergeLakes({ parentLakeIds: ['A', 'B'], geometrySource: { geometry: square(1, 0, 0.01) }, effectiveDate: '2025-08-01', reviewer: 'r', reason: 'x' })).rejects.toMatchObject({ code: 'invalid_geometry_source' });
  });

  test('refuses a merged outline that does not reach every parent, and writes nothing', async () => {
    await twoLakesAndMergedPolygon();
    await createInventoryLake('FAR', square(1.2, 0, 0.0005));
    const onlyA = await measurementOf('A', square(1, 0, 0.0005), 'a-only');
    await expect(mergeLakes({ parentLakeIds: ['A', 'FAR'], geometrySource: { measurementId: onlyA }, effectiveDate: '2025-08-01', reviewer: 'r', reason: 'x' })).rejects.toMatchObject({ code: 'no_overlap' });
    expect(await LakeModel.countDocuments({ status: 'RETIRED' })).toBe(0);
    expect(await LineageEventModel.countDocuments()).toBe(0);
  });

  test('a failure inside the transaction rolls back every write', async () => {
    const { mA } = await twoLakesAndMergedPolygon();
    // Parent A retires normally; parent B looks concurrently retired (0 modified) → the whole event must roll back.
    const original = LakeModel.updateOne.bind(LakeModel);
    const spy = jest.spyOn(LakeModel, 'updateOne');
    spy.mockImplementationOnce(((...args: Parameters<typeof LakeModel.updateOne>) => original(...args)) as never);
    spy.mockImplementationOnce((async () => ({ modifiedCount: 0 })) as never);
    await expect(mergeLakes({ parentLakeIds: ['A', 'B'], geometrySource: { measurementId: mA }, effectiveDate: '2025-08-01', reviewer: 'r', reason: 'x' })).rejects.toMatchObject({ status: 409 });
    spy.mockRestore();
    expect(await LakeModel.countDocuments({ origin: 'DERIVED' })).toBe(0);
    expect(await LakeModel.countDocuments({ status: 'RETIRED' })).toBe(0);
    expect(await LineageEventModel.countDocuments()).toBe(0);
  });
});

describe('split', () => {
  async function lakeAndParts() {
    await createInventoryLake('P', rect(2, 0, 2.004, 0.001));
    const west = await measurementOf('P', rect(2, 0, 2.0015, 0.001), 'split-scene-w');
    const east = await measurementOf('P', rect(2.0025, 0, 2.004, 0.001), 'split-scene-e');
    return { west, east };
  }

  test('creates DERIVED children with splitFrom; parent RETIRED with splitInto', async () => {
    const { west, east } = await lakeAndParts();
    const r = await splitLake({ parentLakeId: 'P', childGeometrySources: [{ measurementId: west }, { measurementId: east }], effectiveDate: '2025-09-01', reviewer: 'reviewer-d', reason: 'moraine emerged' });
    expect(r.children).toHaveLength(2);
    for (const id of r.children) {
      const c = (await LakeModel.findOne({ lakeId: id }).lean())!;
      expect(c).toMatchObject({ origin: 'DERIVED', status: 'ACTIVE' });
      expect(c.lineage).toMatchObject({ splitFrom: 'P', mergedFrom: [] });
    }
    const p = (await LakeModel.findOne({ lakeId: 'P' }).lean())!;
    expect(p.status).toBe('RETIRED');
    expect(p.lineage.splitInto).toEqual(r.children);
  });

  test('refuses overlapping children and a single child', async () => {
    const { west } = await lakeAndParts();
    await expect(splitLake({ parentLakeId: 'P', childGeometrySources: [{ measurementId: west }, { measurementId: west }], effectiveDate: '2025-09-01', reviewer: 'r', reason: 'x' })).rejects.toMatchObject({ code: 'overlapping_children' });
    await expect(splitLake({ parentLakeId: 'P', childGeometrySources: [{ measurementId: west }], effectiveDate: '2025-09-01', reviewer: 'r', reason: 'x' })).rejects.toMatchObject({ status: 400 });
    expect((await LakeModel.findOne({ lakeId: 'P' }).lean())!.status).toBe('ACTIVE');
  });

  test('a retired lake cannot be measured after its retirement date (successors own that water)', async () => {
    const { west, east } = await lakeAndParts();
    const r = await splitLake({ parentLakeId: 'P', childGeometrySources: [{ measurementId: west }, { measurementId: east }], effectiveDate: '2025-09-01', reviewer: 'r', reason: 'x' });
    await expect(measureLakeS2('P', '2025-09-15')).rejects.toMatchObject({ status: 409, code: 'lake_retired', details: { splitInto: r.children } });
  });
});

test('mongoose connection is a replica set (transactions available)', () => {
  expect(mongoose.connection.readyState).toBe(1);
});
