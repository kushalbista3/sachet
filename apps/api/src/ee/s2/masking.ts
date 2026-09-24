/**
 * Sentinel-2 L2A Scene Classification (SCL) → mask reasons, and masked-fraction helpers.
 * Pure: the same tables drive the Earth Engine mask expressions in measureS2.ts.
 *
 * SCL classes (ESA L2A): 0 no data, 1 saturated/defective, 2 dark area pixels,
 * 3 cloud shadow, 4 vegetation, 5 not vegetated, 6 water, 7 unclassified,
 * 8 cloud medium probability, 9 cloud high probability, 10 thin cirrus, 11 snow/ice.
 *
 * Class 2 (dark area) is deliberately NOT masked: water in shade is often classed
 * there. Terrain cast shadow is masked separately from the DEM (hillShadow).
 *
 * Method 1.1.0: SCL 11 (snow/ice) is NOT a mask on its own. MNDWI and NDSI are the same
 * formula, so the SCL snow test also fires on bright, silty water. Instead:
 *   - B8 (NIR) >= snowIceNirMin  → snow/ice, always masked (never water);
 *   - SCL 11 with dark NIR       → decided by the water threshold; if it is water,
 *                                  it counts as an override and is recorded.
 * SCL_MASK_CLASSES.snowIce is kept for the 1.0.0 behaviour and for display.
 */
import type { MaskedFractions } from '@sachet/shared';

export type OpticalMaskReason = 'noData' | 'cloud' | 'cloudShadow' | 'snowIce';

export const SCL_MASK_CLASSES: Readonly<Record<OpticalMaskReason, readonly number[]>> = {
  noData: [0, 1],
  cloud: [8, 9, 10],
  cloudShadow: [3],
  snowIce: [11],
};

/** Returns the mask reason for an SCL class, or null if the pixel is usable. */
export function sclMaskReason(scl: number): OpticalMaskReason | null {
  for (const [reason, classes] of Object.entries(SCL_MASK_CLASSES) as [OpticalMaskReason, readonly number[]][]) {
    if (classes.includes(scl)) return reason;
  }
  return null;
}

/** Per-reason fractions plus the union ("any mask"), as computed over a zone. */
export interface ZoneMaskStats {
  cloud: number;
  cloudShadow: number;
  /** Snow/ice that is masked: bright-NIR pixels (1.1.0) or the SCL label (rules off / 1.0.0). */
  snowIce: number;
  /** Fraction carrying the SCL snow/ice label, whether or not it was masked. Recorded for comparison. */
  sclSnowLabel: number;
  terrainShadow: number;
  noData: number;
  /** Fraction of pixels excluded for any reason (reasons can overlap). */
  anyMasked: number;
  /**
   * Fraction that makes the scene a gap: cloud, cloud shadow, terrain shadow, no data
   * (and the SCL snow label only when it masks on its own, i.e. with the override rule off).
   * Bright-NIR snow/ice is NOT obscuring: it can only make the lake "frozen" via the interior test.
   */
  obscuring: number;
}

/** Map zone stats to the stored MaskedFractions shape. SAR-only fields are null for optical. */
export function toOpticalMaskedFractions(z: ZoneMaskStats): MaskedFractions {
  return {
    cloud: z.cloud,
    cloudShadow: z.cloudShadow,
    snowIce: z.snowIce,
    terrainShadow: z.terrainShadow,
    noData: z.noData,
    layover: null,
    radarShadow: null,
  };
}

type MaskKey = 'cloud' | 'cloudShadow' | 'snowIce' | 'terrainShadow' | 'noData';

/**
 * The reason with the largest fraction. Ties resolve by the fixed order
 * noData, cloud, cloudShadow, snowIce, terrainShadow for determinism.
 * Callers zero out snowIce when it does not count as obscuring (1.1.0); `lake_ice`
 * is decided separately, over the lake interior (see decide.sceneGate).
 */
export function dominantMaskReason(
  z: Omit<ZoneMaskStats, 'obscuring' | 'sclSnowLabel' | 'anyMasked'>,
  snowReason: 'lake_ice' | 'snow_ice' = 'snow_ice',
): 'cloud' | 'cloud_shadow' | 'snow_ice' | 'lake_ice' | 'terrain_shadow' | 'no_data' {
  const codes = { cloud: 'cloud', cloudShadow: 'cloud_shadow', snowIce: snowReason, terrainShadow: 'terrain_shadow', noData: 'no_data' } as const;
  const order: MaskKey[] = ['noData', 'cloud', 'cloudShadow', 'snowIce', 'terrainShadow'];
  let best = order[0]!;
  for (const k of order) if (z[k] > z[best]) best = k;
  return codes[best];
}

/** Clamp EE mean-reducer output into [0, 1]; null/undefined (empty region) is treated as fully masked no-data. */
export function sanitizeFraction(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 1;
  return Math.min(1, Math.max(0, v));
}

/**
 * Fraction of the clear (not obscured) lake interior that is bright in NIR, from the
 * interior means of `brightNir AND NOT obscuring` and of `NOT obscuring`. Cloud pixels
 * are never counted as ice. With no clear interior at all there is no ice evidence: 0.
 */
export function clearInteriorIceFraction(brightClearMean: unknown, clearMean: unknown): number {
  const b = typeof brightClearMean === 'number' && Number.isFinite(brightClearMean) ? brightClearMean : 0;
  const c = typeof clearMean === 'number' && Number.isFinite(clearMean) ? clearMean : 0;
  return c > 0 ? Math.min(1, Math.max(0, b / c)) : 0;
}

/**
 * The 1.2.0 snow/ice pixel rule (the Earth Engine mask applies the same two thresholds):
 * bright in NIR AND high on the snow index. Surface reflectance B8, NDSI = (B3−B11)/(B3+B11).
 */
export function isSnowIcePixel(b8: number, ndsi: number, p: { snowIceNirMin: number; snowIceNdsiMin: number }): boolean {
  return b8 >= p.snowIceNirMin && ndsi >= p.snowIceNdsiMin;
}
