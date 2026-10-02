/** Reviews are append-only and never touch the evidence they are about. SYNTHETIC geometries near 0°N 0°E. */
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { ReviewSubject } from '@sachet/shared';
import { CandidateModel } from '../src/models/candidate.model.js';
import { REVIEWS_APPEND_ONLY, ReviewModel } from '../src/models/review.model.js';
import { ingestDetection } from '../src/services/candidate.service.js';
import { addReview, listReviews } from '../src/services/review.service.js';
import { clearDb, clearObservation, square, startDb, stopDb } from './helpers/db.js';

let rs: MongoMemoryReplSet;
beforeAll(async () => {
  rs = await startDb();
});
afterAll(async () => stopDb(rs));
beforeEach(clearDb);

const NOW = new Date('2026-10-02T06:00:00Z');
async function candidate() {
  const r = await ingestDetection({ observation: clearObservation(square(0.2, 0, 0.001), '2024-07-01T05:00:00Z', 'scene-a'), type: 'STABLE_NEW', filterResults: [] });
  return (r as { candidateId: string }).candidateId;
}
const about = (candidateId: string): ReviewSubject => ({ kind: 'candidate', candidateId, body: { scanId: 'SCAN1', bodyId: 'B7', bodyKey: 'abcdef0123456789' }, lakeId: null, flag: null });
const flagOf = (lakeId: string): ReviewSubject => ({ kind: 'growth_flag', candidateId: null, body: null, lakeId, flag: { type: 'sustained_growth', ruleSet: 'growth-rules@1.4.0', periodStart: '2021-05-01T00:00:00.000Z', periodEnd: '2025-11-30T00:00:00.000Z' } });

describe('adding a review', () => {
  test('stores who, when, what and its sources', async () => {
    const id = await candidate();
    const r = await addReview({ subject: about(id), action: 'note', reviewer: ' Reviewer A ', text: ' Snow, not open water. ', reviewedAt: new Date('2026-09-30T00:00:00Z'), evidence: { sources: [{ name: 'report', sha256: 'x' }] }, recordedBy: 'script' }, NOW);
    expect(r).toMatchObject({ action: 'note', reviewer: 'Reviewer A', text: 'Snow, not open water.', recordedBy: 'script', snapshot: null });
    expect(r.subject).toMatchObject({ kind: 'candidate', candidateId: id, body: { scanId: 'SCAN1', bodyId: 'B7', bodyKey: 'abcdef0123456789' } });
    expect(r.reviewedAt.toISOString()).toBe('2026-09-30T00:00:00.000Z');
    expect(r.recordedAt.toISOString()).toBe(NOW.toISOString());
    expect(r.evidence).toEqual({ sources: [{ name: 'report', sha256: 'x' }] });
  });

  test('the review date defaults to the time of recording', async () => {
    const r = await addReview({ subject: about(await candidate()), action: 'needs_more_data', reviewer: 'A', text: 'only two clear dates', recordedBy: 'api' }, NOW);
    expect(r.reviewedAt.toISOString()).toBe(NOW.toISOString());
  });

  test('a flag review is keyed by the flag’s content and keeps a copy of its evidence', async () => {
    const r = await addReview({ subject: flagOf('LAKE-1'), action: 'confirm', reviewer: 'A', text: 'growth is visible in the scenes', snapshot: { slopeKm2PerYear: 0.06 }, recordedBy: 'api' }, NOW);
    expect(r.subject).toMatchObject({ kind: 'growth_flag', lakeId: 'LAKE-1', flag: { type: 'sustained_growth', ruleSet: 'growth-rules@1.4.0' } });
    expect(r.snapshot).toEqual({ slopeKm2PerYear: 0.06 });
    expect((await listReviews({ lakeId: 'LAKE-1' })).length).toBe(1);
  });

  test('refuses a review without a reviewer, without text, of nothing, or dated in the future', async () => {
    const id = await candidate();
    const base = { subject: about(id), action: 'dismiss' as const, reviewer: 'A', text: 'shadow', recordedBy: 'api' as const };
    await expect(addReview({ ...base, reviewer: '  ' }, NOW)).rejects.toMatchObject({ status: 400 });
    await expect(addReview({ ...base, text: '' }, NOW)).rejects.toMatchObject({ status: 400 });
    await expect(addReview({ ...base, subject: { ...about(id), candidateId: null } }, NOW)).rejects.toMatchObject({ status: 400 });
    await expect(addReview({ ...base, subject: { ...flagOf('L'), flag: null } }, NOW)).rejects.toMatchObject({ status: 400 });
    await expect(addReview({ ...base, action: 'approve' as never }, NOW)).rejects.toMatchObject({ status: 400 });
    await expect(addReview({ ...base, reviewedAt: new Date('2026-10-03T00:00:00Z') }, NOW)).rejects.toMatchObject({ status: 400 });
    expect(await ReviewModel.countDocuments()).toBe(0);
  });
});

