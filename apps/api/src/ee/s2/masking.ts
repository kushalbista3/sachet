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
  snowIce: number;
  terrainShadow: number;
  noData: number;
  /** Fraction of pixels excluded for any reason (reasons can overlap). */
  anyMasked: number;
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

const REASON_CODES = {
  cloud: 'cloud',
  cloudShadow: 'cloud_shadow',
  snowIce: 'snow_ice',
  terrainShadow: 'terrain_shadow',
  noData: 'no_data',
} as const;

/**
 * The reason with the largest fraction. Ties resolve by the fixed order
 * noData, cloud, cloudShadow, snowIce, terrainShadow for determinism.
 */
export function dominantMaskReason(z: ZoneMaskStats): (typeof REASON_CODES)[keyof typeof REASON_CODES] {
  const order: (keyof typeof REASON_CODES)[] = ['noData', 'cloud', 'cloudShadow', 'snowIce', 'terrainShadow'];
  let best = order[0]!;
  for (const k of order) if (z[k] > z[best]) best = k;
  return REASON_CODES[best];
}

/** Clamp EE mean-reducer output into [0, 1]; null/undefined (empty region) is treated as fully masked no-data. */
export function sanitizeFraction(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 1;
  return Math.min(1, Math.max(0, v));
}
