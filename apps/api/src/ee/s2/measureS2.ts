/**
 * Sentinel-2 L2A lake area measurement (Earth Engine side), method s2-mndwi-otsu 1.1.0.
 * Only called through earthEngine.service.ts. Every constant comes from params.ts /
 * config/s2-method.json and is written into the measurement's method.params.
 *
 * Primary index MNDWI (B3/B11; B11 is 20 m, so edges are uncertain by half a 20 m pixel);
 * NDWI (B3/B8) is the cross-check. Source: Level-2A surface reflectance with Cloud Score+
 * cloud masking (the SCL layer is not used). Snow/ice (bright NIR AND high snow index) is
 * never water.
 */
import ee from '@google/earthengine';
import type { LakeGeometry, Measurement } from '@sachet/shared';
import { decide, sceneGate, thresholdGate } from './decide.js';
import { splitReferenceParts, type ReferenceParts } from './parts.js';
import { eeFlag, parseDelineation } from './parse.js';
import { qualityDecision, shorelineTruncated } from './quality.js';
import { clearInteriorIceFraction, sanitizeFraction, toOpticalMaskedFractions, type ZoneMaskStats } from './masking.js';
import { fromEeFixedHistogram, otsu, type OtsuResult } from './otsu.js';
import {
  CS_PLUS,
  CS_PLUS_COLLECTION,
  DEFAULT_RULES,
  DEM_COLLECTION,
  METHOD_CONFIG,
  METHOD_NAME,
  METHOD_VERSION,
  PARAMS,
  S2_COLLECTION,
  areaUncertainty,
  regionBuffers,
  type MethodRules,
  type RegionBuffers,
} from './params.js';

/** Runs an EE computation (provided by the service module's promise wrapper). */
export type Evaluator = <T>(build: () => unknown, timeoutMs?: number) => Promise<T>;

export interface S2Target {
  lakeId: string;
  referenceGeometry: LakeGeometry;
  referenceAreaM2: number;
}

export interface S2Candidate {
  sceneId: string;
  acquiredAt: string;
  covers: boolean;
  crs: string;
  productId: string | null;
  mgrsTile: string | null;
  processingBaseline: string | null;
  sunAzimuthDeg: number;
  sunZenithDeg: number;
  sceneCloudyPixelPercentage: number | null;
  /** Over the MAIN outline part + 30 m. */
  referenceZone: ZoneMaskStats;
  lakeZone: ZoneMaskStats;
  /** Fraction of the CLEAR lake interior (main part shrunk inward) bright in NIR. */
  interiorBrightNir: number;
}

export interface S2SceneSearch {
  buffers: RegionBuffers;
  /** All granules acquired that UTC date intersecting the lake, sorted by preference. */
  candidates: S2Candidate[];
  /** The chosen granule, or null when there was no acquisition. */
  chosen: S2Candidate | null;
  regions: { referenceZone: unknown; lakeZone: unknown; searchRegion: unknown; interior: unknown };
  parts: ReferenceParts;
}

export type MeasurementInput = Omit<Measurement, '_id'>;

const LONG_TIMEOUT_MS = 180_000;
const MASK_BANDS = ['cloud', 'cloudShadow', 'snowIce', 'terrainShadow', 'noData', 'anyMasked', 'snowIcePx', 'obscuring'] as const;
const INDEX_BANDS = { MNDWI: ['B3', 'B11'], NDWI: ['B3', 'B8'] } as const;

/**
 * Regions. Buffers (lake zone, search region) are around the WHOLE outline so growth is
 * caught; the reference zone and the lake-ice interior are around the MAIN part only.
 */
/**
 * Negative buffer that can never return a larger region. Earth Engine can turn a shrunk
 * polygon inside out (its complement: the whole Earth). Root cause of the 1.2.0-draft
 * Tsho Rolpa 30 Aug 2023 SWIR collapse (a 510,065,621 km² "interior").
 * Falls back to the original geometry when the shrink is empty or not smaller.
 */
function safeShrink(g: any, metres: number) {
  const e = PARAMS.geometryMaxErrorM;
  const shrunk = g.buffer(-metres, e);
  const ok = shrunk.area(e).gt(0).and(shrunk.area(e).lt(g.area(e)));
  return { geometry: ee.Geometry(ee.Algorithms.If(ok, shrunk, g)), ok };
}

