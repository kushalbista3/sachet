/**
 * Discovery scan: Earth Engine side (all ee.* for discovery lives here). A tile is scanned in
 * stages; every stage is a small number of batched requests:
 *   1. listTileDates      scene metadata per UTC date (all months)
 *   2. locateBodies       WHERE to look: pixels that were bright in MNDWI and dark in NIR in
 *                         enough clear scenes within some 90-day window (fixed, permissive; it
 *                         never measures water) -> outlines with slope / drainage / elevation
 *   3. zoneHistograms     per date and body: MNDWI histogram over the body's lake zone (Otsu in
 *                         Node, as the measurement method does)
 *   4. bodyDateStats      per date and body, at that body's Otsu threshold: water / clear /
 *                         snow-ice / obscured pixel counts at 10 m in the footprint
 *      bodyGlacierContext perennial ice near each body (most recent full year, July–October)
 *      evidenceOutlines   water outlines for chosen (date, body) pairs
 *      elevationsAt       DEM elevation at points (sanity check against GLO)
 * Masking is the current method's (Level-2A + Cloud Score+, NIR+NDSI snow/ice, terrain shadow).
 */
import ee from '@google/earthengine';
import type { LakeGeometry } from '@sachet/shared';
import { maskImage, type Evaluator } from '../s2/measureS2.js';
import { CS_PLUS_COLLECTION, DEFAULT_RULES, DEM_COLLECTION, PARAMS, S2_COLLECTION } from '../s2/params.js';

const MERIT_HYDRO = 'MERIT/Hydro/v1_0_1';
const LONG = 280_000;

export interface Tile {
  id: string;
  west: number;
  south: number;
  east: number;
  north: number;
}

/** The tile of the grid (size in degrees, aligned to multiples of the size) containing a point. */
export function tileFor(lon: number, lat: number, sizeDeg: number): Tile {
  const west = Math.floor(lon / sizeDeg) * sizeDeg;
  const south = Math.floor(lat / sizeDeg) * sizeDeg;
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return { id: `T${r(west).toFixed(2)}E${r(south).toFixed(2)}N`, west: r(west), south: r(south), east: r(west + sizeDeg), north: r(south + sizeDeg) };
}

const rect = (t: Tile) => ee.Geometry.Rectangle([t.west, t.south, t.east, t.north], null, false);

/**
 * Every discovery reduction runs in the tile's UTM zone (northern hemisphere), so pixels are
 * true squares of the given scale. Without a crs, Earth Engine reduces a mosaic in degrees: at
 * 28°N a "20 m" pixel is about 17.7 × 20 m and pixel counts × scale² overstate area by ~13 %.
 */
export function tileCrs(t: Tile): string {
  const zone = Math.floor(((t.west + t.east) / 2 + 180) / 6) + 1;
  return `EPSG:326${String(zone).padStart(2, '0')}`;
}

export interface TileDate {
  date: string;
  sceneIds: string[];
  maxCloudyPercent: number | null;
  minCloudyPercent: number | null;
}

