/**
 * How measurements are stored: shared method configuration and per-lake analysis regions are
 * split out of method.params into their own collections (by content hash); water polygons are
 * stored in measurement_geometries under the measurement's _id; coordinates are rounded to
 * 6 decimal places (~0.1 m). resolveParams() and attachGeometry() rebuild the full record.
 */
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { MeasurementModel } from '../models/measurement.model.js';
import { MeasurementGeometryModel } from '../models/measurementGeometry.model.js';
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

type RecordLike = {
  _id?: unknown;
  meta: { lakeId: string };
  acquiredAt?: unknown;
  method: { name: string; version: string; params: Record<string, unknown> };
  waterGeometry?: unknown;
  geometryStored?: boolean | null;
  otherParts?: { partIndex?: number; waterGeometry?: unknown }[];
} & Record<string, unknown>;

export interface GeometryContent {
  waterGeometry: unknown;
  otherParts: { partIndex: number; waterGeometry: unknown }[];
}

/** Inline polygons of a record (rounded), or null when it has none. */
function inlineGeometry(record: RecordLike): GeometryContent | null {
  const others = (record.otherParts ?? []).filter((o) => o.waterGeometry != null).map((o) => ({ partIndex: o.partIndex!, waterGeometry: roundGeometry(o.waterGeometry) }));
  if (record.waterGeometry == null && others.length === 0) return null;
  return { waterGeometry: roundGeometry(record.waterGeometry ?? null), otherParts: others };
}

/** The full record with coordinates rounded (what a stored record must reconstruct to). */
export function roundedFull<T extends RecordLike>(record: T): T {
  return {
    ...record,
    waterGeometry: roundGeometry(record.waterGeometry ?? null),
    ...(record.otherParts ? { otherParts: record.otherParts.map((o) => ({ ...o, waterGeometry: roundGeometry(o.waterGeometry ?? null) })) } : {}),
  };
}

/**
 * The stored (slim) form of a measurement record, plus the shared documents and the polygon
 * document it references. Records already slim pass through unchanged.
 */
export function toStored<T extends RecordLike>(record: T) {
  const split = splitParams(record.method.params ?? {});
  const geometry = inlineGeometry(record);
  const stored = {
    ...record,
    waterGeometry: null,
    geometryStored: Boolean(record.geometryStored) || geometry !== null,
    ...(record.otherParts ? { otherParts: record.otherParts.map((o) => ({ ...o, waterGeometry: null })) } : {}),
    method: { ...record.method, params: split.params },
  };
  return { stored, config: split.config, regions: split.regions, geometry };
}

export async function ensureShared(lakeId: string, method: { name: string; version: string }, config: SplitResult['config'], regions: SplitResult['regions']) {
  const now = new Date();
  if (config) await MethodConfigModel.updateOne({ _id: config._id }, { $setOnInsert: { method: { name: method.name, version: method.version }, content: config.content, createdAt: now } }, { upsert: true });
  if (regions) await AnalysisRegionsModel.updateOne({ _id: regions._id }, { $setOnInsert: { lakeId, method: { name: method.name, version: method.version }, content: regions.content, createdAt: now } }, { upsert: true });
}

function geometryDoc(id: unknown, record: RecordLike, g: GeometryContent) {
  return { _id: id, lakeId: record.meta.lakeId, acquiredAt: record.acquiredAt, waterGeometry: g.waterGeometry, otherParts: g.otherParts, createdAt: new Date() };
}

/**
 * Saves a measurement the one way records are stored. The full record is validated first
 * (so the area/polygon rules see the polygon); the polygon document is written before the
 * measurement and removed again if the measurement is refused.
 */
export async function saveMeasurement<T extends RecordLike>(record: T) {
  const _id = (record._id as mongoose.Types.ObjectId | undefined) ?? new mongoose.Types.ObjectId();
  const full = roundedFull({ ...record, _id });
  await new MeasurementModel(full).validate();
  const { stored, config, regions, geometry } = toStored(full);
  await ensureShared(record.meta.lakeId, record.method, config, regions);
  if (geometry) await MeasurementGeometryModel.create(geometryDoc(_id, full, geometry) as never);
  try {
    return await MeasurementModel.create(stored as never);
  } catch (err) {
    if (geometry) await MeasurementGeometryModel.deleteOne({ _id });
    throw err;
  }
}

