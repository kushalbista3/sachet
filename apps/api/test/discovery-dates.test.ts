/**
 * Resumable per-(date, body) discovery step and the format-2 → format-3 migration: stored pairs are
 * reused (also when the body set changes), failures become gaps (never an abort), histogram files
 * are traced by SHA-256 and reused, Earth Engine is asked again when a file is missing or altered.
 * SYNTHETIC histograms, counts and geometries only; Earth Engine is faked.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import mongoose from 'mongoose';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { fromEeFixedHistogram, otsu } from '../src/ee/s2/otsu.js';
import { DiscoveryBodyModel } from '../src/models/discoveryBody.model.js';
import { DiscoveryBodySetModel } from '../src/models/discoveryBodySet.model.js';
import { DiscoveryDateModel } from '../src/models/discoveryDate.model.js';
import { bodyKeyOf, dateKeys, runDates, type DateFetchers, type KeyContext, type RunDatesOptions } from '../src/services/discoveryDates.js';
import { compareBodySet, deleteMigrated, migrateBodySet } from '../src/services/discoveryMigration.js';
import { decodeHistograms, encodeHistograms, readHistograms, writeHistograms, type DateHistograms } from '../src/storage/histogramFiles.js';
import { clearDb, square, startDb, stopDb } from './helpers/db.js';

const H = { min: -1, max: 1, bins: 400 };
const CRIT = { minSeparability: 0.8, minClassFraction: 0.02 };
const DATES = ['2024-07-01', '2024-07-06', '2024-07-11', '2024-07-16', '2024-07-21'];

/** Synthetic Earth Engine fixedHistogram rows: land around MNDWI −0.25, water around +0.55. */
function eeHist(land: number, water: number): [number, number][] {
  const rows: [number, number][] = [];
  for (let i = 0; i < H.bins; i++) {
    const x = H.min + (i + 0.5) * 0.005;
    const c = Math.round(land * Math.exp(-(((x + 0.25) / 0.06) ** 2)) + water * Math.exp(-(((x - 0.55) / 0.05) ** 2)));
    if (c > 0) rows.push([+(H.min + i * 0.005).toFixed(3), c]);
  }
  return rows;
}
// Four SYNTHETIC bodies near 0°N 0°E: K1 a clear lake zone, K2 a small one, K3 no clear pixels, K4 another lake.
const GEOM = { K1: square(0.01, 0.01, 0.001), K2: square(0.02, 0.02, 0.001), K3: square(0.03, 0.03, 0.001), K4: square(0.04, 0.04, 0.001) };
const KEY = Object.fromEntries(Object.entries(GEOM).map(([n, g]) => [n, bodyKeyOf(g, g).bodyKey])) as Record<keyof typeof GEOM, string>;
const HIST: Record<string, [number, number][]> = { [KEY.K1]: eeHist(40, 25), [KEY.K2]: eeHist(12, 4), [KEY.K3]: [], [KEY.K4]: eeHist(30, 30) };
const THREE = [KEY.K1, KEY.K2, KEY.K3];

const ctx: KeyContext = { tileId: 'T0.00E0.00N', discoveryVersion: 'discovery-scan@0.3.0', s2MethodVersion: '1.2.0', paramsHash: 'p-synthetic', otsuParams: CRIT };
const inputsOf = (date: string) => [{ sceneId: `SYNTH_${date}`, s2ProductId: `SYNTH_L2A_${date}_N0500`, csPlusGenerated: '2024-01-01T00:00:00Z', csPlusModelVersion: '1.01' }];
const dateInputs = DATES.map((date) => ({ date, sceneIds: [`SYNTH_${date}`], inputs: inputsOf(date) }));

