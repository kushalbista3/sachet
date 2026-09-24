import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { LakeModel } from '../src/models/lake.model.js';
import { ingestDetection, promoteCandidate } from '../src/services/candidate.service.js';
import { findRegistryLakesAt, isNewWater, registryGeometryFields } from '../src/services/registry.service.js';
import { mapFeatures } from '../src/inventory/inventory.js';
import { clearDb, clearObservation, createInventoryLake, square, startDb, stopDb } from './helpers/db.js';

let rs: MongoMemoryReplSet;
beforeAll(async () => {
  rs = await startDb();
});
afterAll(async () => stopDb(rs));
beforeEach(clearDb);

const detect = (g: ReturnType<typeof square>, date: string, scene: string) =>
  ingestDetection({ observation: clearObservation(g, date, scene), type: 'STABLE_NEW', filterResults: [] });

describe('registry rule: new water is judged against the registry, not the inventory', () => {
  test('water inside an INVENTORY lake’s monitored region is registry water', async () => {
    await createInventoryLake('INV-1', square(0, 0, 0.002));
    expect(await findRegistryLakesAt(square(0.006, 0, 0.001))).toEqual([{ lakeId: 'INV-1', origin: 'INVENTORY' }]);
    expect(await detect(square(0.006, 0, 0.001), '2024-01-01T05:00:00Z', 's1')).toEqual({ outcome: 'registry_lake', lakeIds: ['INV-1'] });
  });

  test('water far from every registry lake is new water and becomes a candidate', async () => {
    await createInventoryLake('INV-1', square(0, 0, 0.002));
    expect(await isNewWater(square(0.5, 0, 0.001))).toBe(true);
    expect((await detect(square(0.5, 0, 0.001), '2024-01-01T05:00:00Z', 's1')).outcome).toBe('created');
  });

  test('a confirmed DISCOVERED lake counts as registry water exactly like an inventory lake', async () => {
    const g = square(0.3, 0, 0.001);
    const created = await detect(g, '2024-01-01T05:00:00Z', 's1');
    const { lakeId } = await promoteCandidate((created as { candidateId: string }).candidateId, 'reviewer-a', 'clear water body');
    const hit = await detect(square(0.3005, 0, 0.001), '2024-02-01T05:00:00Z', 's2');
    expect(hit).toEqual({ outcome: 'registry_lake', lakeIds: [lakeId] });
    expect(await findRegistryLakesAt(g)).toEqual([{ lakeId, origin: 'DISCOVERED' }]);
  });

  test('RETIRED lakes are not registry water (their successors are)', async () => {
    await createInventoryLake('INV-R', square(0, 0, 0.002), {
      status: 'RETIRED',
      retiredAt: new Date('2024-01-01'),
      retiredByEventId: 'evt',
      lineage: { mergedFrom: [], splitFrom: null, mergedInto: 'SX-x-1', splitInto: [], eventIds: ['evt'] },
    });
    expect(await isNewWater(square(0, 0, 0.001))).toBe(true);
  });

  test('monitored region extends beyond the reference outline by the engine search buffer', () => {
    const f = registryGeometryFields(square(0, 0, 0.002));
    const ring = (f.monitoredRegion.coordinates as number[][][])[0]!;
    const maxLon = Math.max(...ring.map((p) => p[0]!));
    // 0.002° ≈ 223 m half-width + ≥ 1000 m buffer ≈ 0.011°
    expect(maxLon).toBeGreaterThan(0.01);
  });
});

describe('lake validation by origin (Mongoose and MongoDB $jsonSchema)', () => {
  test('MongoDB rejects a DISCOVERED lake written without discovery provenance', async () => {
    const g = square(0, 0, 0.001);
    const doc = {
      lakeId: 'SD-raw',
      origin: 'DISCOVERED',
      status: 'ACTIVE',
      ...registryGeometryFields(g),
      referenceGeometrySource: { kind: 'candidate', ref: 'x', date: new Date() },
      lineage: { mergedFrom: [], splitFrom: null, mergedInto: null, splitInto: [], eventIds: [] },
      inventory: null,
      discovery: null,
    };
    await expect(LakeModel.collection.insertOne(doc)).rejects.toMatchObject({ code: 121 });
    await expect(LakeModel.create(doc)).rejects.toThrow(/discovery provenance/);
  });

  test('MongoDB rejects an INVENTORY lake without inventory provenance', async () => {
    const g = square(0, 0, 0.001);
    const doc = {
      lakeId: 'I-raw',
      origin: 'INVENTORY',
      status: 'ACTIVE',
      ...registryGeometryFields(g),
      referenceGeometrySource: { kind: 'inventory', ref: 'x', date: new Date() },
      lineage: {},
      inventory: null,
      discovery: null,
    };
    await expect(LakeModel.collection.insertOne(doc)).rejects.toMatchObject({ code: 121 });
  });

  test('DERIVED lakes require mergedFrom or splitFrom', async () => {
    const g = square(0, 0, 0.001);
    await expect(
      LakeModel.create({
        lakeId: 'SX-raw-1',
        origin: 'DERIVED',
        ...registryGeometryFields(g),
        referenceGeometrySource: { kind: 'measurement', ref: 'x', date: new Date() },
        inventory: null,
        discovery: null,
      }),
    ).rejects.toThrow(/mergedFrom or splitFrom/);
  });
});

describe('inventory loader reserves generated ID prefixes', () => {
  test.each(['SD-abc', 'SX-abc-1'])('rejects inventory feature ID %s', (id) => {
    const feature = { type: 'Feature', properties: { ID: id }, geometry: square(0, 0, 0.001) };
    const { lakes, rejected } = mapFeatures([feature], { lakeId: 'ID' });
    expect(lakes).toHaveLength(0);
    expect(rejected[0]?.reason).toMatch(/reserved/);
  });
});
