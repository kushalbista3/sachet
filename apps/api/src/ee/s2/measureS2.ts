/**
 * Sentinel-2 L2A lake area measurement (Earth Engine side), method s2-mndwi-otsu 1.1.0.
 * Only called through earthEngine.service.ts. Every constant comes from params.ts /
 * config/s2-method.json and is written into the measurement's method.params.
 *
 * Primary index MNDWI (B3/B11; B11 is 20 m, so edges are uncertain by half a 20 m pixel);
 * NDWI (B3/B8) is the cross-check. Snow/ice: bright NIR is never water; the SCL snow
 * label alone never masks a pixel the MNDWI threshold calls water (counted as overrides).
 */
import ee from '@google/earthengine';
import type { LakeGeometry, Measurement } from '@sachet/shared';
import { decide, sceneGate, thresholdGate } from './decide.js';
import { splitReferenceParts, type ReferenceParts } from './parts.js';
import { SCL_MASK_CLASSES, sanitizeFraction, toOpticalMaskedFractions, type ZoneMaskStats } from './masking.js';
import { fromEeFixedHistogram, otsu, type OtsuResult } from './otsu.js';
import {
  CS_PLUS,
  CS_PLUS_COLLECTION,
  DEFAULT_SOURCE,
  collectionFor,
  type SourceOptions,
  DEFAULT_RULES,
  DEM_COLLECTION,
  METHOD_CONFIG,
  METHOD_NAME,
  METHOD_VERSION,
  PARAMS,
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
  /** Fraction of the lake interior (main part shrunk inward) bright in NIR. */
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
const MASK_BANDS = ['cloud', 'cloudShadow', 'snowIce', 'sclSnowLabel', 'terrainShadow', 'noData', 'anyMasked', 'sclSnowPending', 'brightNir', 'obscuring'] as const;
const INDEX_BANDS = { MNDWI: ['B3', 'B11'], NDWI: ['B3', 'B8'] } as const;

/**
 * Regions. Buffers (lake zone, search region) are around the WHOLE outline so growth is
 * caught; the reference zone and the lake-ice interior are around the MAIN part only.
 */
function regions(lake: S2Target, b: RegionBuffers, parts: ReferenceParts) {
  const e = PARAMS.geometryMaxErrorM;
  const reference = ee.Geometry(lake.referenceGeometry);
  const main = ee.Geometry(parts.main);
  const shrunk = main.buffer(-PARAMS.lakeIceInteriorInsetM, e);
  return {
    reference,
    main,
    others: parts.others.map((o) => ee.Geometry(o.polygon)),
    referenceZone: main.buffer(b.referenceZoneBufferM, e),
    interior: ee.Geometry(ee.Algorithms.If(shrunk.area(e).gt(0), shrunk, main)),
    lakeZone: reference.buffer(b.lakeZoneBufferM, e),
    searchRegion: reference.buffer(b.searchBufferM, e),
  };
}

function sclIn(scl: any, classes: readonly number[]) {
  return classes.reduce((acc: any, c) => acc.or(scl.eq(c)), ee.Image(0));
}

/**
 * 0/1 mask bands for one S2 image. Masked (missing) SCL pixels count as noData;
 * terrain shadow comes from GLO30 hillShadow at the scene's mean solar angles.
 *   snowIce         masked snow/ice: B8 >= snowIceNirMin (nirSnowIce rule), plus the SCL
 *                   label itself when the sclOverride rule is off (1.0.0 behaviour)
 *   sclSnowLabel    SCL 11, recorded whether or not it is masked
 *   sclSnowPending  SCL 11 but dark in NIR: not masked yet, decided by the water threshold
 *   anyMasked       union of the hard masks (pending pixels are NOT included)
 */
function maskImage(img: any, region: any, rules: MethodRules, source: SourceOptions = DEFAULT_SOURCE) {
  let noData: any, cloud: any, cloudShadow: any, sclSnowLabel: any;
  if (source.cloudMask === 'SCL') {
    const scl = img.select('SCL');
    noData = sclIn(scl, SCL_MASK_CLASSES.noData).unmask(1);
    cloud = sclIn(scl, SCL_MASK_CLASSES.cloud).unmask(0);
    cloudShadow = sclIn(scl, SCL_MASK_CLASSES.cloudShadow).unmask(0);
    sclSnowLabel = sclIn(scl, SCL_MASK_CLASSES.snowIce).unmask(0);
  } else {
    // Cloud Score+ (experimental): one clear-sky score covers cloud and cloud shadow;
    // a missing score counts as not clear. No SCL, so no snow label and no overrides.
    const cs = img.linkCollection(ee.ImageCollection(CS_PLUS_COLLECTION), [CS_PLUS.band]).select(CS_PLUS.band);
    noData = img.select('B3').mask().multiply(img.select('B11').mask()).eq(0).unmask(1);
    cloud = cs.lt(CS_PLUS.clearMin).unmask(1);
    cloudShadow = ee.Image(0);
    sclSnowLabel = ee.Image(0);
  }
  const brightNir = img.select('B8').divide(10000).gte(PARAMS.snowIceNirMin).unmask(0);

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

  const zero = ee.Image(0);
  const snowIce = (rules.nirSnowIce ? brightNir : zero).or(rules.sclOverride ? zero : sclSnowLabel);
  const sclSnowPending = rules.sclOverride ? sclSnowLabel.and(snowIce.not()) : zero;
  const anyMasked = noData.or(cloud).or(cloudShadow).or(snowIce).or(terrainShadow);
  const obscuring = noData.or(cloud).or(cloudShadow).or(terrainShadow).or(rules.sclOverride ? zero : sclSnowLabel);
  return ee.Image.cat([cloud, cloudShadow, snowIce, sclSnowLabel, terrainShadow, noData, anyMasked, sclSnowPending, brightNir, obscuring]).rename([
    ...MASK_BANDS,
  ]);
}

function zoneStats(raw: unknown): ZoneMaskStats {
  const d = (raw ?? {}) as Record<string, unknown>;
  return {
    cloud: sanitizeFraction(d['cloud']),
    cloudShadow: sanitizeFraction(d['cloudShadow']),
    snowIce: sanitizeFraction(d['snowIce']),
    sclSnowLabel: sanitizeFraction(d['sclSnowLabel']),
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

/** Step A: find the S2 granules for the UTC date and their masked fractions. */
export async function findS2Scenes(
  evaluate: Evaluator,
  lake: S2Target,
  date: string,
  rules: MethodRules = DEFAULT_RULES,
  source: SourceOptions = DEFAULT_SOURCE,
): Promise<S2SceneSearch> {
  const collection = collectionFor(source);
  const buffers = regionBuffers(lake.referenceAreaM2);
  const parts = splitReferenceParts(lake.referenceGeometry);
  const start = `${date}T00:00:00Z`;

  const raw = await evaluate<{ features: { properties: Record<string, unknown> }[]; regions: Record<string, unknown> }>(() => {
    const r = regions(lake, buffers, parts);
    const col = ee.ImageCollection(collection).filterDate(start, ee.Date(start).advance(1, 'day')).filterBounds(r.referenceZone);
    const features = col.map((img: any) => {
      const proj = img.select('B3').projection();
      const masks = maskImage(img, r.searchRegion, rules, source);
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
        interiorBrightNir: ee.Dictionary(reduce(r.interior)).get('brightNir'),
      });
    });
    const toWgs84 = (g: any) => g.transform('EPSG:4326', PARAMS.geometryMaxErrorM);
    return ee.Dictionary({
      features: ee.FeatureCollection(features).toList(50).map((f: any) => ee.Dictionary({ properties: ee.Feature(f).toDictionary() })),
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
    covers: p['covers'] === true,
    crs: String(p['crs']),
    productId: str(p['productId']),
    mgrsTile: str(p['mgrsTile']),
    processingBaseline: str(p['processingBaseline']),
    sunAzimuthDeg: Number(p['sunAzimuthDeg']),
    sunZenithDeg: Number(p['sunZenithDeg']),
    sceneCloudyPixelPercentage: num(p['cloudyPixelPercentage']),
    referenceZone: zoneStats(p['referenceZone']),
    lakeZone: zoneStats(p['lakeZone']),
    interiorBrightNir: sanitizeFraction(p['interiorBrightNir']),
  }));
  const ranked = rankCandidates(candidates);
  return {
    buffers,
    candidates: ranked,
    chosen: ranked[0] ?? null,
    regions: raw.regions as S2SceneSearch['regions'],
    parts,
  };
}

interface Delineation {
  pixelCount: number;
  /** Water pixels that carried the SCL snow/ice label (overrides). */
  overridePixels: number;
  /** Median B11 surface reflectance over the water. */
  swirMedian: number | null;
  perimeterM: number;
  touchesBufferEdge: boolean;
  touchesMask: boolean;
  polygonCount: number;
  geometry: LakeGeometry | null;
}

/** Steps B+C: histogram → Otsu (in Node) → delineation, then decide status. */
export async function measureS2Scene(
  evaluate: Evaluator,
  lake: S2Target,
  search: S2SceneSearch,
  rules: MethodRules = DEFAULT_RULES,
  source: SourceOptions = DEFAULT_SOURCE,
): Promise<MeasurementInput> {
  const collection = collectionFor(source);
  const scene = search.chosen;
  if (!scene) throw new Error('measureS2Scene: no scene chosen');
  const { buffers, parts } = search;
  const h = PARAMS.histogram;
  const primary = PARAMS.primaryIndex;
  const cross = PARAMS.crossCheckIndex;

  const baseParams: Record<string, unknown> = {
    collection,
    ...(source.collection === DEFAULT_SOURCE.collection && source.cloudMask === DEFAULT_SOURCE.cloudMask
      ? {}
      : { experimentalSource: { ...source, cloudScorePlus: source.cloudMask === 'CS_PLUS' ? { collection: CS_PLUS_COLLECTION, ...CS_PLUS } : null } }),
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
    referenceZoneSclSnowLabel: scene.referenceZone.sclSnowLabel,
    referenceParts: {
      mainIndex: parts.mainIndex,
      mainAreaM2: parts.mainAreaM2,
      others: parts.others.map((o) => ({ partIndex: o.partIndex, areaM2: o.areaM2 })),
      note: 'Area is reported for water connected to the largest outline part; water connected only to other parts is in otherParts.',
    },
    lakeIceTest: {
      interiorBrightNirFraction: scene.interiorBrightNir,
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
    ...partial,
    method: { name: METHOD_NAME, version: METHOD_VERSION, params: { ...baseParams, ...stepParams } },
  });

  const gate = sceneGate(
    {
      covered: scene.covers,
      referenceZone: scene.referenceZone,
      interiorLakeIce: rules.nirSnowIce ? scene.interiorBrightNir : null,
      snowLabelObscures: !rules.sclOverride,
    },
    PARAMS,
  );
  if (gate) return record({ status: gate.status, reason: gate.reason }, { stoppedAt: gate.stoppedAt });

  // Step B: fixed-bin histograms of both indices over unmasked lake-zone pixels
  // (SCL-snow pixels that are dark in NIR are included: the threshold decides them).
  const hist = await evaluate<Record<string, unknown>>(() => {
    const r = regions(lake, buffers, parts);
    const img = ee.Image(`${collection}/${scene.sceneId}`);
    const valid = maskImage(img, r.searchRegion, rules, source).select('anyMasked').not();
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
  if (tGate) return record({ status: tGate.status, reason: tGate.reason, separation }, { ...otsuParams, stoppedAt: tGate.stoppedAt });

  // Step C: delineate with the primary index and, if separable, the cross-check index.
  const thresholds = { primary: primaryOtsu.threshold!, cross: crossOtsu.separable ? crossOtsu.threshold : null };
  const out = await evaluate<{ primary: Record<string, unknown>; cross: Record<string, unknown> | null; others: Record<string, unknown>[] }>(() => {
    const r = regions(lake, buffers, parts);
    const img = ee.Image(`${collection}/${scene.sceneId}`);
    const masks = maskImage(img, r.searchRegion, rules, source);
    const valid = masks.select('anyMasked').not();
    const pending = masks.select('sclSnowPending');
    const swir = img.select('B11').divide(10000).rename('swir');
    const e = PARAMS.geometryMaxErrorM;
    const res = PARAMS.resolutionM;
    const edgeRing = r.searchRegion.difference(r.searchRegion.buffer(-1.5 * res, e), e);

    const delineate = (bands: readonly [string, string], t: number) => {
      const index = img.normalizedDifference([...bands]);
      const water = index.gt(t).updateMask(valid).selfMask().rename('water');
      // Pixels that stop the water extent: hard masks, plus SCL-snow pixels the index did not call water.
      const blocking = masks.select('anyMasked').or(pending.and(index.lte(t))).selfMask().rename('blocking');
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
          const union = connected.geometry(ee.ErrorMargin(e));
          const stat = (image: any, reducer: any, geometry: any, band: string, scale = res) =>
            image.reduceRegion({ reducer, geometry, crs: scene.crs, scale, maxPixels: 1e10 }).get(band);
          return ee.Dictionary({
            polygonCount: n,
            pixelCount: stat(water, ee.Reducer.count(), union, 'water'),
            overridePixels: stat(pending.updateMask(water).selfMask().rename('ovr'), ee.Reducer.count(), union, 'ovr'),
            swirMedian: stat(swir.updateMask(water), ee.Reducer.median(), union, 'swir', PARAMS.edgeResolutionM),
            perimeterM: union.perimeter(e, ee.Projection(scene.crs)),
            touchesBufferEdge: union.intersects(edgeRing, e),
            touchesMask: ee.Number(stat(blocking, ee.Reducer.count(), union.buffer(1.5 * res, e), 'blocking')).gt(0),
            geometry: union.transform('EPSG:4326', 0.1),
          });
        })(),
        ee.Dictionary({ polygonCount: 0, pixelCount: 0, overridePixels: 0, swirMedian: null, perimeterM: 0, touchesBufferEdge: false, touchesMask: false, geometry: null }),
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
          return ee.Dictionary({
            polygonCount: n,
            pixelCount: water.reduceRegion({ reducer: ee.Reducer.count(), geometry: union, crs: scene.crs, scale: res, maxPixels: 1e10 }).get('water'),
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
    });
  }, LONG_TIMEOUT_MS);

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

  const d = decide(
    {
      covered: true,
      referenceZone: scene.referenceZone,
      otsu: primaryOtsu,
      waterPixelCount: main.pixelCount,
      touchesBufferEdge: main.touchesBufferEdge,
      touchesMask: main.touchesMask,
    },
    PARAMS,
  );
  const flags = { touchesBufferEdge: main.touchesBufferEdge, touchesMask: main.touchesMask, indexDisagreement };
  const params = { ...otsuParams, crossCheck, polygonCount: main.polygonCount, perimeterM: main.perimeterM, stoppedAt: d.stoppedAt };
  const threshold = { index: primary, value: thresholds.primary, method: 'otsu' as const, bufferM: buffers.lakeZoneBufferM };

  if (!d.hasArea) {
    return record({ status: d.status, reason: d.reason, threshold, flags, separation, otherParts }, params);
  }
  const u = areaUncertainty(main.pixelCount, main.perimeterM, PARAMS);
  const degraded = rules.degradedSwir && main.swirMedian !== null && main.swirMedian > PARAMS.degradedSwirMedianMin;
  return record(
    {
      status: d.status,
      reason: null,
      areaM2: u.areaM2,
      uncertainty: {
        pixelCount: u.pixelCount,
        resolutionM: u.resolutionM,
        edgeResolutionM: u.edgeResolutionM,
        areaUncertaintyM2: u.areaUncertaintyM2,
        nearResolutionLimit: u.nearResolutionLimit,
      },
      threshold,
      flags,
      separation,
      quality: { degraded, swirMedian: main.swirMedian, swirThreshold: PARAMS.degradedSwirMedianMin },
      overrides: {
        sclSnowToWaterPixels: main.overridePixels,
        sclSnowToWaterFraction: main.pixelCount > 0 ? main.overridePixels / main.pixelCount : 0,
      },
      waterGeometry: main.geometry,
      otherParts,
    },
    params,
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

function parseDelineation(raw: Record<string, unknown>): Delineation {
  const g = raw['geometry'] as { type?: string; coordinates?: unknown; geometries?: unknown[] } | null;
  let geometry: LakeGeometry | null = null;
  if (g && (g.type === 'Polygon' || g.type === 'MultiPolygon')) {
    geometry = { type: g.type, coordinates: g.coordinates } as LakeGeometry;
  } else if (g && g.type === 'GeometryCollection') {
    // Keep only polygonal parts, as a MultiPolygon.
    const polys = (g.geometries ?? []).flatMap((x) => {
      const p = x as { type: string; coordinates: unknown };
      return p.type === 'Polygon' ? [p.coordinates] : p.type === 'MultiPolygon' ? (p.coordinates as unknown[]) : [];
    });
    if (polys.length) geometry = { type: 'MultiPolygon', coordinates: polys } as LakeGeometry;
  }
  return {
    pixelCount: Number(raw['pixelCount'] ?? 0),
    overridePixels: Number(raw['overridePixels'] ?? 0),
    swirMedian: typeof raw['swirMedian'] === 'number' ? raw['swirMedian'] : null,
    perimeterM: Number(raw['perimeterM'] ?? 0),
    touchesBufferEdge: raw['touchesBufferEdge'] === true,
    touchesMask: raw['touchesMask'] === true,
    polygonCount: Number(raw['polygonCount'] ?? 0),
    geometry,
  };
}