describe('append-only', () => {
  test('a second review is a second record; the first is unchanged', async () => {
    const id = await candidate();
    const first = await addReview({ subject: about(id), action: 'needs_more_data', reviewer: 'A', text: 'one clear date', recordedBy: 'api' }, NOW);
    const stored = await ReviewModel.findById(first._id).lean();
    const second = await addReview({ subject: about(id), action: 'note', reviewer: 'B', text: 'three clear dates now', recordedBy: 'api' }, new Date('2026-10-02T07:00:00Z'));
    expect(String(second._id)).not.toBe(String(first._id));
    expect(await ReviewModel.findById(first._id).lean()).toEqual(stored);
    expect((await listReviews({ candidateId: id })).map((r) => r.text)).toEqual(['one clear date', 'three clear dates now']);
  });

  test('no path through the model changes or deletes a review', async () => {
    const id = await candidate();
    const r = await addReview({ subject: about(id), action: 'note', reviewer: 'A', text: 'as recorded', recordedBy: 'api' }, NOW);
    const doc = (await ReviewModel.findById(r._id))!;
    doc.text = 'rewritten';
    await expect(doc.save()).rejects.toThrow(REVIEWS_APPEND_ONLY);
    await expect(doc.deleteOne()).rejects.toThrow(REVIEWS_APPEND_ONLY);
    await expect(ReviewModel.updateOne({ _id: r._id }, { $set: { text: 'x' } })).rejects.toThrow(REVIEWS_APPEND_ONLY);
    await expect(ReviewModel.updateMany({}, { $set: { text: 'x' } })).rejects.toThrow(REVIEWS_APPEND_ONLY);
    await expect(ReviewModel.findOneAndUpdate({ _id: r._id }, { $set: { text: 'x' } })).rejects.toThrow(REVIEWS_APPEND_ONLY);
    await expect(ReviewModel.findByIdAndUpdate(r._id, { $set: { text: 'x' } })).rejects.toThrow(REVIEWS_APPEND_ONLY);
    await expect(ReviewModel.replaceOne({ _id: r._id }, { text: 'x' })).rejects.toThrow(REVIEWS_APPEND_ONLY);
    await expect(ReviewModel.findOneAndReplace({ _id: r._id }, { text: 'x' })).rejects.toThrow(REVIEWS_APPEND_ONLY);
    await expect(ReviewModel.deleteOne({ _id: r._id })).rejects.toThrow(REVIEWS_APPEND_ONLY);
    await expect(ReviewModel.deleteMany({})).rejects.toThrow(REVIEWS_APPEND_ONLY);
    await expect(ReviewModel.findOneAndDelete({ _id: r._id })).rejects.toThrow(REVIEWS_APPEND_ONLY);
    await expect(ReviewModel.findByIdAndDelete(r._id)).rejects.toThrow(REVIEWS_APPEND_ONLY);
    await expect(ReviewModel.bulkWrite([{ deleteOne: { filter: { _id: r._id } } }])).rejects.toThrow(REVIEWS_APPEND_ONLY);
    expect((await ReviewModel.find().lean()).map((x) => x.text)).toEqual(['as recorded']);
  });

  test('a review does not touch the candidate or its observations', async () => {
    const id = await candidate();
    const before = await CandidateModel.findById(id).lean();
    await addReview({ subject: about(id), action: 'note', reviewer: 'A', text: 'looked at it', recordedBy: 'script' }, NOW);
    await addReview({ subject: about(id), action: 'needs_more_data', reviewer: 'A', text: 'cloud on both dates', recordedBy: 'api' }, NOW);
    expect(await CandidateModel.findById(id).lean()).toEqual(before);
  });
});
