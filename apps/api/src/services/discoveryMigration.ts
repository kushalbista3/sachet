/**
 * Converts the per-date records of one stored body set (record format 2: keyed by body set, rows by
 * scan-local body ID) into record format 3 (rows keyed by body geometry), so a later scan reuses
 * them whatever other bodies it follows. Each body's geometry key is derived from the stored body
 * set (discovery_body_sets). Histogram files are re-encoded with body keys and verified.
 * The migration never deletes: it writes and verifies the new records and files and reports what
 * the separate delete step (deleteMigrated, run only on the maintainer's go-ahead after a backup)
 * would remove. The old format-2 records are inert meanwhile (the runner reads format 3 only).
 * Also a read-only consistency check: rows of another stored body set against the migrated rows
 * for the same geometry and the same inputs.
 */
import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { canonical } from '../storage/measurementStorage.js';
import { readHistograms, writeHistograms, type HistogramFileRef, type HistogramSpec } from '../storage/histogramFiles.js';
import { DiscoveryBodyModel } from '../models/discoveryBody.model.js';
import { DiscoveryBodySetModel } from '../models/discoveryBodySet.model.js';
import { DiscoveryDateModel } from '../models/discoveryDate.model.js';
import { bodyKeyOf, DATE_RECORD_FORMAT, dateKeys, type BodyRow, type KeyContext, type SceneVersion } from './discoveryDates.js';

/** A format-2 record as stored (read through the raw collection: the model now describes format 3). */
interface LegacyRecord {
  _id: mongoose.Types.ObjectId;
  tileId: string;
  date: string;
  recordFormat: number;
  discoveryVersion: string;
  s2MethodVersion: string;
  paramsHash: string;
  otsuParams: unknown;
  bodySetHash: string;
  inputs: SceneVersion[];
  status: 'ok' | 'gap';
  bodies: (Omit<BodyRow, 'bodyKey'> & { bodyId: string })[];
  histogramFile: HistogramFileRef | null;
  histogramFileReason: string | null;
  failures: { at: Date; stage: 'histograms' | 'counts'; error: string; attempts: number }[];
  computedAt: Date | null;
}

export interface MigrateOptions {
  /** Full hash or a unique prefix of the body set to migrate. */
  bodySet: string;
  /** The current method: records made with anything else are not migrated (reported). */
  current: Omit<KeyContext, 'tileId'>;
  histogram: HistogramSpec;
  histogramRoot: string;
  dryRun?: boolean;
  log?: (s: string) => void;
}

const legacy = () => mongoose.connection.db!.collection<LegacyRecord>('discovery_dates');

async function findSet(prefix: string) {
  const sets = await DiscoveryBodySetModel.find({ _id: { $regex: `^${prefix.replace(/[^0-9a-f]/g, '')}` } }).lean();
  if (sets.length !== 1) throw new Error(`body set "${prefix}": ${sets.length} matches (need exactly 1)`);
  return sets[0]!;
}

