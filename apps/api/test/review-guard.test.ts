/**
 * Read-only mode at the HTTP boundary: a real server on a free port, and requests made as a
 * browser or curl would make them. SYNTHETIC data near 0°N 0°E. The password below exists only
 * in this test.
 */
import type { AddressInfo } from 'node:net';
import type { Request } from 'express';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { createReviewGuard, MAX_WRONG_TRIES, REVIEW_PASSWORD_HEADER, TRY_WINDOW_MS } from '../src/http/reviewGuard.js';
import { ingestDetection } from '../src/services/candidate.service.js';
import { clearDb, clearObservation, createInventoryLake, square, startDb, stopDb } from './helpers/db.js';

const PASSWORD = 'test-only-review-password';

let rs: MongoMemoryReplSet;
beforeAll(async () => { rs = await startDb(); });
afterAll(async () => stopDb(rs));

interface Served { url: string; close: () => Promise<void> }
/** A fresh server (and so a fresh count of wrong tries) for each test. */
function serve(reviewPassword: string | undefined): Promise<Served> {
  return new Promise((resolve) => {
    const server = createApp({ reviewPassword }).listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); }),
      });
    });
  });
}
let open: Served[] = [];
const start = async (reviewPassword: string | undefined) => { const s = await serve(reviewPassword); open.push(s); return s.url; };
afterEach(async () => { await Promise.all(open.map((s) => s.close())); open = []; });

let candidateId: string;
beforeEach(async () => {
  await clearDb();
  await createInventoryLake('L1', square(0, 0, 0.002));
  await createInventoryLake('L2', square(0.5, 0, 0.002));
  const r = await ingestDetection({ observation: clearObservation(square(0.2, 0, 0.001), '2024-07-01T05:00:00Z', 'scene-a'), type: 'STABLE_NEW', filterResults: [] });
  candidateId = (r as { candidateId: string }).candidateId;
});

/** Every request the API could change something with, plus methods no route answers. */
const writes = (): [method: string, path: string, body: unknown][] => [
  ['POST', '/api/reviews', { subject: { kind: 'candidate', candidateId }, action: 'dismiss', reviewer: 'A', text: 'shadow' }],
  ['POST', `/api/candidates/${candidateId}/confirm`, { reviewer: 'A', reason: 'a lake' }],
  ['POST', `/api/candidates/${candidateId}/dismiss`, { reviewer: 'A', reason: 'shadow' }],
  ['POST', '/api/lineage/merge', { parentLakeIds: ['L1', 'L2'], reviewer: 'A', reason: 'merged', effectiveDate: '2024-07-01' }],
  ['POST', '/api/lineage/split', { parentLakeId: 'L1', reviewer: 'A', reason: 'split', effectiveDate: '2024-07-01' }],
  ['POST', '/api/lakes/L1/measurements', { date: '2024-07-01' }], // would call Earth Engine
  ['POST', '/api/review/unlock', {}],
  ['PUT', `/api/candidates/${candidateId}`, { status: 'DISMISSED' }],
  ['DELETE', `/api/reviews?candidateId=${candidateId}`, undefined],
];

