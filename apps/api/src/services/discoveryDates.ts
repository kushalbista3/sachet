/**
 * The per-date step of a discovery scan, resumable per (date, body): for each date and each
 * followed body, the body's lake-zone MNDWI histogram -> Otsu threshold (in Node) -> pixel counts
 * at that threshold. Rows are stored in MongoDB (discovery_dates) keyed by the body's GEOMETRY
 * (bodyKey), so a rerun reuses every (date, body) pair already stored, even when locating returns
 * a different body set, and computes only the missing pairs. The full histograms go to compressed
 * local files (src/storage/histogramFiles.ts). A computation that still fails after retries is
 * recorded as a failure (a gap for those pairs) and the scan goes on. No ee.* here: the Earth
 * Engine requests are passed in (DateFetchers).
 */
import { contentHash } from '../storage/measurementStorage.js';
import { fromEeFixedHistogram, otsu, type OtsuCriteria } from '../ee/s2/otsu.js';
import { DiscoveryDateModel } from '../models/discoveryDate.model.js';
import { readHistograms, writeHistograms, type HistogramFileRef, type HistogramSpec, MIN_FREE_BYTES } from '../storage/histogramFiles.js';

/**
 * Bump when the record or key layout changes (old records then no longer match).
 * 1: inputs keyed by system:version (a catalog-wide restamp); 2: keyed by body set;
 * 3: rows keyed by body geometry.
 */
export const DATE_RECORD_FORMAT = 3;

/** An Earth Engine request, retried up to twice after `waitMs`: requests time out or are cut off when Earth Engine is busy. */
export async function withRetry<T>(label: string, f: () => Promise<T>, log: (s: string) => void, waitMs = 30_000): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await f(); } catch (e) {
      if (attempt > 2) throw e;
      log(`${label} failed (${(e as Error).message}); retry ${attempt} of 2 in ${Math.round(waitMs / 1000)} s`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}
export const RETRY_ATTEMPTS = 3;

/** Run async jobs with at most `n` in flight; results in input order. `stop()` = take no new jobs. */
export async function pool<T, R>(items: T[], n: number, f: (x: T, i: number) => Promise<R>, stop: () => boolean = () => false): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length && !stop()) { const i = next++; out[i] = await f(items[i]!, i); }
  }));
  return out;
}

/** A body's key: the first 16 hex characters (64 bits) of the SHA-256 of its canonical { footprint, zone }. */
export function bodyKeyOf(footprint: unknown, zone: unknown): { bodyKey: string; fullHash: string } {
  const fullHash = contentHash({ footprint, zone });
  return { bodyKey: fullHash.slice(0, 16), fullHash };
}

export interface SceneVersion {
  sceneId: string;
  /** Level-2A PRODUCT_ID (processing baseline + ESA generation time); null if missing. */
  s2ProductId: string | null;
  /** Cloud Score+ image DATE_PRODUCT_GENERATED and MODEL_VERSION; null when the granule has no Cloud Score+ image. */
  csPlusGenerated: string | null;
  csPlusModelVersion: string | null;
}

export interface KeyContext {
  tileId: string;
  discoveryVersion: string;
  s2MethodVersion: string;
  /** Hash of the masking / resolution / histogram parameters (everything but Otsu). */
  paramsHash: string;
  otsuParams: OtsuCriteria;
}

/**
 * histKey: what a histogram depends on besides the body (tile, date, each granule's product,
 * method parameters). dateKey: histKey + what thresholds and counts also depend on (Otsu,
 * discovery version). Neither depends on which other bodies a scan follows.
 */
