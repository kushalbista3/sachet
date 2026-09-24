/**
 * Sentinel-2 L2A lake area measurement (Earth Engine side).
 * Only called through earthEngine.service.ts. Every constant comes from params.ts
 * and is written into the measurement's method.params.
 */
import ee from '@google/earthengine';
import type { LakeGeometry, Measurement } from '@sachet/shared';
import { decide, sceneGate, thresholdGate } from './decide.js';
import { SCL_MASK_CLASSES, sanitizeFraction, toOpticalMaskedFractions, type ZoneMaskStats } from './masking.js';
import { fromEeFixedHistogram, otsu, type OtsuResult } from './otsu.js';
import {
  DEM_COLLECTION,
  METHOD_NAME,
  METHOD_VERSION,
  PARAMS,
  S2_COLLECTION,
  areaUncertainty,
  regionBuffers,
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
  referenceZone: ZoneMaskStats;
  lakeZone: ZoneMaskStats;
}

export interface S2SceneSearch {
  buffers: RegionBuffers;
  /** All granules acquired that UTC date intersecting the lake, sorted by preference. */
  candidates: S2Candidate[];
  /** The chosen granule, or null when there was no acquisition. */
  chosen: S2Candidate | null;
  regions: { referenceZone: unknown; lakeZone: unknown; searchRegion: unknown };
}

export type MeasurementInput = Omit<Measurement, '_id'>;

const LONG_TIMEOUT_MS = 180_000;
const MASK_BANDS = ['cloud', 'cloudShadow', 'snowIce', 'terrainShadow', 'noData', 'anyMasked'] as const;

function regions(lake: S2Target, b: RegionBuffers) {
  const e = PARAMS.geometryMaxErrorM;
  const reference = ee.Geometry(lake.referenceGeometry);
  return {
    reference,
    referenceZone: reference.buffer(b.referenceZoneBufferM, e),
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
 */
function maskImage(img: any, region: any) {
  const scl = img.select('SCL');
  const noData = sclIn(scl, SCL_MASK_CLASSES.noData).unmask(1);
  const cloud = sclIn(scl, SCL_MASK_CLASSES.cloud).unmask(0);
  const cloudShadow = sclIn(scl, SCL_MASK_CLASSES.cloudShadow).unmask(0);
  const snowIce = sclIn(scl, SCL_MASK_CLASSES.snowIce).unmask(0);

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

  const anyMasked = noData.or(cloud).or(cloudShadow).or(snowIce).or(terrainShadow);
  return ee.Image.cat([cloud, cloudShadow, snowIce, terrainShadow, noData, anyMasked]).rename([...MASK_BANDS]);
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
  };
}

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? null : String(v));
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Covering granules first, then least masked over the reference zone, then sceneId (deterministic). */
export function rankCandidates(c: S2Candidate[]): S2Candidate[] {
  return [...c].sort(
    (a, b) =>
      Number(b.covers) - Number(a.covers) ||
      a.referenceZone.anyMasked - b.referenceZone.anyMasked ||
      a.sceneId.localeCompare(b.sceneId),
  );
}

/** Step A: find the S2 granules for the UTC date and their masked fractions. */
export async function findS2Scenes(evaluate: Evaluator, lake: S2Target, date: string): Promise<S2SceneSearch> {
  const buffers = regionBuffers(lake.referenceAreaM2);
  const start = `${date}T00:00:00Z`;

  const raw = await evaluate<{ features: { properties: Record<string, unknown> }[]; regions: Record<string, unknown> }>(() => {
    const r = regions(lake, buffers);
    const col = ee.ImageCollection(S2_COLLECTION).filterDate(start, ee.Date(start).advance(1, 'day')).filterBounds(r.referenceZone);
    const features = col.map((img: any) => {
      const proj = img.select('B3').projection();
      const masks = maskImage(img, r.searchRegion);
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
      });
    });
    const toWgs84 = (g: any) => g.transform('EPSG:4326', PARAMS.geometryMaxErrorM);
    return ee.Dictionary({
      features: ee.FeatureCollection(features).toList(50).map((f: any) => ee.Dictionary({ properties: ee.Feature(f).toDictionary() })),
      regions: { referenceZone: toWgs84(r.referenceZone), lakeZone: toWgs84(r.lakeZone), searchRegion: toWgs84(r.searchRegion) },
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
  }));
  const ranked = rankCandidates(candidates);
  return {
    buffers,
    candidates: ranked,
    chosen: ranked[0] ?? null,
    regions: raw.regions as S2SceneSearch['regions'],
  };
}