/**
 * Puts stored polygons back on records (one query for all). Records that still carry inline
 * polygons are returned as they are. Throws if a record says its polygon is stored but it is missing.
 */
export async function attachGeometry<T extends Record<string, unknown>>(records: T[]): Promise<T[]> {
  const ids = records.filter((r) => r['geometryStored']).map((r) => r['_id']);
  if (ids.length === 0) return records;
  const geoms = new Map((await MeasurementGeometryModel.find({ _id: { $in: ids as mongoose.Types.ObjectId[] } }).lean()).map((g) => [String(g._id), g]));
  return records.map((r) => {
    if (!r['geometryStored']) return r;
    const g = geoms.get(String(r['_id']));
    if (!g) throw new Error(`water polygon of measurement ${String(r['_id'])} not found in measurement_geometries`);
    const byPart = new Map((g.otherParts ?? []).map((o) => [o.partIndex, o.waterGeometry]));
    const otherParts = r['otherParts'] as { partIndex: number }[] | undefined;
    return {
      ...r,
      waterGeometry: g.waterGeometry ?? null,
      ...(otherParts ? { otherParts: otherParts.map((o) => ({ ...o, waterGeometry: byPart.get(o.partIndex) ?? null })) } : {}),
    };
  });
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

// ---- Migration of records stored in an older form (inline shared params and/or inline polygons) ----

/** True when a record still carries shared keys inside method.params or inline polygons. */
export function needsMigration(record: RecordLike): boolean {
  const params = record.method?.params;
  if (params && [...CONFIG_KEYS, ...REGION_KEYS].some((k) => k in params)) return true;
  return inlineGeometry(record) !== null;
}

/** What a migrated record must reconstruct to: the original, regions and polygons rounded, params resolved. */
export function expectedFull(original: RecordLike, originalParamsResolved: Record<string, unknown>) {
  const reg = roundRegions(pick(originalParamsResolved, REGION_KEYS));
  const { geometryStored: _g, ...rest } = roundedFull(original);
  return { ...rest, method: { ...original.method, params: { ...originalParamsResolved, ...reg } } };
}

/** A stored record reconstructed: params resolved, polygons attached, the storage flag dropped. */
async function reconstruct(stored: RecordLike, geometry: GeometryContent | null, resolve: (p: Record<string, unknown>) => Promise<Record<string, unknown>>) {
  const params = await resolve(stored.method.params);
  const byPart = new Map((geometry?.otherParts ?? []).map((o) => [o.partIndex, o.waterGeometry]));
  const { geometryStored: _g, ...rest } = stored;
  return {
    ...rest,
    method: { ...stored.method, params },
    waterGeometry: geometry ? geometry.waterGeometry : (stored.waterGeometry ?? null),
    ...(stored.otherParts ? { otherParts: stored.otherParts.map((o) => ({ ...o, waterGeometry: geometry ? (byPart.get(o.partIndex!) ?? null) : (o.waterGeometry ?? null) })) } : {}),
  };
}

export interface MigrateLakeResult {
  lakeId: string;
  records: number;
  migrated: number;
  alreadySlim: number;
  polygonsMoved: number;
  verifiedAfterWrite: number;
  bytesBefore: number;
  bytesAfter: number;
  dryRun: boolean;
}

const bsonSize = (d: unknown) => mongoose.mongo.BSON.calculateObjectSize(d as mongoose.mongo.BSON.Document);

/**
 * Migrates one lake's measurements to the current stored form. The caller must have backed up
 * the documents (`originals`, as read from the collection). Every record is verified in memory
 * before any write (full record: fields, resolved parameters, polygons), the lake's records are
 * replaced (meta-only delete; same _ids, inserted in time order), then every record is read back
 * and verified again. Restores the originals if the re-insert fails.
 */
export async function migrateLake(lakeId: string, originals: Record<string, unknown>[], opts: { dryRun: boolean }): Promise<MigrateLakeResult> {
  const coll = MeasurementModel.db.db!.collection('measurements');
  const docs = [...originals].sort((a, b) => new Date(a['acquiredAt'] as Date).getTime() - new Date(b['acquiredAt'] as Date).getTime());
  const toMigrate = docs.filter((d) => needsMigration(d as RecordLike));
  const result: MigrateLakeResult = {
    lakeId, records: docs.length, migrated: 0, alreadySlim: docs.length - toMigrate.length, polygonsMoved: 0, verifiedAfterWrite: 0,
    bytesBefore: docs.reduce((a, d) => a + bsonSize(d), 0), bytesAfter: 0, dryRun: opts.dryRun,
  };
  if (toMigrate.length === 0) { result.bytesAfter = result.bytesBefore; return result; }

  const configs = new Map<string, Record<string, unknown>>();
  const regionSets = new Map<string, Record<string, unknown>>();
  const out = docs.map((d) => {
    const t = toStored(d as RecordLike);
    if (t.config) configs.set(t.config._id, t.config.content);
    if (t.regions) regionSets.set(t.regions._id, t.regions.content);
    return t;
  });
  // In-memory resolution: new shared docs from this migration, existing ones from the database.
  const resolveLocal = async (p: Record<string, unknown>) => {
    const { methodConfigRef, regionsRef, ...rest } = p as Record<string, unknown> & { methodConfigRef?: string; regionsRef?: string };
    const cfg = methodConfigRef ? (configs.get(methodConfigRef) ?? (await resolveParams({ methodConfigRef }))) : {};
    const reg = regionsRef ? (regionSets.get(regionsRef) ?? (await resolveParams({ regionsRef }))) : {};
    return { ...cfg, ...reg, ...rest };
  };
  const expected: string[] = [];
  for (let i = 0; i < docs.length; i++) {
    const orig = docs[i] as RecordLike;
    // A record whose polygon is already stored separately is its own reference.
    const origGeom = orig.geometryStored ? ((await MeasurementGeometryModel.findById(orig._id as mongoose.Types.ObjectId).lean()) as GeometryContent | null) : null;
    const e = canonical(expectedFull((await reconstruct(orig, origGeom, resolveLocal)) as RecordLike, await resolveLocal(orig.method.params)));
    expected.push(e);
    const got = canonical(await reconstruct(out[i]!.stored as RecordLike, out[i]!.geometry ?? origGeom, resolveLocal));
    if (got !== e) throw new Error(`verification failed before write for ${String(orig._id)}`);
  }
  result.migrated = toMigrate.length;
  result.polygonsMoved = out.filter((t) => t.geometry).length;
  result.bytesAfter = out.reduce((a, t) => a + bsonSize(t.stored) + (t.geometry ? bsonSize(geometryDoc(t.stored._id, t.stored as RecordLike, t.geometry)) : 0), 0);
  if (opts.dryRun) return result;

  for (let i = 0; i < docs.length; i++) {
    const t = out[i]!;
    if (t.config || t.regions) await ensureShared(lakeId, t.stored.method, t.config, t.regions);
    if (t.geometry) await MeasurementGeometryModel.replaceOne({ _id: t.stored._id as mongoose.Types.ObjectId }, geometryDoc(t.stored._id, t.stored as RecordLike, t.geometry) as never, { upsert: true });
  }
  await coll.deleteMany({ 'meta.lakeId': lakeId });
  try {
    await coll.insertMany(out.map((t) => t.stored as Record<string, unknown>), { ordered: true });
  } catch (err) {
    await coll.deleteMany({ 'meta.lakeId': lakeId });
    await coll.insertMany(docs, { ordered: true });
    throw new Error(`re-insert failed for ${lakeId}; originals restored: ${(err as Error).message}`);
  }
  // Read back and verify every record against its original.
  const back = new Map((await attachGeometry(await coll.find({ 'meta.lakeId': lakeId }).toArray())).map((d) => [String(d._id), d]));
  if (back.size !== docs.length) throw new Error(`record count changed for ${lakeId}: ${back.size} != ${docs.length}`);
  for (let i = 0; i < docs.length; i++) {
    const d = back.get(String(docs[i]!['_id']));
    if (!d) throw new Error(`record ${String(docs[i]!['_id'])} missing after migration`);
    const { geometryStored: _g, ...rest } = d as RecordLike;
    const got = canonical({ ...rest, method: { ...(d as RecordLike).method, params: await resolveParams((d as RecordLike).method.params) } });
    if (got !== expected[i]) throw new Error(`verification failed after write for ${String(docs[i]!['_id'])}`);
    result.verifiedAfterWrite++;
  }
  return result;
}
