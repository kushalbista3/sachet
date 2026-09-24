import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { CandidateModel } from '../src/models/candidate.model.js';
import { evaluateSuppression } from '../src/registry/geometry.js';
import { dismissCandidate, ingestDetection, suppressionConfig } from '../src/services/candidate.service.js';
import { clearDb, clearObservation, rect, square, startDb, stopDb } from './helpers/db.js';

let rs: MongoMemoryReplSet;
beforeAll(async () => {
  rs = await startDb();
});
afterAll(async () => stopDb(rs));
beforeEach(clearDb);

const cfg = { maxAreaChange: 0.5, minIou: 0.5 };
const D = square(0.4, 0, 0.001);
const detect = (g: ReturnType<typeof square>, date: string, scene: string, c = cfg) =>
  ingestDetection({ observation: clearObservation(g, date, scene), type: 'STABLE_NEW', filterResults: [] }, c);

async function dismissedCandidate() {
  const r = (await detect(D, '2024-01-01T05:00:00Z', 'd0')) as { candidateId: string };
  await dismissCandidate(r.candidateId, 'reviewer-b', 'terrain shadow, not water');
  return r.candidateId;
}

describe('evaluateSuppression (pure)', () => {
  test('identical geometry: overlaps, no change, IoU 1 → suppress', () => {
    const e = evaluateSuppression(D, D, cfg);
    expect(e).toMatchObject({ overlaps: true, suppress: true });
    expect(e.areaChange).toBeCloseTo(0, 6);
    expect(e.iou).toBeCloseTo(1, 6);
  });
  test('area doubled → resurfaces', () => {
    const e = evaluateSuppression(square(0.4, 0, 0.001 * Math.SQRT2), D, cfg);
    expect(e.areaChange).toBeCloseTo(1, 2);
    expect(e.suppress).toBe(false);
  });
  test('same size, shifted by most of its width → low IoU → resurfaces', () => {
    const e = evaluateSuppression(square(0.4015, 0, 0.001), D, cfg);
    expect(e.overlaps).toBe(true);
    expect(e.areaChange).toBeCloseTo(0, 6);
    expect(e.iou).toBeLessThan(0.5);
    expect(e.suppress).toBe(false);
  });
  test('disjoint → no overlap, not suppressed', () => {
    expect(evaluateSuppression(square(0.41, 0, 0.001), D, cfg)).toMatchObject({ overlaps: false, suppress: false });
  });
  test('thresholds come from config (env defaults 0.5 / 0.5)', () => {
    expect(suppressionConfig()).toEqual({ maxAreaChange: 0.5, minIou: 0.5 });
  });
});

describe('dismissal and suppression', () => {
  test('dismissal records reviewer, reason and the dismissed geometry', async () => {
    const id = await dismissedCandidate();
    const c = (await CandidateModel.findById(id).lean())!;
    expect(c).toMatchObject({ status: 'DISMISSED', reviewer: 'reviewer-b', reason: 'terrain shadow, not water' });
    expect(c.dismissedGeometry).toEqual(D);
    expect(c.reviewedAt).toBeInstanceOf(Date);
  });

  test('re-detection of the unchanged water body is suppressed and logged, not silently dropped', async () => {
    const id = await dismissedCandidate();
    const r = await detect(square(0.4, 0, 0.00105), '2024-02-01T05:00:00Z', 'd1');
    expect(r).toMatchObject({ outcome: 'suppressed', candidateId: id });
    const c = (await CandidateModel.findById(id).lean())!;
    const logged = c.observations.find((o) => o.sceneId === 'd1')!;
    expect(logged.suppressed).toBe(true);
    expect(logged.suppression!.iou).toBeGreaterThan(0.5);
    expect(await CandidateModel.countDocuments()).toBe(1);
    // Same scene again is not logged twice.
    await detect(square(0.4, 0, 0.00105), '2024-02-01T05:00:00Z', 'd1');
    expect((await CandidateModel.findById(id).lean())!.observations).toHaveLength(2);
  });

  test('significant growth resurfaces as a new PENDING candidate linked to the dismissal', async () => {
    const id = await dismissedCandidate();
    const r = await detect(square(0.4, 0, 0.0016), '2024-06-01T05:00:00Z', 'g1');
    expect(r).toMatchObject({ outcome: 'created', resurfacedFrom: [id] });
    const fresh = (await CandidateModel.findOne({ status: 'PENDING' }).lean())!;
    expect(fresh.resurfacedFrom).toEqual([id]);
  });

  test('a moved water body (low IoU) resurfaces', async () => {
    const id = await dismissedCandidate();
    expect(await detect(square(0.4015, 0, 0.001), '2024-06-01T05:00:00Z', 'm1')).toMatchObject({ outcome: 'created', resurfacedFrom: [id] });
  });

  test('a looser configured threshold keeps the grown body suppressed', async () => {
    await dismissedCandidate();
    const loose = { maxAreaChange: 2, minIou: 0.3 };
    expect((await detect(square(0.4, 0, 0.0014), '2024-06-01T05:00:00Z', 'g2', loose)).outcome).toBe('suppressed');
  });

  test('detections elsewhere are unaffected', async () => {
    await dismissedCandidate();
    expect(await detect(square(0.45, 0, 0.001), '2024-06-01T05:00:00Z', 'x1')).toMatchObject({ outcome: 'created', resurfacedFrom: [] });
  });

  test('only PENDING candidates can be dismissed, and a reason is required', async () => {
    const id = await dismissedCandidate();
    await expect(dismissCandidate(id, 'r', 'again')).rejects.toMatchObject({ status: 409 });
    const r = (await detect(rect(0.6, 0, 0.602, 0.001), '2024-01-01T05:00:00Z', 'p1')) as { candidateId: string };
    await expect(dismissCandidate(r.candidateId, 'r', '')).rejects.toMatchObject({ status: 400 });
  });
});