export function dateKeys(ctx: KeyContext, date: string, inputs: SceneVersion[]) {
  const histComponents = {
    recordFormat: DATE_RECORD_FORMAT, tileId: ctx.tileId, date,
    inputs: [...inputs].sort((a, b) => a.sceneId.localeCompare(b.sceneId)).map((i) => ({ sceneId: i.sceneId, s2ProductId: i.s2ProductId, csPlusGenerated: i.csPlusGenerated, csPlusModelVersion: i.csPlusModelVersion })),
    s2MethodVersion: ctx.s2MethodVersion, paramsHash: ctx.paramsHash,
  };
  const histKey = contentHash(histComponents);
  const dateKey = contentHash({ histKey, discoveryVersion: ctx.discoveryVersion, otsuParams: ctx.otsuParams });
  return { histKey, dateKey, histComponents };
}

export interface DateInput {
  date: string;
  sceneIds: string[];
  inputs: SceneVersion[];
}

export interface BodyRow {
  bodyKey: string;
  threshold: number | null;
  separability: number;
  water: number;
  clear: number;
  snow: number;
  obscured: number;
  total: number;
}

export interface DateFetchers {
  /** Per date, for the listed bodies: the Earth Engine fixedHistogram rows ([[binMin, count], ...]; [] = no clear pixels). */
  histograms(dates: { date: string; sceneIds: string[]; bodyKeys: string[] }[]): Promise<{ date: string; bodyKey: string; hist: unknown }[]>;
  /** Per date, for the listed bodies: pixel counts in the footprint at that body's threshold (null = water not counted). */
  counts(dates: { date: string; sceneIds: string[]; bodies: { bodyKey: string; threshold: number | null }[] }[]): Promise<{ date: string; bodyKey: string; water: number; clear: number; snow: number; obscured: number; total: number }[]>;
}

export interface RunDatesOptions {
  ctx: KeyContext;
  dates: DateInput[];
  /** The followed bodies' geometry keys. */
  bodyKeys: string[];
  fetch: DateFetchers;
  histogram: HistogramSpec;
  otsuCriteria: OtsuCriteria;
  histogramRoot: string;
  minFreeBytes?: number;
  concurrency?: number;
  /** At most this many (date, body) pairs per Earth Engine request (default 400). */
  pairsPerRequest?: number;
  /** At most this many dates per Earth Engine request (default 10). */
  maxDatesPerRequest?: number;
  retryWaitMs?: number;
  signal?: AbortSignal;
  log?: (s: string) => void;
  /** Log progress every this many dates. */
  progressEvery?: number;
}

export interface RunDatesResult {
  /** Every (date, body) with a result (stored earlier or computed now): date -> rows. */
  results: Map<string, BodyRow[]>;
  /** Pairs with no result after this run (Earth Engine failed after retries): date -> body keys. */
  failed: Map<string, string[]>;
  pairsStoredEarlier: number;
  pairsComputed: number;
  pairsHistogramsFromDisk: number;
  datesComputed: number;
  gaps: { date: string; stage: 'histograms' | 'counts'; error: string; bodies: number }[];
}

type Stage = 'histograms' | 'counts';
type FileEntry = { path: string | null; sha256: string | null; bytes: number | null; reason: string | null; bodyKeys: string[]; at: Date };