const send = (url: string, [method, path, body]: [string, string, unknown], password?: string) =>
  fetch(url + path, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(password === undefined ? {} : { [REVIEW_PASSWORD_HEADER]: password }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** Everything a write could touch, as stored. */
async function stored() {
  const db = mongoose.connection.db!;
  const all = (name: string) => db.collection(name).find({}).sort({ _id: 1 }).toArray();
  return { candidates: await all('candidates'), reviews: await all('reviews'), lakes: await all('lakes'), lineage: await all('lineage_events'), measurements: await all('measurements') };
}

describe('with a review password set', () => {
  test('reads need no password', async () => {
    const url = await start(PASSWORD);
    const status = await fetch(`${url}/api/review/status`);
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({ configured: true });
    for (const path of ['/api/candidates', `/api/candidates/${candidateId}`, '/api/candidates/cards', `/api/reviews?candidateId=${candidateId}`, '/api/lakes', '/api/lakes/L1/card', '/api/overview', '/api/coverage']) {
      const r = await fetch(url + path);
      expect([path, r.status]).toEqual([path, 200]);
    }
  });

  test('every write is refused without the password, and nothing is written', async () => {
    const url = await start(PASSWORD);
    const before = await stored();
    for (const w of writes()) {
      const r = await send(url, w);
      expect([w[0], w[1], r.status]).toEqual([w[0], w[1], 401]);
      expect(await r.json()).toEqual({ error: 'review_password_required', message: 'This action needs the review password.' });
    }
    expect(await stored()).toEqual(before);
  });

  test('every write is refused with a wrong password, and nothing is written', async () => {
    expect(writes().length).toBeLessThanOrEqual(MAX_WRONG_TRIES);
    const url = await start(PASSWORD);
    const before = await stored();
    for (const w of writes()) {
      for (const wrong of [`${PASSWORD}x`]) {
        const r = await send(url, w, wrong);
        expect([w[0], w[1], r.status]).toEqual([w[0], w[1], 401]);
        const body = await r.text();
        expect(JSON.parse(body)).toEqual({ error: 'review_password_required', message: 'The review password is not correct.' });
        expect(body).not.toContain(PASSWORD);
      }
    }
    expect(await stored()).toEqual(before);
  });

  test('a password in the body or the query string is not accepted', async () => {
    const url = await start(PASSWORD);
    const before = await stored();
    const inBody = await send(url, ['POST', '/api/reviews', { password: PASSWORD, reviewPassword: PASSWORD, subject: { kind: 'candidate', candidateId }, action: 'note', reviewer: 'A', text: 'x' }]);
    const inQuery = await send(url, ['POST', `/api/reviews?password=${PASSWORD}&${REVIEW_PASSWORD_HEADER}=${PASSWORD}`, { subject: { kind: 'candidate', candidateId }, action: 'note', reviewer: 'A', text: 'x' }]);
    expect([inBody.status, inQuery.status]).toEqual([401, 401]);
    expect(await stored()).toEqual(before);
  });

  test('with the password: unlock answers 204, an action is recorded with reviewer and time, and the evidence is untouched', async () => {
    const url = await start(PASSWORD);
    const before = await stored();
    expect((await send(url, ['POST', '/api/review/unlock', {}], PASSWORD)).status).toBe(204);
    expect(await stored()).toEqual(before); // unlocking writes nothing

    const t0 = Date.now();
    const r = await send(url, ['POST', '/api/reviews', { subject: { kind: 'candidate', candidateId }, action: 'needs_more_data', reviewer: ' Reviewer A ', text: ' one clear date only ' }], PASSWORD);
    expect(r.status).toBe(201);
    const { review } = (await r.json()) as { review: { action: string; reviewer: string; text: string; recordedAt: string; reviewedAt: string; recordedBy: string; subject: { candidateId: string } } };
    expect(review).toMatchObject({ action: 'needs_more_data', reviewer: 'Reviewer A', text: 'one clear date only', recordedBy: 'api', subject: { candidateId } });
    expect(Date.parse(review.recordedAt)).toBeGreaterThanOrEqual(t0 - 1000);
    expect(review.reviewedAt).toBe(review.recordedAt);

    const after = await stored();
    expect(after.reviews).toHaveLength(1);
    expect(after.candidates).toEqual(before.candidates); // still PENDING, observations as they were

    const cards = (await (await fetch(`${url}/api/candidates/cards`)).json()) as { items: { reviews: { action: string }[] }[] };
    expect(cards.items[0]!.reviews.map((x) => x.action)).toEqual(['needs_more_data']);
  });

  test('with the password: dismiss needs a reason; with one, the candidate is dismissed and its observations are kept', async () => {
    const url = await start(PASSWORD);
    const before = await stored();
    const noReason = await send(url, ['POST', '/api/reviews', { subject: { kind: 'candidate', candidateId }, action: 'dismiss', reviewer: 'A', text: '  ' }], PASSWORD);
    expect(noReason.status).toBe(400);
    expect(await stored()).toEqual(before);

    const ok = await send(url, ['POST', '/api/reviews', { subject: { kind: 'candidate', candidateId }, action: 'dismiss', reviewer: 'A', text: 'cast shadow, not water' }], PASSWORD);
    expect(ok.status).toBe(201);
    const after = await stored();
    expect(after.candidates[0]).toMatchObject({ status: 'DISMISSED', reviewer: 'A', reason: 'cast shadow, not water' });
    expect(after.candidates[0]!['observations']).toEqual(before.candidates[0]!['observations']);
    expect(after.reviews.map((x) => [x['action'], x['reviewer'], x['text']])).toEqual([['dismiss', 'A', 'cast shadow, not water']]);
  });

  test(`after ${MAX_WRONG_TRIES} wrong passwords, further tries are refused, even the right one`, async () => {
    const url = await start(PASSWORD);
    for (let i = 0; i < MAX_WRONG_TRIES; i++) expect((await send(url, ['POST', '/api/review/unlock', {}], `wrong-${i}`)).status).toBe(401);
    const locked = await send(url, ['POST', '/api/review/unlock', {}], PASSWORD);
    expect(locked.status).toBe(429);
    expect(((await locked.json()) as { error: string }).error).toBe('too_many_attempts');
    expect((await fetch(`${url}/api/candidates`)).status).toBe(200); // reads go on
  });
});

describe('with no review password set (the default)', () => {
  test('the server says it is view-only, and reads work', async () => {
    const url = await start(undefined);
    expect(await (await fetch(`${url}/api/review/status`)).json()).toEqual({ configured: false });
    expect((await fetch(`${url}/api/candidates`)).status).toBe(200);
  });

  test('every write is refused, whatever password is sent, and nothing is written', async () => {
    const url = await start(undefined);
    const before = await stored();
    for (const w of writes()) {
      for (const password of [undefined, '', PASSWORD, 'undefined']) {
        const r = await send(url, w, password);
        expect([w[0], w[1], r.status]).toEqual([w[0], w[1], 403]);
        expect(((await r.json()) as { error: string }).error).toBe('read_only');
      }
    }
    expect(await stored()).toEqual(before);
  });
});

describe('the guard itself', () => {
  const request = (method: string, password?: string, ip = '203.0.113.7') => ({ method, ip, get: (h: string) => (h.toLowerCase() === REVIEW_PASSWORD_HEADER ? password : undefined) }) as unknown as Request;
  const refusal = (fn: () => void) => { try { fn(); return null; } catch (e) { return (e as { status: number }).status; } };

  test('only the exact password passes', () => {
    const g = createReviewGuard(PASSWORD);
    expect(refusal(() => g.check(request('POST', PASSWORD)))).toBeNull();
    for (const wrong of [PASSWORD.slice(0, -1), `${PASSWORD} `, PASSWORD.toUpperCase(), 'x'])
      expect(refusal(() => g.check(request('POST', wrong, `198.51.100.${wrong.length}`)))).toBe(401);
    expect(refusal(() => g.check(request('POST', undefined)))).toBe(401);
    expect(refusal(() => g.check(request('POST', '')))).toBe(401);
  });

  test('wrong tries are counted per address and forgotten after the window; a missing password is not a try', () => {
    let t = 1_000_000;
    const g = createReviewGuard(PASSWORD, () => t);
    for (let i = 0; i < MAX_WRONG_TRIES * 3; i++) expect(refusal(() => g.check(request('POST', undefined)))).toBe(401); // no password: never locks
    expect(refusal(() => g.check(request('POST', PASSWORD)))).toBeNull();
    for (let i = 0; i < MAX_WRONG_TRIES; i++) expect(refusal(() => g.check(request('POST', 'wrong')))).toBe(401);
    expect(refusal(() => g.check(request('POST', PASSWORD)))).toBe(429);
    expect(refusal(() => g.check(request('POST', PASSWORD, '203.0.113.8')))).toBeNull(); // another address is not affected
    t += TRY_WINDOW_MS + 1;
    expect(refusal(() => g.check(request('POST', PASSWORD)))).toBeNull();
  });

  test('with no password configured nothing passes', () => {
    const g = createReviewGuard(undefined);
    expect(g.configured).toBe(false);
    expect(refusal(() => g.check(request('POST', '')))).toBe(403);
    expect(refusal(() => g.check(request('POST', 'undefined')))).toBe(403);
  });
});
