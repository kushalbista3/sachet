/**
 * How measurements are stored: shared method configuration and per-lake analysis regions are
 * split out of method.params into their own collections (by content hash), and coordinates are
 * rounded to 6 decimal places (~0.1 m). resolveParams() rebuilds the full parameters.
 */
import { createHash } from 'node:crypto';
import { MeasurementModel } from '../models/measurement.model.js';
import { AnalysisRegionsModel, MethodConfigModel } from '../models/methodRefs.model.js';

export const COORD_DECIMALS = 6;
/** method.params keys that are identical for every record of a method version. */
export const CONFIG_KEYS = ['collection', 'cloudMask', 'dem', 'constants', 'thresholdsConfig', 'rules', 'primaryIndex', 'crossCheckIndex', 'maskedFractionsZone'] as const;
/** method.params keys that are identical for every record of a lake under a method version. */
export const REGION_KEYS = ['buffers', 'regions', 'referenceParts'] as const;

const round = (v: number) => Math.round(v * 10 ** COORD_DECIMALS) / 10 ** COORD_DECIMALS;

/** Rounds every coordinate of a GeoJSON geometry (any nesting) to 6 decimals. */
export function roundGeometry<T>(g: T): T {
  if (!g || typeof g !== 'object') return g;
  const walk = (c: unknown): unknown => (Array.isArray(c) ? c.map(walk) : typeof c === 'number' ? round(c) : c);
  const geom = g as unknown as { type?: string; coordinates?: unknown; geometries?: unknown[] };
  if (geom.type === 'GeometryCollection') return { ...geom, geometries: (geom.geometries ?? []).map((x) => roundGeometry(x)) } as T;
  if ('coordinates' in geom) return { ...geom, coordinates: walk(geom.coordinates) } as T;
  return g;
}

/** Canonical JSON (sorted keys) so identical content always hashes the same. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    return '{' + Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => JSON.stringify(k) + ':' + canonical((v as Record<string, unknown>)[k])).join(',') + '}';
  }
  return JSON.stringify(v instanceof Date ? v.toISOString() : v);
}
export const contentHash = (v: unknown) => createHash('sha256').update(canonical(v)).digest('hex');

function pick(o: Record<string, unknown>, keys: readonly string[]) {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (k in o) out[k] = o[k];
  return out;
}

/** Regions content with every geometry rounded. */
function roundRegions(content: Record<string, unknown>) {
  const regions = content['regions'] as Record<string, unknown> | undefined;
  if (!regions) return content;
  return { ...content, regions: Object.fromEntries(Object.entries(regions).map(([k, g]) => [k, roundGeometry(g)])) };
}

export interface SplitResult {
  params: Record<string, unknown>;
  config: { _id: string; content: Record<string, unknown> } | null;
  regions: { _id: string; content: Record<string, unknown> } | null;
}

/** Splits method.params into per-record params + shared config and regions (content-hashed). */
export function splitParams(params: Record<string, unknown>): SplitResult {
  const cfg = pick(params, CONFIG_KEYS);
  const reg = roundRegions(pick(params, REGION_KEYS));
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) if (!(CONFIG_KEYS as readonly string[]).includes(k) && !(REGION_KEYS as readonly string[]).includes(k)) rest[k] = v;
  const config = Object.keys(cfg).length ? { _id: contentHash(cfg), content: cfg } : null;
  const regions = Object.keys(reg).length ? { _id: contentHash(reg), content: reg } : null;
  if (config) rest['methodConfigRef'] = config._id;
  if (regions) rest['regionsRef'] = regions._id;
  return { params: rest, config, regions };
}

type RecordLike = { meta: { lakeId: string }; method: { name: string; version: string; params: Record<string, unknown> }; waterGeometry?: unknown; otherParts?: { waterGeometry?: unknown }[] } & Record<string, unknown>;

