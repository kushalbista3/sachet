/**
 * How a discovery scan's detections enter the review queue (maintainer decisions D1–D3,
 * 2 Oct 2026). SYNTHETIC geometries near 0°N 0°E: not real lakes or places.
 */
import { jest } from '@jest/globals';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { LakeGeometry } from '@sachet/shared';
import { CandidateModel } from '../src/models/candidate.model.js';
import { ingestDetection, scanBodyOf } from '../src/services/candidate.service.js';
import { clearDb, clearObservation, createInventoryLake, rect, square, startDb, stopDb } from './helpers/db.js';

let rs: MongoMemoryReplSet;
beforeAll(async () => {
  rs = await startDb();
});
afterAll(async () => stopDb(rs));
beforeEach(clearDb);

/** An observation as discovery.service.ts builds it: the scan's id and the body's scan-local id in method.params. */
const scanObservation = (g: LakeGeometry, date: string, scene: string, scanId: string, bodyId: string) => ({
  ...clearObservation(g, `${date}T00:00:00Z`, scene),
  method: { name: 'discovery-scan', version: '0.5.0', params: { scanId, bodyId, config: 'discovery-scan@0.5.0' } },
});
const send = (g: LakeGeometry, date: string, scene: string, scanId: string, bodyId: string) =>
  ingestDetection({ observation: scanObservation(g, date, scene, scanId, bodyId), type: 'STABLE_NEW', filterResults: [] });
const sendOther = (g: LakeGeometry, date: string, scene: string) =>
  ingestDetection({ observation: clearObservation(g, `${date}T00:00:00Z`, scene), type: 'STABLE_NEW', filterResults: [] });
const idOf = (r: Awaited<ReturnType<typeof ingestDetection>>) => ('candidateId' in r ? r.candidateId : null);

describe('which detections are a scan body', () => {
  test('a discovery-scan observation names its scan and body; any other source does not', () => {
    expect(scanBodyOf(scanObservation(square(0, 0, 0.001), '2024-07-01', 's', 'SCAN1', 'B7'))).toEqual({ scanId: 'SCAN1', bodyId: 'B7' });
    expect(scanBodyOf(clearObservation(square(0, 0, 0.001), '2024-07-01T00:00:00Z', 's'))).toBeNull();
    expect(scanBodyOf({ method: { name: 'discovery-scan', version: '0.5.0', params: { scanId: 'SCAN1' } } })).toBeNull();
  });
});

describe('D1: a scan detection is a registry lake only by OUTLINE', () => {
  beforeEach(async () => { await createInventoryLake('REG', square(0, 0, 0.002)); });
  const nearby = square(0.0055, 0, 0.0005); // edge ~280 m from the outline: inside the monitored region (outline + >= 1 km)

  test('a separate lake inside the monitored region is queued', async () => {
    expect((await send(nearby, '2024-07-01', 'scene-1', 'SCAN1', 'B1')).outcome).toBe('created');
    expect(await CandidateModel.countDocuments()).toBe(1);
  });
  test('a detection touching the registry lake’s outline is that lake', async () => {
    expect(await send(square(0.0025, 0, 0.001), '2024-07-01', 'scene-1', 'SCAN1', 'B1')).toEqual({ outcome: 'registry_lake', lakeIds: ['REG'] });
    expect(await CandidateModel.countDocuments()).toBe(0);
  });
  test('a detection from any other source keeps the monitored-region rule', async () => {
    expect(await sendOther(nearby, '2024-07-01', 'scene-1')).toEqual({ outcome: 'registry_lake', lakeIds: ['REG'] });
  });
});

