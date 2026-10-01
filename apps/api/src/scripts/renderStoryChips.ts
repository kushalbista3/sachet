/**
 * npm run story-chips [-- --estimate] [--only <id,id>] [--max-requests <n>] [--out <dir>]
 *   look-only test renders (PNG files only, no manifest): --look [--max <n>] [--gamma <n>] [--casing <hex>] [--no-outlines] [--suffix <text>]
 * Renders the image chips of the story pages (landing page, Purepu case study) once and saves
 * them as files, so no page calls Earth Engine when it loads. Read-only in Atlas (finds only:
 * no collection, validator or index command); nothing is measured and nothing is stored.
 * Chips are listed in config/story-chips.json:
 *  - discovery: one body of a stored (dry-run) discovery scan on one date. The area and ± are the
 *    scan record's own (candidate areaSeries); the outline is the scan's evidence-outline method
 *    (water inside the body's footprint at that date's stored lake-zone Otsu threshold), of
 *    exactly the granules the scan used;
 *  - measurement: one stored registry measurement. Area, ± and the water polygon are the stored
 *    ones; nothing is recomputed;
 *  - image-only: no outline and no area; the date is chosen by the rule in the config.
 * Writes <out>/chips/*.png and <out>/manifest.json (provenance of every chip).
 * Earth Engine: 1 request per image-only date listing, 1 for all outlines together with the
 * granules' current product IDs, 1 per chip. --estimate prints the count without Earth Engine;
 * --max-requests stops the run before it would send more than that many (retries included).
 * --only without --look renders the named chips and merges them into the existing manifest: the
 * other chips keep their entries, and a chip no longer in the config is dropped with its file.
 * --look renders chosen chips with another stretch or casing to judge them by eye before the
 * values go into the config; it skips the product-ID check and writes no manifest.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { z } from 'zod';
import type { LakeGeometry, StoryChip, StoryManifest } from '@sachet/shared';
import { sceneState } from '../analysis/discovery.js';
import { env } from '../config/env.js';
import { ensureEarthEngine, evaluate } from '../ee/earthEngine.service.js';
import { evidenceOutlines, inputVersions, type Tile } from '../ee/discovery/scanTile.js';
import { METHOD_NAME as S2_METHOD_NAME, METHOD_VERSION as S2_METHOD_VERSION, PARAMS, S2_COLLECTION } from '../ee/s2/params.js';
import { evaluateTogether, frameClearShares, storyChipPng, type StoryFrame, type StoryVis } from '../ee/storyChips.js';
import { DiscoveryBodyModel } from '../models/discoveryBody.model.js';
import { DiscoveryDateModel } from '../models/discoveryDate.model.js';
import { DiscoveryScanModel } from '../models/discoveryScan.model.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { MeasurementGeometryModel } from '../models/measurementGeometry.model.js';
import { MeasurementMarkModel } from '../models/measurementMark.model.js';
import { DISCOVERY_PARAMS, DISCOVERY_RULES, waterDecision } from '../services/discovery.service.js';

const hex = z.string().regex(/^[0-9A-Fa-f]{6}$/);
const VisSchema = z.object({ bands: z.array(z.string()).length(3), min: z.number(), max: z.number().positive(), gamma: z.number().positive(), basis: z.string() });
const FrameSchema = z.object({ center: z.tuple([z.number(), z.number()]), halfWidthM: z.number().positive(), halfHeightM: z.number().positive(), crs: z.string().regex(/^EPSG:326\d\d$/), basis: z.string(), vis: VisSchema });
const ChipSchema = z.discriminatedUnion('kind', [
  z.object({ id: z.string(), frame: z.string(), kind: z.literal('discovery'), record: z.enum(['look-ahead', 'full']), scanId: z.string(), bodyId: z.string(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  z.object({ id: z.string(), frame: z.string(), kind: z.literal('measurement'), lakeId: z.string(), measurementId: z.string() }),
  z.object({ id: z.string(), frame: z.string(), kind: z.literal('image-only'), rule: z.object({ from: z.string(), until: z.string(), minClearShare: z.number().min(0).max(1), basis: z.string() }) }),
]);
const SpecSchema = z.object({
  version: z.string(),
  note: z.string(),
  output: z.string(),
  style: z.object({ pixelM: z.number().positive(), lineWidthPx: z.number().int().positive(), outlineColor: hex, casingColor: hex, basis: z.string() }),
  frames: z.record(z.string(), FrameSchema),
  chips: z.array(ChipSchema),
});
type Spec = z.infer<typeof SpecSchema>;
type ChipSpec = Spec['chips'][number];

const { values } = parseArgs({ options: { estimate: { type: 'boolean', default: false }, only: { type: 'string' }, 'max-requests': { type: 'string' }, out: { type: 'string' }, look: { type: 'boolean', default: false }, max: { type: 'string' }, gamma: { type: 'string' }, casing: { type: 'string' }, 'no-outlines': { type: 'boolean', default: false }, suffix: { type: 'string', default: '' } } });
const SPEC = SpecSchema.parse(JSON.parse(readFileSync(new URL('../../config/story-chips.json', import.meta.url), 'utf8')));
const OUT = resolve(values.out ?? SPEC.output);
const LOOK = values.look;
if (!LOOK && (values.max || values.gamma || values.casing || values['no-outlines'] || values.suffix)) { console.error('--max, --gamma, --casing, --no-outlines and --suffix are for --look renders; the saved set uses config/story-chips.json'); process.exit(2); }
if (LOOK && !values.out) { console.error('--look needs --out <dir> (a folder outside the repo)'); process.exit(2); }
const CASING = values.casing ? hex.parse(values.casing) : SPEC.style.casingColor;
/** A frame's stretch, or the --look override of its max and gamma. */
const visOf = (v: z.infer<typeof VisSchema>) => ({ bands: v.bands, min: v.min, max: values.max ? Number(values.max) : v.max, gamma: values.gamma ? Number(values.gamma) : v.gamma });
const DRAW_OUTLINES = !values['no-outlines'];
const CHECK_PRODUCTS = !LOOK;
/** The most Earth Engine requests this run may send, retries included. */
const REQUEST_CAP = values['max-requests'] ? z.coerce.number().int().positive().parse(values['max-requests']) : Infinity;
const only = values.only ? new Set(values.only.split(',').map((s) => s.trim()).filter(Boolean)) : null;
/** --only without --look: render the named chips and merge them into the manifest that is there. */
const UPDATE = !!only && !LOOK;
const chips = SPEC.chips.filter((c) => !only || only.has(c.id));
if (only) for (const id of only) if (!SPEC.chips.some((c) => c.id === id)) { console.error(`--only: no chip "${id}" in config/story-chips.json`); process.exit(2); }
const log = (s: string) => console.log(`[story-chips] ${s}`);