export async function runDates(o: RunDatesOptions): Promise<RunDatesResult> {
  const log = o.log ?? (() => {});
  const t0 = Date.now();
  const mins = () => ((Date.now() - t0) / 60000).toFixed(1);
  const h = o.histogram;
  const keyed = o.dates.map((d) => ({ ...d, ...dateKeys(o.ctx, d.date, d.inputs) }));
  type K = (typeof keyed)[number];

  // Stored rows for these exact inputs (any earlier body set), first row per body wins.
  const docs = await DiscoveryDateModel.find({ tileId: o.ctx.tileId, recordFormat: DATE_RECORD_FORMAT, dateKey: { $in: keyed.map((k) => k.dateKey) } }, { date: 1, dateKey: 1, rows: 1, failures: 1 }).lean();
  const storedRows = new Map<string, Map<string, BodyRow>>(); // dateKey -> bodyKey -> row
  const earlierFailures = new Set<string>();
  for (const d of docs) {
    const m = storedRows.get(d.dateKey) ?? new Map<string, BodyRow>();
    for (const r of d.rows as BodyRow[]) if (!m.has(r.bodyKey)) m.set(r.bodyKey, { bodyKey: r.bodyKey, threshold: r.threshold ?? null, separability: r.separability, water: r.water, clear: r.clear, snow: r.snow, obscured: r.obscured, total: r.total });
    storedRows.set(d.dateKey, m);
    if (d.failures.length) earlierFailures.add(d.date);
  }
  // Histogram files already written for these inputs (any Otsu / discovery version): histKey -> bodyKey -> file.
  const fileDocs = await DiscoveryDateModel.find({ tileId: o.ctx.tileId, recordFormat: DATE_RECORD_FORMAT, histKey: { $in: [...new Set(keyed.map((k) => k.histKey))] } }, { histKey: 1, histogramFiles: 1 }).lean();
  const files = new Map<string, Map<string, HistogramFileRef>>();
  for (const d of fileDocs) {
    const m = files.get(d.histKey) ?? new Map<string, HistogramFileRef>();
    for (const f of d.histogramFiles) if (f.path && f.sha256 && f.bytes != null) for (const b of f.bodyKeys) if (!m.has(b)) m.set(b, { path: f.path, sha256: f.sha256, bytes: f.bytes });
    files.set(d.histKey, m);
  }

  const results = new Map<string, BodyRow[]>();
  const failed = new Map<string, string[]>();
  let pairsStoredEarlier = 0;
  const todo: { k: K; missing: string[] }[] = [];
  for (const k of keyed) {
    const m = storedRows.get(k.dateKey);
    const have = o.bodyKeys.filter((b) => m?.has(b));
    const missing = o.bodyKeys.filter((b) => !m?.has(b));
    if (have.length) results.set(k.date, have.map((b) => m!.get(b)!));
    pairsStoredEarlier += have.length;
    if (missing.length) todo.push({ k, missing });
  }
  const pairsToCompute = todo.reduce((a, t) => a + t.missing.length, 0);
  log(`per-date step: ${keyed.length} dates × ${o.bodyKeys.length} bodies = ${keyed.length * o.bodyKeys.length} pairs; ${pairsStoredEarlier} stored earlier (reused), ${pairsToCompute} to compute over ${todo.length} dates (${todo.filter((t) => earlierFailures.has(t.k.date)).length} of them with earlier failures)`);

  const header = (k: K) => ({
    tileId: o.ctx.tileId, date: k.date, dateKey: k.dateKey, histKey: k.histKey, recordFormat: DATE_RECORD_FORMAT,
    discoveryVersion: o.ctx.discoveryVersion, s2MethodVersion: o.ctx.s2MethodVersion, paramsHash: o.ctx.paramsHash,
    otsuParams: o.ctx.otsuParams, inputs: k.inputs, createdAt: new Date(),
  });
  const filter = (k: K) => ({ tileId: o.ctx.tileId, date: k.date, dateKey: k.dateKey, recordFormat: DATE_RECORD_FORMAT });
  /** A failed write never stops the scan: the pairs are used now and recomputed next time. */
  const store = async (date: string, f: () => Promise<unknown>) => {
    try { await f(); } catch (e) { log(`could not store ${date} (${(e as Error).message}); it will be recomputed next time`); }
  };

  const gaps: RunDatesResult['gaps'] = [];
  let pairsComputed = 0, pairsFromDisk = 0, datesComputed = 0, done = 0;
  const maxPairs = o.pairsPerRequest ?? 400;
  const batches: (typeof todo)[] = [];
  for (const t of todo) {
    const last = batches.at(-1);
    if (last && last.length < (o.maxDatesPerRequest ?? 10) && last.reduce((a, x) => a + x.missing.length, 0) + t.missing.length <= maxPairs) last.push(t);
    else batches.push([t]);
  }

  const gap = async (t: { k: K; missing: string[] }, stage: Stage, err: unknown, file: FileEntry | null) => {
    const error = (err as Error).message ?? String(err);
    gaps.push({ date: t.k.date, stage, error, bodies: t.missing.length });
    failed.set(t.k.date, t.missing);
    log(`gap: ${t.k.date} has no result for ${t.missing.length} bodies (${stage} failed ${RETRY_ATTEMPTS} times: ${error}); recorded, scan continues`);
    await store(t.k.date, () => DiscoveryDateModel.updateOne(filter(t.k), {
      $setOnInsert: header(t.k),
      $push: { failures: { at: new Date(), stage, error, attempts: RETRY_ATTEMPTS, bodies: t.missing.length }, ...(file ? { histogramFiles: file } : {}) },
      $set: { updatedAt: new Date() },
    }, { upsert: true }));
  };

  const every = o.progressEvery ?? 50;
  await pool(batches, o.concurrency ?? 4, async (batch) => {
    const label = `dates ${batch[0]!.k.date}..${batch.at(-1)!.k.date}`;
    const finish = () => {
      done += batch.length;
      if (done % every < batch.length || done === todo.length) {
        log(`per-date step: ${done}/${todo.length} dates to compute done (pairs computed ${pairsComputed}, histograms from disk ${pairsFromDisk}, gaps ${gaps.length}) [${mins()} min]`);
      }
    };
    // 1. histograms: from a verified local file when one holds the body, else from Earth Engine
    const hist = new Map<string, Map<string, number[]>>(); // date -> bodyKey -> dense counts
    const newFile = new Map<string, FileEntry>();
    for (const t of batch) {
      const m = new Map<string, number[]>();
      const byFile = new Map<string, { ref: HistogramFileRef; bodies: string[] }>();
      for (const b of t.missing) {
        const ref = files.get(t.k.histKey)?.get(b);
        if (ref) byFile.set(ref.path, { ref, bodies: [...(byFile.get(ref.path)?.bodies ?? []), b] });
      }
      for (const { ref, bodies } of byFile.values()) {
        const r = readHistograms(o.histogramRoot, ref);
        if (!r.ok) { log(`histogram file ${ref.path} for ${t.k.date} ${r.reason === 'missing' ? 'is missing' : r.reason === 'hash_mismatch' ? 'does not match its recorded SHA-256' : 'is unreadable'}; asking Earth Engine again`); continue; }
        const inFile = new Map(r.data.bodies.map((x) => [x.bodyKey, x.counts]));
        for (const b of bodies) if (inFile.has(b)) { m.set(b, inFile.get(b)!); pairsFromDisk++; }
      }
      hist.set(t.k.date, m);
    }
    const need = batch.map((t) => ({ t, bodyKeys: t.missing.filter((b) => !hist.get(t.k.date)!.has(b)) })).filter((x) => x.bodyKeys.length);
    let live = batch;
    if (need.length) {
      let rows: Awaited<ReturnType<DateFetchers['histograms']>> = [];
      try {
        rows = await withRetry(`histograms for ${label}`, () => o.fetch.histograms(need.map((x) => ({ date: x.t.k.date, sceneIds: x.t.k.sceneIds, bodyKeys: x.bodyKeys }))), log, o.retryWaitMs);
      } catch (e) {
        for (const x of need) await gap(x.t, 'histograms', e, null);
        live = batch.filter((t) => !need.some((x) => x.t === t));
      }
      if (live.length) {
        for (const r of rows) {
          const dense = fromEeFixedHistogram(r.hist, h.min, h.max, h.bins).counts;
          hist.get(r.date)?.set(r.bodyKey, dense.some((c) => c !== 0) ? dense : []);
        }
        for (const x of need) {
          if (!live.includes(x.t)) continue;
          const bodies = x.bodyKeys.map((b) => ({ bodyKey: b, counts: hist.get(x.t.k.date)!.get(b) ?? [] }));
          for (const b of bodies) if (!hist.get(x.t.k.date)!.has(b.bodyKey)) hist.get(x.t.k.date)!.set(b.bodyKey, []);
          let w: { ref: HistogramFileRef | null; reason: string | null };
          try {
            w = writeHistograms(o.histogramRoot, { tileId: o.ctx.tileId, date: x.t.k.date, histKey: x.t.k.histKey, components: x.t.k.histComponents, histogram: h, bodies }, o.minFreeBytes ?? MIN_FREE_BYTES);
          } catch (e) {
            w = { ref: null, reason: `write_failed: ${(e as Error).message}` };
          }
          if (!w.ref) log(`histogram file for ${x.t.k.date} not written (${w.reason})`);
          newFile.set(x.t.k.date, { path: w.ref?.path ?? null, sha256: w.ref?.sha256 ?? null, bytes: w.ref?.bytes ?? null, reason: w.reason, bodyKeys: x.bodyKeys, at: new Date() });
        }
      }
    }
    if (!live.length) return finish();

    // 2. Otsu in Node, as the measurement method does
    const thr = new Map<string, Map<string, { threshold: number | null; separability: number }>>();
    for (const t of live) {
      const m = new Map<string, { threshold: number | null; separability: number }>();
      for (const b of t.missing) {
        const counts = hist.get(t.k.date)!.get(b) ?? [];
        const res = otsu({ min: h.min, binWidth: (h.max - h.min) / h.bins, counts: counts.length ? counts : new Array<number>(h.bins).fill(0) }, o.otsuCriteria);
        m.set(b, { threshold: res.separable && res.threshold !== null ? res.threshold : null, separability: +res.separability.toFixed(3) });
      }
      thr.set(t.k.date, m);
    }

    // 3. counts at each body's threshold
    let counts: Awaited<ReturnType<DateFetchers['counts']>>;
    try {
      counts = await withRetry(`counts for ${label}`, () => o.fetch.counts(live.map((t) => ({ date: t.k.date, sceneIds: t.k.sceneIds, bodies: t.missing.map((b) => ({ bodyKey: b, threshold: thr.get(t.k.date)!.get(b)!.threshold })) }))), log, o.retryWaitMs);
    } catch (e) {
      for (const t of live) await gap(t, 'counts', e, newFile.get(t.k.date) ?? null);
      return finish();
    }
    for (const t of live) {
      const byBody = new Map(counts.filter((c) => c.date === t.k.date).map((c) => [c.bodyKey, c]));
      const rows: BodyRow[] = t.missing.map((b) => {
        const c = byBody.get(b), th = thr.get(t.k.date)!.get(b)!;
        return { bodyKey: b, threshold: th.threshold, separability: th.separability, water: c?.water ?? 0, clear: c?.clear ?? 0, snow: c?.snow ?? 0, obscured: c?.obscured ?? 0, total: c?.total ?? 0 };
      });
      const f = newFile.get(t.k.date);
      await store(t.k.date, () => DiscoveryDateModel.updateOne(filter(t.k), {
        $setOnInsert: header(t.k),
        $push: { rows: { $each: rows }, ...(f ? { histogramFiles: f } : {}) },
        $set: { updatedAt: new Date() },
      }, { upsert: true }));
      results.set(t.k.date, [...(results.get(t.k.date) ?? []), ...rows]);
      pairsComputed += rows.length;
      datesComputed++;
    }
    finish();
  }, () => o.signal?.aborted === true);

  if (o.signal?.aborted) throw new Error(`interrupted by operator after ${done} of ${todo.length} dates to compute (${pairsStoredEarlier} pairs stored earlier, ${pairsComputed} computed now, ${gaps.length} gaps)`);
  return { results, failed, pairsStoredEarlier, pairsComputed, pairsHistogramsFromDisk: pairsFromDisk, datesComputed, gaps };
}