export async function migrateBodySet(o: MigrateOptions) {
  const log = o.log ?? (() => {});
  const set = await findSet(o.bodySet);
  const keyOf = new Map(set.bodies.map((b) => [b.id, bodyKeyOf(b.footprint, b.zone)]));
  const distinct = new Set([...keyOf.values()].map((k) => k.bodyKey));
  if (distinct.size !== set.bodies.length) throw new Error(`body set ${set._id.slice(0, 12)}: ${set.bodies.length} bodies but ${distinct.size} distinct geometry keys; nothing migrated`);
  const records = await legacy().find({ recordFormat: 2, bodySetHash: set._id }).toArray();
  log(`body set ${set._id.slice(0, 12)} (${set.tileId}, ${set.bodies.length} bodies): ${records.length} format-2 records (${records.filter((r) => r.status === 'ok').length} ok, ${records.filter((r) => r.status === 'gap').length} gaps)`);

  // Pass 1 (no writes): every record must be convertible, every old file must verify.
  const skipped: { date: string; why: string }[] = [];
  type Plan = { rec: LegacyRecord; doc: Record<string, unknown>; fileBodies: { bodyKey: string; counts: number[] }[] | null; histKey: string; histComponents: Record<string, unknown> };
  const planned: Plan[] = [];
  let fileBytesOld = 0, fileBytesNew = 0, rows = 0;
  for (const rec of records) {
    const same = rec.discoveryVersion === o.current.discoveryVersion && rec.s2MethodVersion === o.current.s2MethodVersion && rec.paramsHash === o.current.paramsHash && canonical(rec.otsuParams) === canonical(o.current.otsuParams);
    if (!same) { skipped.push({ date: rec.date, why: 'made with other method parameters' }); continue; }
    const k = dateKeys({ tileId: rec.tileId, ...o.current }, rec.date, rec.inputs);
    const unknown = rec.bodies.find((b) => !keyOf.has(b.bodyId));
    if (unknown) { skipped.push({ date: rec.date, why: `body ${unknown.bodyId} not in the body set` }); continue; }
    const bodyRows: BodyRow[] = rec.bodies.map(({ bodyId, ...v }) => ({ bodyKey: keyOf.get(bodyId)!.bodyKey, threshold: v.threshold ?? null, separability: v.separability, water: v.water, clear: v.clear, snow: v.snow, obscured: v.obscured, total: v.total }));
    let fileBodies: Plan['fileBodies'] = null;
    if (rec.histogramFile) {
      const old = readHistograms(o.histogramRoot, rec.histogramFile);
      if (!old.ok) { skipped.push({ date: rec.date, why: `histogram file ${old.reason}` }); continue; }
      if (old.data.bodies.some((b) => !keyOf.has(b.bodyKey))) { skipped.push({ date: rec.date, why: 'histogram file lists a body not in the body set' }); continue; }
      fileBodies = old.data.bodies.map((b) => ({ bodyKey: keyOf.get(b.bodyKey)!.bodyKey, counts: b.counts }));
      fileBytesOld += rec.histogramFile.bytes;
    }
    rows += bodyRows.length;
    planned.push({
      rec, fileBodies, histKey: k.histKey, histComponents: k.histComponents,
      doc: {
        tileId: rec.tileId, date: rec.date, dateKey: k.dateKey, histKey: k.histKey, recordFormat: DATE_RECORD_FORMAT,
        ...o.current, inputs: rec.inputs, rows: bodyRows,
        histogramFiles: !rec.histogramFile && rec.status === 'ok' ? [{ path: null, sha256: null, bytes: null, reason: rec.histogramFileReason ?? 'no file', bodyKeys: bodyRows.map((r) => r.bodyKey), at: rec.computedAt ?? new Date() }] : [],
        // a gap keeps its history; its bodies are all of the set's
        failures: rec.failures.map((f) => ({ at: f.at, stage: f.stage, error: f.error, attempts: f.attempts, bodies: set.bodies.length })),
        migratedFrom: { recordFormat: 2, bodySetHash: set._id, recordId: String(rec._id), at: new Date() },
        createdAt: rec._id.getTimestamp(), updatedAt: new Date(),
      },
    });
  }
  const summary = { bodySet: set._id, tileId: set.tileId, bodies: set.bodies.length, records: records.length, toMigrate: planned.length, rows, skipped, fileBytesOld };
  if (o.dryRun) { log(`dry run: would migrate ${planned.length} records (${rows} rows), skip ${skipped.length}; nothing written`); return { ...summary, dryRun: true, fileBytesNew: 0, inserted: 0, deletedRecords: 0, deletedFiles: 0 }; }
  if (skipped.length) throw new Error(`${skipped.length} records cannot be migrated (${skipped.slice(0, 3).map((s) => `${s.date}: ${s.why}`).join('; ')}); nothing written, nothing deleted`);

  // Pass 2: re-encode each histogram file with body keys and verify it before any record is written.
  for (const p of planned) {
    if (!p.fileBodies) continue;
    const w = writeHistograms(o.histogramRoot, { tileId: p.rec.tileId, date: p.rec.date, histKey: p.histKey, components: p.histComponents, histogram: o.histogram, bodies: p.fileBodies }, 0);
    const back = readHistograms(o.histogramRoot, w.ref!);
    if (!back.ok || canonical(back.data.bodies) !== canonical(p.fileBodies)) throw new Error(`${p.rec.date}: re-encoded histogram file did not verify; no record written, nothing deleted`);
    fileBytesNew += w.ref!.bytes;
    p.doc['histogramFiles'] = [{ ...w.ref, reason: null, bodyKeys: p.fileBodies.map((b) => b.bodyKey), at: p.rec.computedAt ?? p.rec.failures.at(-1)?.at ?? new Date() }];
  }

  // bodies, then records (skip a date whose format-3 record already exists: a rerun of the migration)
  await DiscoveryBodyModel.bulkWrite(set.bodies.map((b) => ({ updateOne: { filter: { _id: keyOf.get(b.id)!.bodyKey }, update: { $setOnInsert: { tileId: set.tileId, fullHash: keyOf.get(b.id)!.fullHash, footprint: b.footprint, zone: b.zone, firstSeenAt: set.createdAt } }, upsert: true } })));
  const at = (p: Plan) => ({ tileId: p.doc['tileId'] as string, date: p.doc['date'] as string, dateKey: p.doc['dateKey'] as string, recordFormat: DATE_RECORD_FORMAT });
  let inserted = 0;
  for (const p of planned) {
    const exists = await DiscoveryDateModel.exists(at(p));
    if (exists) { log(`${p.doc['date']}: a format-3 record already exists; not inserted again`); continue; }
    await DiscoveryDateModel.create(p.doc);
    inserted++;
  }
  // verify every migrated record (rows equal, value by value); nothing is deleted here
  for (const p of planned) {
    const d = await DiscoveryDateModel.findOne(at(p), { rows: 1 }).lean();
    if (!d || !rowsMatch(p.doc['rows'] as BodyRow[], d.rows as BodyRow[])) throw new Error(`${p.doc['date']}: migrated record does not verify`);
  }
  const toDelete = { records: planned.length, files: planned.filter((p) => p.rec.histogramFile).length, fileBytes: fileBytesOld };
  log(`migrated ${inserted} records (${rows} rows), all verified. The old format-2 records and files are still there; the delete step (--delete-old) would remove ${toDelete.records} records and ${toDelete.files} files (${toDelete.fileBytes} bytes)`);
  return { ...summary, dryRun: false, fileBytesNew, inserted, toDelete };
}