const frameOf = (c: ChipSpec): StoryFrame & { widthPx: number; heightPx: number; vis: StoryVis } => {
  const f = SPEC.frames[c.frame];
  if (!f) throw new Error(`${c.id}: no frame "${c.frame}"`);
  return { center: f.center, halfWidthM: f.halfWidthM, halfHeightM: f.halfHeightM, crs: f.crs, widthPx: Math.round((2 * f.halfWidthM) / SPEC.style.pixelM), heightPx: Math.round((2 * f.halfHeightM) / SPEC.style.pixelM), vis: visOf(f.vis) };
};
/** The measurement method's near-resolution-limit rule, applied to discovery counts for information (as review-pack does). */
const nearLimit = (areaM2: number, waterPixels: number, sigmaM2: number) => areaM2 < PARAMS.reliableMinAreaM2 || waterPixels < PARAMS.nearLimitPixels || sigmaM2 / areaM2 > PARAMS.nearLimitRelativeUncertainty;
const pngSize = (b: Buffer) => ({ widthPx: b.readUInt32BE(16), heightPx: b.readUInt32BE(20) });

interface DiscoveryPlan { spec: Extract<ChipSpec, { kind: 'discovery' }>; tile: Tile; bodyKey: string; method: string; footprint: LakeGeometry; sceneIds: string[]; storedProductIds: (string | null)[]; threshold: number; water: number; obscuredShare: number; areaM2: number; sigmaM2: number; lowerBound: boolean }
interface MeasurementPlan { spec: Extract<ChipSpec, { kind: 'measurement' }>; sceneId: string; storedProductId: string | null; acquiredAt: string; method: string; areaM2: number; sigmaM2: number; bound: 'exact' | 'lower_bound'; nearResolutionLimit: boolean; geometry: LakeGeometry }

