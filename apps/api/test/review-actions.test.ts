/**
 * Review actions on candidates (confirm, dismiss, needs more data, note) and on lake flags.
 * Every action leaves a record with reviewer and time; none deletes evidence. SYNTHETIC data
 * near 0°N 0°E.
 */
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import type { LakeGeometry } from '@sachet/shared';
import { CandidateModel } from '../src/models/candidate.model.js';
import { DiscoveryScanModel } from '../src/models/discoveryScan.model.js';
import { GrowthFlagModel } from '../src/models/growthFlag.model.js';
import { LakeModel } from '../src/models/lake.model.js';
import { MeasurementModel } from '../src/models/measurement.model.js';
import { ReviewModel } from '../src/models/review.model.js';
import { ingestDetection } from '../src/services/candidate.service.js';
import { DISCOVERY_CONFIG } from '../src/services/discovery.service.js';
import { clearOverviewCache, overviewSummary } from '../src/services/overview.service.js';
import { listReviews, reviewCandidate, reviewFlag, reviewMatchesFlag } from '../src/services/review.service.js';
import { clearDb, clearObservation, createInventoryLake, square, startDb, stopDb } from './helpers/db.js';

let rs: MongoMemoryReplSet;
beforeAll(async () => { rs = await startDb(); });
afterAll(async () => stopDb(rs));
beforeEach(async () => { await clearDb(); clearOverviewCache(); });

const NOW = new Date('2026-10-02T06:00:00Z');
const PLACE = square(0.2, 0, 0.001);
const detect = (g: LakeGeometry, date: string, scene: string) => ingestDetection({ observation: clearObservation(g, `${date}T05:00:00Z`, scene), type: 'STABLE_NEW', filterResults: [] });
async function candidate() {
  const a = await detect(PLACE, '2023-07-01', 'scene-a');
  await detect(PLACE, '2024-07-01', 'scene-b');
  return (a as { candidateId: string }).candidateId;
}
const stored = (id: string) => CandidateModel.findById(id).lean();

