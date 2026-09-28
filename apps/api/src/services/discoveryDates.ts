/**
 * The per-date step of a discovery scan, resumable: for each date, every followed body's lake-zone
 * MNDWI histogram -> Otsu threshold (in Node) -> pixel counts at that threshold. Each date is
 * stored in MongoDB (discovery_dates) as soon as it is done, and its full histograms go to a
 * compressed local file (src/storage/histogramFiles.ts). A rerun with the same inputs skips every
 * stored date. A date that still fails after retries is stored as a gap with its error and the
 * scan goes on. No ee.* here: the Earth Engine requests are passed in (DateFetchers).
 */
import { contentHash } from '../storage/measurementStorage.js';
import { fromEeFixedHistogram, otsu, type OtsuCriteria } from '../ee/s2/otsu.js';
import { DiscoveryDateModel } from '../models/discoveryDate.model.js';
import { readHistograms, writeHistograms, type HistogramFileRef, type HistogramSpec, MIN_FREE_BYTES } from '../storage/histogramFiles.js';

/** Bump when the record or key layout changes (old records then no longer match). */
export const DATE_RECORD_FORMAT = 2; // 2: inputs keyed by product identifiers (1 used system:version, a catalog-wide restamp)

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
  bodySetHash: string;
}

/**
 * histKey: what the histograms depend on (tile, date, each granule's versions, body set, method
 * parameters). cacheKey: histKey + what thresholds and counts also depend on (Otsu, discovery version).
 */
export function dateKeys(ctx: KeyContext, date: string, inputs: SceneVersion[]) {
  const histComponents = {
    recordFormat: DATE_RECORD_FORMAT, tileId: ctx.tileId, date,
    inputs: [...inputs].sort((a, b) => a.sceneId.localeCompare(b.sceneId)),
    bodySetHash: ctx.bodySetHash, s2MethodVersion: ctx.s2MethodVersion, paramsHash: ctx.paramsHash,
  };
  const histKey = contentHash(histComponents);
  const cacheKey = contentHash({ histKey, discoveryVersion: ctx.discoveryVersion, otsuParams: ctx.otsuParams });
  return { histKey, cacheKey, histComponents };
}

export interface DateInput {
  date: string;
  sceneIds: string[];
  inputs: SceneVersion[];
}

export interface BodyRow {
  bodyId: string;
  threshold: number | null;
  separability: number;
  water: number;
  clear: number;
  snow: number;
  obscured: number;
  total: number;
}

export interface DateFetchers {
  /** Per date and body, the Earth Engine fixedHistogram rows ([[binMin, count], ...]; [] = no clear pixels). */
  histograms(dates: { date: string; sceneIds: string[] }[]): Promise<{ date: string; bodyId: string; hist: unknown }[]>;
  /** Per date and body, pixel counts in the footprint at that body's threshold (null = water not counted). */
  counts(dates: { date: string; sceneIds: string[]; thresholds: Map<string, number | null> }[]): Promise<{ date: string; bodyId: string; water: number; clear: number; snow: number; obscured: number; total: number }[]>;
}

export interface RunDatesOptions {
  ctx: KeyContext;
  dates: DateInput[];
  bodyIds: string[];
  fetch: DateFetchers;
  histogram: HistogramSpec;
  otsuCriteria: OtsuCriteria;
  histogramRoot: string;
  minFreeBytes?: number;
  concurrency?: number;
  /** Dates per Earth Engine request (default: as many as keep ~400 body-dates per request, 1–10). */
  datesPerRequest?: number;
  retryWaitMs?: number;
  signal?: AbortSignal;
  log?: (s: string) => void;
  /** Log progress every this many dates. */
  progressEvery?: number;
}

export interface RunDatesResult {
  /** Every date with a result (stored earlier or computed now), per body. */
  results: Map<string, BodyRow[]>;
  cached: number;
  computed: number;
  histogramsFromDisk: number;
  gaps: { date: string; stage: 'histograms' | 'counts'; error: string }[];
}

type Stage = 'histograms' | 'counts';