/** Fake Earth Engine: records every (stage, date, body) asked for; `fail` = remaining failures per `${stage}|${date}`. */
function fakeEe(fail: Record<string, number> = {}, onHistograms?: (date: string) => void) {
  const calls = { histograms: [] as string[], counts: [] as string[] };
  const maybeFail = (stage: string, date: string) => {
    const k = `${stage}|${date}`;
    if ((fail[k] ?? 0) > 0) { fail[k]!--; throw new Error(`synthetic ${stage} failure`); }
  };
  const fetch: DateFetchers = {
    async histograms(ds) {
      for (const d of ds) { for (const b of d.bodyKeys) calls.histograms.push(`${d.date}|${b}`); onHistograms?.(d.date); maybeFail('histograms', d.date); }
      return ds.flatMap((d) => d.bodyKeys.map((bodyKey) => ({ date: d.date, bodyKey, hist: HIST[bodyKey] })));
    },
    async counts(ds) {
      for (const d of ds) { for (const b of d.bodies) calls.counts.push(`${d.date}|${b.bodyKey}`); maybeFail('counts', d.date); }
      return ds.flatMap((d) => d.bodies.map((b) => ({ date: d.date, bodyKey: b.bodyKey, water: b.threshold != null ? 500 : 0, clear: 2000, snow: 0, obscured: 0, total: 2000 })));
    },
  };
  const dates = (stage: 'histograms' | 'counts') => [...new Set(calls[stage].map((c) => c.split('|')[0]))];
  return { fetch, calls, dates };
}

let rs: MongoMemoryReplSet;
let root: string;
let logs: string[];
const opts = (fetch: DateFetchers, o: Partial<RunDatesOptions> = {}): RunDatesOptions => ({
  ctx, dates: dateInputs, bodyKeys: THREE, fetch, histogram: H, otsuCriteria: CRIT, histogramRoot: root,
  minFreeBytes: 0, concurrency: 1, pairsPerRequest: 3, retryWaitMs: 0, log: (s) => logs.push(s), progressEvery: 1, ...o,
});
const rowsOf = async () => (await DiscoveryDateModel.find({ recordFormat: 3 }).lean()).flatMap((d) => d.rows.map((r) => ({ date: d.date, ...r })));