if (!env.MONGODB_URI) { console.error('MONGODB_URI is not set'); process.exit(2); }
// Reads only: a plain connection, without connectMongo()'s collection and index commands.
await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB, serverSelectionTimeoutMS: 15_000, autoIndex: false, autoCreate: false });
try {
  // ---- what each chip shows, from Atlas ----
  const discovery: DiscoveryPlan[] = [];
  for (const spec of chips) {
    if (spec.kind !== 'discovery') continue;
    const [scan] = await DiscoveryScanModel.aggregate<{ tileId: string; bbox: number[]; configVersion: string; rowsVersion?: string; followed: { id: string; bodyKey: string }[]; cand: { type: string; areaSeries: { date: string; areaM2: number; sigmaM2: number; lowerBound: boolean }[] }[] }>([
      { $match: { _id: new mongoose.Types.ObjectId(spec.scanId) } },
      { $project: { tileId: 1, bbox: 1, configVersion: 1, rowsVersion: '$config.rowsVersion.value', followed: { $filter: { input: '$bodies.followed', cond: { $eq: ['$$this.id', spec.bodyId] } } }, cand: { $filter: { input: '$candidates', cond: { $eq: ['$$this.bodyId', spec.bodyId] } } } } },
    ]);
    if (!scan) throw new Error(`${spec.id}: scan ${spec.scanId} not found`);
    const bodyKey = scan.followed[0]?.bodyKey;
    const series = scan.cand[0]?.areaSeries.find((a) => a.date === spec.date);
    if (!bodyKey || !series) throw new Error(`${spec.id}: ${spec.bodyId} has no area on ${spec.date} in scan ${spec.scanId}`);
    const tile: Tile = { id: scan.tileId, west: scan.bbox[0]!, south: scan.bbox[1]!, east: scan.bbox[2]!, north: scan.bbox[3]! };
    const records = (await DiscoveryDateModel.find({ tileId: scan.tileId, recordFormat: 3, discoveryVersion: scan.rowsVersion ?? scan.configVersion, date: spec.date, 'rows.bodyKey': bodyKey }, { date: 1, inputs: 1, rows: { $elemMatch: { bodyKey } } }).lean()) as unknown as { date: string; inputs: { sceneId: string; s2ProductId: string | null }[]; rows: { bodyKey: string; threshold: number | null; water: number; clear: number; snow: number; obscured: number; total: number }[] }[];
    if (records.length !== 1 || !records[0]!.rows[0]) throw new Error(`${spec.id}: expected one stored row for ${spec.bodyId} on ${spec.date}, found ${records.length}`);
    const rec = records[0]!, row = rec.rows[0]!;
    const state = sceneState({ date: spec.date, water: row.water, clear: row.clear, snow: row.snow, obscured: row.obscured, total: row.total, separable: waterDecision(row.threshold) }, DISCOVERY_PARAMS);
    // The scan record's area must be the stored row's: the chip quotes the record, the outline uses the row.
    if (state.state !== 'water' || row.threshold == null || Math.abs(state.areaM2 - series.areaM2) > 0.5) throw new Error(`${spec.id}: stored row (${state.state}, ${state.areaM2} m²) does not match the scan record (${series.areaM2} m²)`);
    const body = (await DiscoveryBodyModel.findById(bodyKey, { footprint: 1 }).lean()) as { footprint: LakeGeometry } | null;
    if (!body) throw new Error(`${spec.id}: body ${bodyKey} not found in discovery_bodies`);
    const obscuredShare = row.total > 0 ? row.obscured / row.total : 1;
    if (series.lowerBound !== obscuredShare > DISCOVERY_RULES.exactMaxObscuredShare) throw new Error(`${spec.id}: lower-bound flag of the scan record and the stored row disagree`);
    discovery.push({ spec, tile, bodyKey, method: scan.configVersion, footprint: body.footprint, sceneIds: rec.inputs.map((i) => i.sceneId), storedProductIds: rec.inputs.map((i) => i.s2ProductId ?? null), threshold: row.threshold, water: row.water, obscuredShare, areaM2: series.areaM2, sigmaM2: Math.round(series.sigmaM2), lowerBound: series.lowerBound });
  }
  if (new Set(discovery.map((d) => d.tile.id)).size > 1) throw new Error('discovery chips of more than one tile: outlines need one request per tile');

  const measured: MeasurementPlan[] = [];
  for (const spec of chips) {
    if (spec.kind !== 'measurement') continue;
    const _id = new mongoose.Types.ObjectId(spec.measurementId);
    const m = (await MeasurementModel.findById(_id).lean()) as unknown as { meta: { lakeId: string; sensor: string }; acquiredAt: Date; sceneId: string; areaM2: number | null; areaBound: 'exact' | 'lower_bound'; status: string; uncertainty: { areaUncertaintyM2: number; nearResolutionLimit: boolean }; method: { name: string; version: string; params: { scene?: { productId?: string; crs?: string } } } } | null;
    if (!m || m.meta.lakeId !== spec.lakeId || m.areaM2 == null) throw new Error(`${spec.id}: measurement ${spec.measurementId} of ${spec.lakeId} with an area not found`);
    if (m.method.name !== S2_METHOD_NAME || m.method.version !== S2_METHOD_VERSION) throw new Error(`${spec.id}: measured with ${m.method.name}@${m.method.version}, not the current method`);
    if (await MeasurementMarkModel.exists({ measurementId: _id, kind: 'invalid' })) throw new Error(`${spec.id}: the measurement is marked invalid`);
    if (m.method.params.scene?.crs !== frameOf(spec).crs) throw new Error(`${spec.id}: scene CRS ${m.method.params.scene?.crs} is not the frame's ${frameOf(spec).crs}`);
    const g = (await MeasurementGeometryModel.findById(_id, { waterGeometry: 1 }).lean()) as { waterGeometry: LakeGeometry | null } | null;
    if (!g?.waterGeometry) throw new Error(`${spec.id}: no stored water polygon`);
    measured.push({ spec, sceneId: m.sceneId, storedProductId: m.method.params.scene?.productId ?? null, acquiredAt: m.acquiredAt.toISOString(), method: `${m.method.name}@${m.method.version}`, areaM2: m.areaM2, sigmaM2: m.uncertainty.areaUncertaintyM2, bound: m.areaBound, nearResolutionLimit: m.uncertainty.nearResolutionLimit, geometry: g.waterGeometry });
  }
  const imageOnly = chips.filter((c): c is Extract<ChipSpec, { kind: 'image-only' }> => c.kind === 'image-only');

  for (const d of discovery) log(`${d.spec.id}: ${d.spec.bodyId} of scan ${d.spec.scanId} (${d.spec.record}), ${d.areaM2} ± ${d.sigmaM2} m², ${d.lowerBound ? 'lower bound' : 'exact'}, ${(d.obscuredShare * 100).toFixed(1)} % obscured, threshold ${d.threshold.toFixed(3)}, ${d.sceneIds.join(', ')}`);
  for (const m of measured) log(`${m.spec.id}: measurement ${m.spec.measurementId} (${m.spec.lakeId}), ${m.areaM2} ± ${m.sigmaM2} m², ${m.bound}, ${m.sceneId}`);
  for (const c of imageOnly) log(`${c.id}: image only; first granule from ${c.rule.from} (before ${c.rule.until}) with at least ${c.rule.minClearShare * 100} % of the frame clear`);
  const wantOutlines = discovery.length > 0 && DRAW_OUTLINES;
  // outlines and product IDs travel in one request when both are needed
  const planned = imageOnly.length + (wantOutlines || CHECK_PRODUCTS ? 1 : 0) + chips.length;
  log(`Earth Engine estimate: ${planned} requests (${imageOnly.length} date listing + ${wantOutlines || CHECK_PRODUCTS ? 1 : 0} for ${[wantOutlines ? `the outlines of ${discovery.length} (body, date) pairs` : '', CHECK_PRODUCTS ? 'the product IDs' : ''].filter(Boolean).join(' and ') || 'nothing'} + ${chips.length} chips)${REQUEST_CAP < Infinity ? `; limit ${REQUEST_CAP}` : ''}; output ${OUT}${UPDATE ? ' (merged into the existing manifest)' : ''}`);
  if (planned > REQUEST_CAP) throw new Error(`the run needs ${planned} Earth Engine requests, more than --max-requests ${REQUEST_CAP}`);
  for (const name of new Set(chips.map((c) => c.frame))) { const v = visOf(SPEC.frames[name]!.vis); log(`frame ${name}: stretch ${v.bands.join('/')} ${v.min}–${v.max}, gamma ${v.gamma}`); }
  log(`outline #${SPEC.style.outlineColor} on #${CASING}${LOOK ? '; look-only render: no manifest' : ''}`);
  if (values.estimate) { await mongoose.disconnect(); process.exit(0); }

  // ---- Earth Engine ----
  await ensureEarthEngine();
  let eeRequests = 0;
  /** One Earth Engine request, retried up to twice after 30 s (requests time out when Earth Engine is busy), never past the limit. */
  const counted = async <T>(label: string, f: () => Promise<T>): Promise<T> => {
    for (let attempt = 1; ; attempt++) {
      if (eeRequests >= REQUEST_CAP) throw new Error(`stopped before "${label}": the limit of ${REQUEST_CAP} Earth Engine requests is reached`);
      eeRequests++;
      try { return await f(); } catch (e) {
        if (attempt > 2 || eeRequests >= REQUEST_CAP) throw e;
        log(`${label} failed (${(e as Error).message}); retry ${attempt} of 2 in 30 s`);
        await new Promise((r) => setTimeout(r, 30_000));
      }
    }
  };

  // 1: the image-only chips' dates
  const chosen = new Map<string, { sceneId: string; date: string; acquiredAt: string; clearShare: number }>();
  for (const c of imageOnly) {
    const list = await counted(`${c.id} date listing`, () => frameClearShares(evaluate, frameOf(c), c.rule.from, c.rule.until));
    const hit = list.find((g) => g.clearShare >= c.rule.minClearShare);
    for (const g of list.slice(0, hit ? list.indexOf(hit) + 1 : list.length)) log(`${c.id}: ${g.date} ${g.sceneId} clear ${(g.clearShare * 100).toFixed(1)} %${g === hit ? '  <-- chosen' : ''}`);
    if (!hit) throw new Error(`${c.id}: no granule from ${c.rule.from} to ${c.rule.until} has ${c.rule.minClearShare * 100} % of the frame clear (${list.length} granules listed)`);
    chosen.set(c.id, hit);
  }

  // 2: water outlines of every (body, date) shown, by the scan's own evidence-outline method, and the
  // granules' current product IDs (a reprocessed product would not be the image the record was computed
  // from). Both use the scan's own functions unchanged; when both are needed they travel in one request.
  const allScenes = [...new Set([...discovery.flatMap((d) => d.sceneIds), ...measured.map((m) => m.sceneId), ...[...chosen.values()].map((g) => g.sceneId)])];
  const outlineRequest = discovery.map((d) => ({ key: d.spec.id, sceneIds: d.sceneIds, threshold: d.threshold, footprint: d.footprint }));
  let got: Awaited<ReturnType<typeof evidenceOutlines>> = [];
  let current: Awaited<ReturnType<typeof inputVersions>>['byScene'] | null = null;
  if (wantOutlines && CHECK_PRODUCTS) {
    const [o, v] = await counted('outlines and product IDs', () => evaluateTogether(evaluate, (ev) => evidenceOutlines(ev, discovery[0]!.tile, outlineRequest), (ev) => inputVersions(ev, allScenes)));
    got = o;
    current = v.byScene;
  } else if (wantOutlines) {
    got = await counted('outlines', () => evidenceOutlines(evaluate, discovery[0]!.tile, outlineRequest));
  } else if (CHECK_PRODUCTS) {
    current = (await counted('product IDs', () => inputVersions(evaluate, allScenes))).byScene;
  }
  const outlines = new Map<string, { geometry: LakeGeometry | null; pixels: number }>();
  for (const o of got) outlines.set(o.key, { geometry: o.geometry, pixels: Number(o.pixels ?? 0) });
  if (wantOutlines) {
    // stored counts are sums that weight pixels cut by the footprint edge by their overlap; the outline's count is unweighted
    for (const d of discovery) {
      const o = outlines.get(d.spec.id);
      if (!o?.geometry) throw new Error(`${d.spec.id}: Earth Engine returned no outline`);
      const excess = (o.pixels - d.water) / d.water;
      log(`${d.spec.id}: outline ${o.pixels} px, stored ${d.water.toFixed(2)} px (${excess >= 0 ? '+' : ''}${(excess * 100).toFixed(1)} %)${excess < 0 || excess > 0.05 ? '  <-- check: outside the expected 0 to 5 %' : ''}`);
    }
  }
  const productIds = (ids: string[]) => ids.map((id) => current?.get(id)?.s2ProductId ?? null);
  const sameProducts = (ids: string[], stored: (string | null)[]) => (current ? ids.every((id, i) => stored[i] != null && current.get(id)?.s2ProductId === stored[i]) : null);

  // 4: the chips
  mkdirSync(join(OUT, 'chips'), { recursive: true });
  const style = { casingColor: CASING, lineWidthPx: SPEC.style.lineWidthPx };
  const out: StoryChip[] = [];
  const save = async (id: string, fileId: string, frame: ReturnType<typeof frameOf>, sceneIds: string[], outline: LakeGeometry | null) => {
    const png = await counted(fileId, () => storyChipPng({ frame, vis: frame.vis, sceneIds, outlines: outline && DRAW_OUTLINES ? [{ geometry: outline, color: SPEC.style.outlineColor }] : [], ...style, widthPx: frame.widthPx, heightPx: frame.heightPx }));
    const size = pngSize(png);
    if (size.widthPx !== frame.widthPx || size.heightPx !== frame.heightPx) throw new Error(`${id}: chip is ${size.widthPx} × ${size.heightPx} px, expected ${frame.widthPx} × ${frame.heightPx}`);
    const file = `chips/${fileId}${values.suffix}.png`;
    writeFileSync(join(OUT, file), png);
    log(`${file} (${(png.length / 1024).toFixed(0)} KB)`);
    return { file, ...size, bytes: png.length, sha256: createHash('sha256').update(png).digest('hex'), renderedAt: new Date().toISOString() };
  };
  for (const spec of chips) {
    const frame = frameOf(spec);
    if (spec.kind === 'discovery') {
      const d = discovery.find((x) => x.spec.id === spec.id)!, o = outlines.get(spec.id);
      const saved = await save(spec.id, spec.id, frame, d.sceneIds, o?.geometry ?? null);
      out.push({ id: spec.id, frame: spec.frame, ...saved, date: spec.date, sceneIds: d.sceneIds, productIds: productIds(d.sceneIds), productIdsMatchRecord: sameProducts(d.sceneIds, d.storedProductIds), kind: 'discovery', record: spec.record, scanId: spec.scanId, bodyId: spec.bodyId, bodyKey: d.bodyKey, method: d.method, areaM2: d.areaM2, sigmaM2: d.sigmaM2, bound: d.lowerBound ? 'lower_bound' : 'exact', nearResolutionLimit: nearLimit(d.areaM2, d.water, d.sigmaM2), obscuredShare: +d.obscuredShare.toFixed(4), threshold: d.threshold, waterPixelsStored: d.water, outlinePixels: o?.pixels ?? 0 });
    } else if (spec.kind === 'measurement') {
      const m = measured.find((x) => x.spec.id === spec.id)!;
      const saved = await save(spec.id, spec.id, frame, [m.sceneId], m.geometry);
      out.push({ id: spec.id, frame: spec.frame, ...saved, date: m.acquiredAt.slice(0, 10), sceneIds: [m.sceneId], productIds: productIds([m.sceneId]), productIdsMatchRecord: sameProducts([m.sceneId], [m.storedProductId]), kind: 'measurement', lakeId: spec.lakeId, measurementId: spec.measurementId, method: m.method, acquiredAt: m.acquiredAt, areaM2: m.areaM2, sigmaM2: m.sigmaM2, bound: m.bound, nearResolutionLimit: m.nearResolutionLimit });
    } else {
      const g = chosen.get(spec.id)!;
      const saved = await save(spec.id, `${spec.id}-${g.date}`, frame, [g.sceneId], null);
      out.push({ id: spec.id, frame: spec.frame, ...saved, date: g.date, sceneIds: [g.sceneId], productIds: productIds([g.sceneId]), productIdsMatchRecord: null, kind: 'image-only', acquiredAt: g.acquiredAt, clearShare: +g.clearShare.toFixed(4), rule: { from: spec.rule.from, until: spec.rule.until, minClearShare: spec.rule.minClearShare } });
    }
  }
  for (const c of out) if (c.productIdsMatchRecord === false) log(`${c.id}: a granule's current product ID differs from the one the record was computed from  <-- check`);

  const bytes = out.reduce((a, c) => a + c.bytes, 0);
  if (LOOK) {
    log(`look-only render: wrote ${out.length} chips (${(bytes / 1024).toFixed(0)} KB) to ${OUT}, no manifest; Earth Engine requests: ${eeRequests} (estimate ${planned})`);
  } else {
    // An update keeps the entries of the chips it did not render; the manifest lists the config's chips, in its order.
    const previous = UPDATE ? (JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8')) as StoryManifest) : null;
    const kept = new Map((previous?.chips ?? []).map((c) => [c.id, { ...c, renderedAt: c.renderedAt ?? previous!.madeAt }]));
    const rendered = new Map(out.map((c) => [c.id, c]));
    const all = (UPDATE ? SPEC.chips : chips).map((spec) => {
      const c = rendered.get(spec.id) ?? kept.get(spec.id);
      if (!c) throw new Error(`${spec.id} is in the config but was neither rendered now nor in the existing manifest`);
      return c;
    });
    const manifest: StoryManifest = {
      version: SPEC.version, madeAt: new Date().toISOString(), earthEngineRequests: (previous?.earthEngineRequests ?? 0) + eeRequests, collection: S2_COLLECTION,
      outline: { color: `#${SPEC.style.outlineColor}`, casing: `#${CASING}`, lineWidthPx: SPEC.style.lineWidthPx },
      frames: Object.fromEntries([...new Set(all.map((c) => c.frame))].map((name) => { const f = SPEC.frames[name]!; return [name, { center: f.center, widthM: 2 * f.halfWidthM, heightM: 2 * f.halfHeightM, crs: f.crs, pixelM: SPEC.style.pixelM, vis: visOf(f.vis) }]; })),
      chips: all,
    };
    writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
    // the saved file of a chip the manifest no longer lists goes with it
    const listed = new Set(all.map((c) => c.file));
    for (const old of previous?.chips ?? []) {
      if (listed.has(old.file) || !existsSync(join(OUT, old.file))) continue;
      unlinkSync(join(OUT, old.file));
      log(`removed ${old.file} (${old.id} is no longer shown)`);
    }
    log(`wrote ${out.length} chips (${(bytes / 1024).toFixed(0)} KB) and manifest.json (${all.length} chips, ${(all.reduce((a, c) => a + c.bytes, 0) / 1024).toFixed(0)} KB in total) to ${OUT}; Earth Engine requests in this run: ${eeRequests} (estimate ${planned})`);
  }
} finally {
  await mongoose.disconnect();
}
process.exit(0);