describe('D2: one queue entry per scan body', () => {
  // two bodies whose outlines overlap by about 22 m, seen on the same date (so the same first granule)
  const west = rect(0.1, 0, 0.101, 0.001), east = rect(0.1008, 0, 0.102, 0.001);

  test('two bodies of one scan are never joined, even where their outlines overlap', async () => {
    const a = await send(west, '2024-07-01', 'scene-1', 'SCAN1', 'B1');
    const b = await send(east, '2024-07-01', 'scene-1', 'SCAN1', 'B2');
    expect([a.outcome, b.outcome]).toEqual(['created', 'created']);
    expect(idOf(a)).not.toBe(idOf(b));
    const docs = await CandidateModel.find().sort({ _id: 1 }).lean();
    expect(docs.map((d) => d.observations.length)).toEqual([1, 1]);
    expect(docs.map((d) => (d.observations[0]!.method.params as { bodyId: string }).bodyId)).toEqual(['B1', 'B2']);
  });

  test('without body identity the same two detections would share one entry (the rule other sources keep)', async () => {
    expect((await sendOther(west, '2024-07-01', 'scene-1')).outcome).toBe('created');
    expect((await sendOther(east, '2024-07-01', 'scene-1')).outcome).toBe('duplicate');
    expect(await CandidateModel.countDocuments()).toBe(1);
  });

  test('a body’s detections accumulate on its own entry, in any order, even when the outline moved', async () => {
    const first = await send(west, '2024-07-01', 'scene-2', 'SCAN1', 'B1');
    const moved = await send(rect(0.1, 0.002, 0.101, 0.003), '2022-08-01', 'scene-1', 'SCAN1', 'B1'); // no overlap with `west`
    const other = await send(east, '2024-07-01', 'scene-2', 'SCAN1', 'B2');
    const back = await send(west, '2025-06-01', 'scene-3', 'SCAN1', 'B1');
    expect([first.outcome, moved.outcome, other.outcome, back.outcome]).toEqual(['created', 'appended', 'created', 'appended']);
    expect(idOf(moved)).toBe(idOf(first));
    expect(idOf(back)).toBe(idOf(first));
    const c = (await CandidateModel.findById(idOf(first)).lean())!;
    expect(c.observations.map((o) => o.sceneId)).toEqual(['scene-2', 'scene-1', 'scene-3']);
    expect(c.firstDetectedAt.toISOString().slice(0, 10)).toBe('2022-08-01');
    expect(c.lastDetectedAt.toISOString().slice(0, 10)).toBe('2025-06-01');
    expect(await CandidateModel.countDocuments()).toBe(2);
  });

  test('the same scene is not recorded twice for a body', async () => {
    const a = await send(west, '2024-07-01', 'scene-1', 'SCAN1', 'B1');
    expect(await send(west, '2024-07-01', 'scene-1', 'SCAN1', 'B1')).toEqual({ outcome: 'duplicate', candidateId: idOf(a) });
  });

  test('a later scan joins the earlier scan’s entry by overlap, then keeps to it by body', async () => {
    const a = await send(west, '2024-07-01', 'scene-1', 'SCAN1', 'B1');
    const again = await send(west, '2025-07-01', 'scene-9', 'SCAN2', 'B40'); // other scan, other scan-local id, same place
    expect(again).toEqual({ outcome: 'appended', candidateId: idOf(a) });
    const moved = await send(rect(0.1, 0.002, 0.101, 0.003), '2025-08-01', 'scene-10', 'SCAN2', 'B40'); // no overlap: joined by body
    expect(moved).toEqual({ outcome: 'appended', candidateId: idOf(a) });
    expect(await CandidateModel.countDocuments()).toBe(1);
  });
});

describe('D3: an outline MongoDB refuses does not stop the caller', () => {
  // one ring that passes through (0.301, 0.001) twice: not a valid loop for a 2dsphere index
  const selfTouching: LakeGeometry = { type: 'Polygon', coordinates: [[[0.3, 0], [0.301, 0], [0.301, 0.001], [0.302, 0.001], [0.302, 0.002], [0.301, 0.002], [0.301, 0.001], [0.3, 0.001], [0.3, 0]]] };
  let warn: ReturnType<typeof jest.spyOn>;
  beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { warn.mockRestore(); });

  test('it comes back as rejected with the reason, and nothing is stored', async () => {
    const r = await send(selfTouching, '2024-07-01', 'scene-1', 'SCAN1', 'B1');
    expect(r.outcome).toBe('rejected');
    expect((r as { error: string }).error).toMatch(/Loop is not valid: Duplicate vertices/);
    expect((r as { error: string }).error.length).toBeLessThanOrEqual(300);
    expect(await CandidateModel.countDocuments()).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test('the body’s other observations are queued as usual, and its entry is left untouched by the refused one', async () => {
    const ok = await send(rect(0.3, 0, 0.302, 0.002), '2023-07-01', 'scene-1', 'SCAN1', 'B1');
    const before = await CandidateModel.findById(idOf(ok)).lean();
    expect((await send(selfTouching, '2024-07-01', 'scene-2', 'SCAN1', 'B1')).outcome).toBe('rejected');
    expect(await CandidateModel.findById(idOf(ok)).lean()).toEqual(before);
    expect((await send(rect(0.3, 0, 0.302, 0.002), '2025-07-01', 'scene-3', 'SCAN1', 'B1')).outcome).toBe('appended');
    expect((await CandidateModel.findById(idOf(ok)).lean())!.observations.map((o) => o.sceneId)).toEqual(['scene-1', 'scene-3']);
  });

  test('other failures are still failures', async () => {
    const noPolygon = { ...scanObservation(square(0.3, 0, 0.001), '2024-07-01', 's', 'SCAN1', 'B1'), waterGeometry: null };
    await expect(ingestDetection({ observation: noPolygon, type: 'STABLE_NEW', filterResults: [] })).rejects.toMatchObject({ status: 400 });
  });
});