const rowKey = (r: BodyRow) => canonical({ bodyKey: r.bodyKey, threshold: r.threshold ?? null, separability: r.separability, water: r.water, clear: r.clear, snow: r.snow, obscured: r.obscured, total: r.total });
/** Every expected row is present in the stored rows with exactly the same values. */
function rowsMatch(want: BodyRow[], stored: BodyRow[]): boolean {
  const have = new Set(stored.map(rowKey));
  return want.every((r) => have.has(rowKey(r)));
}

/**
 * The delete step, run separately after a migration (and after a backup): deletes one body set's
 * format-2 records and their old histogram files, but only if EVERY such record has a migrated
 * format-3 counterpart (migratedFrom.recordId) whose rows match value by value and whose new
 * histogram file verifies. Otherwise nothing is deleted. `dryRun` only reports the counts.
 */
export async function deleteMigrated(o: { bodySet: string; histogramRoot: string; dryRun?: boolean; log?: (s: string) => void }) {
  const log = o.log ?? (() => {});
  const set = await findSet(o.bodySet);
  const keyOf = new Map(set.bodies.map((b) => [b.id, bodyKeyOf(b.footprint, b.zone).bodyKey]));
  const records = await legacy().find({ recordFormat: 2, bodySetHash: set._id }).toArray();
  const problems: string[] = [];
  let fileBytes = 0, files = 0;
  for (const rec of records) {
    const doc = await DiscoveryDateModel.findOne({ recordFormat: DATE_RECORD_FORMAT, 'migratedFrom.recordId': String(rec._id) }, { rows: 1, histogramFiles: 1, failures: 1 }).lean();
    if (!doc) { problems.push(`${rec.date}: no migrated record`); continue; }
    const want = rec.bodies.map(({ bodyId, ...v }) => ({ bodyKey: keyOf.get(bodyId)!, ...v }) as BodyRow);
    if (!rowsMatch(want, doc.rows as BodyRow[])) problems.push(`${rec.date}: migrated rows differ`);
    if (doc.failures.length < rec.failures.length) problems.push(`${rec.date}: failure history not carried over`);
    if (rec.histogramFile) {
      const f = doc.histogramFiles.find((x) => x.path && x.sha256);
      if (!f || !readHistograms(o.histogramRoot, { path: f.path!, sha256: f.sha256!, bytes: f.bytes! }).ok) problems.push(`${rec.date}: migrated histogram file does not verify`);
      files++;
      fileBytes += rec.histogramFile.bytes;
    }
  }
  const counts = { bodySet: set._id, records: records.length, files, fileBytes };
  if (problems.length) throw new Error(`${problems.length} records not safely migrated (${problems.slice(0, 3).join('; ')}); nothing deleted`);
  if (o.dryRun) { log(`delete step (dry run): would delete ${records.length} format-2 records and ${files} old files (${fileBytes} bytes); all have verified format-3 counterparts`); return { ...counts, deleted: false }; }
  const del = await legacy().deleteMany({ _id: { $in: records.map((r) => r._id) } });
  let deletedFiles = 0;
  for (const rec of records) {
    const p = rec.histogramFile?.path;
    if (p && existsSync(join(o.histogramRoot, p))) { unlinkSync(join(o.histogramRoot, p)); deletedFiles++; }
  }
  log(`deleted ${del.deletedCount} format-2 records and ${deletedFiles} old files`);
  return { ...counts, deleted: true, deletedRecords: del.deletedCount, deletedFiles };
}