function regions(lake: S2Target, b: RegionBuffers, parts: ReferenceParts) {
  const e = PARAMS.geometryMaxErrorM;
  const reference = ee.Geometry(lake.referenceGeometry);
  const main = ee.Geometry(parts.main);
  const interior = safeShrink(main, PARAMS.lakeIceInteriorInsetM);
  const searchRegion = reference.buffer(b.searchBufferM, e);
  const searchInner = safeShrink(searchRegion, 1.5 * PARAMS.resolutionM);
  return {
    reference,
    main,
    others: parts.others.map((o) => ee.Geometry(o.polygon)),
    referenceZone: main.buffer(b.referenceZoneBufferM, e),
    interior: interior.geometry,
    interiorShrinkOk: interior.ok,
    lakeZone: reference.buffer(b.lakeZoneBufferM, e),
    searchRegion,
    /** Ring just inside the search boundary; water reaching it may be truncated. */
    edgeRing: searchRegion.difference(searchInner.geometry, e),
    edgeRingOk: searchInner.ok,
  };
}


/**
 * 0/1 mask bands for one Level-2A scene.
 *   cloud        Cloud Score+ cs_cdf below the clear threshold (covers cloud and its shadow);
 *                a missing score counts as not clear
 *   cloudShadow  always 0 (Cloud Score+ scores shadow too); kept for the record shape
 *   noData       B3 or B11 masked
 *   terrainShadow GLO30 hillShadow at the scene's mean solar angles
 *   snowIcePx    bright NIR AND high snow index
 *   snowIce      snowIcePx when the snow/ice rule is on (masked; never water)
 *   anyMasked    union of the masks; obscuring: the masks that can hide the lake (not snow/ice)
 */
export function maskImage(img: any, region: any, rules: MethodRules) {
  const cs = img.linkCollection(ee.ImageCollection(CS_PLUS_COLLECTION), [CS_PLUS.band]).select(CS_PLUS.band);
  const cloud = cs.lt(CS_PLUS.clearMin).unmask(1);
  const cloudShadow = ee.Image(0);
  const noData = img.select('B3').mask().multiply(img.select('B11').mask()).eq(0).unmask(1);
  // Snow/ice (1.2.0): bright in NIR AND high on the snow index. NIR alone also catches
  // vegetation and bright dry moraine; water is excluded because it is dark in NIR.
  const ndsi = img.normalizedDifference(['B3', 'B11']);
  const snowIcePx = img.select('B8').divide(10000).gte(PARAMS.snowIceNirMin).and(ndsi.gte(PARAMS.snowIceNdsiMin)).unmask(0);

  const ts = PARAMS.terrainShadow;
  const dem = ee.ImageCollection(DEM_COLLECTION).filterBounds(region.buffer(ts.neighborhoodPixels * ts.demScaleM)).select('DEM');
  const demProj = ee.Image(dem.first()).projection();
  const demMosaic = dem.mosaic().setDefaultProjection(demProj);
  const lit = ee.Terrain.hillShadow(
    demMosaic,
    ee.Number(img.get('MEAN_SOLAR_AZIMUTH_ANGLE')),
    ee.Number(img.get('MEAN_SOLAR_ZENITH_ANGLE')),
    ts.neighborhoodPixels,
    false,
  ).reproject(demProj.atScale(ts.demScaleM));
  const terrainShadow = lit.eq(0).unmask(0);

  const snowIce = rules.nirSnowIce ? snowIcePx : ee.Image(0);
  const obscuring = noData.or(cloud).or(cloudShadow).or(terrainShadow);
  const anyMasked = obscuring.or(snowIce);
  return ee.Image.cat([cloud, cloudShadow, snowIce, terrainShadow, noData, anyMasked, snowIcePx, obscuring]).rename([...MASK_BANDS]);
}

function zoneStats(raw: unknown): ZoneMaskStats {
  const d = (raw ?? {}) as Record<string, unknown>;
  return {
    cloud: sanitizeFraction(d['cloud']),
    cloudShadow: sanitizeFraction(d['cloudShadow']),
    snowIce: sanitizeFraction(d['snowIce']),
    terrainShadow: sanitizeFraction(d['terrainShadow']),
    noData: sanitizeFraction(d['noData']),
    anyMasked: sanitizeFraction(d['anyMasked']),
    obscuring: sanitizeFraction(d['obscuring']),
  };
}

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? null : String(v));
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Covering granules first, then least obscured over the reference zone, then sceneId (deterministic). */
export function rankCandidates(c: S2Candidate[]): S2Candidate[] {
  return [...c].sort(
    (a, b) =>
      Number(b.covers) - Number(a.covers) ||
      a.referenceZone.obscuring - b.referenceZone.obscuring ||
      a.sceneId.localeCompare(b.sceneId),
  );
}

