/**
 * Discovery scan of one tile: finds water above the elevation floor that is not in the registry,
 * removes rivers, steep ground, frozen-only and unmeasurable bodies (recording which filter
 * removed what), labels survivors STABLE_NEW or EMERGING, checks whether GLO mapped a lake at the
 * same place, and sends them to review through ingestDetection(). Earth Engine work is in
 * src/ee/discovery; the rules are in src/analysis/discovery.ts; thresholds in config/discovery.json.
 */
import { readFileSync } from 'node:fs';
import buffer from '@turf/buffer';
import booleanIntersects from '@turf/boolean-intersects';
import mongoose from 'mongoose';
import type { CandidateInventory, FilterResult, LakeGeometry } from '@sachet/shared';
import { z } from 'zod';
import { classifyBody, maxWaterAreaM2, noResultRow, sceneState, type BodyFacts, type DecisionRules, type DiscoveryParams, type SceneRow } from '../analysis/discovery.js';
import { eeUsage, ensureEarthEngine, evaluate } from '../ee/earthEngine.service.js';
import {
  bodyDateStats, bodyGlacierContext, canonicalRings, elevationsAt, evidenceOutlines, inputVersions, listTileDates, locateBodies, zoneHistograms, type Tile, type WaterBodyRaw,
} from '../ee/discovery/scanTile.js';
import { CS_PLUS, CS_PLUS_COLLECTION, DEFAULT_RULES, DEM_COLLECTION, METHOD_VERSION as S2_METHOD_VERSION, PARAMS, S2_COLLECTION } from '../ee/s2/params.js';
import { CandidateModel } from '../models/candidate.model.js';
import { DiscoveryBodyModel } from '../models/discoveryBody.model.js';
import { DiscoveryScanModel } from '../models/discoveryScan.model.js';
import { LakeModel } from '../models/lake.model.js';
import { withLakeName } from '../registry/lakeNames.js';
import { areaM2 } from '../registry/geometry.js';
import { histogramRoot } from '../storage/histogramFiles.js';
import { contentHash } from '../storage/measurementStorage.js';
import { ingestDetection, type Detection } from './candidate.service.js';
import { bodyKeyOf, pool, runDates, withRetry } from './discoveryDates.js';
import { findRegistryLakesTouchingOutline } from './registry.service.js';

// ---- configuration ----
const V = <T extends z.ZodTypeAny>(t: T) => z.object({ value: t, status: z.literal('provisional'), basis: z.string() });
const ConfigSchema = z.object({
  version: z.string(), status: z.literal('provisional'), note: z.string(),
  tileSizeDeg: V(z.number()), minElevationM: V(z.number()), detectionScaleM: V(z.number()),
  locating: V(z.object({ seedMndwiMin: z.number(), nirMax: z.number(), windowDays: z.number(), windowStepDays: z.number(), minSeedScenes: z.number(), minSeedShare: z.number() })), sceneCloudyMax: V(z.number()),
  minAreaM2: V(z.number()), maxMedianSlopeDeg: V(z.number()),
  river: V(z.object({ minUpstreamAreaKm2: z.number(), maxCompactness: z.number() })),
  frozen: V(z.object({ frozenShare: z.number(), partlyFrozenShare: z.number() })),
  glacier: V(z.object({ perennialIceShare: z.number(), adjacencyM: z.number(), minAdjacentShare: z.number() })),
  emerging: V(z.object({ minConsecutive: z.number(), perimeterShapeFactor: z.number() })),
  stable: V(z.object({ minYears: z.number() })),
  gloMatchBufferM: V(z.number()),
  zoneBufferM: V(z.number()), minWaterThreshold: V(z.number()), maxElevationM: V(z.number()), registryOverlap: V(z.literal('outline')),
  decisionSeasonMonths: V(z.array(z.number().int().min(1).max(12)).nonempty()), exactMaxObscuredShare: V(z.number().min(0).max(1)), rowsVersion: V(z.string()),
});
export const DISCOVERY_CONFIG = ConfigSchema.parse(JSON.parse(readFileSync(new URL('../../config/discovery.json', import.meta.url), 'utf8')));
const C = DISCOVERY_CONFIG;
export const DISCOVERY_PARAMS: DiscoveryParams = {
  minAreaM2: C.minAreaM2.value, maxMedianSlopeDeg: C.maxMedianSlopeDeg.value, river: C.river.value, frozen: C.frozen.value,
  glacier: C.glacier.value, emerging: C.emerging.value, stable: C.stable.value,
  pixelAreaM2: PARAMS.resolutionM ** 2, edgeResolutionM: PARAMS.edgeResolutionM,
};
const METHOD = { name: 'discovery-scan', version: C.version.split('@')[1] ?? C.version };
/** 0.5.0 decision rules: exact May–November observations decide; December–April water is ice-covered extent. */
export const ICE_COVERED_LABEL = 'ice-covered extent (winter; not open water; not used in any decision)';
export const DISCOVERY_RULES: DecisionRules = { seasonMonths: C.decisionSeasonMonths.value, exactMaxObscuredShare: C.exactMaxObscuredShare.value };
/** Version keying the stored per-(date, body) rows; unchanged when only classification changes. */
export const DISCOVERY_ROWS_VERSION = C.rowsVersion.value;