/**
 * Read-only: for another stored body set's format-2 records, compare each row with the format-3
 * row for the same body geometry, date and inputs. Same geometry + same inputs should give the
 * same threshold and counts; the result is a reproducibility figure, reported as measured.
 */
export async function compareBodySet(o: { bodySet: string; current: Omit<KeyContext, 'tileId'> }) {
  const set = await findSet(o.bodySet);
  const keyOf = new Map(set.bodies.map((b) => [b.id, bodyKeyOf(b.footprint, b.zone).bodyKey]));
  const records = await legacy().find({ recordFormat: 2, bodySetHash: set._id, status: 'ok' }).toArray();
  let compared = 0, identical = 0, datesWithDifferentInputs = 0, notInFormat3 = 0;
  const differing: { date: string; bodyKey: string; old: unknown; now: unknown }[] = [];
  for (const rec of records) {
    const k = dateKeys({ tileId: rec.tileId, ...o.current }, rec.date, rec.inputs);
    const doc = await DiscoveryDateModel.findOne({ tileId: rec.tileId, date: rec.date, dateKey: k.dateKey, recordFormat: DATE_RECORD_FORMAT }, { rows: 1 }).lean();
    if (!doc) { const any = await DiscoveryDateModel.exists({ tileId: rec.tileId, date: rec.date, recordFormat: DATE_RECORD_FORMAT }); if (any) datesWithDifferentInputs++; else notInFormat3++; continue; }
    const now = new Map(doc.rows.map((r) => [r.bodyKey, r]));
    for (const b of rec.bodies) {
      const key = keyOf.get(b.bodyId)!;
      const r = now.get(key);
      if (!r) continue;
      compared++;
      const a = { threshold: b.threshold ?? null, separability: b.separability, water: b.water, clear: b.clear, snow: b.snow, obscured: b.obscured, total: b.total };
      const c = { threshold: r.threshold ?? null, separability: r.separability, water: r.water, clear: r.clear, snow: r.snow, obscured: r.obscured, total: r.total };
      if (canonical(a) === canonical(c)) identical++;
      else if (differing.length < 20) differing.push({ date: rec.date, bodyKey: key, old: a, now: c });
    }
  }
  return { bodySet: set._id, records: records.length, pairsCompared: compared, identical, different: compared - identical, datesWithDifferentInputs, datesNotInFormat3: notInFormat3, differing };
}