describe('review actions on a candidate', () => {
  test('needs more data: a record with reviewer and time; the candidate stays in the queue and still collects detections', async () => {
    const id = await candidate();
    const before = await stored(id);
    const { review } = await reviewCandidate(id, 'needs_more_data', ' Reviewer A ', ' two clear dates only ', NOW);
    expect(review).toMatchObject({ action: 'needs_more_data', reviewer: 'Reviewer A', text: 'two clear dates only', recordedBy: 'api', evidence: null });
    expect(review.subject).toMatchObject({ kind: 'candidate', candidateId: id, body: null, lakeId: null, flag: null });
    expect(new Date(review.recordedAt).toISOString()).toBe(NOW.toISOString());
    expect(await stored(id)).toEqual(before);
    expect(await detect(PLACE, '2025-07-01', 'scene-c')).toEqual({ outcome: 'appended', candidateId: id });
  });

  test('dismiss: needs a reason; the candidate is dismissed, and every observation is kept', async () => {
    const id = await candidate();
    const before = (await stored(id))!;
    await expect(reviewCandidate(id, 'dismiss', 'A', '   ', NOW)).rejects.toMatchObject({ status: 400 });
    await expect(reviewCandidate(id, 'dismiss', '', 'shadow', NOW)).rejects.toMatchObject({ status: 400 });
    expect(await stored(id)).toEqual(before);
    expect(await ReviewModel.countDocuments()).toBe(0);

    const r = await reviewCandidate(id, 'dismiss', 'A', 'cast shadow, not water', NOW);
    expect(r).toMatchObject({ dismissed: true, review: { action: 'dismiss', reviewer: 'A', text: 'cast shadow, not water' } });
    const after = (await stored(id))!;
    expect(after).toMatchObject({ status: 'DISMISSED', reviewer: 'A', reason: 'cast shadow, not water' });
    expect(after.observations).toEqual(before.observations);
    expect(after.dismissedGeometry).toEqual(before.geometry);
  });

  test('confirm: the candidate joins the registry as a discovered lake; a repeated confirm adds no second record', async () => {
    const id = await candidate();
    const before = (await stored(id))!;
    const r = await reviewCandidate(id, 'confirm', 'A', 'open water in three summers', NOW);
    const lakeId = (r as unknown as { promotion: { lakeId: string } }).promotion.lakeId;
    expect(r).toMatchObject({ promotion: { created: true, carriedMeasurements: 2 }, review: { action: 'confirm', reviewer: 'A', evidence: { promotion: { lakeId, created: true, carriedMeasurements: 2 } } } });
    expect(await LakeModel.findOne({ lakeId }).lean()).toMatchObject({ origin: 'DISCOVERED', status: 'ACTIVE', discovery: { candidateId: id, reviewer: 'A', reason: 'open water in three summers' } });
    expect(await MeasurementModel.countDocuments({ 'meta.lakeId': lakeId })).toBe(2);
    const after = (await stored(id))!;
    expect(after.status).toBe('CONFIRMED');
    expect(after.observations).toEqual(before.observations);

    const again = await reviewCandidate(id, 'confirm', 'B', 'pressed twice', new Date('2026-10-02T07:00:00Z'));
    expect(again).toMatchObject({ promotion: { lakeId, created: false }, review: { reviewer: 'A', text: 'open water in three summers' } });
    expect((await listReviews({ candidateId: id })).map((x) => [x.action, x.reviewer])).toEqual([['confirm', 'A']]);
  });

  test('a decision is one-way: a dismissed candidate cannot be confirmed, and a refused action leaves no record', async () => {
    const id = await candidate();
    await reviewCandidate(id, 'dismiss', 'A', 'shadow', NOW);
    await expect(reviewCandidate(id, 'confirm', 'B', 'a lake after all', NOW)).rejects.toMatchObject({ status: 409 });
    await expect(reviewCandidate(id, 'dismiss', 'B', 'again', NOW)).rejects.toMatchObject({ status: 409 });
    // a note can still be added to a decided candidate: the record only grows
    await reviewCandidate(id, 'note', 'B', 'looked again on 2 Oct: still shadow', new Date('2026-10-02T08:00:00Z'));
    expect((await listReviews({ candidateId: id })).map((x) => [x.action, x.reviewer])).toEqual([['dismiss', 'A'], ['note', 'B']]);
    expect((await stored(id))!.status).toBe('DISMISSED');
  });

  test('refuses an unknown action, a malformed id and a candidate that does not exist, and writes nothing', async () => {
    const id = await candidate();
    await expect(reviewCandidate(id, 'approve', 'A', 'x', NOW)).rejects.toMatchObject({ status: 400 });
    await expect(reviewCandidate('not-an-id', 'note', 'A', 'x', NOW)).rejects.toMatchObject({ status: 400 });
    await expect(reviewCandidate(String(new mongoose.Types.ObjectId()), 'note', 'A', 'x', NOW)).rejects.toMatchObject({ status: 404 });
    expect(await ReviewModel.countDocuments()).toBe(0);
  });

  test('a candidate queued from a scan: the record names the scan body by its geometry key', async () => {
    const KEY = 'k1k1k1k1k1k1k1k1';
    const scan = await DiscoveryScanModel.create({
      tileId: 'T0.00E0.00N', bbox: [0, 0, 0.25, 0.25], configVersion: DISCOVERY_CONFIG.version, config: DISCOVERY_CONFIG, period: { start: '2016-01-01', end: '2026-09-29' },
      startedAt: NOW, finishedAt: NOW, scenes: {}, bodies: { followed: [{ id: 'B7', bodyKey: KEY }], removed: [] }, candidates: [],
    });
    const scanId = String(scan._id);
    const r = await ingestDetection({
      observation: { ...clearObservation(PLACE, '2024-07-01T00:00:00Z', 'scene-a'), method: { name: 'discovery-scan', version: '0.5.0', params: { scanId, bodyId: 'B7' } } },
      type: 'STABLE_NEW', filterResults: [],
    });
    const { review } = await reviewCandidate((r as { candidateId: string }).candidateId, 'note', 'A', 'snow, not open water', NOW);
    expect(review.subject.body).toEqual({ scanId, bodyId: 'B7', bodyKey: KEY });
  });
});