/** Stage 1: every UTC date with Level-2A granules over the tile, grouped by date. */
export async function listTileDates(evaluate: Evaluator, tile: Tile, start: string, end: string): Promise<TileDate[]> {
  const rows = await evaluate<[string, number, number | null][]>(() =>
    ee.ImageCollection(S2_COLLECTION).filterBounds(rect(tile)).filterDate(start, end)
      .reduceColumns(ee.Reducer.toList(3), ['system:index', 'system:time_start', 'CLOUDY_PIXEL_PERCENTAGE'])
      .get('list'),
    LONG,
  );
  const by = new Map<string, TileDate>();
  for (const [id, t, c] of rows) {
    const r = { id, t, c };
    const date = new Date(r.t).toISOString().slice(0, 10);
    const d = by.get(date) ?? { date, sceneIds: [], maxCloudyPercent: null, minCloudyPercent: null };
    d.sceneIds.push(r.id);
    if (typeof r.c === 'number') {
      d.maxCloudyPercent = Math.max(d.maxCloudyPercent ?? r.c, r.c);
      d.minCloudyPercent = Math.min(d.minCloudyPercent ?? r.c, r.c);
    }
    by.set(date, d);
  }
  return [...by.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * What the inputs are, per granule: the Level-2A PRODUCT_ID (ESA product: processing baseline and
 * generation time; it changes only when ESA reprocesses) and the Cloud Score+ image's
 * DATE_PRODUCT_GENERATED and MODEL_VERSION. These identify content and are part of every
 * per-date cache key (`byScene`; not stored on the scan record).
 * The latest system:version is recorded too, but it is NOT a content version: on 28 Sep 2026
 * every image in both collections carried the same value, and it moved from ~20:21 to ~21:21 UTC
 * with no content change (a catalog-wide restamp). Keying on it made every rerun recompute
 * everything.
 */
export async function inputVersions(evaluate: Evaluator, sceneIds: string[]) {
  const r = await evaluate<{ s2: [string, number, string | null][]; cs: [string, number, string | null, string | null][] }>(() => {
    const f = ee.Filter.inList('system:index', sceneIds);
    const cols = (id: string, props: string[]) => ee.ImageCollection(id).filter(f).reduceColumns(ee.Reducer.toList(props.length), props).get('list');
    return ee.Dictionary({
      s2: cols(S2_COLLECTION, ['system:index', 'system:version', 'PRODUCT_ID']),
      cs: cols(CS_PLUS_COLLECTION, ['system:index', 'system:version', 'DATE_PRODUCT_GENERATED', 'MODEL_VERSION']),
    });
  }, LONG);
  const iso = (xs: { 1: number }[]) => (xs.length ? new Date(Math.max(...xs.map((x) => x[1])) / 1000).toISOString() : null);
  const s2 = new Map(r.s2.map((x) => [x[0], x[2] ?? null]));
  const cs = new Map(r.cs.map((x) => [x[0], { generated: x[2] ?? null, model: x[3] ?? null }]));
  const byScene = new Map(sceneIds.map((id) => [id, { s2ProductId: s2.get(id) ?? null, csPlusGenerated: cs.get(id)?.generated ?? null, csPlusModelVersion: cs.get(id)?.model ?? null }]));
  return { granules: sceneIds.length, s2Images: r.s2.length, s2LatestVersion: iso(r.s2), csPlusImages: r.cs.length, csPlusLatestVersion: iso(r.cs), byScene };
}

/** Per-date image: mndwi, nir (reflectance), water-eligible clear pixels, snow/ice, obscured; granules masked first, then mosaicked. */
function dateImage(tile: Tile, sceneIds: string[]) {
  const region = rect(tile);
  const prep = (i: unknown) => {
    const img = ee.Image(i);
    const m = maskImage(img, region, DEFAULT_RULES);
    const obscuring = m.select('obscuring');
    const snow = m.select('snowIcePx').and(obscuring.not());
    const clear = obscuring.not().and(snow.not());
    return img.normalizedDifference(['B3', 'B11']).rename('mndwi')
      .addBands(img.select('B8').divide(10000).rename('nir'))
      .addBands(clear.rename('clear')).addBands(snow.rename('snow')).addBands(obscuring.rename('obscured'))
      .updateMask(img.select('B3').mask());
  };
  // Images are selected by system:index (a computed image ID cannot be passed to ee.Image).
  return ee.ImageCollection(S2_COLLECTION).filterBounds(region).filter(ee.Filter.inList('system:index', sceneIds)).map(prep).mosaic();
}

function highGround(minElevationM: number) {
  const dem = ee.ImageCollection(DEM_COLLECTION).select('DEM').mosaic();
  return dem.gte(minElevationM);
}

export interface WaterBodyRaw {
  geometry: LakeGeometry;
  pixels: number;
  /** Mean slope (degrees) of the outline's pixels. */
  slope: number | null;
  /** Median slope (degrees) of the outline's pixels (the steep filter uses this). */
  slopeMedian: number | null;
  upa: number | null;
  elev: number | null;
}

/**
 * Earth Engine may start the same ring at a different vertex, and list holes in a different
 * order, on repeated calls. Start every ring at its lowest (lon, then lat) vertex and sort holes
 * and polygons, so the same inputs give identical outlines.
 */
export function canonicalRings(g: LakeGeometry): LakeGeometry {
  const ring = (r: number[][]) => {
    const open = r.length > 1 && r[0]![0] === r.at(-1)![0] && r[0]![1] === r.at(-1)![1] ? r.slice(0, -1) : r.slice();
    let k = 0;
    for (let i = 1; i < open.length; i++) if (open[i]![0]! < open[k]![0]! || (open[i]![0] === open[k]![0] && open[i]![1]! < open[k]![1]!)) k = i;
    const rot = [...open.slice(k), ...open.slice(0, k)];
    return [...rot, rot[0]!];
  };
  // Outer ring first, then holes (and polygons of a MultiPolygon) in order of their first vertex.
  const byStart = (a: number[][], b: number[][]) => a[0]![0]! - b[0]![0]! || a[0]![1]! - b[0]![1]!;
  const poly = (p: number[][][]) => { const [outer, ...holes] = p.map(ring); return [outer!, ...holes.sort(byStart)]; };
  const c = g.coordinates as unknown as number[][][] | number[][][][];
  return (g.type === 'Polygon'
    ? { type: 'Polygon', coordinates: poly(c as number[][][]) }
    : { type: 'MultiPolygon', coordinates: (c as number[][][][]).map(poly).sort((a, b) => byStart(a[0]!, b[0]!)) }) as unknown as LakeGeometry;
}

export interface LocateParams {
  minElevationM: number;
  scaleM: number;
  /** A seed pixel: clear, MNDWI > seedMndwiMin and NIR reflectance < nirMax. */
  seedMndwiMin: number;
  nirMax: number;
  /** Windows [start, end) as ISO dates; a pixel is located if in any window it is a seed in >= minSeedScenes clear scenes and >= minSeedShare of them. */
  windows: [string, string][];
  minSeedScenes: number;
  minSeedShare: number;
  minPixels: number;
}

/**
 * Stage 2: where to look. Per date (in time order) seed and clear counts are accumulated once;
 * a window's counts are differences of the cumulative images, so each date is computed once.
 * Only above the elevation floor. This step never measures water: every water decision and
 * area comes from the per-body Otsu (stages 3–4).
 */
export async function locateBodies(evaluate: Evaluator, tile: Tile, dates: { date: string; sceneIds: string[] }[], o: LocateParams): Promise<{ bodies: WaterBodyRaw[]; tooSmall: number }> {
  const raw = await evaluate<{ bodies: { geometry: LakeGeometry; properties: Record<string, number | null> }[]; tooSmall: number }>(() => {
    const region = rect(tile);
    const high = highGround(o.minElevationM);
    const sorted = [...dates].sort((a, b) => a.date.localeCompare(b.date));
    // cum[i] = counts over dates[0..i-1]
    const cum: any[] = [ee.Image.constant([0, 0]).rename(['seed', 'clear']).toUint16()];
    for (const d of sorted) {
      const im = dateImage(tile, d.sceneIds);
      const clear = im.select('clear');
      const seed = clear.and(im.select('mndwi').gt(o.seedMndwiMin)).and(im.select('nir').lt(o.nirMax));
      cum.push(cum.at(-1).add(ee.Image.cat([seed, clear]).unmask(0).rename(['seed', 'clear']).toUint16()));
    }
    let located = ee.Image(0);
    for (const [ws, we] of o.windows) {
      const i = sorted.findIndex((d) => d.date >= ws);
      let j = sorted.length;
      for (let k = sorted.length - 1; k >= 0; k--) if (sorted[k]!.date < we) { j = k + 1; break; }
      if (i < 0 || j - i < o.minSeedScenes) continue;
      const w = cum[j].subtract(cum[i]);
      const seedN = w.select('seed'), clearN = w.select('clear');
      located = located.or(seedN.gte(o.minSeedScenes).and(seedN.divide(clearN.max(1)).gte(o.minSeedShare)));
    }
    const isWater = located.and(high).selfMask();
    const dem = ee.ImageCollection(DEM_COLLECTION).select('DEM').mosaic();
    const slope = ee.Terrain.slope(dem.setDefaultProjection(ee.Image(ee.ImageCollection(DEM_COLLECTION).first()).projection())).rename('slope');
    const upa = ee.Image(MERIT_HYDRO).select('upa').rename('upa');
    const stack = isWater.toInt().rename('label').addBands(slope).addBands(upa).addBands(dem.rename('elev')).addBands(slope.rename('slopeMedianIn')).addBands(ee.Image.constant(1).rename('countIn'));
    const vectors = stack.reduceToVectors({
      geometry: region, crs: tileCrs(tile), scale: o.scaleM, geometryType: 'polygon', eightConnected: true, labelProperty: 'label',
      // pixels = exact count of the outline's pixels (an area-derived count wobbles at the size floor)
      reducer: ee.Reducer.mean().forEach(['slope', 'upa', 'elev'])
        .combine({ reducer2: ee.Reducer.median().setOutputs(['slopeMedian']), sharedInputs: false })
        .combine({ reducer2: ee.Reducer.count().setOutputs(['pixels']), sharedInputs: false }),
      maxPixels: 1e10, tileScale: 4,
    });
    const withCount = vectors;
    const big = withCount.filter(ee.Filter.gte('pixels', o.minPixels));
    return ee.Dictionary({
      bodies: big.toList(5000).map((f: unknown) => ee.Dictionary({ geometry: ee.Feature(f).geometry(1).transform('EPSG:4326', 1), properties: ee.Feature(f).toDictionary() })),
      tooSmall: withCount.filter(ee.Filter.lt('pixels', o.minPixels)).size(),
    });
  }, LONG);
  return {
    tooSmall: raw.tooSmall,
    bodies: raw.bodies.map((b) => ({ geometry: canonicalRings(b.geometry), pixels: Number(b.properties['pixels']), slope: b.properties['slope'] ?? null, slopeMedian: b.properties['slopeMedian'] ?? null, upa: b.properties['upa'] ?? null, elev: b.properties['elev'] ?? null })),
  };
}

/**
 * Stage 3: per date and listed body, the MNDWI histogram over the body's lake zone (clear pixels
 * only, 10 m), the same histogram the measurement method uses for Otsu. Each date lists its own
 * bodies (a resumed scan asks only for the bodies it is missing). Missing/empty -> [] per body.
 */
export async function zoneHistograms(evaluate: Evaluator, tile: Tile, dates: { date: string; sceneIds: string[]; zones: { id: string; zone: LakeGeometry }[] }[]) {
  const h = PARAMS.histogram;
  return evaluate<{ date: string; bodyId: string; hist: unknown }[]>(() => {
    const per = dates.map((d) => {
      const fc = ee.FeatureCollection(d.zones.map((z) => ee.Feature(ee.Geometry(z.zone), { bodyId: z.id })));
      const im = dateImage(tile, d.sceneIds);
      const mndwi = im.select('mndwi').updateMask(im.select('clear'));
      return mndwi.reduceRegions({ collection: fc, reducer: ee.Reducer.fixedHistogram(h.min, h.max, h.bins).unweighted(), crs: tileCrs(tile), scale: PARAMS.resolutionM, tileScale: 4 })
        .map((f: any) => ee.Feature(null, { date: d.date, bodyId: f.get('bodyId'), hist: ee.Algorithms.If(f.get('histogram'), f.get('histogram'), ee.List([])) }));
    });
    return ee.FeatureCollection(per).flatten().toList(100000).map((f: unknown) => ee.Feature(f).toDictionary());
  }, LONG);
}

export interface BodyDateStat {
  bodyId: string;
  date: string;
  water: number;
  clear: number;
  snow: number;
  obscured: number;
  total: number;
}

/**
 * Stage 4: per date and body, pixel counts at 10 m inside the body's footprint, with water at that
 * body's own Otsu threshold for that date (null = not separable: water is not counted).
 */
export async function bodyDateStats(
  evaluate: Evaluator,
  tile: Tile,
  dates: { date: string; sceneIds: string[]; bodies: { id: string; footprint: LakeGeometry; threshold: number | null }[] }[],
): Promise<BodyDateStat[]> {
  const rows = await evaluate<Record<string, unknown>[]>(() => {
    const per = dates.map((d) => {
      const im = dateImage(tile, d.sceneIds);
      const base = ee.Image.cat([im.select('clear'), im.select('snow'), im.select('obscured'), ee.Image(1).rename('total')]).unmask(0);
      const fc = ee.FeatureCollection(d.bodies.map((b) => ee.Feature(ee.Geometry(b.footprint), { bodyId: b.id, thr: b.threshold ?? 2 })));
      return fc.map((f: any) => {
        const water = im.select('mndwi').gt(ee.Number(f.get('thr'))).and(im.select('clear')).unmask(0).rename('water');
        const sums = base.addBands(water).reduceRegion({ reducer: ee.Reducer.sum(), geometry: f.geometry(), crs: tileCrs(tile), scale: PARAMS.resolutionM, maxPixels: 1e9, tileScale: 2 });
        return ee.Feature(null, sums.set('bodyId', f.get('bodyId')).set('date', d.date));
      });
    });
    return ee.FeatureCollection(per).flatten().toList(100000).map((f: unknown) => ee.Feature(f).toDictionary());
  }, LONG);
  return rows.map((r) => ({ bodyId: String(r['bodyId']), date: String(r['date']), water: Number(r['water'] ?? 0), clear: Number(r['clear'] ?? 0), snow: Number(r['snow'] ?? 0), obscured: Number(r['obscured'] ?? 0), total: Number(r['total'] ?? 0) }));
}

/**
 * PILOT (Phase 4.6b): each body's "typical water" core from its located outlines (vectors only,
 * no imagery). Outlines from one half-year locating chunk are disjoint, so the number of outlines
 * covering a pixel is the number of half-year periods in which water was located there. Core =
 * pixels covered at least ceil(max coverage in the body / 2) times, vectorised at 10 m in the
 * tile's UTM zone. `parts` is the body's located outlines as one MultiPolygon.
 */
export async function frequentWaterCores(evaluate: Evaluator, tile: Tile, bodies: { id: string; parts: LakeGeometry }[]) {
  const rows = await evaluate<{ id: string; maxCoverage: number | null; core: LakeGeometry | null; pixels: number | null }[]>(() =>
    ee.List(bodies.map((b) => {
      const polygons = (b.parts.type === 'Polygon' ? [b.parts.coordinates] : b.parts.coordinates) as unknown as number[][][][];
      const fc = ee.FeatureCollection(polygons.map((p) => ee.Feature(ee.Geometry.Polygon(p, null, false), { one: 1 })));
      const region = fc.geometry(1).bounds(1);
      const cov = fc.reduceToImage(['one'], ee.Reducer.sum()).unmask(0).rename('cov');
      const opts = { geometry: region, crs: tileCrs(tile), scale: PARAMS.resolutionM, maxPixels: 1e9 };
      const maxCov = ee.Number(cov.reduceRegion({ reducer: ee.Reducer.max(), ...opts }).get('cov'));
      const core = cov.gte(maxCov.divide(2).ceil()).and(cov.gt(0)).selfMask().rename('core');
      const vec = core.toInt().reduceToVectors({ ...opts, geometryType: 'polygon', eightConnected: true });
      return ee.Dictionary({
        id: b.id, maxCoverage: maxCov,
        core: ee.Algorithms.If(vec.size().gt(0), vec.geometry(1).transform('EPSG:4326', 1), null),
        pixels: core.reduceRegion({ reducer: ee.Reducer.count(), ...opts }).get('core'),
      });
    })),
    LONG,
  );
  return rows.map((r) => ({ ...r, core: r.core ? canonicalRings(r.core) : null }));
}

/** Copernicus DEM elevation at points (m), e.g. to know which GLO lakes lie above the elevation floor. */
export async function elevationsAt(evaluate: Evaluator, points: { id: string; lon: number; lat: number }[]) {
  if (!points.length) return [] as { id: string; elev: number | null }[];
  return evaluate<{ id: string; elev: number | null }[]>(() => {
    const dem = ee.ImageCollection(DEM_COLLECTION).select('DEM').mosaic().rename('elev');
    const fc = ee.FeatureCollection(points.map((p) => ee.Feature(ee.Geometry.Point([p.lon, p.lat]), { id: p.id })));
    return dem.reduceRegions({ collection: fc, reducer: ee.Reducer.first().setOutputs(['elev']), scale: 30 })
      .toList(10000).map((f: unknown) => ee.Dictionary({ id: ee.Feature(f).get('id'), elev: ee.Feature(f).get('elev') }));
  }, LONG);
}

/**
 * Perennial ice near each body: share of pixels within `adjacencyM` of the footprint that were
 * snow/ice in at least `perennialShare` of their clear July–October observations (given dates).
 */
export async function bodyGlacierContext(evaluate: Evaluator, tile: Tile, summerDates: { sceneIds: string[] }[], bodies: { id: string; footprint: LakeGeometry }[], o: { perennialShare: number; adjacencyM: number }) {
  return evaluate<{ bodyId: string; perennialIceShare: number }[]>(() => {
    const per = ee.ImageCollection(ee.List(summerDates.map((d) => d.sceneIds)).map((ids: unknown) => {
      const im = dateImage(tile, ee.List(ids) as never);
      return im.select('snow').rename('snow').addBands(im.select('clear').or(im.select('snow')).rename('seen')).unmask(0);
    }));
    const sums = per.sum();
    const perennial = sums.select('snow').divide(sums.select('seen').max(1)).gte(o.perennialShare).and(sums.select('seen').gte(3)).rename('ice');
    const fc = ee.FeatureCollection(bodies.map((b) => ee.Feature(ee.Geometry(b.footprint).buffer(o.adjacencyM, 5), { bodyId: b.id })));
    return perennial.reduceRegions({ collection: fc, reducer: ee.Reducer.mean(), crs: tileCrs(tile), scale: 20, tileScale: 4 })
      .toList(5000).map((f: unknown) => ee.Dictionary({ bodyId: ee.Feature(f).get('bodyId'), perennialIceShare: ee.Feature(f).get('mean') }));
  }, LONG);
}

/**
 * Water outlines at 10 m for (date, body) pairs: the water polygons inside the body's footprint.
 * Each request is built client-side: a footprint passed through a server-side ee.List arrives as a
 * Dictionary, not a Geometry, and reduceRegion rejects it (29 Sep: the first full scan to reach
 * this step failed on it).
 */
export async function evidenceOutlines(evaluate: Evaluator, tile: Tile, requests: { key: string; sceneIds: string[]; threshold: number; footprint: LakeGeometry }[]) {
  return evaluate<{ key: string; geometry: LakeGeometry | null; pixels: number }[]>(() =>
    ee.List(requests.map((r) => {
      const region = ee.Geometry(r.footprint);
      const im = dateImage(tile, r.sceneIds);
      const water = im.select('mndwi').gt(r.threshold).and(im.select('clear')).selfMask().rename('water');
      const vec = water.toInt().reduceToVectors({ geometry: region, crs: tileCrs(tile), scale: PARAMS.resolutionM, geometryType: 'polygon', eightConnected: true, maxPixels: 1e9, tileScale: 2 });
      const px = water.reduceRegion({ reducer: ee.Reducer.count(), geometry: region, crs: tileCrs(tile), scale: PARAMS.resolutionM, maxPixels: 1e9 }).get('water');
      return ee.Dictionary({
        key: r.key,
        geometry: ee.Algorithms.If(vec.size().gt(0), vec.geometry(1).transform('EPSG:4326', 1), null),
        pixels: px,
      });
    })),
    LONG,
  );
}
