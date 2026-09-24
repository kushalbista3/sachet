/**
 * Parameters of the Sentinel-2 lake area method. Thresholds are read from
 * apps/api/config/s2-method.json (all PROVISIONAL); the rest are fixed here.
 * Any change to either must bump METHOD_VERSION, because stored measurements are
 * keyed by method name + version and a scene is never re-measured under the same key.
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';

export const METHOD_NAME = 's2-mndwi-otsu';
export const METHOD_VERSION = '1.2.0';

export const S2_COLLECTION = 'COPERNICUS/S2_SR_HARMONIZED';
export const DEM_COLLECTION = 'COPERNICUS/DEM/GLO30';

const Threshold = z.object({ value: z.number().finite(), status: z.literal('provisional'), basis: z.string().min(1) });
const ConfigSchema = z.object({
  method: z.object({ name: z.string(), version: z.string(), supersedes: z.string().optional() }),
  changes: z.record(z.string(), z.string()).optional(),
  status: z.literal('provisional'),
  note: z.string(),
  thresholds: z.object({
    separabilityFloor: Threshold,
    minClassFraction: Threshold,
    obscuringMaxFraction: Threshold,
    lakeIceInteriorInsetM: Threshold,
    lakeIceMinInteriorFraction: Threshold,
    partialIceMinInteriorFraction: Threshold,
    shorelineMaskedMaxShare: Threshold,
    reliableMinAreaM2: Threshold,
    swirInteriorInsetM: Threshold,
    snowIceNirMin: Threshold,
    snowIceNdsiMin: Threshold,
    swirMinInteriorPixels: Threshold,
    searchRetryFactor: Threshold,
    degradedSwirMedianMin: Threshold,
    indexDisagreementTolerance: Threshold,
    belowResolutionPixels: Threshold,
    nearLimitPixels: Threshold,
    nearLimitRelativeUncertainty: Threshold,
  }),
});
export type MethodConfig = z.infer<typeof ConfigSchema>;

/** Same relative location from src/ee/s2 and dist/ee/s2. */
const CONFIG_URL = new URL('../../../config/s2-method.json', import.meta.url);

export function parseMethodConfig(raw: unknown): MethodConfig {
  const cfg = ConfigSchema.parse(raw);
  if (cfg.method.name !== METHOD_NAME || cfg.method.version !== METHOD_VERSION) {
    throw new Error(
      `config/s2-method.json is for ${cfg.method.name}@${cfg.method.version} but the code implements ${METHOD_NAME}@${METHOD_VERSION}; bump both together`,
    );
  }
  return cfg;
}

export const METHOD_CONFIG: MethodConfig = parseMethodConfig(JSON.parse(readFileSync(CONFIG_URL, 'utf8')));
const t = METHOD_CONFIG.thresholds;

export interface MethodParams {
  /** Grid on which pixels are counted (B3/B8 native). */
  resolutionM: number;
  /** Native resolution of B11, which sets the MNDWI edge position: used for edge uncertainty. */
  edgeResolutionM: number;
  primaryIndex: 'MNDWI';
  crossCheckIndex: 'NDWI';
  /** Reference zone: MAIN outline part + this margin. Obscuration is judged here. */
  referenceZoneMarginM: number;
  /** Lake zone (histogram region): reference + max(min, factor × equivalent radius). */
  lakeZoneMinBufferM: number;
  lakeZoneRadiusFactor: number;
  /** Search region (delineation): reference + max(min, factor × equivalent radius). */
  searchMinBufferM: number;
  searchRadiusFactor: number;
  geometryMaxErrorM: number;
  histogram: { min: number; max: number; bins: number };
  otsu: { minSeparability: number; minClassFraction: number };
  /** Cloud / cloud shadow / terrain shadow / no-data fraction over the reference zone above which the scene is a gap. */
  obscuringMaxFraction: number;
  /** Snow/ice = B8 >= snowIceNirMin AND NDSI >= snowIceNdsiMin; never water. */
  snowIceNirMin: number;
  snowIceNdsiMin: number;
  /** Minimum 20 m interior water pixels for the SWIR degraded check. */
  swirMinInteriorPixels: number;
  /** Search buffer multiplier for the single retry when water reaches the search edge. */
  searchRetryFactor: number;
  /** Lake ice is judged over the main part shrunk inward by this many metres. */
  lakeIceInteriorInsetM: number;
  /** Fraction of the interior that must be bright in NIR for the lake to be called frozen. */
  lakeIceMinInteriorFraction: number;
  /** Interior-ice share above which the area is partial ice cover (below lakeIceMinInteriorFraction). */
  partialIceMinInteriorFraction: number;
  /** Masked share of the shoreline above which a measurement is partial. */
  shorelineMaskedMaxShare: number;
  /** Lakes smaller than this (m²) are near the resolution limit. */
  reliableMinAreaM2: number;
  /** SWIR degraded check uses water pixels at least this far inside the water outline. */
  swirInteriorInsetM: number;
  /** Median B11 over interior water above which the observation is degraded. */
  degradedSwirMedianMin: number;
  belowResolutionPixels: number;
  nearLimitPixels: number;
  nearLimitRelativeUncertainty: number;
  indexDisagreementTolerance: number;
  terrainShadow: { demScaleM: number; neighborhoodPixels: number };
}

