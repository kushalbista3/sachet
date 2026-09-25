import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { CandidateModel } from '../src/models/candidate.model.js';
import { LakeModel } from '../src/models/lake.model.js';
import { MeasurementModel } from '../src/models/measurement.model.js';
import { discoveredLakeId, dismissCandidate, ingestDetection, listCandidates, promoteCandidate } from '../src/services/candidate.service.js';
import { clearDb, clearObservation, square, startDb, stopDb } from './helpers/db.js';

let rs: MongoMemoryReplSet;
beforeAll(async () => {
  rs = await startDb();
});
afterAll(async () => stopDb(rs));
beforeEach(clearDb);

const G = square(0.2, 0, 0.001);
async function candidateWithHistory() {
  // Ingested out of order on purpose: first detection must still be the earliest acquisition.
  const a = await ingestDetection({ observation: clearObservation(G, '2024-03-01T05:00:00Z', 'scene-b'), type: 'EMERGING', filterResults: [] });
  await ingestDetection({ observation: clearObservation(square(0.2, 0, 0.0009), '2024-01-15T05:00:00Z', 'scene-a'), type: 'EMERGING', filterResults: [] });
  await ingestDetection({
    observation: clearObservation(square(0.2, 0, 0.0011), '2024-04-10T05:00:00Z', 'scene-c'),
    type: 'STABLE_NEW',
    filterResults: [{ name: 'persistence', passed: true, value: 3, threshold: 3 }],
  });
  return (a as { candidateId: string }).candidateId;
}

describe('candidate history', () => {
  test('detections at one place accumulate on one candidate; first detection is the earliest acquisition', async () => {
    const id = await candidateWithHistory();
    const c = (await CandidateModel.findById(id).lean())!;
    expect(await CandidateModel.countDocuments()).toBe(1);
    expect(c.observations.map((o) => o.sceneId)).toEqual(['scene-b', 'scene-a', 'scene-c']);
    expect(c.firstDetectedAt.toISOString()).toBe('2024-01-15T05:00:00.000Z');
    expect(c.lastDetectedAt.toISOString()).toBe('2024-04-10T05:00:00.000Z');
    // Latest detection defines the current outline and classification.
    expect(c.type).toBe('STABLE_NEW');
    expect(c.geometry).toEqual(square(0.2, 0, 0.0011));
  });

  test('the same scene is not recorded twice', async () => {
    const id = await candidateWithHistory();
    const again = await ingestDetection({ observation: clearObservation(G, '2024-03-01T05:00:00Z', 'scene-b'), type: 'EMERGING', filterResults: [] });
    expect(again).toEqual({ outcome: 'duplicate', candidateId: id });
  });

  test('a detection without a water polygon is refused', async () => {
    const obs = { ...clearObservation(G, '2024-01-01T00:00:00Z', 's'), status: 'obscured' as const, reason: 'cloud' as const, areaM2: null, waterGeometry: null };
    await expect(ingestDetection({ observation: obs, type: 'EMERGING', filterResults: [] })).rejects.toThrow(/water polygon/);
  });
});

