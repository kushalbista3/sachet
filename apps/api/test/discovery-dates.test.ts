/**
 * Resumable per-date discovery step: stored dates are skipped, failures become gaps (never an
 * abort), histogram files are traced by SHA-256 and reused, Earth Engine is asked again when a
 * file is missing or altered. SYNTHETIC histograms and counts only; Earth Engine is faked.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { fromEeFixedHistogram, otsu } from '../src/ee/s2/otsu.js';
import { DiscoveryDateModel } from '../src/models/discoveryDate.model.js';
import { dateKeys, runDates, type DateFetchers, type KeyContext, type RunDatesOptions } from '../src/services/discoveryDates.js';
import { decodeHistograms, encodeHistograms, readHistograms, writeHistograms, type DateHistograms } from '../src/storage/histogramFiles.js';
import { clearDb, startDb, stopDb } from './helpers/db.js';

const H = { min: -1, max: 1, bins: 400 };
const CRIT = { minSeparability: 0.8, minClassFraction: 0.02 };
const BODIES = ['B1', 'B2', 'B3'];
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
// B1 a clear lake zone, B2 a small lake zone, B3 no clear pixels that date.
const HIST: Record<string, [number, number][]> = { B1: eeHist(40, 25), B2: eeHist(12, 4), B3: [] };

const ctx: KeyContext = { tileId: 'T0.00E0.00N', discoveryVersion: 'discovery-scan@0.3.0', s2MethodVersion: '1.2.0', paramsHash: 'p-synthetic', otsuParams: CRIT, bodySetHash: 'bs-synthetic' };
const dateInputs = DATES.map((date) => ({ date, sceneIds: [`SYNTH_${date}`], inputs: [{ sceneId: `SYNTH_${date}`, s2ProductId: `SYNTH_L2A_${date}_N0500`, csPlusGenerated: '2024-01-01T00:00:00Z', csPlusModelVersion: '1.01' }] }));

/** Fake Earth Engine: records every call; `fail` = remaining failures per `${stage}|${date}`. */
function fakeEe(fail: Record<string, number> = {}, onHistograms?: (date: string) => void) {
  const calls = { histograms: [] as string[], counts: [] as string[] };
  const maybeFail = (stage: string, date: string) => {
    const k = `${stage}|${date}`;
    if ((fail[k] ?? 0) > 0) { fail[k]!--; throw new Error(`synthetic ${stage} failure`); }
  };
  const fetch: DateFetchers = {
    async histograms(ds) {
      for (const d of ds) { calls.histograms.push(d.date); onHistograms?.(d.date); maybeFail('histograms', d.date); }
      return ds.flatMap((d) => BODIES.map((bodyId) => ({ date: d.date, bodyId, hist: HIST[bodyId] })));
    },
    async counts(ds) {
      for (const d of ds) { calls.counts.push(d.date); maybeFail('counts', d.date); }
      return ds.flatMap((d) => BODIES.map((bodyId) => ({ date: d.date, bodyId, water: d.thresholds.get(bodyId) != null ? 500 : 0, clear: 2000, snow: 0, obscured: 0, total: 2000 })));
    },
  };
  return { fetch, calls };
}

let rs: MongoMemoryReplSet;
let root: string;
let logs: string[];
const opts = (fetch: DateFetchers, o: Partial<RunDatesOptions> = {}): RunDatesOptions => ({
  ctx, dates: dateInputs, bodyIds: BODIES, fetch, histogram: H, otsuCriteria: CRIT, histogramRoot: root,
  minFreeBytes: 0, concurrency: 1, datesPerRequest: 1, retryWaitMs: 0, log: (s) => logs.push(s), progressEvery: 1, ...o,
});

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
    bodies: BODIES.map((bodyId) => ({ bodyId, counts: HIST[bodyId]!.length ? fromEeFixedHistogram(HIST[bodyId], H.min, H.max, H.bins).counts : [] })),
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
    expect(ref).not.toBeNull();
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
  const base = dateKeys(ctx, DATES[0]!, dateInputs[0]!.inputs);
  test('any input change is a miss for both keys', () => {
    for (const k of [
      dateKeys({ ...ctx, tileId: 'T1.00E0.00N' }, DATES[0]!, dateInputs[0]!.inputs),
      dateKeys(ctx, DATES[1]!, dateInputs[0]!.inputs),
      dateKeys(ctx, DATES[0]!, [{ sceneId: `SYNTH_${DATES[0]}`, s2ProductId: `SYNTH_L2A_${DATES[0]}_N0511`, csPlusGenerated: '2024-01-01T00:00:00Z', csPlusModelVersion: '1.01' }]), // reprocessed by ESA
      dateKeys(ctx, DATES[0]!, [{ sceneId: `SYNTH_${DATES[0]}`, s2ProductId: `SYNTH_L2A_${DATES[0]}_N0500`, csPlusGenerated: '2024-01-01T00:00:00Z', csPlusModelVersion: '1.02' }]), // new Cloud Score+ model
      dateKeys({ ...ctx, bodySetHash: 'other' }, DATES[0]!, dateInputs[0]!.inputs),
      dateKeys({ ...ctx, s2MethodVersion: '1.3.0' }, DATES[0]!, dateInputs[0]!.inputs),
      dateKeys({ ...ctx, paramsHash: 'other' }, DATES[0]!, dateInputs[0]!.inputs),
    ]) {
      expect(k.histKey).not.toBe(base.histKey);
      expect(k.cacheKey).not.toBe(base.cacheKey);
    }
  });
  test('Otsu or discovery version changes the cache key, not the histogram key', () => {
    for (const k of [dateKeys({ ...ctx, otsuParams: { ...CRIT, minSeparability: 0.7 } }, DATES[0]!, dateInputs[0]!.inputs), dateKeys({ ...ctx, discoveryVersion: 'discovery-scan@0.4.0' }, DATES[0]!, dateInputs[0]!.inputs)]) {
      expect(k.histKey).toBe(base.histKey);
      expect(k.cacheKey).not.toBe(base.cacheKey);
    }
  });
  test('granule order does not matter', () => {
    const two = [{ sceneId: 'A', s2ProductId: 'PA', csPlusGenerated: null, csPlusModelVersion: null }, { sceneId: 'B', s2ProductId: 'PB', csPlusGenerated: 'G', csPlusModelVersion: '1.01' }];
    expect(dateKeys(ctx, DATES[0]!, two).cacheKey).toBe(dateKeys(ctx, DATES[0]!, [...two].reverse()).cacheKey);
  });
});