export async function runDates(o: RunDatesOptions): Promise<RunDatesResult> {
  const log = o.log ?? (() => {});
  const t0 = Date.now();
  const mins = () => ((Date.now() - t0) / 60000).toFixed(1);
  const keyed = o.dates.map((d) => ({ ...d, ...dateKeys(o.ctx, d.date, d.inputs) }));
  const stored = await DiscoveryDateModel.find({ tileId: o.ctx.tileId, cacheKey: { $in: keyed.map((k) => k.cacheKey) } }, { cacheKey: 1, status: 1, bodies: 1 }).lean();
  const okKeys = new Map(stored.filter((s) => s.status === 'ok').map((s) => [s.cacheKey, s.bodies as BodyRow[]]));
  const earlierGaps = stored.filter((s) => s.status === 'gap').length;
  // Histogram files already written for these inputs (any Otsu / discovery version): reused, never recomputed.
  const files = await DiscoveryDateModel.find({ tileId: o.ctx.tileId, histKey: { $in: keyed.map((k) => k.histKey) }, histogramFile: { $ne: null } }, { histKey: 1, histogramFile: 1 }).lean();
  const fileByHist = new Map(files.map((f) => [f.histKey, f.histogramFile as HistogramFileRef]));

  const results = new Map<string, BodyRow[]>();
  for (const k of keyed) { const rows = okKeys.get(k.cacheKey); if (rows) results.set(k.date, rows); }
  const cached = results.size;
  const todo = keyed.filter((k) => !results.has(k.date));
  log(`per-date step: ${keyed.length} dates; ${cached} already stored (skipped), ${todo.length} to compute (${earlierGaps} of them earlier gaps)`);

  const header = (k: (typeof keyed)[number]) => ({
    tileId: o.ctx.tileId, date: k.date, cacheKey: k.cacheKey, histKey: k.histKey, recordFormat: DATE_RECORD_FORMAT,
    discoveryVersion: o.ctx.discoveryVersion, s2MethodVersion: o.ctx.s2MethodVersion, paramsHash: o.ctx.paramsHash,
    otsuParams: o.ctx.otsuParams, bodySetHash: o.ctx.bodySetHash, inputs: k.inputs,
  });
  const filter = (k: (typeof keyed)[number]) => ({ tileId: o.ctx.tileId, date: k.date, cacheKey: k.cacheKey });
  /** A failed write never stops the scan: the date is used now and recomputed next time. */
  const store = async (date: string, f: () => Promise<unknown>) => {
    try { await f(); } catch (e) { log(`could not store ${date} (${(e as Error).message}); it will be recomputed next time`); }
  };

  const gaps: RunDatesResult['gaps'] = [];
  let computed = 0, fromDisk = 0, done = 0;
  const perReq = o.datesPerRequest ?? Math.max(1, Math.min(10, Math.floor(400 / Math.max(1, o.bodyIds.length))));
  const batches: (typeof keyed)[] = [];
  for (let i = 0; i < todo.length; i += perReq) batches.push(todo.slice(i, i + perReq));
  const h = o.histogram;

  const gap = async (k: (typeof keyed)[number], stage: Stage, err: unknown, file: { ref: HistogramFileRef | null; reason: string | null }) => {
    const error = (err as Error).message ?? String(err);
    gaps.push({ date: k.date, stage, error });
    log(`gap: ${k.date} has no result (${stage} failed ${RETRY_ATTEMPTS} times: ${error}); recorded, scan continues`);
    await store(k.date, () => DiscoveryDateModel.updateOne(filter(k), {
      $set: { ...header(k), status: 'gap', reason: 'earth_engine_failure', bodies: [], histogramFile: file.ref, histogramFileReason: file.reason, updatedAt: new Date() },
      $push: { failures: { at: new Date(), stage, error, attempts: RETRY_ATTEMPTS } },
    }, { upsert: true }));
  };

  const every = o.progressEvery ?? 50;
  await pool(batches, o.concurrency ?? 4, async (batch) => {
    const t1 = Date.now();
    const label = `dates ${batch[0]!.date}..${batch.at(-1)!.date}`;
    const finish = () => {
      done += batch.length;
      if (done % every < batch.length || done === todo.length) {
        log(`per-date step: ${cached + done}/${keyed.length} dates (stored earlier ${cached}, computed ${computed}, histograms from disk ${fromDisk}, gaps ${gaps.length}) [${mins()} min]`);
      }
    };
    let live = batch; // dates of this batch still on their way to a result
    // 1. histograms: from a verified local file when one exists, else from Earth Engine
    const hist = new Map<string, Map<string, number[]>>(); // date -> bodyId -> dense counts
    const file = new Map<string, { ref: HistogramFileRef | null; reason: string | null }>();
    for (const k of batch) {
      const ref = fileByHist.get(k.histKey);
      if (!ref) continue;
      const r = readHistograms(o.histogramRoot, ref);
      if (r.ok) {
        hist.set(k.date, new Map(r.data.bodies.map((b) => [b.bodyId, b.counts])));
        file.set(k.date, { ref, reason: null });
        fromDisk++;
      } else log(`histogram file for ${k.date} ${r.reason === 'missing' ? 'is missing' : r.reason === 'hash_mismatch' ? 'does not match its recorded SHA-256' : 'is unreadable'}; asking Earth Engine again`);
    }
    const need = batch.filter((k) => !hist.has(k.date));
    if (need.length) {
      let rows: Awaited<ReturnType<DateFetchers['histograms']>>;
      try {
        rows = await withRetry(`histograms for ${label}`, () => o.fetch.histograms(need.map((k) => ({ date: k.date, sceneIds: k.sceneIds }))), log, o.retryWaitMs);
      } catch (e) {
        for (const k of need) await gap(k, 'histograms', e, { ref: null, reason: null });
        live = batch.filter((k) => hist.has(k.date));
        rows = [];
      }
      for (const r of rows) {
        const m = hist.get(r.date) ?? new Map<string, number[]>();
        const dense = fromEeFixedHistogram(r.hist, h.min, h.max, h.bins).counts;
        m.set(r.bodyId, dense.some((c) => c !== 0) ? dense : []);
        hist.set(r.date, m);
      }
      for (const k of need) {
        if (!hist.has(k.date)) continue;
        const bodies = o.bodyIds.map((id) => ({ bodyId: id, counts: hist.get(k.date)!.get(id) ?? [] }));
        try {
          file.set(k.date, writeHistograms(o.histogramRoot, { tileId: o.ctx.tileId, date: k.date, histKey: k.histKey, components: k.histComponents, histogram: h, bodies }, o.minFreeBytes ?? MIN_FREE_BYTES));
        } catch (e) {
          file.set(k.date, { ref: null, reason: `write_failed: ${(e as Error).message}` });
        }
        const f = file.get(k.date)!;
        if (!f.ref) log(`histogram file for ${k.date} not written (${f.reason})`);
      }
    }
    if (!live.length) return finish();

    // 2. Otsu in Node, as the measurement method does
    const thr = new Map<string, Map<string, { threshold: number | null; separability: number }>>();
    for (const k of live) {
      const m = new Map<string, { threshold: number | null; separability: number }>();
      for (const id of o.bodyIds) {
        const counts = hist.get(k.date)!.get(id) ?? [];
        const res = otsu({ min: h.min, binWidth: (h.max - h.min) / h.bins, counts: counts.length ? counts : new Array<number>(h.bins).fill(0) }, o.otsuCriteria);
        m.set(id, { threshold: res.separable && res.threshold !== null ? res.threshold : null, separability: +res.separability.toFixed(3) });
      }
      thr.set(k.date, m);
    }

    // 3. counts at each body's threshold
    let counts: Awaited<ReturnType<DateFetchers['counts']>>;
    try {
      counts = await withRetry(`counts for ${label}`, () => o.fetch.counts(live.map((k) => ({ date: k.date, sceneIds: k.sceneIds, thresholds: new Map([...thr.get(k.date)!].map(([id, t]) => [id, t.threshold])) }))), log, o.retryWaitMs);
    } catch (e) {
      for (const k of live) await gap(k, 'counts', e, file.get(k.date) ?? { ref: null, reason: null });
      return finish();
    }
    const seconds = Math.round((Date.now() - t1) / 1000);
    for (const k of live) {
      const byBody = new Map(counts.filter((c) => c.date === k.date).map((c) => [c.bodyId, c]));
      const rows: BodyRow[] = o.bodyIds.map((id) => {
        const c = byBody.get(id), t = thr.get(k.date)!.get(id)!;
        return { bodyId: id, threshold: t.threshold, separability: t.separability, water: c?.water ?? 0, clear: c?.clear ?? 0, snow: c?.snow ?? 0, obscured: c?.obscured ?? 0, total: c?.total ?? 0 };
      });
      const f = file.get(k.date) ?? { ref: null, reason: null };
      await store(k.date, () => DiscoveryDateModel.updateOne(filter(k), {
        $set: { ...header(k), status: 'ok', reason: null, bodies: rows, histogramFile: f.ref, histogramFileReason: f.reason, computedAt: new Date(), seconds, updatedAt: new Date() },
      }, { upsert: true }));
      results.set(k.date, rows);
      computed++;
    }
    finish();
  }, () => o.signal?.aborted === true);

  if (o.signal?.aborted) throw new Error(`interrupted by operator after ${cached + done} of ${keyed.length} dates (${cached} stored earlier, ${computed} computed now, ${gaps.length} gaps)`);
  return { results, cached, computed, histogramsFromDisk: fromDisk, gaps };
}