// ---- GLO lake centres (reference file built by scripts/reference/build-glo-reference.cjs) ----
type GloLake = { id: string; lon: number; lat: number; years: number[]; maxAreaKm2: number };
let gloLakes: GloLake[] | null = null;
function loadGlo(): GloLake[] {
  gloLakes ??= (JSON.parse(readFileSync(new URL('../../reference/glo-lakes.json', import.meta.url), 'utf8')) as { lakes: GloLake[] }).lakes;
  return gloLakes;
}

// ---- small geometry helpers (lon/lat, local metric) ----
const polys = (g: LakeGeometry) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as number[][][][];
function inRing(x: number, y: number, r: number[][]): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i]!, [xj, yj] = r[j]!;
    if ((yi! > y) !== (yj! > y) && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!) c = !c;
  }
  return c;
}
function distanceToM(x: number, y: number, g: LakeGeometry): number {
  if (polys(g).some((p) => inRing(x, y, p[0]!) && !p.slice(1).some((h) => inRing(x, y, h)))) return 0;
  const k = 111320, kx = k * Math.cos((y * Math.PI) / 180);
  let best = Infinity;
  for (const p of polys(g)) for (const r of p) for (let i = 1; i < r.length; i++) {
    const ax = (r[i - 1]![0]! - x) * kx, ay = (r[i - 1]![1]! - y) * k, bx = (r[i]![0]! - x) * kx, by = (r[i]![1]! - y) * k;
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}
export function perimeterM(g: LakeGeometry): number {
  let total = 0;
  for (const p of polys(g)) for (const r of p) for (let i = 1; i < r.length; i++) {
    const [x1, y1] = r[i - 1]!, [x2, y2] = r[i]!;
    const kx = 111320 * Math.cos((((y1! + y2!) / 2) * Math.PI) / 180);
    total += Math.hypot((x2! - x1!) * kx, (y2! - y1!) * 111320);
  }
  return total;
}
const centroidOf = (g: LakeGeometry): [number, number] => {
  const ring = polys(g)[0]![0]!;
  const xs = ring.map((c) => c[0]!), ys = ring.map((c) => c[1]!);
  return [xs.reduce((a, b) => a + b, 0) / xs.length, ys.reduce((a, b) => a + b, 0) / ys.length];
};
const round6 = (g: LakeGeometry): LakeGeometry => JSON.parse(JSON.stringify(g, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v)));

/** A GLO lake at the same place: centre inside the outline or within the match buffer. */
export function gloMatch(outline: LakeGeometry, lakes: GloLake[] = loadGlo(), bufferM = C.gloMatchBufferM.value) {
  const [cx, cy] = centroidOf(outline);
  let best: { lake: GloLake; d: number } | null = null;
  for (const l of lakes) {
    if (Math.abs(l.lon - cx) > 0.05 || Math.abs(l.lat - cy) > 0.05) continue;
    const d = distanceToM(l.lon, l.lat, outline);
    if (d <= bufferM && (!best || d < best.d || (d === best.d && l.maxAreaKm2 > best.lake.maxAreaKm2))) best = { lake: l, d };
  }
  return best ? { gloId: best.lake.id, years: best.lake.years, maxAreaKm2: best.lake.maxAreaKm2, distanceM: Math.round(best.d) } : null;
}

// ---- scan ----
type Body = { id: string; parts: WaterBodyRaw[]; largest: WaterBodyRaw; footprint: LakeGeometry; zone: LakeGeometry; box: Box };
type Box = [number, number, number, number];
const boxOf = (g: LakeGeometry): Box => {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const p of polys(g)) for (const [x, y] of p[0]!) { a = Math.min(a, x!); b = Math.min(b, y!); c = Math.max(c, x!); d = Math.max(d, y!); }
  return [a, b, c, d];
};
const boxesMeet = (p: Box, q: Box) => p[0] <= q[2] && q[0] <= p[2] && p[1] <= q[3] && q[1] <= p[3];
type Removed = { bodyId: string; centroid: [number, number]; areaM2: number; removedBy: string; detail: unknown };
type Thr = { threshold: number | null; separability: number };

export interface ScanOptions {
  start: string;
  end: string;
  /** Scan and report, but send nothing to review. */
  dryRun?: boolean;
  /** Stop after locating, the sanity check and the static filters; nothing is stored. */
  locateOnly?: boolean;
  /** Replace locating values (experiments; recorded in the report). */
  locatingOverride?: Partial<typeof C.locating.value>;
  log?: (s: string) => void;
  /** Stop after the dates in flight (their results are stored); the scan record says interrupted. */
  signal?: AbortSignal;
}

export function tileGrid(lon: number, lat: number): Tile {
  const size = C.tileSizeDeg.value;
  const west = Math.floor(lon / size) * size, south = Math.floor(lat / size) * size;
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return { id: `T${r(west).toFixed(2)}E${r(south).toFixed(2)}N`, west: r(west), south: r(south), east: r(west + size), north: r(south + size) };
}

