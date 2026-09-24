/**
 * Masked-fraction helpers (pure). Clouds and cloud shadow come from Cloud Score+;
 * snow/ice from the scene's own bands (bright NIR AND high snow index); terrain shadow
 * from the DEM. The Sentinel-2 SCL layer is not used (method 1.2.0).
 */
import type { MaskedFractions } from '@sachet/shared';

/** Per-reason fractions plus the union ("any mask"), as computed over a zone. */
export interface ZoneMaskStats {
  cloud: number;
  cloudShadow: number;
  /** Snow/ice (bright NIR AND high snow index), masked; never water. */
  snowIce: number;
  terrainShadow: number;
  noData: number;
  /** Fraction of pixels excluded for any reason (reasons can overlap). */
  anyMasked: number;
  /**
   * Fraction that makes the scene a gap: cloud, cloud shadow, terrain shadow, no data.
   * Snow/ice is NOT obscuring: it can only make the lake "frozen" via the interior test.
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
  z: Omit<ZoneMaskStats, 'obscuring' | 'anyMasked'>,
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