describe('review actions on a lake flag', () => {
  const flag = (over: Record<string, unknown> = {}) => ({
    lakeId: 'L1', type: 'sustained_growth', status: 'flagged_for_review', reasons: ['yearly median area changed by +0.0620 km²/yr'],
    periodStart: new Date('2021-05-01T00:00:00Z'), periodEnd: new Date('2025-11-30T00:00:00Z'),
    evidence: { slopeKm2PerYear: 0.062, ci95: [0.013, 0.099], geometry: { type: 'Point', coordinates: [0, 0] } }, thresholds: { sustainedMinAbsRateKm2: 0.01 },
    ruleSet: 'growth-rules@1.4.0', method: { name: 's2-mndwi-otsu', version: '1.2.0' }, ...over,
  });
  beforeEach(async () => { await createInventoryLake('L1', square(0, 0, 0.002)); });

  test('a record keyed by the flag’s content, with a copy of its evidence; the flag itself is not changed', async () => {
    const f = await GrowthFlagModel.create(flag());
    const before = await GrowthFlagModel.findById(f._id).lean();
    const { review } = await reviewFlag(String(f._id), 'needs_more_data', 'Reviewer A', 'two of the five years rest on three scenes', NOW);
    expect(review).toMatchObject({ action: 'needs_more_data', reviewer: 'Reviewer A', recordedBy: 'api' });
    expect(review.subject).toMatchObject({ kind: 'growth_flag', candidateId: null, lakeId: 'L1', flag: { type: 'sustained_growth', ruleSet: 'growth-rules@1.4.0' } });
    expect(review.snapshot).toMatchObject({ flagId: String(f._id), status: 'flagged_for_review', evidence: { slopeKm2PerYear: 0.062, ci95: [0.013, 0.099] }, thresholds: { sustainedMinAbsRateKm2: 0.01 }, method: { version: '1.2.0' } });
    expect((review.snapshot as { evidence: Record<string, unknown> }).evidence['geometry']).toBeUndefined(); // the outline stays with the flag
    expect(await GrowthFlagModel.findById(f._id).lean()).toEqual(before);
    for (const action of ['confirm', 'dismiss']) await reviewFlag(String(f._id), action, 'B', `${action}: checked against the scenes`, NOW);
    expect(await GrowthFlagModel.findById(f._id).lean()).toEqual(before); // recorded only
    expect((await listReviews({ lakeId: 'L1' })).map((x) => x.action)).toEqual(['needs_more_data', 'confirm', 'dismiss']);
  });

  test('the review stays with the flag when a growth run re-creates it under a new id', async () => {
    const f = await GrowthFlagModel.create(flag());
    await reviewFlag(String(f._id), 'confirm', 'A', 'growth is visible in the scenes', NOW);
    await GrowthFlagModel.deleteOne({ _id: f._id });
    const again = await GrowthFlagModel.create(flag());
    const other = await GrowthFlagModel.create(flag({ type: 'sudden_jump', periodStart: new Date('2026-07-01T00:00:00Z'), periodEnd: new Date('2026-08-01T00:00:00Z') }));
    expect(String(again._id)).not.toBe(String(f._id));

    const [review] = await listReviews({ lakeId: 'L1' });
    expect(reviewMatchesFlag(review as never, again)).toBe(true);
    expect(reviewMatchesFlag(review as never, other)).toBe(false);
    expect(reviewMatchesFlag(review as never, { ...flag(), ruleSet: 'growth-rules@1.5.0' } as never)).toBe(false);

    const lake = (await overviewSummary(NOW)).lakes.find((l) => l.lakeId === 'L1')!;
    const byType = new Map(lake.flags.map((x) => [x.type, x.reviews.map((r) => r.action)]));
    expect(byType.get('sustained_growth')).toEqual(['confirm']);
    expect(byType.get('sudden_jump')).toEqual([]);
  });

  test('refuses a flag that no longer exists or names no lake, and writes nothing', async () => {
    await expect(reviewFlag(String(new mongoose.Types.ObjectId()), 'confirm', 'A', 'x', NOW)).rejects.toMatchObject({ status: 404 });
    await expect(reviewFlag('nope', 'confirm', 'A', 'x', NOW)).rejects.toMatchObject({ status: 400 });
    const orphan = await GrowthFlagModel.create(flag({ lakeId: null, type: 'new_water', evidence: {} }));
    await expect(reviewFlag(String(orphan._id), 'confirm', 'A', 'x', NOW)).rejects.toMatchObject({ status: 409 });
    const f = await GrowthFlagModel.create(flag());
    await expect(reviewFlag(String(f._id), 'confirm', 'A', ' ', NOW)).rejects.toMatchObject({ status: 400 });
    expect(await ReviewModel.countDocuments()).toBe(0);
  });
});