export const PARAMS: Readonly<MethodParams> = Object.freeze({
  resolutionM: 10,
  edgeResolutionM: 20,
  primaryIndex: 'MNDWI',
  crossCheckIndex: 'NDWI',
  referenceZoneMarginM: 30,
  lakeZoneMinBufferM: 150,
  lakeZoneRadiusFactor: 1,
  searchMinBufferM: 1000,
  searchRadiusFactor: 2,
  geometryMaxErrorM: 1,
  histogram: { min: -1, max: 1, bins: 400 },
  otsu: { minSeparability: t.separabilityFloor.value, minClassFraction: t.minClassFraction.value },
  obscuringMaxFraction: t.obscuringMaxFraction.value,
  snowIceNirMin: t.snowIceNirMin.value,
  snowIceNdsiMin: t.snowIceNdsiMin.value,
  swirMinInteriorPixels: t.swirMinInteriorPixels.value,
  searchRetryFactor: t.searchRetryFactor.value,
  lakeIceInteriorInsetM: t.lakeIceInteriorInsetM.value,
  lakeIceMinInteriorFraction: t.lakeIceMinInteriorFraction.value,
  partialIceMinInteriorFraction: t.partialIceMinInteriorFraction.value,
  shorelineMaskedMaxShare: t.shorelineMaskedMaxShare.value,
  reliableMinAreaM2: t.reliableMinAreaM2.value,
  swirInteriorInsetM: t.swirInteriorInsetM.value,
  degradedSwirMedianMin: t.degradedSwirMedianMin.value,
  belowResolutionPixels: t.belowResolutionPixels.value,
  nearLimitPixels: t.nearLimitPixels.value,
  nearLimitRelativeUncertainty: t.nearLimitRelativeUncertainty.value,
  indexDisagreementTolerance: t.indexDisagreementTolerance.value,
  terrainShadow: { demScaleM: 30, neighborhoodPixels: 300 },
} as const);

/**
 * The three 1.1.0 rules, switchable ONLY for regression diagnostics (not exposed by the API):
 *   nirSnowIce   – bright-NIR pixels are snow/ice (lake ice over the lake), never water
 *   sclOverride  – the SCL snow/ice label does not mask pixels the water index calls water
 *   degradedSwir – elevated SWIR over the water marks the observation degraded
 */
export interface MethodRules {
  nirSnowIce: boolean;
  sclOverride: boolean;
  degradedSwir: boolean;
}
export const DEFAULT_RULES: Readonly<MethodRules> = Object.freeze({ nirSnowIce: true, sclOverride: true, degradedSwir: true });

/**
 * EXPERIMENTAL data-source options, for read-only comparisons only (not exposed by the
 * API, not part of method 1.1.0's stored results). Default = the method's own source.
 *   L2A + SCL      COPERNICUS/S2_SR_HARMONIZED, SCL cloud/shadow/snow labels
 *   L2A + CS_PLUS  same, clouds/shadows from Cloud Score+ cs_cdf; SCL not used
 *   L1C + CS_PLUS  COPERNICUS/S2_HARMONIZED (TOA), Cloud Score+; NIR/SWIR limits NOT recalibrated
 */
export interface SourceOptions {
  collection: 'L2A' | 'L1C';
  cloudMask: 'SCL' | 'CS_PLUS';
}
export const DEFAULT_SOURCE: Readonly<SourceOptions> = Object.freeze({ collection: 'L2A', cloudMask: 'SCL' });
export const L1C_COLLECTION = 'COPERNICUS/S2_HARMONIZED';
export const CS_PLUS_COLLECTION = 'GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED';
/** Catalog example band and threshold; assumed to match the GLO paper's 0.6 (band not confirmed). */
export const CS_PLUS = Object.freeze({ band: 'cs_cdf', clearMin: 0.6 });

export function collectionFor(source: SourceOptions): string {
  if (source.collection === 'L1C' && source.cloudMask === 'SCL') throw new Error('Level-1C has no SCL layer; use CS_PLUS');
  return source.collection === 'L1C' ? L1C_COLLECTION : S2_COLLECTION;
}

/** Radius of a circle with the given area. */
export function equivalentRadiusM(areaM2: number): number {
  return Math.sqrt(Math.max(0, areaM2) / Math.PI);
}

export interface RegionBuffers {
  referenceAreaM2: number;
  equivalentRadiusM: number;
  referenceZoneBufferM: number;
  lakeZoneBufferM: number;
  searchBufferM: number;
}

export function regionBuffers(referenceAreaM2: number, p: MethodParams = PARAMS): RegionBuffers {
  const r = equivalentRadiusM(referenceAreaM2);
  return {
    referenceAreaM2,
    equivalentRadiusM: r,
    referenceZoneBufferM: p.referenceZoneMarginM,
    lakeZoneBufferM: Math.max(p.lakeZoneMinBufferM, p.lakeZoneRadiusFactor * r),
    searchBufferM: Math.max(p.searchMinBufferM, p.searchRadiusFactor * r),
  };
}

export interface AreaUncertainty {
  areaM2: number;
  pixelCount: number;
  resolutionM: number;
  edgeResolutionM: number;
  /**
   * ± half an edge pixel along the whole boundary: 0.5 × perimeter × edgeResolution.
   * The MNDWI edge is set by B11 (20 m), so the edge pixel is 20 m even though
   * pixels are counted on the 10 m grid.
   */
  areaUncertaintyM2: number;
  nearResolutionLimit: boolean;
}

export function areaUncertainty(pixelCount: number, perimeterM: number, p: MethodParams = PARAMS): AreaUncertainty {
  const res = p.resolutionM;
  const areaM2 = pixelCount * res * res;
  const areaUncertaintyM2 = 0.5 * perimeterM * p.edgeResolutionM;
  const relative = areaM2 > 0 ? areaUncertaintyM2 / areaM2 : Infinity;
  return {
    areaM2,
    pixelCount,
    resolutionM: res,
    edgeResolutionM: p.edgeResolutionM,
    areaUncertaintyM2,
    nearResolutionLimit: pixelCount < p.nearLimitPixels || relative > p.nearLimitRelativeUncertainty,
  };
}