beforeAll(async () => { rs = await startDb(); });
afterAll(async () => { await stopDb(rs); });
beforeEach(async () => {
  await clearDb();
  root = mkdtempSync(join(tmpdir(), 'sachet-hist-'));
  logs = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('histogram files', () => {
  const data = (): DateHistograms => ({
    tileId: ctx.tileId, date: DATES[0]!, histKey: 'a'.repeat(64), components: { synthetic: true }, histogram: H,
    bodies: THREE.map((bodyKey) => ({ bodyKey, counts: HIST[bodyKey]!.length ? fromEeFixedHistogram(HIST[bodyKey], H.min, H.max, H.bins).counts : [] })),
  });
  test('trimmed counts decode to the exact 400 bins, and Otsu is unchanged', () => {
    const d = data();
    const back = decodeHistograms(encodeHistograms(d));
    expect(back).toEqual(d);
    for (const [i, b] of d.bodies.entries()) {
      if (!b.counts.length) continue;
      const hist = (counts: number[]) => ({ min: H.min, binWidth: (H.max - H.min) / H.bins, counts });
      expect(otsu(hist(back.bodies[i]!.counts), CRIT)).toEqual(otsu(hist(b.counts), CRIT));
    }
  });
  test('a file is used only when its SHA-256 matches the record', () => {
    const { ref } = writeHistograms(root, data(), 0);
    expect(ref!.path).toMatch(new RegExp(`^${ctx.tileId}/${DATES[0]}_[0-9a-f]{16}\\.json\\.gz$`));
    expect(readHistograms(root, ref!).ok).toBe(true);
    const full = join(root, ref!.path);
    const bytes = readFileSync(full);
    bytes[bytes.length - 5] = bytes[bytes.length - 5]! ^ 0xff;
    writeFileSync(full, bytes);
    expect(readHistograms(root, ref!)).toEqual({ ok: false, reason: 'hash_mismatch' });
    unlinkSync(full);
    expect(readHistograms(root, ref!)).toEqual({ ok: false, reason: 'missing' });
  });
});

describe('keys', () => {
  const base = dateKeys(ctx, DATES[0]!, inputsOf(DATES[0]!));
  test('any input change is a miss for both keys', () => {
    for (const k of [
      dateKeys({ ...ctx, tileId: 'T1.00E0.00N' }, DATES[0]!, inputsOf(DATES[0]!)),
      dateKeys(ctx, DATES[1]!, inputsOf(DATES[0]!)),
      dateKeys(ctx, DATES[0]!, [{ ...inputsOf(DATES[0]!)[0]!, s2ProductId: 'SYNTH_L2A_REPROCESSED_N0511' }]),
      dateKeys(ctx, DATES[0]!, [{ ...inputsOf(DATES[0]!)[0]!, csPlusModelVersion: '1.02' }]),
      dateKeys({ ...ctx, s2MethodVersion: '1.3.0' }, DATES[0]!, inputsOf(DATES[0]!)),
      dateKeys({ ...ctx, paramsHash: 'other' }, DATES[0]!, inputsOf(DATES[0]!)),
    ]) {
      expect(k.histKey).not.toBe(base.histKey);
      expect(k.dateKey).not.toBe(base.dateKey);
    }
  });
  test('Otsu or discovery version changes the date key, not the histogram key', () => {
    for (const k of [dateKeys({ ...ctx, otsuParams: { ...CRIT, minSeparability: 0.7 } }, DATES[0]!, inputsOf(DATES[0]!)), dateKeys({ ...ctx, discoveryVersion: 'discovery-scan@0.4.0' }, DATES[0]!, inputsOf(DATES[0]!))]) {
      expect(k.histKey).toBe(base.histKey);
      expect(k.dateKey).not.toBe(base.dateKey);
    }
  });
  test('body keys: same geometry same key, any change another key', () => {
    expect(bodyKeyOf(square(0.01, 0.01, 0.001), square(0.01, 0.01, 0.001)).bodyKey).toBe(KEY.K1);
    expect(bodyKeyOf(square(0.01, 0.01, 0.001), square(0.01, 0.01, 0.0011)).bodyKey).not.toBe(KEY.K1);
    expect(KEY.K1).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('runner', () => {
  test('a date failing after retries is recorded as a gap with its error; the scan goes on', async () => {
    const ee = fakeEe({ [`histograms|${DATES[2]}`]: Infinity });
    const r = await runDates(opts(ee.fetch));
    expect(r.gaps).toEqual([{ date: DATES[2], stage: 'histograms', error: 'synthetic histograms failure', bodies: 3 }]);
    expect(r.failed.get(DATES[2]!)).toEqual(THREE);
    expect(ee.calls.histograms.filter((c) => c.startsWith(DATES[2]!))).toHaveLength(9); // 3 attempts × 3 bodies
    expect([...r.results.keys()].sort()).toEqual(DATES.filter((d) => d !== DATES[2]));
    const gapDoc = await DiscoveryDateModel.findOne({ date: DATES[2] }).lean();
    expect(gapDoc).toMatchObject({ rows: [], failures: [expect.objectContaining({ stage: 'histograms', error: 'synthetic histograms failure', attempts: 3, bodies: 3 })] });
    const expected = otsu(fromEeFixedHistogram(HIST[KEY.K1], H.min, H.max, H.bins), CRIT);
    expect(r.results.get(DATES[0]!)!.find((x) => x.bodyKey === KEY.K1)).toMatchObject({ threshold: expected.threshold, water: 500 });
    expect(r.results.get(DATES[0]!)!.find((x) => x.bodyKey === KEY.K3)).toMatchObject({ threshold: null, separability: 0, water: 0 });
  });

  test('a rerun reuses every stored pair, retries the gap, and keeps its failure for audit', async () => {
    const first = await runDates(opts(fakeEe({ [`histograms|${DATES[2]}`]: Infinity }).fetch));
    const before = await DiscoveryDateModel.find({ date: { $ne: DATES[2] } }).lean();
    const ee = fakeEe();
    const r = await runDates(opts(ee.fetch));
    expect(ee.dates('histograms')).toEqual([DATES[2]]);
    expect(ee.dates('counts')).toEqual([DATES[2]]);
    expect(r).toMatchObject({ pairsStoredEarlier: 12, pairsComputed: 3, gaps: [] });
    for (const d of DATES.filter((x) => x !== DATES[2])) expect(r.results.get(d)).toEqual(first.results.get(d));
    const after = await DiscoveryDateModel.find({}).lean();
    expect(after).toHaveLength(5);
    for (const b of before) expect(after.find((a) => a.date === b.date)).toEqual(b); // untouched
    expect(after.find((a) => a.date === DATES[2])).toMatchObject({ failures: [expect.objectContaining({ stage: 'histograms' })] });
    expect(after.find((a) => a.date === DATES[2])!.rows).toHaveLength(3);
    const ee3 = fakeEe();
    expect(await runDates(opts(ee3.fetch))).toMatchObject({ pairsStoredEarlier: 15, pairsComputed: 0 });
    expect(ee3.calls).toEqual({ histograms: [], counts: [] });
  });

  test('a changed body set reuses the shared bodies and computes only the new one', async () => {
    const first = await runDates(opts(fakeEe().fetch));
    const ee = fakeEe();
    const r = await runDates(opts(ee.fetch, { bodyKeys: [KEY.K1, KEY.K2, KEY.K4] }));
    expect(ee.calls.histograms).toEqual(DATES.map((d) => `${d}|${KEY.K4}`));
    expect(ee.calls.counts).toEqual(DATES.map((d) => `${d}|${KEY.K4}`));
    expect(r).toMatchObject({ pairsStoredEarlier: 10, pairsComputed: 5 });
    for (const d of DATES) {
      for (const k of [KEY.K1, KEY.K2]) expect(r.results.get(d)!.find((x) => x.bodyKey === k)).toEqual(first.results.get(d)!.find((x) => x.bodyKey === k));
    }
    const docs = await DiscoveryDateModel.find({}).lean();
    expect(docs).toHaveLength(5); // one record per date: the new body's rows were pushed onto it
    expect(docs.every((d) => d.rows.length === 4 && d.histogramFiles.length === 2)).toBe(true);
    expect(logs.some((l) => l.includes('10 stored earlier (reused), 5 to compute over 5 dates'))).toBe(true);
  });

  test('a counts-stage failure keeps its histogram file; the retry reads it instead of asking Earth Engine', async () => {
    await runDates(opts(fakeEe({ [`counts|${DATES[1]}`]: Infinity }).fetch));
    const gap = await DiscoveryDateModel.findOne({ date: DATES[1] }).lean();
    expect(gap).toMatchObject({ rows: [], failures: [expect.objectContaining({ stage: 'counts' })] });
    expect(gap!.histogramFiles).toHaveLength(1);
    const ee = fakeEe();
    const r = await runDates(opts(ee.fetch));
    expect(ee.calls.histograms).toEqual([]);
    expect(ee.dates('counts')).toEqual([DATES[1]]);
    expect(r).toMatchObject({ pairsComputed: 3, pairsHistogramsFromDisk: 3 });
  });

  test('a missing or altered histogram file means asking Earth Engine again', async () => {
    await runDates(opts(fakeEe({ [`counts|${DATES[1]}`]: Infinity, [`counts|${DATES[3]}`]: Infinity }).fetch));
    const [g1, g3] = await Promise.all([DATES[1], DATES[3]].map((date) => DiscoveryDateModel.findOne({ date }).lean()));
    unlinkSync(join(root, g1!.histogramFiles[0]!.path!));
    writeFileSync(join(root, g3!.histogramFiles[0]!.path!), Buffer.from('altered'));
    const ee = fakeEe();
    const r = await runDates(opts(ee.fetch));
    expect(ee.dates('histograms')).toEqual([DATES[1], DATES[3]]);
    expect(r).toMatchObject({ pairsComputed: 6, pairsHistogramsFromDisk: 0, gaps: [] });
    expect(logs.some((l) => l.includes(`for ${DATES[1]} is missing; asking Earth Engine again`))).toBe(true);
    expect(logs.some((l) => l.includes(`for ${DATES[3]} does not match its recorded SHA-256; asking Earth Engine again`))).toBe(true);
  });

  test('an Otsu change reuses the stored histograms and asks Earth Engine only for counts', async () => {
    await runDates(opts(fakeEe().fetch));
    const ee = fakeEe();
    const r = await runDates(opts(ee.fetch, { ctx: { ...ctx, otsuParams: { ...CRIT, minSeparability: 0.7 } }, otsuCriteria: { ...CRIT, minSeparability: 0.7 } }));
    expect(ee.calls.histograms).toEqual([]);
    expect(ee.dates('counts')).toEqual(DATES);
    expect(r).toMatchObject({ pairsStoredEarlier: 0, pairsComputed: 15, pairsHistogramsFromDisk: 15 });
    expect(await DiscoveryDateModel.countDocuments({})).toBe(10); // the earlier records stay
  });

  test('interrupted: dates in flight finish and are stored, no new dates start, the error says so', async () => {
    const stop = new AbortController();
    const ee = fakeEe({}, (date) => { if (date === DATES[1]) stop.abort(); });
    await expect(runDates(opts(ee.fetch, { signal: stop.signal }))).rejects.toThrow(/interrupted by operator after 2 of 5 dates to compute/);
    expect((await DiscoveryDateModel.find({}).lean()).map((d) => d.date).sort()).toEqual(DATES.slice(0, 2));
    const ee2 = fakeEe();
    expect(await runDates(opts(ee2.fetch))).toMatchObject({ pairsStoredEarlier: 6, pairsComputed: 9 });
    expect(ee2.dates('histograms')).toEqual(DATES.slice(2));
  });

  test('several dates per request: a failed request makes each of its dates a gap; the next run completes them', async () => {
    const ee = fakeEe({ [`counts|${DATES[2]}`]: Infinity }); // pairs per request 6 → requests [0,1] [2,3] [4]
    const r = await runDates(opts(ee.fetch, { pairsPerRequest: 6, concurrency: 2 }));
    expect(r.gaps.map((g) => g.date).sort()).toEqual([DATES[2], DATES[3]]);
    const ee2 = fakeEe();
    expect(await runDates(opts(ee2.fetch, { pairsPerRequest: 6 }))).toMatchObject({ pairsStoredEarlier: 9, pairsComputed: 6, pairsHistogramsFromDisk: 6 });
    expect(ee2.dates('counts')).toEqual([DATES[2], DATES[3]]);
  });

  test('maxDatesPerRequest 1: every Earth Engine request holds one date', async () => {
    const sizes: number[] = [];
    const ee = fakeEe();
    const fetch: DateFetchers = { histograms: async (ds) => { sizes.push(ds.length); return ee.fetch.histograms(ds); }, counts: async (ds) => { sizes.push(ds.length); return ee.fetch.counts(ds); } };
    await runDates(opts(fetch, { pairsPerRequest: 400, maxDatesPerRequest: 1 }));
    expect(sizes.length).toBe(10);
    expect(sizes.every((n) => n === 1)).toBe(true);
  });

  test('too little free disk: no histogram file, the record says why, the pairs are still stored', async () => {
    const r = await runDates(opts(fakeEe().fetch, { minFreeBytes: Number.MAX_SAFE_INTEGER }));
    expect(r.pairsComputed).toBe(15);
    const docs = await DiscoveryDateModel.find({}).lean();
    expect(docs.every((d) => d.rows.length === 3 && d.histogramFiles[0]!.path === null && d.histogramFiles[0]!.reason === 'low_disk')).toBe(true);
    expect(readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.json.gz'))).toEqual([]);
  });
});

describe('migration from record format 2', () => {
  // A format-2 record exactly as the previous code stored it: keyed by body set, rows by body ID, file bodies by body ID.
  const SET_IDS = { B1: 'K1', B2: 'K2', B3: 'K3' } as const;
  async function legacyScan(setHash: string, gapDate?: string) {
    await DiscoveryBodySetModel.create({ _id: setHash, tileId: ctx.tileId, configVersion: ctx.discoveryVersion, bodies: Object.entries(SET_IDS).map(([id, n]) => ({ id, footprint: GEOM[n], zone: GEOM[n] })), createdAt: new Date('2026-09-29T01:52:53Z') });
    for (const date of DATES) {
      const isGap = date === gapDate;
      const bodies = Object.entries(SET_IDS).map(([bodyId, n]) => {
        const counts = HIST[KEY[n]]!.length ? fromEeFixedHistogram(HIST[KEY[n]], H.min, H.max, H.bins).counts : [];
        const res = otsu({ min: H.min, binWidth: 0.005, counts: counts.length ? counts : new Array(400).fill(0) }, CRIT);
        const threshold = res.separable && res.threshold !== null ? res.threshold : null;
        return { bodyId, threshold, separability: +res.separability.toFixed(3), water: threshold != null ? 500 : 0, clear: 2000, snow: 0, obscured: 0, total: 2000, counts };
      });
      const trimmed = bodies.map((b) => { const a = b.counts.findIndex((c) => c !== 0); if (a < 0) return { bodyId: b.bodyId, firstBin: null, counts: [] }; let e = b.counts.length - 1; while (b.counts[e] === 0) e--; return { bodyId: b.bodyId, firstBin: a, counts: b.counts.slice(a, e + 1) }; });
      const gz = gzipSync(JSON.stringify({ tileId: ctx.tileId, date, histKey: 'old', components: {}, histogram: H, bodies: trimmed }), { level: 9 });
      const path = `${ctx.tileId}/${date}_old000000000.json.gz`;
      mkdirSync(join(root, ctx.tileId), { recursive: true });
      writeFileSync(join(root, path), gz);
      await mongoose.connection.db!.collection('discovery_dates').insertOne({
        tileId: ctx.tileId, date, cacheKey: `ck-${setHash}-${date}`, histKey: 'old', recordFormat: 2, discoveryVersion: ctx.discoveryVersion, s2MethodVersion: ctx.s2MethodVersion,
        paramsHash: ctx.paramsHash, otsuParams: CRIT, bodySetHash: setHash, inputs: inputsOf(date), status: isGap ? 'gap' : 'ok', reason: isGap ? 'earth_engine_failure' : null,
        bodies: isGap ? [] : bodies.map(({ counts: _c, ...b }) => b), histogramFile: { path, sha256: createHash('sha256').update(gz).digest('hex'), bytes: gz.length }, histogramFileReason: null,
        failures: isGap ? [{ at: new Date(), stage: 'counts', error: 'synthetic timeout', attempts: 3 }] : [], computedAt: isGap ? null : new Date(), seconds: 1, updatedAt: new Date(),
      });
    }
  }
  const current = { discoveryVersion: ctx.discoveryVersion, s2MethodVersion: ctx.s2MethodVersion, paramsHash: ctx.paramsHash, otsuParams: CRIT };
  const migrate = (o: { dryRun?: boolean; bodySet?: string } = {}) => migrateBodySet({ bodySet: o.bodySet ?? 'c5e3', current, histogram: H, histogramRoot: root, dryRun: o.dryRun });

  test('dry run checks and counts, and writes nothing', async () => {
    await legacyScan('c5e3aaaa', DATES[3]);
    const r = await migrate({ dryRun: true });
    expect(r).toMatchObject({ records: 5, toMigrate: 5, rows: 12, skipped: [], inserted: 0 });
    expect(await DiscoveryDateModel.countDocuments({ recordFormat: 3 })).toBe(0);
    expect(await mongoose.connection.db!.collection('discovery_dates').countDocuments({ recordFormat: 2 })).toBe(5);
    expect(readdirSync(join(root, ctx.tileId))).toHaveLength(5);
  });

  test('migrated records are reused by the runner without Earth Engine; the gap keeps its history and is retried from its file', async () => {
    await legacyScan('c5e3aaaa', DATES[3]);
    const r = await migrate();
    expect(r).toMatchObject({ inserted: 5, rows: 12, toDelete: { records: 5, files: 5 } });
    // the migration never deletes: the old records and files are still there (and inert)
    expect(await mongoose.connection.db!.collection('discovery_dates').countDocuments({ recordFormat: 2 })).toBe(5);
    expect(readdirSync(join(root, ctx.tileId)).filter((f) => f.includes('old'))).toHaveLength(5);
    expect(await DiscoveryBodyModel.countDocuments({})).toBe(3);
    const gapDoc = await DiscoveryDateModel.findOne({ date: DATES[3], recordFormat: 3 }).lean();
    expect(gapDoc).toMatchObject({ rows: [], failures: [expect.objectContaining({ stage: 'counts', error: 'synthetic timeout', bodies: 3 })], migratedFrom: expect.objectContaining({ recordFormat: 2, bodySetHash: 'c5e3aaaa' }) });
    const ee = fakeEe();
    const run = await runDates(opts(ee.fetch));
    expect(run).toMatchObject({ pairsStoredEarlier: 12, pairsComputed: 3, pairsHistogramsFromDisk: 3 });
    expect(ee.calls.histograms).toEqual([]); // every histogram, including the gap date's, came from a migrated file
    expect(ee.dates('counts')).toEqual([DATES[3]]);
    const rows = await rowsOf();
    expect(rows.filter((x) => x.bodyKey === KEY.K1 && x.date === DATES[0])).toHaveLength(1);
  });

  test('a record that cannot be migrated stops the migration before anything is written or deleted', async () => {
    await legacyScan('c5e3aaaa');
    const one = await mongoose.connection.db!.collection('discovery_dates').findOne({ date: DATES[0] });
    unlinkSync(join(root, (one!['histogramFile'] as { path: string }).path));
    await expect(migrate()).rejects.toThrow(/cannot be migrated.*histogram file missing.*nothing written, nothing deleted/);
    expect(await DiscoveryDateModel.countDocuments({ recordFormat: 3 })).toBe(0);
    expect(await mongoose.connection.db!.collection('discovery_dates').countDocuments({ recordFormat: 2 })).toBe(5);
  });

  test('the delete step removes the old records and files only when every one has a verified migrated counterpart', async () => {
    await legacyScan('c5e3aaaa', DATES[3]);
    await expect(deleteMigrated({ bodySet: 'c5e3', histogramRoot: root })).rejects.toThrow(/5 records not safely migrated.*no migrated record.*nothing deleted/);
    await migrate();
    expect(await deleteMigrated({ bodySet: 'c5e3', histogramRoot: root, dryRun: true })).toMatchObject({ records: 5, files: 5, deleted: false });
    expect(await mongoose.connection.db!.collection('discovery_dates').countDocuments({ recordFormat: 2 })).toBe(5);
    // an altered migrated record blocks the delete
    await DiscoveryDateModel.updateOne({ date: DATES[0], recordFormat: 3 }, { $set: { 'rows.0.water': 1 } });
    await expect(deleteMigrated({ bodySet: 'c5e3', histogramRoot: root })).rejects.toThrow(/migrated rows differ.*nothing deleted/);
    await DiscoveryDateModel.updateOne({ date: DATES[0], recordFormat: 3 }, { $set: { 'rows.0.water': 500 } });
    expect(await deleteMigrated({ bodySet: 'c5e3', histogramRoot: root })).toMatchObject({ deleted: true, deletedRecords: 5, deletedFiles: 5 });
    expect(await mongoose.connection.db!.collection('discovery_dates').countDocuments({ recordFormat: 2 })).toBe(0);
    expect(readdirSync(join(root, ctx.tileId)).filter((f) => f.includes('old'))).toEqual([]);
    expect(await runDates(opts(fakeEe().fetch))).toMatchObject({ pairsStoredEarlier: 12 }); // still reused after the delete
  });

  test('compare: another body set with the same geometry and inputs gives identical rows', async () => {
    await legacyScan('c5e3aaaa');
    await migrate();
    await legacyScan('fe48bbbb');
    const c = await compareBodySet({ bodySet: 'fe48', current });
    expect(c).toMatchObject({ records: 5, pairsCompared: 15, identical: 15, different: 0 });
  });
});