type SceneFilter = { date: string } | { sceneIds: string[] };

/**
 * Step A core: masked fractions for every Level-2A granule matching the filter (one UTC
 * date, or a list of scene IDs across many dates), in ONE Earth Engine call.
 */
async function searchScenes(evaluate: Evaluator, lake: S2Target, filter: SceneFilter, rules: MethodRules) {
  const collection = S2_COLLECTION;
  const buffers = regionBuffers(lake.referenceAreaM2);
  const parts = splitReferenceParts(lake.referenceGeometry);

  const raw = await evaluate<{ features: { properties: Record<string, unknown> }[]; regions: Record<string, unknown> }>(() => {
    const r = regions(lake, buffers, parts);
    let col = ee.ImageCollection(collection);
    if ('date' in filter) {
      const start = `${filter.date}T00:00:00Z`;
      col = col.filterDate(start, ee.Date(start).advance(1, 'day')).filterBounds(r.referenceZone);
    } else {
      col = col.filter(ee.Filter.inList('system:index', filter.sceneIds)).filterBounds(r.referenceZone);
    }
    const features = col.map((img: any) => {
      const proj = img.select('B3').projection();
      const masks = maskImage(img, r.searchRegion, rules);
      const reduce = (geom: any) =>
        masks.reduceRegion({ reducer: ee.Reducer.mean(), geometry: geom, crs: proj.crs(), scale: PARAMS.resolutionM, maxPixels: 1e10 });
      return ee.Feature(null, {
        sceneId: img.get('system:index'),
        timeStart: img.get('system:time_start'),
        covers: img.geometry().contains(r.searchRegion, PARAMS.geometryMaxErrorM),
        crs: proj.crs(),
        productId: img.get('PRODUCT_ID'),
        mgrsTile: img.get('MGRS_TILE'),
        processingBaseline: img.get('PROCESSING_BASELINE'),
        sunAzimuthDeg: img.get('MEAN_SOLAR_AZIMUTH_ANGLE'),
        sunZenithDeg: img.get('MEAN_SOLAR_ZENITH_ANGLE'),
        cloudyPixelPercentage: img.get('CLOUDY_PIXEL_PERCENTAGE'),
        referenceZone: reduce(r.referenceZone),
        lakeZone: reduce(r.lakeZone),
        // Ice evidence only from clear interior pixels (1.1.1 fix): cloud is bright in NIR too.
        interiorShrinkOk: r.interiorShrinkOk,
        interiorClear: ee.Dictionary(
          masks.select('obscuring').not().rename('clear').addBands(masks.select('snowIcePx').and(masks.select('obscuring').not()).rename('brightClear'))
            .reduceRegion({ reducer: ee.Reducer.mean(), geometry: r.interior, crs: proj.crs(), scale: PARAMS.resolutionM, maxPixels: 1e10 }),
        ),
      });
    });
    const toWgs84 = (g: any) => g.transform('EPSG:4326', PARAMS.geometryMaxErrorM);
    return ee.Dictionary({
      features: ee.FeatureCollection(features).toList(500).map((f: any) => ee.Dictionary({ properties: ee.Feature(f).toDictionary() })),
      regions: {
        referenceZone: toWgs84(r.referenceZone),
        lakeZone: toWgs84(r.lakeZone),
        searchRegion: toWgs84(r.searchRegion),
        interior: toWgs84(r.interior),
      },
    });
  }, LONG_TIMEOUT_MS);

  const candidates: S2Candidate[] = raw.features.map(({ properties: p }) => ({
    sceneId: String(p['sceneId']),
    acquiredAt: new Date(Number(p['timeStart'])).toISOString(),
    covers: eeFlag(p['covers']),
    crs: String(p['crs']),
    productId: str(p['productId']),
    mgrsTile: str(p['mgrsTile']),
    processingBaseline: str(p['processingBaseline']),
    sunAzimuthDeg: Number(p['sunAzimuthDeg']),
    sunZenithDeg: Number(p['sunZenithDeg']),
    sceneCloudyPixelPercentage: num(p['cloudyPixelPercentage']),
    referenceZone: zoneStats(p['referenceZone']),
    lakeZone: zoneStats(p['lakeZone']),
    interiorBrightNir: clearInteriorIceFraction(
      (p['interiorClear'] as Record<string, unknown> | undefined)?.['brightClear'],
      (p['interiorClear'] as Record<string, unknown> | undefined)?.['clear'],
    ),
  }));
  return { buffers, parts, regions: raw.regions as S2SceneSearch['regions'], candidates };
}

