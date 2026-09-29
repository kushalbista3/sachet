/**
 * Discovery lake-zone histograms on LOCAL DISK (not Atlas), so thresholds can be audited and the
 * separability floor recalibrated without asking Earth Engine again. One gzip JSON file per
 * computation (a tile, a date and the bodies computed together; a date can gain bodies later),
 * bodies listed by their geometry key. The Atlas record (discovery_dates.histogramFiles) keeps
 * each file's path, size, SHA-256 and body keys; a file whose hash does not match is never used.
 * Counts are stored trimmed to the first..last non-zero bin and decode to the exact dense bins.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statfsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { env } from '../config/env.js';

export interface HistogramSpec {
  min: number;
  max: number;
  bins: number;
}

/** Dense counts (length = bins), or [] when the zone had no clear pixels that date. */
export interface BodyHistogram {
  /** The body's geometry key (record format 3); record format 2 files hold the scan's body ID here. */
  bodyKey: string;
  counts: number[];
}

export interface DateHistograms {
  tileId: string;
  date: string;
  histKey: string;
  /** Everything the histogram key hashes (inputs, parameters), for traceability. */
  components: Record<string, unknown>;
  histogram: HistogramSpec;
  bodies: BodyHistogram[];
}

export interface HistogramFileRef {
  /** Relative to the histogram root. */
  path: string;
  sha256: string;
  bytes: number;
}

/** Below this much free space the file is not written (the scan goes on; the record says why). */
export const MIN_FREE_BYTES = 1024 ** 3;

export function histogramRoot(): string {
  return env.DISCOVERY_HISTOGRAM_DIR ?? fileURLToPath(new URL('../../../../runs/discovery/histograms', import.meta.url));
}

function trim(counts: number[]): { firstBin: number | null; counts: number[] } {
  const a = counts.findIndex((c) => c !== 0);
  if (a < 0) return { firstBin: null, counts: [] };
  let b = counts.length - 1;
  while (counts[b] === 0) b--;
  return { firstBin: a, counts: counts.slice(a, b + 1) };
}

export function encodeHistograms(h: DateHistograms): Buffer {
  const bodies = h.bodies.map((b) => ({ bodyKey: b.bodyKey, ...trim(b.counts) }));
  return gzipSync(JSON.stringify({ ...h, bodies }), { level: 9 });
}

export function decodeHistograms(buf: Buffer): DateHistograms {
  type Raw = { bodyKey?: string; bodyId?: string; firstBin: number | null; counts: number[] };
  const raw = JSON.parse(gunzipSync(buf).toString('utf8')) as Omit<DateHistograms, 'bodies'> & { bodies: Raw[] };
  const bins = raw.histogram.bins;
  return {
    ...raw,
    bodies: raw.bodies.map((b) => {
      const bodyKey = b.bodyKey ?? b.bodyId!; // format-2 files list the scan's body IDs
      if (b.firstBin === null) return { bodyKey, counts: [] };
      const dense = new Array<number>(bins).fill(0);
      b.counts.forEach((c, i) => { dense[b.firstBin! + i] = c; });
      return { bodyKey, counts: dense };
    }),
  };
}

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/**
 * Writes the file, named by its content hash (`<tile>/<date>_<sha16>.json.gz`: two computations
 * never overwrite each other), to a temporary name and then renamed, so an interrupted write
 * never leaves a half file. Returns null with a reason when the disk is too full.
 */
export function writeHistograms(root: string, h: DateHistograms, minFreeBytes = MIN_FREE_BYTES): { ref: HistogramFileRef | null; reason: string | null } {
  const buf = encodeHistograms(h);
  const hash = sha256(buf);
  const rel = `${h.tileId}/${h.date}_${hash.slice(0, 16)}.json.gz`;
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  const fs = statfsSync(dirname(full));
  if (fs.bavail * fs.bsize < minFreeBytes) return { ref: null, reason: 'low_disk' };
  const tmp = `${full}.tmp-${process.pid}`;
  writeFileSync(tmp, buf);
  renameSync(tmp, full);
  return { ref: { path: rel, sha256: hash, bytes: buf.length }, reason: null };
}

/** Reads a file and checks it against the hash on its Atlas record. */
export function readHistograms(root: string, ref: HistogramFileRef): { ok: true; data: DateHistograms } | { ok: false; reason: 'missing' | 'hash_mismatch' | 'unreadable' } {
  const full = join(root, ref.path);
  if (!existsSync(full)) return { ok: false, reason: 'missing' };
  try {
    const buf = readFileSync(full);
    if (sha256(buf) !== ref.sha256) return { ok: false, reason: 'hash_mismatch' };
    return { ok: true, data: decodeHistograms(buf) };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}
