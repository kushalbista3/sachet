/**
 * Fixed parameters of the Sentinel-2 NDWI/Otsu method. Any change here must bump
 * METHOD_VERSION, because stored measurements are keyed by method version.
 */
export const METHOD_NAME = 's2-ndwi-otsu';
export const METHOD_VERSION = '1.0.0';

export const S2_COLLECTION = 'COPERNICUS/S2_SR_HARMONIZED';
export const DEM_COLLECTION = 'COPERNICUS/DEM/GLO30';

export const PARAMS = {
  resolutionM: 10,
  /** Seed zone: seed geometry + this margin. Obscuration is judged here. */
  seedZoneMarginM: 30,
  /** Lake zone (histogram region): seed + max(min, factor × equivalent radius). */
  lakeZoneMinBufferM: 150,
  lakeZoneRadiusFactor: 1,
  /** Search region (delineation): seed + max(min, factor × equivalent radius). */
  searchMinBufferM: 1000,
  searchRadiusFactor: 2,
  /** Buffer geometry max error, metres. */
  geometryMaxErrorM: 1,
  histogram: { min: -1, max: 1, bins: 400 },
  /**
   * Otsu acceptance. Between/total variance η is 2/π ≈ 0.64 for a single Gaussian and
   * 0.75 for a uniform histogram, so both must fall below the floor; 0.8 requires class
   * means roughly 4σ apart.
   */
  otsu: { minSeparability: 0.8, minClassFraction: 0.02 },
  /** Seed-zone union masked fraction above which the scene is "no clear observation". */
  maxSeedZoneMaskedFraction: 0.1,
  /** Pixels below which the lake is not resolved at all. */
  belowResolutionPixels: 9,
  /** Pixels below which the lake is labelled near the resolution limit. */
  nearLimitPixels: 100,
  /** Relative uncertainty above which the lake is labelled near the resolution limit. */
  nearLimitRelativeUncertainty: 0.2,
  /** Relative NDWI vs MNDWI area difference that raises the indexDisagreement flag. */
  indexDisagreementTolerance: 0.2,
  /** Terrain shadow: DEM resampling scale and hillShadow neighbourhood (DEM pixels). */
  terrainShadow: { demScaleM: 30, neighborhoodPixels: 300 },
} as const;

export type MethodParams = typeof PARAMS;

/** Radius of a circle with the given area. */
export function equivalentRadiusM(areaM2: number): number {
  return Math.sqrt(Math.max(0, areaM2) / Math.PI);
}

export interface RegionBuffers {
  seedAreaM2: number;
  equivalentRadiusM: number;
  seedZoneBufferM: number;
  lakeZoneBufferM: number;
  searchBufferM: number;
}

export function regionBuffers(seedAreaM2: number, p: MethodParams = PARAMS): RegionBuffers {
  const r = equivalentRadiusM(seedAreaM2);
  return {
    seedAreaM2,
    equivalentRadiusM: r,
    seedZoneBufferM: p.seedZoneMarginM,
    lakeZoneBufferM: Math.max(p.lakeZoneMinBufferM, p.lakeZoneRadiusFactor * r),
    searchBufferM: Math.max(p.searchMinBufferM, p.searchRadiusFactor * r),
  };
}

export interface AreaUncertainty {
  areaM2: number;
  pixelCount: number;
  resolutionM: number;
  /** ± half a pixel along the whole boundary: 0.5 × perimeter × resolution. */
  areaUncertaintyM2: number;
  nearResolutionLimit: boolean;
}

export function areaUncertainty(pixelCount: number, perimeterM: number, p: MethodParams = PARAMS): AreaUncertainty {
  const res = p.resolutionM;
  const areaM2 = pixelCount * res * res;
  const areaUncertaintyM2 = 0.5 * perimeterM * res;
  const relative = areaM2 > 0 ? areaUncertaintyM2 / areaM2 : Infinity;
  return {
    areaM2,
    pixelCount,
    resolutionM: res,
    areaUncertaintyM2,
    nearResolutionLimit: pixelCount < p.nearLimitPixels || relative > p.nearLimitRelativeUncertainty,
  };
}