/** The stored (slim) form of a measurement record, plus the shared documents it references. */
export function toStored<T extends RecordLike>(record: T) {
  const split = splitParams(record.method.params ?? {});
  const stored = {
    ...record,
    waterGeometry: roundGeometry(record.waterGeometry ?? null),
    ...(record.otherParts ? { otherParts: record.otherParts.map((o) => ({ ...o, waterGeometry: roundGeometry(o.waterGeometry ?? null) })) } : {}),
    method: { ...record.method, params: split.params },
  };
  return { stored, config: split.config, regions: split.regions };
}

export async function ensureShared(lakeId: string, method: { name: string; version: string }, config: SplitResult['config'], regions: SplitResult['regions']) {
  const now = new Date();
  if (config) await MethodConfigModel.updateOne({ _id: config._id }, { $setOnInsert: { method: { name: method.name, version: method.version }, content: config.content, createdAt: now } }, { upsert: true });
  if (regions) await AnalysisRegionsModel.updateOne({ _id: regions._id }, { $setOnInsert: { lakeId, method: { name: method.name, version: method.version }, content: regions.content, createdAt: now } }, { upsert: true });
}

/** Saves a measurement the one way records are stored (slim params, rounded coordinates). */
export async function saveMeasurement<T extends RecordLike>(record: T) {
  const { stored, config, regions } = toStored(record);
  await ensureShared(record.meta.lakeId, record.method, config, regions);
  return MeasurementModel.create(stored);
}

/** Full method parameters for a stored record: shared config + regions + per-record params. */
// Shared docs are keyed by the hash of their content, so a cached copy can never be stale.
const sharedCache = new Map<string, Record<string, unknown>>();
async function sharedContent(model: typeof MethodConfigModel | typeof AnalysisRegionsModel, kind: string, id: string) {
  const key = `${kind}:${id}`;
  const hit = sharedCache.get(key);
  if (hit) return hit;
  const doc = await (model as typeof MethodConfigModel).findById(id).lean();
  if (!doc) throw new Error(`${kind} ${id} not found`);
  const content = doc.content as Record<string, unknown>;
  sharedCache.set(key, content);
  return content;
}

export async function resolveParams(params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { methodConfigRef, regionsRef, ...rest } = params as Record<string, unknown> & { methodConfigRef?: string; regionsRef?: string };
  const [cfg, reg] = await Promise.all([
    methodConfigRef ? sharedContent(MethodConfigModel, 'method config', methodConfigRef) : {},
    regionsRef ? sharedContent(AnalysisRegionsModel, 'analysis regions', regionsRef) : {},
  ]);
  return { ...cfg, ...reg, ...rest };
}

// ---- Migration of records stored before the split (full params, unrounded coordinates) ----

/** True when a record still carries shared keys inside method.params. */
export function needsMigration(params: Record<string, unknown> | undefined): boolean {
  if (!params) return false;
  return [...CONFIG_KEYS, ...REGION_KEYS].some((k) => k in params);
}

/** What resolveParams must return for a migrated record: the original params, regions rounded. */
export function expectedResolved(params: Record<string, unknown>): Record<string, unknown> {
  const reg = roundRegions(pick(params, REGION_KEYS));
  return { ...params, ...reg };
}

export interface MigrateLakeResult {
  lakeId: string;
  records: number;
  migrated: number;
  alreadySlim: number;
  configs: number;
  regionSets: number;
  bytesBefore: number;
  bytesAfter: number;
  dryRun: boolean;
}

/**
 * Migrates one lake's measurements to the slim form. Backs up first, verifies that every
 * migrated record resolves to its original method parameters (regions rounded), then replaces
 * the lake's records (a meta-only delete, which time-series collections allow) keeping _ids.
 * Restores from the backup if the re-insert fails.
 */