/** Scene counts (one metadata request). */
export async function estimateScan(tile: Tile, o: Pick<ScanOptions, 'start' | 'end'>) {
  await ensureEarthEngine();
  const dates = await listTileDates(evaluate, tile, o.start, o.end);
  const usable = dates.filter((d) => (d.minCloudyPercent ?? 0) < C.sceneCloudyMax.value);
  const years = [...new Set(usable.map((d) => d.date.slice(0, 4)))];
  return { dates: dates.length, granules: dates.reduce((a, d) => a + d.sceneIds.length, 0), usableDates: usable.length, years: years.length, dateList: usable };
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Everything in the S2 method that shapes a lake-zone histogram (masking, resolution, bins,
 * collections), without the Otsu criteria (those are keyed separately).
 */
const { otsu: _otsu, ...HIST_PARAMS } = PARAMS;
export const DISCOVERY_PARAMS_HASH = contentHash({
  params: HIST_PARAMS, rules: DEFAULT_RULES, csPlus: CS_PLUS,
  collections: { s2: S2_COLLECTION, csPlus: CS_PLUS_COLLECTION, dem: DEM_COLLECTION },
});

/** Lake zone as in the method: footprint + max(min buffer, factor × equivalent radius). */
/**
 * Discovery lake zone (Otsu histogram region), 0.4.0: the footprint plus a fixed ring
 * (zoneBufferM, 75 m). Until 0.3.0 it was footprint + max(150 m, 1 × equivalent radius), about
 * 4× the footprint, so small lakes failed the separability floor. Discovery only: the
 * measurement method's lake zone (registry lakes) is unchanged.
 */
export function zoneOf(footprint: LakeGeometry): LakeGeometry {
  const z = buffer({ type: 'Feature', properties: {}, geometry: footprint } as Parameters<typeof buffer>[0], C.zoneBufferM.value, { units: 'meters', steps: 8 }) as { geometry: unknown } | undefined;
  return round6(z!.geometry as LakeGeometry);
}

/** Footprint (water-count region): an outline + 30 m, rounded like every stored geometry. */
export function footprintOf(outline: LakeGeometry): LakeGeometry {
  const fp = buffer({ type: 'Feature', properties: {}, geometry: outline } as Parameters<typeof buffer>[0], 30, { units: 'meters', steps: 8 }) as { geometry: unknown } | undefined;
  return round6(fp!.geometry as LakeGeometry);
}

/** 0.4.0: a date is a water/no-water decision only if its Otsu split is separable AND at least minWaterThreshold. */
export const waterDecision = (threshold: number | null | undefined) => threshold != null && threshold >= C.minWaterThreshold.value;

export const LOCATING = (o: Partial<typeof C.locating.value> = {}) => ({ ...C.locating.value, ...o, minElevationM: C.minElevationM.value, scaleM: C.detectionScaleM.value });

export async function scanTile(tile: Tile, o: ScanOptions) {
  const log = o.log ?? (() => {});
  const p = DISCOVERY_PARAMS;
  const L = { ...C.locating.value, ...o.locatingOverride };
  if (!o.locatingOverride && L.nirMax !== PARAMS.snowIceNirMin) throw new Error(`locating.nirMax (${L.nirMax}) must equal the method's snow/ice NIR limit (${PARAMS.snowIceNirMin})`);
  await ensureEarthEngine();
  const ee0 = eeUsage();
  const t0 = Date.now();
  const mins = () => ((Date.now() - t0) / 60000).toFixed(1);
  const scan = o.locateOnly ? null : await DiscoveryScanModel.create({
    tileId: tile.id, bbox: [tile.west, tile.south, tile.east, tile.north], configVersion: C.version, config: C,
    period: { start: o.start, end: o.end }, startedAt: new Date(), scenes: {}, bodies: {}, candidates: [], earthEngine: null,
  });
  const scanId = scan ? String(scan._id) : 'locate-only';
  try {
    // 1. dates
    const all = await listTileDates(evaluate, tile, o.start, o.end);
    const cloudy = all.filter((d) => (d.minCloudyPercent ?? 0) >= C.sceneCloudyMax.value);
    const usable = all.filter((d) => !cloudy.includes(d));
    log(`dates: ${all.length} (${cloudy.length} skipped: every granule ≥ ${C.sceneCloudyMax.value}% cloudy)`);
    const { byScene, ...inputs } = await inputVersions(evaluate, usable.flatMap((d) => d.sceneIds));
    log(`inputs: ${inputs.s2Images}/${inputs.granules} Level-2A granules (latest version ${inputs.s2LatestVersion}), ${inputs.csPlusImages} Cloud Score+ (latest ${inputs.csPlusLatestVersion})`);

    // 2. locate, in half-year chunks of window starts (each chunk also reads the 90 days after it)
    const windows: [string, string][] = [];
    for (let ws = o.start; ws < o.end; ws = addDays(ws, L.windowStepDays)) windows.push([ws, addDays(ws, L.windowDays)]);
    const chunks: { from: string; to: string; windows: [string, string][] }[] = [];
    for (let y = Number(o.start.slice(0, 4)); y <= Number(o.end.slice(0, 4)); y++) {
      for (const [from, to] of [[`${y}-01-01`, `${y}-07-01`], [`${y}-07-01`, `${y + 1}-01-01`]] as const) {
        const w = windows.filter(([ws]) => ws >= from && ws < to);
        if (w.length) chunks.push({ from, to, windows: w });
      }
    }
    const minPixels = Math.ceil((0.5 * p.minAreaM2) / C.detectionScaleM.value ** 2);
    const located = await pool(chunks, 3, async (ch) => {
      const ds = usable.filter((d) => d.date >= ch.from && d.date < addDays(ch.to, L.windowDays));
      const run = () => locateBodies(evaluate, tile, ds, { minElevationM: C.minElevationM.value, scaleM: C.detectionScaleM.value, seedMndwiMin: L.seedMndwiMin, nirMax: L.nirMax, windows: ch.windows, minSeedScenes: L.minSeedScenes, minSeedShare: L.minSeedShare, minPixels });
      const r = await withRetry(`locating ${ch.from}..${ch.to}`, run, log);
      log(`located ${ch.from}..${ch.to}: ${r.bodies.length} outlines from ${ds.length} dates (${r.tooSmall} pieces too small) [${mins()} min]`);
      return r;
    });
    // Steep outlines are dropped BEFORE merging (0.3.0): lakes sit on flat ground, so wet snow and
    // shadow on steep slopes cannot glue lakes together, and a growing lake stays one body.
    const locatedAll = located.flatMap((r) => r.bodies);
    const isSteep = (q: WaterBodyRaw) => q.slopeMedian !== null && q.slopeMedian > p.maxMedianSlopeDeg;
    const raw = locatedAll.filter((q) => !isSteep(q));
    const steepOutlines = locatedAll.length - raw.length;
    log(`outlines: ${locatedAll.length} located, ${steepOutlines} dropped as steep (median slope > ${p.maxMedianSlopeDeg}°), ${raw.length} merged`);
    const tooSmallPieces = located.reduce((a, r) => a + r.tooSmall, 0);

    // 3. merge into bodies, largest outline first: an outline joins the first body whose LARGEST
    // outline it overlaps (never by chaining through other outlines, which joined lakes to
    // kilometres of wet snow). Ties broken by the first vertex so the order is reproducible.
    // Footprint = largest outline + 30 m.
    const bodies: Body[] = [];
    const firstVertex = (g: LakeGeometry) => polys(g)[0]![0]![0]!;
    const ordered = [...raw].sort((a, c) => c.pixels - a.pixels || firstVertex(a.geometry)[0]! - firstVertex(c.geometry)[0]! || firstVertex(a.geometry)[1]! - firstVertex(c.geometry)[1]!);
    for (const b of ordered) {
      const bb = boxOf(b.geometry);
      const hit = bodies.find((x) => boxesMeet(x.box, bb) && booleanIntersects(x.largest.geometry as never, b.geometry as never));
      if (hit) { hit.parts.push(b); continue; }
      const footprint = footprintOf(b.geometry);
      bodies.push({ id: `B${bodies.length + 1}`, parts: [b], largest: b, footprint, zone: zoneOf(footprint), box: bb }); // box = largest outline's
    }
    log(`bodies after merging: ${bodies.length}`);

    // 4. sanity check of the locating step: registry lakes in the tile, and GLO lakes > 0.028 km²
    const tilePoly = { type: 'Polygon', coordinates: [[[tile.west, tile.south], [tile.east, tile.south], [tile.east, tile.north], [tile.west, tile.north], [tile.west, tile.south]]] };
    const registryInTile = await LakeModel.find({ status: 'ACTIVE', referenceGeometry: { $geoIntersects: { $geometry: tilePoly } } }, { _id: 0, lakeId: 1, referenceGeometry: 1 }).lean();
    const registryCheck = registryInTile.map((l) => ({
      lakeId: l.lakeId,
      name: withLakeName({ lakeId: l.lakeId, name: null as string | null }).name,
      found: bodies.some((b) => b.parts.some((q) => booleanIntersects(q.geometry as never, l.referenceGeometry as never))),
    }));
    const gloIn = loadGlo().filter((g) => g.lon >= tile.west && g.lon < tile.east && g.lat >= tile.south && g.lat < tile.north && g.maxAreaKm2 > 0.028);
    const gloElev = new Map((await elevationsAt(evaluate, gloIn.map((g) => ({ id: g.id, lon: g.lon, lat: g.lat })))).map((e) => [e.id, e.elev]));
    const gloRows = gloIn.map((g) => ({
      gloId: g.id, lon: g.lon, lat: g.lat, maxAreaKm2: g.maxAreaKm2, elevationM: gloElev.get(g.id) ?? null,
      found: bodies.some((b) => b.parts.some((q) => distanceToM(g.lon, g.lat, q.geometry) <= C.gloMatchBufferM.value)),
    }));
    const above = gloRows.filter((g) => (g.elevationM ?? 0) >= C.minElevationM.value);
    const locatingCheck = {
      registry: { inTile: registryCheck.length, found: registryCheck.filter((x) => x.found).length, lakes: registryCheck },
      glo: {
        minAreaKm2: 0.028, matchBufferM: C.gloMatchBufferM.value,
        inTile: gloRows.length, found: gloRows.filter((g) => g.found).length,
        aboveFloor: above.length, foundAboveFloor: above.filter((g) => g.found).length,
        missed: gloRows.filter((g) => !g.found),
        /** Every GLO lake > 0.028 km² in the tile, found or not (fate added after the static filters). */
        lakes: gloRows,
      },
    };
    log(`locating check: registry ${locatingCheck.registry.found}/${locatingCheck.registry.inTile}; GLO > 0.028 km² ${locatingCheck.glo.found}/${locatingCheck.glo.inTile} (above ${C.minElevationM.value} m: ${locatingCheck.glo.foundAboveFloor}/${locatingCheck.glo.aboveFloor})`);

    const removed: Removed[] = [];
    const wmean = (b: Body, k: 'slope' | 'upa' | 'elev') => {
      const xs = b.parts.filter((q) => q[k] != null);
      const w = xs.reduce((a, q) => a + q.pixels, 0);
      return w ? xs.reduce((a, q) => a + (q[k] as number) * q.pixels, 0) / w : null;
    };
    /** Pixel-weighted median of the outlines' median slopes. */
    const wmedianSlope = (b: Body) => {
      const xs = b.parts.filter((q) => q.slopeMedian != null).sort((x, y) => x.slopeMedian! - y.slopeMedian!);
      const half = xs.reduce((a, q) => a + q.pixels, 0) / 2;
      let acc = 0;
      for (const q of xs) { acc += q.pixels; if (acc >= half) return q.slopeMedian!; }
      return null;
    };
    const factsOf = (b: Body, maxAreaM2: number, ice: number | null): BodyFacts => {
      const a = areaM2(b.largest.geometry), per = perimeterM(b.largest.geometry);
      return { maxAreaM2, medianSlopeDeg: wmedianSlope(b), upstreamAreaKm2: wmean(b, 'upa'), compactness: per > 0 ? (4 * Math.PI * a) / (per * per) : 0, perennialIceShareNearby: ice };
    };

    // 5. static filters (no Earth Engine): steep, river, elevation ceiling; then the registry
    // (0.4.0: only a body with a located outline touching a registry lake's OUTLINE is that lake)
    const kept: Body[] = [];
    for (const b of bodies) {
      const f = factsOf(b, areaM2(b.largest.geometry), null);
      const c = classifyBody(f, [], p);
      const fail = c.filters.find((x) => (x.name === 'max_median_slope_deg' || x.name === 'not_river') && !x.passed);
      if (fail) { removed.push({ bodyId: b.id, centroid: centroidOf(b.largest.geometry), areaM2: Math.round(f.maxAreaM2), removedBy: fail.name === 'not_river' ? 'river' : 'steep', detail: fail }); continue; }
      const elev = wmean(b, 'elev');
      if (elev !== null && elev > C.maxElevationM.value) { removed.push({ bodyId: b.id, centroid: centroidOf(b.largest.geometry), areaM2: Math.round(f.maxAreaM2), removedBy: 'above_ceiling', detail: { elevationM: Math.round(elev), maxElevationM: C.maxElevationM.value } }); continue; }
      const reg = await findRegistryLakesTouchingOutline({ type: 'MultiPolygon', coordinates: b.parts.flatMap((q) => polys(q.geometry)) } as unknown as LakeGeometry);
      if (reg.length) { removed.push({ bodyId: b.id, centroid: centroidOf(b.largest.geometry), areaM2: Math.round(f.maxAreaM2), removedBy: 'in_registry', detail: reg.map((r) => r.lakeId) }); continue; }
      kept.push(b);
    }
    log(`after steep/river/ceiling/registry: ${kept.length} bodies to follow through time [${mins()} min]`);
    // Did the registry and GLO lakes found by locating survive the static filters? (A registry
    // lake survives if its body is removed only because it is in the registry.)
    const lostBy = new Map(removed.filter((r) => r.removedBy !== 'in_registry').map((r) => [r.bodyId, r.removedBy]));
    const fateOf = (hits: Body[]) => (hits.length === 0 ? 'not_located' : hits.some((b) => !lostBy.has(b.id)) ? 'survived' : `removed_${lostBy.get(hits[0]!.id)}`);
    for (const l of locatingCheck.registry.lakes) {
      const g = registryInTile.find((x) => x.lakeId === l.lakeId)!.referenceGeometry;
      (l as Record<string, unknown>)['fate'] = fateOf(bodies.filter((b) => b.parts.some((q) => booleanIntersects(q.geometry as never, g as never))));
    }
    for (const g of gloRows) (g as Record<string, unknown>)['fate'] = fateOf(bodies.filter((b) => b.parts.some((q) => distanceToM(g.lon, g.lat, q.geometry) <= C.gloMatchBufferM.value)));
    const survived = {
      registry: locatingCheck.registry.lakes.filter((l) => (l as Record<string, unknown>)['fate'] === 'survived').length,
      glo: gloRows.filter((g) => (g as Record<string, unknown>)['fate'] === 'survived').length,
      gloLost: gloRows.filter((g) => (g as Record<string, unknown>)['fate'] !== 'survived'),
    };
    Object.assign(locatingCheck.registry, { survived: survived.registry });
    Object.assign(locatingCheck.glo, { survived: survived.glo, lost: survived.gloLost });
    log(`survived the filters: registry ${survived.registry}/${locatingCheck.registry.inTile}; GLO > 0.028 km² ${survived.glo}/${locatingCheck.glo.inTile}`);
    if (o.locateOnly) {
      const byFilter: Record<string, number> = {};
      for (const r of removed) byFilter[r.removedBy] = (byFilter[r.removedBy] ?? 0) + 1;
      const ee1 = eeUsage();
      return {
        locateOnly: true, tile, inputs, locating: { ...L, minElevationM: C.minElevationM.value, scaleM: C.detectionScaleM.value }, locatingCheck,
        bodies: { locatedOutlines: locatedAll.length, steepOutlinesDropped: steepOutlines, tooSmallPiecesAtLocating: tooSmallPieces, merged: bodies.length, removedByFilter: byFilter, toFollow: kept.length },
        toFollow: kept.map((b) => ({ bodyId: b.id, centroid: centroidOf(b.largest.geometry), areaM2: Math.round(areaM2(b.largest.geometry)), medianSlopeDeg: wmedianSlope(b), elev: wmean(b, 'elev'), glo: gloMatch(b.largest.geometry) })),
        // Every merged body's located outlines and what happened to it (for comparing locating settings by overlap).
        outlines: bodies.map((b) => ({
          bodyId: b.id, fate: removed.find((r) => r.bodyId === b.id)?.removedBy ?? 'follow',
          geometry: { type: 'MultiPolygon', coordinates: b.parts.flatMap((q) => polys(q.geometry)) },
          // the body's footprint (largest outline + 30 m) and zone, exactly as a scan uses them
          footprint: b.footprint, zone: b.zone,
        })),
        earthEngine: { requests: ee1.calls - ee0.calls, failures: ee1.failures - ee0.failures }, minutes: +mins(),
      };
    }

    // 6. per date and body: Otsu over the lake zone, then counts in the footprint at that
    // threshold. Resumable per (date, body): rows are stored keyed by the body's GEOMETRY
    // (discovery_bodies), so a rerun reuses every pair already stored, even when locating returns
    // a different body set, and computes only the missing pairs. A computation that still fails
    // after retries is a gap (no_result for those pairs), never an abort.
    const thr = new Map<string, Thr>(); // `${bodyId}|${date}`
    const stats = new Map<string, SceneRow[]>();
    const keyOf = new Map(kept.map((b) => [b.id, bodyKeyOf(b.footprint, b.zone)]));
    const idsOf = new Map<string, string[]>(); // bodyKey -> body IDs (one, unless two bodies share a geometry)
    for (const b of kept) { const k = keyOf.get(b.id)!.bodyKey; idsOf.set(k, [...(idsOf.get(k) ?? []), b.id]); }
    const bodyOfKey = new Map(kept.map((b) => [keyOf.get(b.id)!.bodyKey, b]));
    let dateStep = { pairsStoredEarlier: 0, pairsComputed: 0, pairsHistogramsFromDisk: 0, datesComputed: 0, gaps: [] as { date: string; stage: string; error: string; bodies: number }[] };
    if (kept.length) {
      const known = new Set((await DiscoveryBodyModel.find({ _id: { $in: [...idsOf.keys()] } }, { _id: 1 }).lean()).map((x) => x._id));
      log(`bodies: ${idsOf.size} distinct geometries, ${known.size} followed by an earlier scan, ${idsOf.size - known.size} new`);
      await DiscoveryBodyModel.bulkWrite(kept.filter((b) => !known.has(keyOf.get(b.id)!.bodyKey)).map((b) => ({
        updateOne: { filter: { _id: keyOf.get(b.id)!.bodyKey }, update: { $setOnInsert: { tileId: tile.id, fullHash: keyOf.get(b.id)!.fullHash, footprint: b.footprint, zone: b.zone, firstSeenAt: new Date() } }, upsert: true },
      })));
      const r = await runDates({
        ctx: { tileId: tile.id, discoveryVersion: DISCOVERY_ROWS_VERSION, s2MethodVersion: S2_METHOD_VERSION, paramsHash: DISCOVERY_PARAMS_HASH, otsuParams: PARAMS.otsu },
        dates: usable.map((d) => ({ date: d.date, sceneIds: d.sceneIds, inputs: d.sceneIds.map((id) => ({ sceneId: id, ...(byScene.get(id) ?? { s2ProductId: null, csPlusGenerated: null, csPlusModelVersion: null }) })) })),
        bodyKeys: [...idsOf.keys()],
        fetch: {
          histograms: async (ds) => (await zoneHistograms(evaluate, tile, ds.map((d) => ({ date: d.date, sceneIds: d.sceneIds, zones: d.bodyKeys.map((k) => ({ id: k, zone: bodyOfKey.get(k)!.zone })) }))))
            .map((x) => ({ date: x.date, bodyKey: x.bodyId, hist: x.hist })),
          counts: async (ds) => (await bodyDateStats(evaluate, tile, ds.map((d) => ({ date: d.date, sceneIds: d.sceneIds, bodies: d.bodies.map((x) => ({ id: x.bodyKey, footprint: bodyOfKey.get(x.bodyKey)!.footprint, threshold: x.threshold })) }))))
            .map(({ bodyId, ...c }) => ({ ...c, bodyKey: bodyId })),
        },
        histogram: PARAMS.histogram, otsuCriteria: PARAMS.otsu, histogramRoot: histogramRoot(),
        signal: o.signal, log, progressEvery: 10,
        maxDatesPerRequest: 1, // one date per Earth Engine request: multi-date requests timed out (Phase 4.6b pilots)
      });
      const add = (bodyId: string, row: SceneRow) => { const xs = stats.get(bodyId); if (xs) xs.push(row); else stats.set(bodyId, [row]); };
      for (const [date, rows] of r.results) {
        for (const row of rows) {
          const { bodyKey, threshold, separability, ...counts } = row;
          for (const id of idsOf.get(bodyKey) ?? []) {
            thr.set(`${id}|${date}`, { threshold, separability });
            add(id, sceneState({ date, ...counts, separable: waterDecision(threshold) }, p)); // below the threshold floor = no water decision
          }
        }
      }
      for (const [date, keys] of r.failed) for (const k of keys) for (const id of idsOf.get(k) ?? []) add(id, noResultRow(date));
      dateStep = { pairsStoredEarlier: r.pairsStoredEarlier, pairsComputed: r.pairsComputed, pairsHistogramsFromDisk: r.pairsHistogramsFromDisk, datesComputed: r.datesComputed, gaps: r.gaps };
    }
    const years = [...new Set(usable.map((d) => Number(d.date.slice(0, 4))))];
    const lastFullYear = Math.min(new Date(o.end).getUTCFullYear() - 1, Math.max(...years));
    const summer = usable.filter((d) => d.date.startsWith(String(lastFullYear)) && [7, 8, 9, 10].includes(Number(d.date.slice(5, 7))));
    const ice = new Map<string, number | null>();
    if (kept.length && summer.length) {
      const r = await withRetry('glacier context', () => bodyGlacierContext(evaluate, tile, summer, kept.map((b) => ({ id: b.id, footprint: b.footprint })), { perennialShare: C.glacier.value.perennialIceShare, adjacencyM: C.glacier.value.adjacencyM }), log);
      for (const x of r) ice.set(x.bodyId, x.perennialIceShare ?? null);
    }

    // 7. classify
    const survivors: { b: Body; c: ReturnType<typeof classifyBody>; facts: BodyFacts; rows: SceneRow[] }[] = [];
    for (const b of kept) {
      const rows = (stats.get(b.id) ?? []).sort((x, y) => x.date.localeCompare(y.date));
      const maxAreaM2 = maxWaterAreaM2(rows, DISCOVERY_RULES);
      const facts = factsOf(b, maxAreaM2, ice.get(b.id) ?? null);
      const c = classifyBody(facts, rows, p, DISCOVERY_RULES);
      if (c.removedBy) removed.push({ bodyId: b.id, centroid: centroidOf(b.largest.geometry), areaM2: Math.round(maxAreaM2), removedBy: c.removedBy, detail: { filters: c.filters.filter((x) => !x.passed), summary: c.summary } });
      else survivors.push({ b, c, facts, rows });
    }
    survivors.sort((x, y) => (x.c.type === y.c.type ? 0 : x.c.type === 'EMERGING' ? -1 : 1)); // EMERGING first (log order only)
    log(`candidates: ${survivors.length} (${survivors.filter((s) => s.c.type === 'EMERGING').length} EMERGING) [${mins()} min]`);

    // 8. evidence outlines, GLO check, send to review
    const datedBy = new Map(usable.map((d) => [d.date, d]));
    const outlines = new Map<string, { geometry: LakeGeometry | null; pixels: number }>();
    const reqs = survivors.flatMap((s) => s.c.evidenceDates.map((date) => ({ key: `${s.b.id}|${date}`, sceneIds: datedBy.get(date)!.sceneIds, threshold: thr.get(`${s.b.id}|${date}`)!.threshold!, footprint: s.b.footprint })));
    for (let i = 0; i < reqs.length; i += 30) {
      for (const r of await withRetry(`evidence outlines ${i}`, () => evidenceOutlines(evaluate, tile, reqs.slice(i, i + 30)), log)) outlines.set(r.key, { geometry: r.geometry ? canonicalRings(r.geometry) : null, pixels: Number(r.pixels ?? 0) });
    }
    const locating = LOCATING(o.locatingOverride);
    const results: Record<string, unknown>[] = [];
    for (const s of survivors) {
      const latest = [...s.c.evidenceDates].reverse().map((d) => outlines.get(`${s.b.id}|${d}`)?.geometry).find((g) => g);
      const glo = gloMatch(latest ?? s.b.largest.geometry);
      const inventory: CandidateInventory = glo ? 'in_glo_not_registry' : 'not_in_glo_or_registry';
      const elev = wmean(s.b, 'elev');
      const discovery = {
        scanId, tileId: tile.id, scannedAt: new Date().toISOString(), configVersion: C.version, summary: s.c.summary,
        iceCoveredExtent: { label: ICE_COVERED_LABEL, series: s.c.iceCoveredExtent },
        maxAreaM2: Math.round(s.facts.maxAreaM2), elevationM: elev === null ? null : Math.round(elev), inventory, glo, locating,
      };
      const detections: Detection[] = [];
      const evidence: { date: string; granules: string[]; areaM2: number; areaBound: string; status: string; threshold: number }[] = [];
      for (const date of s.c.evidenceDates) {
        const out = outlines.get(`${s.b.id}|${date}`);
        const row = s.rows.find((r) => r.date === date)!;
        if (!out?.geometry || !out.pixels) continue;
        const ob = observationFor(tile, scanId, s.b, datedBy.get(date)!, thr.get(`${s.b.id}|${date}`)!, row, round6(out.geometry), out.pixels);
        detections.push({ type: s.c.type!, filterResults: s.c.filters as FilterResult[], observation: ob as never });
        evidence.push({ date, granules: ob.method.params.granules, areaM2: ob.areaM2, areaBound: ob.areaBound, status: ob.status, threshold: ob.threshold.value });
      }
      // Area over time: every May–November water date (counts at that date's Otsu threshold in the
      // footprint); a date with more than exactMaxObscuredShare of the footprint hidden is a lower bound.
      // December–April water dates are the separate ice-covered extent series (not open water).
      const areaSeries = s.rows.filter((r) => r.state === 'water' && DISCOVERY_RULES.seasonMonths.includes(Number(r.date.slice(5, 7))))
        .map((r) => ({ date: r.date, areaM2: Math.round(r.areaM2), sigmaM2: Math.round(r.sigmaM2), lowerBound: r.total > 0 && r.obscured / r.total > DISCOVERY_RULES.exactMaxObscuredShare }));
      const outcomes: string[] = [];
      let candidateId: string | null = null;
      if (!o.dryRun) {
        for (const det of detections) {
          const r = await ingestDetection(det);
          outcomes.push(r.outcome);
          if ('candidateId' in r) candidateId = r.candidateId;
        }
        if (candidateId && outcomes.some((x) => x === 'created' || x === 'appended')) {
          await CandidateModel.updateOne({ _id: new mongoose.Types.ObjectId(candidateId) }, { $set: { discovery } });
        }
      }
      results.push({ bodyId: s.b.id, type: s.c.type, inventory, candidateId, outcomes: [...new Set(outcomes)], observations: detections.length, centroid: centroidOf(latest ?? s.b.largest.geometry), maxAreaM2: Math.round(s.facts.maxAreaM2), elevationM: discovery.elevationM, glo, summary: s.c.summary, facts: s.facts, evidenceDates: s.c.evidenceDates, evidence, areaSeries, iceCoveredExtent: discovery.iceCoveredExtent });
    }

    const byFilter: Record<string, number> = {};
    for (const r of removed) byFilter[r.removedBy] = (byFilter[r.removedBy] ?? 0) + 1;
    const thrValues = [...thr.values()];
    const scenes = {
      inputs, dates: all.length, skippedCloudy: cloudy.length, used: usable.length, bodyDates: thrValues.length, bodyDatesNotSeparable: thrValues.filter((t) => t.threshold === null).length, bodyDatesBelowThresholdFloor: thrValues.filter((t) => t.threshold !== null && !waterDecision(t.threshold)).length,
      pairsStoredEarlier: dateStep.pairsStoredEarlier, pairsComputed: dateStep.pairsComputed, pairsHistogramsFromDisk: dateStep.pairsHistogramsFromDisk, datesComputed: dateStep.datesComputed,
      // (date, bodies) with no result (Earth Engine failed after retries): gaps, recorded per date in discovery_dates.
      gaps: dateStep.gaps,
    };
    const bodySummary = { locatedOutlines: locatedAll.length, steepOutlinesDropped: steepOutlines, tooSmallPiecesAtLocating: tooSmallPieces, merged: bodies.length, removedByFilter: byFilter, candidates: survivors.length };
    const ee1 = eeUsage();
    const earthEngine = { requests: ee1.calls - ee0.calls, failures: ee1.failures - ee0.failures, seconds: Math.round((ee1.totalMs - ee0.totalMs) / 1000) };
    await DiscoveryScanModel.updateOne({ _id: scan!._id }, {
      $set: { finishedAt: new Date(), scenes, bodies: { ...bodySummary, removed, locating, locatingCheck, followed: kept.map((b) => ({ id: b.id, bodyKey: keyOf.get(b.id)!.bodyKey })) }, candidates: results, earthEngine },
    });
    return { scanId, tile, dryRun: !!o.dryRun, locating, scenes, bodies: bodySummary, locatingCheck, removed, candidates: results, earthEngine };
  } catch (err) {
    if (scan) await DiscoveryScanModel.updateOne({ _id: scan._id }, { $set: { finishedAt: new Date(), error: (err as Error).message } });
    throw err;
  }
}

/** A candidate observation with the same provenance rules as a measurement. */
function observationFor(tile: Tile, scanId: string, b: Body, d: { date: string; sceneIds: string[] }, t: Thr, row: SceneRow, outline: LakeGeometry, pixels: number) {
  const area = pixels * PARAMS.resolutionM ** 2;
  const per = perimeterM(outline);
  const sigma = 0.5 * per * PARAMS.edgeResolutionM;
  const obscuredShare = row.total ? row.obscured / row.total : 0;
  const partial = obscuredShare > 0.1;
  return {
    sensor: 'S2',
    acquiredAt: new Date(`${d.date}T00:00:00Z`),
    sceneId: d.sceneIds[0]!,
    areaM2: area,
    uncertainty: { pixelCount: pixels, resolutionM: PARAMS.resolutionM, edgeResolutionM: PARAMS.edgeResolutionM, areaUncertaintyM2: sigma, nearResolutionLimit: pixels < PARAMS.nearLimitPixels || sigma / area > PARAMS.nearLimitRelativeUncertainty },
    threshold: { index: 'MNDWI', value: t.threshold!, method: 'otsu', bufferM: C.zoneBufferM.value },
    method: {
      name: METHOD.name, version: METHOD.version,
      params: {
        scanId, tileId: tile.id, config: C.version, granules: d.sceneIds, separability: t.separability, bodyId: b.id,
        thresholdSource: 'Otsu over the clear MNDWI of the body\'s lake zone (footprint + max(150 m, 1 × equivalent radius)) at 10 m, Level-2A + Cloud Score+ masking',
        locating: LOCATING(),
        footprintObscuredShare: obscuredShare, footprintSnowIceShare: row.total ? row.snow / row.total : 0,
      },
    },
    maskedFractions: { cloud: null, cloudShadow: null, snowIce: row.total ? row.snow / row.total : 0, terrainShadow: null, noData: null, layover: null, radarShadow: null },
    cloudFraction: null,
    status: partial ? 'partial' : 'ok',
    reason: null,
    reasons: [],
    flags: { touchesBufferEdge: false, touchesMask: partial, indexDisagreement: false },
    waterGeometry: outline,
    waterIndex: 'MNDWI',
    areaBound: partial ? 'lower_bound' : 'exact',
  };
}