/** Step A: find the S2 granules for the UTC date and their masked fractions. */
export async function findS2Scenes(
  evaluate: Evaluator,
  lake: S2Target,
  date: string,
  rules: MethodRules = DEFAULT_RULES,
): Promise<S2SceneSearch> {
  const { buffers, parts, regions: regs, candidates } = await searchScenes(evaluate, lake, { date }, rules);
  const ranked = rankCandidates(candidates);
  return { buffers, candidates: ranked, chosen: ranked[0] ?? null, regions: regs, parts };
}

/**
 * Step A for many dates at once (time series batching): one Earth Engine call for all the
 * given scene IDs, grouped by UTC acquisition date and ranked exactly as findS2Scenes does.
 */
export async function findS2ScenesByIds(
  evaluate: Evaluator,
  lake: S2Target,
  sceneIds: string[],
  rules: MethodRules = DEFAULT_RULES,
): Promise<Map<string, S2SceneSearch>> {
  const { buffers, parts, regions: regs, candidates } = await searchScenes(evaluate, lake, { sceneIds }, rules);
  const byDate = new Map<string, S2Candidate[]>();
  for (const c of candidates) {
    const d = c.acquiredAt.slice(0, 10);
    byDate.set(d, [...(byDate.get(d) ?? []), c]);
  }
  const out = new Map<string, S2SceneSearch>();
  for (const [d, cs] of byDate) {
    const ranked = rankCandidates(cs);
    out.set(d, { buffers, candidates: ranked, chosen: ranked[0] ?? null, regions: regs, parts });
  }
  return out;
}

export interface S2SceneMeta {
  sceneId: string;
  acquiredAt: string;
  cloudyPixelPercentage: number | null;
  mgrsTile: string | null;
  covers: boolean;
  /** Footprint area; not finite or implausibly large means a broken catalog footprint. */
  footprintKm2: number | null;
}

/** Metadata only (no pixels): every Level-2A granule over the lake's search region in [start, end). */
export async function listS2Scenes(evaluate: Evaluator, lake: S2Target, start: string, end: string): Promise<S2SceneMeta[]> {
  const buffers = regionBuffers(lake.referenceAreaM2);
  const parts = splitReferenceParts(lake.referenceGeometry);
  const rows = await evaluate<Record<string, unknown>[]>(() => {
    const r = regions(lake, buffers, parts);
    return ee.ImageCollection(S2_COLLECTION)
      .filterDate(start, end)
      .filterBounds(r.referenceZone)
      .sort('system:time_start')
      .map((img: any) =>
        ee.Feature(null, {
          sceneId: img.get('system:index'),
          timeStart: img.get('system:time_start'),
          cpp: img.get('CLOUDY_PIXEL_PERCENTAGE'),
          mgrsTile: img.get('MGRS_TILE'),
          covers: img.geometry().contains(r.searchRegion, PARAMS.geometryMaxErrorM),
          // A granule is ~110 × 110 km. Some catalog entries have a broken, world-covering footprint
          // (e.g. 20260921T081631_20260921T082016_T39WXT), which matches every lake.
          footprintKm2: img.geometry().area(1000).divide(1e6),
        }),
      )
      .toList(5000)
      .map((f: any) => ee.Feature(f).toDictionary());
  }, LONG_TIMEOUT_MS);
  return rows.map((p) => ({
    sceneId: String(p['sceneId']),
    acquiredAt: new Date(Number(p['timeStart'])).toISOString(),
    cloudyPixelPercentage: num(p['cpp']),
    mgrsTile: str(p['mgrsTile']),
    covers: eeFlag(p['covers']),
    footprintKm2: num(p['footprintKm2']),
  }));
}

/** Granule footprints are ~12,000 km² (plus overlap); anything non-finite or far larger is broken. */
export const MAX_PLAUSIBLE_FOOTPRINT_KM2 = 50_000;
export function plausibleFootprint(m: Pick<S2SceneMeta, 'footprintKm2'>): boolean {
  return m.footprintKm2 !== null && Number.isFinite(m.footprintKm2) && m.footprintKm2 > 0 && m.footprintKm2 <= MAX_PLAUSIBLE_FOOTPRINT_KM2;
}