describe('promotion', () => {
  test('creates a DISCOVERED lake with full lineage and carries the history over as measurements', async () => {
    const id = await candidateWithHistory();
    const r = await promoteCandidate(id, 'reviewer-a', 'persistent water in three clear scenes');
    expect(r).toEqual({ lakeId: discoveredLakeId(id), created: true, carriedMeasurements: 3 });

    const lake = (await LakeModel.findOne({ lakeId: r.lakeId }).lean())!;
    expect(lake.origin).toBe('DISCOVERED');
    expect(lake.status).toBe('ACTIVE');
    expect(lake.inventory).toBeNull();
    expect(lake.discovery).toMatchObject({ candidateId: id, reviewer: 'reviewer-a', reason: 'persistent water in three clear scenes' });
    expect(lake.discovery!.firstDetectedAt.toISOString()).toBe('2024-01-15T05:00:00.000Z');
    expect(lake.referenceGeometry).toEqual(square(0.2, 0, 0.0011));
    expect(lake.referenceGeometrySource).toMatchObject({ kind: 'candidate', ref: id });

    const ms = await MeasurementModel.find({ 'meta.lakeId': r.lakeId }).sort({ acquiredAt: 1 }).lean();
    expect(ms.map((m) => m.sceneId)).toEqual(['scene-a', 'scene-b', 'scene-c']);
    // Time series starts at first detection, not at confirmation.
    expect(ms[0]!.acquiredAt.toISOString()).toBe('2024-01-15T05:00:00.000Z');
    for (const m of ms) {
      expect(m.carriedFrom).toMatchObject({ candidateId: id });
      expect(m.method.name).toBe('test-fixture');
      expect(m.meta.sensor).toBe('S2');
      expect(m.uncertainty).not.toBeNull();
    }

    const c = (await CandidateModel.findById(id).lean())!;
    expect(c.status).toBe('CONFIRMED');
    expect(c.promotion?.completedAt).toBeInstanceOf(Date);
  });

  test('is idempotent', async () => {
    const id = await candidateWithHistory();
    await promoteCandidate(id, 'reviewer-a', 'ok');
    const again = await promoteCandidate(id, 'someone-else', 'different reason');
    expect(again).toMatchObject({ created: false, carriedMeasurements: 3 });
    expect(await LakeModel.countDocuments()).toBe(1);
    expect(await MeasurementModel.countDocuments()).toBe(3);
    expect((await LakeModel.findOne().lean())!.discovery!.reviewer).toBe('reviewer-a');
  });

  test('resumes a half-finished promotion without duplicating anything', async () => {
    const id = await candidateWithHistory();
    const lakeId = discoveredLakeId(id);
    // Simulate a crash after step 1 and part of step 3: confirmed, one measurement carried, no lake.
    await CandidateModel.updateOne(
      { _id: id },
      { $set: { status: 'CONFIRMED', reviewer: 'reviewer-a', reviewedAt: new Date(), reason: 'ok', promotion: { lakeId, startedAt: new Date(), completedAt: null } } },
    );
    const c = (await CandidateModel.findById(id))!;
    const o = c.observations[0]!.toObject() as Record<string, unknown> & { sensor: string };
    const { sensor, suppressed: _s, suppression: _x, ...rest } = o;
    await MeasurementModel.create({ ...rest, meta: { lakeId, sensor }, carriedFrom: { candidateId: id, promotedAt: new Date() } });

    const r = await promoteCandidate(id, undefined, undefined);
    expect(r).toMatchObject({ lakeId, created: true, carriedMeasurements: 3 });
    expect(await MeasurementModel.countDocuments({ 'meta.lakeId': lakeId })).toBe(3);
    expect(await LakeModel.countDocuments({ lakeId })).toBe(1);
  });

  test('requires reviewer and reason, and refuses dismissed candidates', async () => {
    const id = await candidateWithHistory();
    await expect(promoteCandidate(id, '', 'x')).rejects.toMatchObject({ status: 400 });
    await expect(promoteCandidate(id, 'r', '  ')).rejects.toMatchObject({ status: 400 });
    await dismissCandidate(id, 'reviewer-b', 'shadow');
    await expect(promoteCandidate(id, 'r', 'x')).rejects.toMatchObject({ status: 409, code: 'dismissed' });
    expect(await LakeModel.countDocuments()).toBe(0);
  });
});

describe('review order', () => {
  test("not in GLO or Sachet's registry first, then known to GLO; EMERGING before STABLE_NEW; oldest first", async () => {
    const make = async (x: number, iso: string, type: 'EMERGING' | 'STABLE_NEW', inventory: string) => {
      const r = await ingestDetection({ observation: clearObservation(square(x, 0, 0.0009), iso, `scene-${x}`), type, filterResults: [] });
      if (!('candidateId' in r)) throw new Error('not created');
      await CandidateModel.updateOne({ _id: r.candidateId }, { $set: { discovery: { inventory } } });
      return r.candidateId;
    };
    const gloOld = await make(0.1, '2020-07-01T05:00:00Z', 'EMERGING', 'in_glo_not_registry');
    const newStable = await make(0.2, '2019-07-01T05:00:00Z', 'STABLE_NEW', 'not_in_glo_or_registry');
    const newEmergingLate = await make(0.3, '2024-07-01T05:00:00Z', 'EMERGING', 'not_in_glo_or_registry');
    const newEmergingEarly = await make(0.4, '2022-07-01T05:00:00Z', 'EMERGING', 'not_in_glo_or_registry');
    const items = await listCandidates('PENDING');
    expect(items.map((c) => String(c._id))).toEqual([newEmergingEarly, newEmergingLate, newStable, gloOld]);
    expect(items[0]).not.toHaveProperty('observations');
    expect(items[0]).not.toHaveProperty('inGlo');
  });
});