describe('runner', () => {
  test('a date failing after retries is stored as a gap with its error; the scan goes on', async () => {
    const ee = fakeEe({ [`histograms|${DATES[2]}`]: Infinity });
    const r = await runDates(opts(ee.fetch));
    expect(r.gaps).toEqual([{ date: DATES[2], stage: 'histograms', error: 'synthetic histograms failure' }]);
    expect(ee.calls.histograms.filter((d) => d === DATES[2])).toHaveLength(3);
    expect([...r.results.keys()].sort()).toEqual(DATES.filter((d) => d !== DATES[2]));
    const docs = await DiscoveryDateModel.find({}).lean();
    expect(docs.filter((d) => d.status === 'ok')).toHaveLength(4);
    const gap = docs.find((d) => d.status === 'gap')!;
    expect(gap).toMatchObject({ date: DATES[2], reason: 'earth_engine_failure', bodies: [] });
    expect(gap.failures).toEqual([expect.objectContaining({ stage: 'histograms', error: 'synthetic histograms failure', attempts: 3 })]);
    // thresholds are the Otsu of the synthetic histograms; an empty zone is not separable
    const expected = otsu(fromEeFixedHistogram(HIST['B1'], H.min, H.max, H.bins), CRIT);
    const b1 = r.results.get(DATES[0]!)!.find((x) => x.bodyId === 'B1')!;
    expect(b1).toMatchObject({ threshold: expected.threshold, water: 500 });
    expect(r.results.get(DATES[0]!)!.find((x) => x.bodyId === 'B3')).toMatchObject({ threshold: null, separability: 0, water: 0 });
  });

  test('a rerun skips stored dates, retries the gap, and keeps its failure for audit', async () => {
    const first = await runDates(opts(fakeEe({ [`histograms|${DATES[2]}`]: Infinity }).fetch));
    const before = await DiscoveryDateModel.find({ status: 'ok' }).lean();
    const ee = fakeEe();
    const r = await runDates(opts(ee.fetch));
    expect(ee.calls.histograms).toEqual([DATES[2]]);
    expect(ee.calls.counts).toEqual([DATES[2]]);
    expect(r).toMatchObject({ cached: 4, computed: 1, gaps: [] });
    for (const d of DATES.filter((x) => x !== DATES[2])) expect(r.results.get(d)).toEqual(first.results.get(d));
    const after = await DiscoveryDateModel.find({}).lean();
    expect(after).toHaveLength(5);
    for (const b of before) expect(after.find((a) => a.date === b.date)).toEqual(b); // untouched
    expect(after.find((a) => a.date === DATES[2])).toMatchObject({ status: 'ok', reason: null, failures: [expect.objectContaining({ stage: 'histograms' })] });
    // a third run asks Earth Engine for nothing
    const ee3 = fakeEe();
    expect(await runDates(opts(ee3.fetch))).toMatchObject({ cached: 5, computed: 0 });
    expect(ee3.calls).toEqual({ histograms: [], counts: [] });
  });

  test('a counts-stage gap keeps its histogram file; the retry reads it instead of asking Earth Engine', async () => {
    await runDates(opts(fakeEe({ [`counts|${DATES[1]}`]: Infinity }).fetch));
    const gap = await DiscoveryDateModel.findOne({ date: DATES[1] }).lean();
    expect(gap).toMatchObject({ status: 'gap', failures: [expect.objectContaining({ stage: 'counts' })] });
    expect(gap!.histogramFile).not.toBeNull();
    const ee = fakeEe();
    const r = await runDates(opts(ee.fetch));
    expect(ee.calls).toEqual({ histograms: [], counts: [DATES[1]] });
    expect(r).toMatchObject({ computed: 1, histogramsFromDisk: 1 });
    expect(await DiscoveryDateModel.findOne({ date: DATES[1] }).lean()).toMatchObject({ status: 'ok', histogramFile: gap!.histogramFile });
  });

  test('a missing or altered histogram file means asking Earth Engine again', async () => {
    await runDates(opts(fakeEe({ [`counts|${DATES[1]}`]: Infinity, [`counts|${DATES[3]}`]: Infinity }).fetch));
    const [g1, g3] = await Promise.all([DATES[1], DATES[3]].map((date) => DiscoveryDateModel.findOne({ date }).lean()));
    unlinkSync(join(root, g1!.histogramFile!.path));
    writeFileSync(join(root, g3!.histogramFile!.path), Buffer.from('altered'));
    const ee = fakeEe();
    const r = await runDates(opts(ee.fetch));
    expect(ee.calls.histograms).toEqual([DATES[1], DATES[3]]);
    expect(r).toMatchObject({ computed: 2, histogramsFromDisk: 0, gaps: [] });
    expect(logs.some((l) => l.includes(`histogram file for ${DATES[1]} is missing; asking Earth Engine again`))).toBe(true);
    expect(logs.some((l) => l.includes(`histogram file for ${DATES[3]} does not match its recorded SHA-256; asking Earth Engine again`))).toBe(true);
    const redone = await DiscoveryDateModel.findOne({ date: DATES[3] }).lean();
    expect(readHistograms(root, redone!.histogramFile!).ok).toBe(true);
  });

  test('an Otsu change reuses the stored histograms and asks Earth Engine only for counts', async () => {
    await runDates(opts(fakeEe().fetch));
    const ee = fakeEe();
    const r = await runDates(opts(ee.fetch, { ctx: { ...ctx, otsuParams: { ...CRIT, minSeparability: 0.7 } }, otsuCriteria: { ...CRIT, minSeparability: 0.7 } }));
    expect(ee.calls.histograms).toEqual([]);
    expect(ee.calls.counts).toEqual(DATES);
    expect(r).toMatchObject({ cached: 0, computed: 5, histogramsFromDisk: 5 });
    expect(await DiscoveryDateModel.countDocuments({})).toBe(10); // the earlier records stay
  });

  test('interrupted: dates in flight finish and are stored, no new dates start, the error says so', async () => {
    const stop = new AbortController();
    const ee = fakeEe({}, (date) => { if (date === DATES[1]) stop.abort(); });
    await expect(runDates(opts(ee.fetch, { signal: stop.signal }))).rejects.toThrow(/interrupted by operator after 2 of 5 dates/);
    expect((await DiscoveryDateModel.find({ status: 'ok' }).lean()).map((d) => d.date).sort()).toEqual(DATES.slice(0, 2));
    const ee2 = fakeEe();
    expect(await runDates(opts(ee2.fetch))).toMatchObject({ cached: 2, computed: 3 });
    expect(ee2.calls.histograms).toEqual(DATES.slice(2));
  });

  test('several dates per request: a failed request makes each of its dates a gap; the next rerun completes them', async () => {
    const ee = fakeEe({ [`counts|${DATES[2]}`]: Infinity }); // requests: [0,1] [2,3] [4]
    const r = await runDates(opts(ee.fetch, { datesPerRequest: 2, concurrency: 2 }));
    expect(r.gaps.map((g) => g.date).sort()).toEqual([DATES[2], DATES[3]]);
    expect([...r.results.keys()].sort()).toEqual([DATES[0], DATES[1], DATES[4]]);
    const ee2 = fakeEe();
    expect(await runDates(opts(ee2.fetch, { datesPerRequest: 2 }))).toMatchObject({ cached: 3, computed: 2, histogramsFromDisk: 2 });
    expect(ee2.calls).toEqual({ histograms: [], counts: [DATES[2], DATES[3]] });
  });

  test('too little free disk: no histogram file, the record says why, the date is still stored', async () => {
    const r = await runDates(opts(fakeEe().fetch, { minFreeBytes: Number.MAX_SAFE_INTEGER }));
    expect(r.computed).toBe(5);
    const docs = await DiscoveryDateModel.find({}).lean();
    expect(docs.every((d) => d.status === 'ok' && d.histogramFile === null && d.histogramFileReason === 'low_disk')).toBe(true);
    expect(readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.json.gz'))).toEqual([]);
  });
});