/** Steps B+C: histogram → Otsu (in Node) → delineation, then decide status. */
export async function measureS2Scene(
  evaluate: Evaluator,
  lake: S2Target,
  search: S2SceneSearch,
  rules: MethodRules = DEFAULT_RULES,
): Promise<MeasurementInput> {
  const collection = S2_COLLECTION;
  const scene = search.chosen;
  if (!scene) throw new Error('measureS2Scene: no scene chosen');
  const { buffers, parts } = search;
  const h = PARAMS.histogram;
  const primary = PARAMS.primaryIndex;
  const cross = PARAMS.crossCheckIndex;

  const baseParams: Record<string, unknown> = {
    collection,
    cloudMask: { collection: CS_PLUS_COLLECTION, ...CS_PLUS, note: 'pixels with cs_cdf below clearMin are cloud (incl. cloud shadow)' },
    dem: DEM_COLLECTION,
    constants: PARAMS,
    thresholdsConfig: METHOD_CONFIG,
    rules,
    primaryIndex: primary,
    crossCheckIndex: cross,
    buffers,
    regions: search.regions,
    scene: {
      productId: scene.productId,
      mgrsTile: scene.mgrsTile,
      processingBaseline: scene.processingBaseline,
      crs: scene.crs,
      sunAzimuthDeg: scene.sunAzimuthDeg,
      sunZenithDeg: scene.sunZenithDeg,
      sceneCloudyPixelPercentage: scene.sceneCloudyPixelPercentage,
    },
    candidates: search.candidates.map((c) => ({ sceneId: c.sceneId, covers: c.covers, referenceZoneObscuring: c.referenceZone.obscuring })),
    maskedFractionsZone: 'referenceZone',
    referenceZoneAnyMasked: scene.referenceZone.anyMasked,
    referenceZoneObscuring: scene.referenceZone.obscuring,
    referenceParts: {
      mainIndex: parts.mainIndex,
      mainAreaM2: parts.mainAreaM2,
      others: parts.others.map((o) => ({ partIndex: o.partIndex, areaM2: o.areaM2 })),
      note: 'Area is reported for water connected to the largest outline part; water connected only to other parts is in otherParts.',
    },
    lakeIceTest: {
      interiorBrightNirFraction: scene.interiorBrightNir,
      over: 'clear (not obscured) interior pixels',
      minInteriorFraction: PARAMS.lakeIceMinInteriorFraction,
      insetM: PARAMS.lakeIceInteriorInsetM,
      applied: rules.nirSnowIce,
    },
    lakeZoneMaskedFractions: scene.lakeZone,
  };
  const record = (
    partial: Partial<Omit<MeasurementInput, 'method'>> & Pick<MeasurementInput, 'status' | 'reason'>,
    stepParams: Record<string, unknown>,
  ): MeasurementInput => ({
    meta: { lakeId: lake.lakeId, sensor: 'S2' },
    acquiredAt: scene.acquiredAt,
    sceneId: scene.sceneId,
    areaM2: null,
    uncertainty: null,
    threshold: null,
    maskedFractions: toOpticalMaskedFractions(scene.referenceZone),
    cloudFraction: scene.lakeZone.cloud,
    flags: { touchesBufferEdge: false, touchesMask: false, indexDisagreement: false },
    waterGeometry: null,
    carriedFrom: null,
    waterIndex: primary,
    separation: null,
    quality: null,
    overrides: null,
    otherParts: [],
    shoreline: null,
    areaBound: null,
    reasons: [],
    ...partial,
    method: { name: METHOD_NAME, version: METHOD_VERSION, params: { ...baseParams, ...stepParams } },
  });

  const gate = sceneGate(
    {
      covered: scene.covers,
      referenceZone: scene.referenceZone,
      interiorLakeIce: rules.nirSnowIce ? scene.interiorBrightNir : null,
    },
    PARAMS,
  );
  if (gate) return record({ status: gate.status, reason: gate.reason, reasons: gate.reasons }, { stoppedAt: gate.stoppedAt });

  // Step B: fixed-bin histograms of both indices over unmasked lake-zone pixels
  const hist = await evaluate<Record<string, unknown>>(() => {
    const r = regions(lake, buffers, parts);
    const img = ee.Image(`${collection}/${scene.sceneId}`);
    const valid = maskImage(img, r.searchRegion, rules).select('anyMasked').not();
    const idx = img.normalizedDifference([...INDEX_BANDS.MNDWI]).rename('MNDWI').addBands(img.normalizedDifference([...INDEX_BANDS.NDWI]).rename('NDWI'));
    return idx.updateMask(valid).reduceRegion({
      reducer: ee.Reducer.fixedHistogram(h.min, h.max, h.bins).unweighted(),
      geometry: r.lakeZone,
      crs: scene.crs,
      scale: PARAMS.resolutionM,
      maxPixels: 1e10,
    });
  }, LONG_TIMEOUT_MS);
  const primaryOtsu = otsu(fromEeFixedHistogram(hist[primary], h.min, h.max, h.bins), PARAMS.otsu);
  const crossOtsu = otsu(fromEeFixedHistogram(hist[cross], h.min, h.max, h.bins), PARAMS.otsu);
  const otsuParams = { otsu: { [primary]: summarizeOtsu(primaryOtsu), [cross]: summarizeOtsu(crossOtsu) } };
  const separation = {
    index: primary,
    score: primaryOtsu.separability,
    floor: PARAMS.otsu.minSeparability,
    passed: primaryOtsu.separable,
  };

  const tGate = thresholdGate(primaryOtsu);
  if (tGate) return record({ status: tGate.status, reason: tGate.reason, reasons: tGate.reasons, separation }, { ...otsuParams, stoppedAt: tGate.stoppedAt });

  // Step C: delineate with the primary index and, if separable, the cross-check index.
  const thresholds = { primary: primaryOtsu.threshold!, cross: crossOtsu.separable ? crossOtsu.threshold : null };
  type StepC = { primary: Record<string, unknown>; cross: Record<string, unknown> | null; others: Record<string, unknown>[]; covers: unknown; edgeRingOk: unknown };
  const runStepC = (buf: RegionBuffers) =>
    evaluate<StepC>(() => {
      const r = regions(lake, buf, parts);
      const img = ee.Image(`${collection}/${scene.sceneId}`);
      const masks = maskImage(img, r.searchRegion, rules);
      const valid = masks.select('anyMasked').not();
      const swir = img.select('B11').divide(10000).rename('swir');
      const e = PARAMS.geometryMaxErrorM;
      const res = PARAMS.resolutionM;
      // 1 inside the lake's reference outline (all parts), 0 outside.
      const insideOutline = ee.Image(0).paint(ee.FeatureCollection([ee.Feature(r.reference)]), 1).rename('inOutline');

      const delineate = (bands: readonly [string, string], t: number) => {
        const index = img.normalizedDifference([...bands]);
        const water = index.gt(t).updateMask(valid).selfMask().rename('water');
        // Shoreline masks that can HIDE water (1.2.0): cloud, cloud shadow, terrain shadow, no data,
        // and confirmed snow/ice inside the reference outline. Snow/ice on land is recorded, not counted.
        const snowIn = masks.select('snowIce').and(insideOutline).rename('snowIceInOutline');
        const snowLand = masks.select('snowIce').and(insideOutline.not()).rename('snowIceOnLand');
        const hides = masks.select('cloud').or(masks.select('cloudShadow')).or(masks.select('terrainShadow')).or(masks.select('noData')).or(snowIn).rename('blocking');
        const shoreBands = masks.select(['cloud', 'cloudShadow', 'terrainShadow', 'noData']).addBands(snowIn).addBands(snowLand).addBands(hides);
        const vectors = water.reduceToVectors({
          geometry: r.searchRegion,
          crs: scene.crs,
          scale: res,
          geometryType: 'polygon',
          eightConnected: true,
          maxPixels: 1e10,
        });
        // Main lake: water connected to the largest outline part.
        const connected = vectors.filterBounds(r.main);
        const n = connected.size();
        return ee.Algorithms.If(
          n.gt(0),
          (() => {
            // Set operations on the merged water outline (intersects / difference / negative buffer)
            // can treat it as its complement — the whole Earth. So every test below works on PIXELS:
            // the connected polygons are painted into a raster and reduced over the (well-behaved)
            // search region. The merged outline is only used for its perimeter and for output.
            const union = connected.geometry(ee.ErrorMargin(e));
            const lakeBin = ee.Image(0).byte().paint(connected, 1).reproject(img.select('B3').projection()).rename('lake');
            const lakePx = lakeBin.selfMask();
            const lakeWater = water.updateMask(lakePx);
            const over = (image: any, reducer: any, band: string, scale = res) =>
              image.reduceRegion({ reducer, geometry: r.searchRegion, crs: scene.crs, scale, maxPixels: 1e10 }).get(band);
            // Shoreline: pixels within 15 m of the lake that are not lake.
            const ringPx = lakeBin.focalMax({ radius: 1.5 * res, units: 'meters', kernelType: 'square' }).and(lakeBin.not()).selfMask();
            const shoreline = shoreBands.updateMask(ringPx).reduceRegion({ reducer: ee.Reducer.mean(), geometry: r.searchRegion, crs: scene.crs, scale: res, maxPixels: 1e10 });
            // SWIR on interior lake pixels only, by pixel erosion.
            const interiorPx = lakeBin.focalMin({ radius: PARAMS.swirInteriorInsetM, units: 'meters', kernelType: 'square' }).selfMask();
            const interiorSwir = swir.updateMask(lakeWater).updateMask(interiorPx).reduceRegion({
              reducer: ee.Reducer.median().combine(ee.Reducer.count(), null, true),
              geometry: r.searchRegion,
              crs: scene.crs,
              scale: PARAMS.edgeResolutionM,
              maxPixels: 1e10,
            });
            // Touches the search edge: any lake pixel in the ring just inside the search boundary.
            const edgePx = lakePx.reduceRegion({ reducer: ee.Reducer.count(), geometry: r.edgeRing, crs: scene.crs, scale: res, maxPixels: 1e10 }).get('lake');
            return ee.Dictionary({
              polygonCount: n,
              pixelCount: over(lakeWater, ee.Reducer.count(), 'water'),
              swirMedian: over(swir.updateMask(lakeWater), ee.Reducer.median(), 'swir', PARAMS.edgeResolutionM),
              interiorSwirMedian: interiorSwir.get('swir_median'),
              interiorSwirPixels: interiorSwir.get('swir_count'),
              shoreline,
              perimeterM: union.perimeter(e, ee.Projection(scene.crs)),
              touchesBufferEdge: ee.Number(edgePx).gt(0),
              geometry: union.transform('EPSG:4326', 0.1),
            });
          })(),
          ee.Dictionary({
            polygonCount: 0, pixelCount: 0, swirMedian: null, interiorSwirMedian: null, interiorSwirPixels: 0,
            shoreline: null, perimeterM: 0, touchesBufferEdge: false, geometry: null,
          }),
        );
      };
      // Other outline parts: water connected to that part but NOT to the main part (primary index only).
      const otherPart = (part: any) => {
        const water = img.normalizedDifference([...INDEX_BANDS[primary]]).gt(thresholds.primary).updateMask(valid).selfMask().rename('water');
        const vectors = water.reduceToVectors({ geometry: r.searchRegion, crs: scene.crs, scale: res, geometryType: 'polygon', eightConnected: true, maxPixels: 1e10 });
        const own = vectors.filterBounds(part).filter(ee.Filter.bounds(r.main).not());
        const n = own.size();
        return ee.Algorithms.If(
          n.gt(0),
          (() => {
            const union = own.geometry(ee.ErrorMargin(e));
            const ownPx = ee.Image(0).byte().paint(own, 1).reproject(img.select('B3').projection()).selfMask();
            return ee.Dictionary({
              polygonCount: n,
              pixelCount: water.updateMask(ownPx).reduceRegion({ reducer: ee.Reducer.count(), geometry: r.searchRegion, crs: scene.crs, scale: res, maxPixels: 1e10 }).get('water'),
              geometry: union.transform('EPSG:4326', 0.1),
            });
          })(),
          ee.Dictionary({ polygonCount: 0, pixelCount: 0, geometry: null }),
        );
      };
      return ee.Dictionary({
        primary: delineate(INDEX_BANDS[primary], thresholds.primary),
        cross: thresholds.cross === null ? null : delineate(INDEX_BANDS[cross], thresholds.cross),
        others: ee.List(r.others.map((g: any) => otherPart(g))),
        covers: img.geometry().contains(r.searchRegion, PARAMS.geometryMaxErrorM),
        edgeRingOk: r.edgeRingOk,
      });
    }, LONG_TIMEOUT_MS);

  let out = await runStepC(buffers);
  // Water reaching the search edge: retry ONCE with a larger search buffer, if the scene covers it.
  let searchRetry: Record<string, unknown> = { retried: false };
  if (parseDelineation(out.primary).touchesBufferEdge) {
    const bigger = { ...buffers, searchBufferM: buffers.searchBufferM * PARAMS.searchRetryFactor };
    const retry = await runStepC(bigger);
    const covered = eeFlag(retry.covers);
    searchRetry = {
      retried: true,
      firstSearchBufferM: buffers.searchBufferM,
      retrySearchBufferM: bigger.searchBufferM,
      sceneCoversRetryRegion: covered,
      used: covered,
      stillTouchesEdge: covered ? parseDelineation(retry.primary).touchesBufferEdge : null,
    };
    if (covered) out = retry;
  }
  const main = parseDelineation(out.primary);
  const otherParts = parts.others.map((o, i) => {
    const d = parseDelineation(out.others[i] ?? {});
    return { partIndex: o.partIndex, pixelCount: d.pixelCount, areaM2: d.pixelCount * PARAMS.resolutionM ** 2, waterGeometry: d.geometry };
  });
  const check = out.cross ? parseDelineation(out.cross) : null;
  const crossCheck = check
    ? { index: cross, threshold: thresholds.cross, pixelCount: check.pixelCount, areaM2: check.pixelCount * PARAMS.resolutionM ** 2 }
    : { index: cross, threshold: null, note: `${cross} histogram not separable; no cross-check` };
  const indexDisagreement =
    check !== null && main.pixelCount > 0 && Math.abs(check.pixelCount - main.pixelCount) / main.pixelCount > PARAMS.indexDisagreementTolerance;

  // 1.2.0: partial only when masked pixels cover more than the set share of the shoreline.
  const shoreline = main.shoreline ? { ...main.shoreline, threshold: PARAMS.shorelineMaskedMaxShare } : null;
  const touchesMask = shoreline ? shorelineTruncated(shoreline.maskedShare, PARAMS) : false;
  const interiorLakeIce = rules.nirSnowIce ? scene.interiorBrightNir : null;

  const d = decide(
    {
      covered: true,
      referenceZone: scene.referenceZone,
      interiorLakeIce,
      otsu: primaryOtsu,
      waterPixelCount: main.pixelCount,
      touchesBufferEdge: main.touchesBufferEdge,
      touchesMask,
    },
    PARAMS,
  );
  const flags = { touchesBufferEdge: main.touchesBufferEdge, touchesMask, indexDisagreement };
  const params = {
    ...otsuParams,
    crossCheck,
    polygonCount: main.polygonCount,
    perimeterM: main.perimeterM,
    wholeWaterSwirMedian: main.swirMedian,
    searchRetry,
    edgeRingOk: eeFlag(out.edgeRingOk),
    stoppedAt: d.stoppedAt,
  };
  const threshold = { index: primary, value: thresholds.primary, method: 'otsu' as const, bufferM: buffers.lakeZoneBufferM };

  if (!d.hasArea) {
    return record({ status: d.status, reason: d.reason, reasons: d.reasons, threshold, flags, separation, otherParts, shoreline }, params);
  }
  const u = areaUncertainty(main.pixelCount, main.perimeterM, PARAMS);
  const q = qualityDecision(
    {
      areaM2: u.areaM2,
      interiorSwirPixels: main.interiorSwirPixels,
      interiorSwirMedian: main.interiorSwirMedian,
      nearLimitByUncertainty: u.nearResolutionLimit,
      degradedRuleOn: rules.degradedSwir,
    },
    PARAMS,
  );
  return record(
    {
      status: d.status,
      reason: d.reason,
      reasons: d.reasons,
      areaM2: u.areaM2,
      uncertainty: {
        pixelCount: u.pixelCount,
        resolutionM: u.resolutionM,
        edgeResolutionM: u.edgeResolutionM,
        areaUncertaintyM2: u.areaUncertaintyM2,
        nearResolutionLimit: q.nearResolutionLimit,
      },
      threshold,
      flags,
      separation,
      quality: {
        degraded: q.degraded,
        swirMedian: q.swirMedian,
        swirThreshold: PARAMS.degradedSwirMedianMin,
        swirBasis: q.swirBasis,
        swirPixels: main.interiorSwirPixels,
      },
      shoreline,
      // Masking and the search edge can only hide water: a partial area is a lower bound.
      areaBound: d.status === 'partial' ? 'lower_bound' : 'exact',
      // SCL is not used, so there are no SCL-label overrides (field kept for 1.1.x records).
      overrides: null,
      waterGeometry: main.geometry,
      otherParts,
    },
    { ...params, nearResolutionReasons: q.nearResolutionReasons },
  );
}

function summarizeOtsu(r: OtsuResult) {
  return {
    threshold: r.threshold,
    separability: r.separability,
    lowerFraction: r.lowerFraction,
    upperFraction: r.upperFraction,
    pixelCount: r.totalCount,
    separable: r.separable,
    ...(r.failure ? { failure: r.failure } : {}),
  };
}