export async function migrateLake(lakeId: string, opts: { backupCollection: string; dryRun: boolean }): Promise<MigrateLakeResult> {
  const db = MeasurementModel.db.db!;
  const coll = db.collection('measurements');
  const backup = db.collection(opts.backupCollection);
  const docs = await coll.find({ 'meta.lakeId': lakeId }).toArray();
  const size = (d: unknown) => Buffer.byteLength(canonical(d));
  const bytesBefore = docs.reduce((a, d) => a + size(d), 0);
  const toMigrate = docs.filter((d) => needsMigration((d['method'] as { params?: Record<string, unknown> })?.params));
  const result: MigrateLakeResult = { lakeId, records: docs.length, migrated: 0, alreadySlim: docs.length - toMigrate.length, configs: 0, regionSets: 0, bytesBefore, bytesAfter: bytesBefore, dryRun: opts.dryRun };
  if (toMigrate.length === 0) return result;

  // Transform and verify everything in memory before any write.
  const configs = new Map<string, Record<string, unknown>>();
  const regionSets = new Map<string, Record<string, unknown>>();
  const slim = docs.map((d) => {
    const rec = d as unknown as RecordLike;
    if (!needsMigration(rec.method?.params)) return { stored: d, config: null, regions: null };
    const t = toStored(rec);
    if (t.config) configs.set(t.config._id, t.config.content);
    if (t.regions) regionSets.set(t.regions._id, t.regions.content);
    return t;
  });
  for (let i = 0; i < docs.length; i++) {
    const original = (docs[i]!['method'] as { params: Record<string, unknown> }).params;
    if (!needsMigration(original)) continue;
    const p = (slim[i]!.stored as RecordLike).method.params as Record<string, unknown> & { methodConfigRef?: string; regionsRef?: string };
    const { methodConfigRef, regionsRef, ...rest } = p;
    const resolved = { ...(methodConfigRef ? configs.get(methodConfigRef) : {}), ...(regionsRef ? regionSets.get(regionsRef) : {}), ...rest };
    if (canonical(resolved) !== canonical(expectedResolved(original))) throw new Error(`verification failed for ${String(docs[i]!['_id'])}: resolved parameters differ from the original`);
  }
  result.configs = configs.size;
  result.regionSets = regionSets.size;
  result.bytesAfter = slim.reduce((a, t) => a + size(t.stored), 0);
  if (opts.dryRun) return { ...result, migrated: toMigrate.length };

  // Backup (idempotent: _ids already backed up are skipped), then verify the copy.
  const backedUp = new Set((await backup.find({ 'meta.lakeId': lakeId }, { projection: { _id: 1 } }).toArray()).map((d) => String(d._id)));
  const fresh = docs.filter((d) => !backedUp.has(String(d._id)));
  if (fresh.length) await backup.insertMany(fresh, { ordered: false });
  if ((await backup.countDocuments({ 'meta.lakeId': lakeId })) < docs.length) throw new Error(`backup incomplete for ${lakeId}`);

  for (const [id, content] of configs) await MethodConfigModel.updateOne({ _id: id }, { $setOnInsert: { method: pickMethod(docs, id, 'methodConfigRef', slim), content, createdAt: new Date() } }, { upsert: true });
  for (const [id, content] of regionSets) await AnalysisRegionsModel.updateOne({ _id: id }, { $setOnInsert: { lakeId, method: pickMethod(docs, id, 'regionsRef', slim), content, createdAt: new Date() } }, { upsert: true });

  await coll.deleteMany({ 'meta.lakeId': lakeId });
  try {
    await coll.insertMany(slim.map((t) => t.stored as Record<string, unknown>), { ordered: true });
  } catch (err) {
    await coll.deleteMany({ 'meta.lakeId': lakeId });
    await coll.insertMany(await backup.find({ 'meta.lakeId': lakeId }).toArray(), { ordered: true });
    throw new Error(`re-insert failed for ${lakeId}; restored from ${opts.backupCollection}: ${(err as Error).message}`);
  }
  if ((await coll.countDocuments({ 'meta.lakeId': lakeId })) !== docs.length) throw new Error(`record count changed for ${lakeId}`);
  return { ...result, migrated: toMigrate.length };
}

function pickMethod(docs: Record<string, unknown>[], id: string, key: 'methodConfigRef' | 'regionsRef', slim: { stored: unknown }[]) {
  const i = slim.findIndex((t) => ((t.stored as RecordLike).method?.params as Record<string, unknown>)?.[key] === id);
  const m = docs[i]!['method'] as { name: string; version: string };
  return { name: m.name, version: m.version };
}