interface Delineation {
  pixelCount: number;
  perimeterM: number;
  touchesBufferEdge: boolean;
  touchesMask: boolean;
  polygonCount: number;
  geometry: LakeGeometry | null;
}

/** Steps B+C: histogram → Otsu (in Node) → delineation, then decide status. */
export async function measureS2Scene(evaluate: Evaluator, lake: S2Target, search: S2SceneSearch): Promise<MeasurementInput> {
  const scene = search.chosen;
  if (!scene) throw new Error('measureS2Scene: no scene chosen');
  const { buffers } = search;
  const h = PARAMS.histogram;

  const baseParams: Record<string, unknown> = {
    collection: S2_COLLECTION,
    dem: DEM_COLLECTION,
    constants: PARAMS,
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
    candidates: search.candidates.map((c) => ({ sceneId: c.sceneId, covers: c.covers, referenceZoneAnyMasked: c.referenceZone.anyMasked })),
    maskedFractionsZone: 'referenceZone',
    referenceZoneAnyMasked: scene.referenceZone.anyMasked,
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
    ...partial,
    method: { name: METHOD_NAME, version: METHOD_VERSION, params: { ...baseParams, ...stepParams } },
  });

  const gate = sceneGate(scene.covers, scene.referenceZone, PARAMS);
  if (gate) return record({ status: gate.status, reason: gate.reason }, { stoppedAt: gate.stoppedAt });

  // Step B: fixed-bin histograms of NDWI and MNDWI over unmasked lake-zone pixels.
  const hist = await evaluate<Record<string, unknown>>(() => {
    const r = regions(lake, buffers);
    const img = ee.Image(`${S2_COLLECTION}/${scene.sceneId}`);
    const valid = maskImage(img, r.searchRegion).select('anyMasked').not();
    const idx = img.normalizedDifference(['B3', 'B8']).rename('NDWI').addBands(img.normalizedDifference(['B3', 'B11']).rename('MNDWI'));
    return idx.updateMask(valid).reduceRegion({
      reducer: ee.Reducer.fixedHistogram(h.min, h.max, h.bins).unweighted(),
      geometry: r.lakeZone,
      crs: scene.crs,
      scale: PARAMS.resolutionM,
      maxPixels: 1e10,
    });
  }, LONG_TIMEOUT_MS);
  const ndwiOtsu = otsu(fromEeFixedHistogram(hist['NDWI'], h.min, h.max, h.bins), PARAMS.otsu);
  const mndwiOtsu = otsu(fromEeFixedHistogram(hist['MNDWI'], h.min, h.max, h.bins), PARAMS.otsu);
  const otsuParams = { otsu: { NDWI: summarizeOtsu(ndwiOtsu), MNDWI: summarizeOtsu(mndwiOtsu) } };

  const tGate = thresholdGate(ndwiOtsu);
  if (tGate) return record({ status: tGate.status, reason: tGate.reason }, { ...otsuParams, stoppedAt: tGate.stoppedAt });

  // Step C: delineate with NDWI (primary) and, if separable, MNDWI (cross-check).
  const thresholds = { NDWI: ndwiOtsu.threshold!, MNDWI: mndwiOtsu.separable ? mndwiOtsu.threshold : null };
  const out = await evaluate<{ NDWI: Record<string, unknown>; MNDWI: Record<string, unknown> | null }>(() => {
    const r = regions(lake, buffers);
    const img = ee.Image(`${S2_COLLECTION}/${scene.sceneId}`);
    const masks = maskImage(img, r.searchRegion);
    const valid = masks.select('anyMasked').not();
    const e = PARAMS.geometryMaxErrorM;
    const res = PARAMS.resolutionM;
    const edgeRing = r.searchRegion.difference(r.searchRegion.buffer(-1.5 * res, e), e);
    const maskedPixels = masks.select('anyMasked').selfMask();

    const delineate = (bands: [string, string], t: number) => {
      const water = img.normalizedDifference(bands).gt(t).updateMask(valid).selfMask().rename('water');
      const vectors = water.reduceToVectors({
        geometry: r.searchRegion,
        crs: scene.crs,
        scale: res,
        geometryType: 'polygon',
        eightConnected: true,
        maxPixels: 1e10,
      });
      const connected = vectors.filterBounds(r.reference);
      const n = connected.size();
      return ee.Algorithms.If(
        n.gt(0),
        (() => {
          const union = connected.geometry(ee.ErrorMargin(e));
          const count = water.reduceRegion({ reducer: ee.Reducer.count(), geometry: union, crs: scene.crs, scale: res, maxPixels: 1e10 }).get('water');
          const maskedNear = maskedPixels
            .reduceRegion({ reducer: ee.Reducer.count(), geometry: union.buffer(1.5 * res, e), crs: scene.crs, scale: res, maxPixels: 1e10 })
            .get('anyMasked');
          return ee.Dictionary({
            polygonCount: n,
            pixelCount: count,
            perimeterM: union.perimeter(e, ee.Projection(scene.crs)),
            touchesBufferEdge: union.intersects(edgeRing, e),
            touchesMask: ee.Number(maskedNear).gt(0),
            geometry: union.transform('EPSG:4326', 0.1),
          });
        })(),
        ee.Dictionary({ polygonCount: 0, pixelCount: 0, perimeterM: 0, touchesBufferEdge: false, touchesMask: false, geometry: null }),
      );
    };
    return ee.Dictionary({
      NDWI: delineate(['B3', 'B8'], thresholds.NDWI),
      MNDWI: thresholds.MNDWI === null ? null : delineate(['B3', 'B11'], thresholds.MNDWI),
    });
  }, LONG_TIMEOUT_MS);

  const ndwi = parseDelineation(out.NDWI);
  const mndwi = out.MNDWI ? parseDelineation(out.MNDWI) : null;
  const crossCheck = mndwi
    ? {
        index: 'MNDWI',
        threshold: thresholds.MNDWI,
        pixelCount: mndwi.pixelCount,
        areaM2: mndwi.pixelCount * PARAMS.resolutionM ** 2,
        note: 'B11 is 20 m, resampled (nearest) to the 10 m grid',
      }
    : { index: 'MNDWI', threshold: null, note: 'MNDWI histogram not separable; no cross-check' };
  const indexDisagreement =
    mndwi !== null && ndwi.pixelCount > 0 && Math.abs(mndwi.pixelCount - ndwi.pixelCount) / ndwi.pixelCount > PARAMS.indexDisagreementTolerance;

  const d = decide(
    {
      covered: true,
      referenceZone: scene.referenceZone,
      otsu: ndwiOtsu,
      waterPixelCount: ndwi.pixelCount,
      touchesBufferEdge: ndwi.touchesBufferEdge,
      touchesMask: ndwi.touchesMask,
    },
    PARAMS,
  );
  const flags = { touchesBufferEdge: ndwi.touchesBufferEdge, touchesMask: ndwi.touchesMask, indexDisagreement };
  const params = { ...otsuParams, crossCheck, polygonCount: ndwi.polygonCount, perimeterM: ndwi.perimeterM, stoppedAt: d.stoppedAt };
  const threshold = { index: 'NDWI' as const, value: thresholds.NDWI, method: 'otsu' as const, bufferM: buffers.lakeZoneBufferM };

  if (!d.hasArea) {
    return record({ status: d.status, reason: d.reason, threshold, flags }, params);
  }
  const u = areaUncertainty(ndwi.pixelCount, ndwi.perimeterM, PARAMS);
  return record({
    status: d.status,
    reason: null,
    areaM2: u.areaM2,
    uncertainty: {
      pixelCount: u.pixelCount,
      resolutionM: u.resolutionM,
      areaUncertaintyM2: u.areaUncertaintyM2,
      nearResolutionLimit: u.nearResolutionLimit,
    },
    threshold,
    flags,
    waterGeometry: ndwi.geometry,
  }, params);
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
    perimeterM: Number(raw['perimeterM'] ?? 0),
    touchesBufferEdge: raw['touchesBufferEdge'] === true,
    touchesMask: raw['touchesMask'] === true,
    polygonCount: Number(raw['polygonCount'] ?? 0),
    geometry,
  };
}
