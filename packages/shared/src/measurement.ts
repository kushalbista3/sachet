import type { LakeGeometry } from './geojson.js';

export const SENSORS = ['S2', 'S1', 'L5', 'L7', 'L8', 'L9'] as const;
export type Sensor = (typeof SENSORS)[number];

/**
 * ok               clear observation, area measured
 * partial          area measured, but the water polygon touches masked pixels or the
 *                  search-buffer edge, so the true extent may be larger (see flags)
 * obscured         no clear observation (cloud, shadow, snow/ice, no data); a gap, not a zero
 * below_resolution too few water pixels to resolve reliably at this sensor's resolution
 * failed           no usable result (see reason); needs review, never read as "no lake"
 */
export const MEASUREMENT_STATUSES = ['ok', 'partial', 'obscured', 'below_resolution', 'failed'] as const;
export type MeasurementStatus = (typeof MEASUREMENT_STATUSES)[number];

/** Why a record carries no area (or why it failed). Null for ok/partial. */
export const MEASUREMENT_REASONS = [
  'cloud',
  'cloud_shadow',
  'snow_ice',
  'terrain_shadow',
  'no_data',
  'not_covered',
  'threshold_not_separable',
  'no_water_detected',
  'below_resolution',
] as const;
export type MeasurementReason = (typeof MEASUREMENT_REASONS)[number];

export const WATER_INDICES = ['NDWI', 'MNDWI', 'VV_dB', 'VH_dB'] as const;
export type WaterIndex = (typeof WATER_INDICES)[number];

export interface MeasurementUncertainty {
  /** Water pixels counted at the given resolution. */
  pixelCount: number;
  resolutionM: number;
  /** ± area in square metres, derived by the method recorded in `method`. */
  areaUncertaintyM2: number;
  nearResolutionLimit: boolean;
}

export interface MeasurementThreshold {
  index: WaterIndex;
  value: number;
  method: 'otsu';
  /** Buffer around the seed geometry over which the histogram was computed. */
  bufferM: number;
}

export interface MeasurementMethod {
  name: string;
  version: string;
  params: Record<string, unknown>;
}

/**
 * Fractions (0–1) of the lake zone excluded, per reason.
 * Null means "not applicable to this sensor" (e.g. layover for optical), never 0.
 */
export interface MaskedFractions {
  cloud: number | null;
  cloudShadow: number | null;
  snowIce: number | null;
  terrainShadow: number | null;
  layover: number | null;
  radarShadow: number | null;
  noData: number | null;
}

export interface MeasurementFlags {
  /** Water polygon reaches the search-buffer edge: extent may be truncated. */
  touchesBufferEdge: boolean;
  /** Water polygon borders masked pixels: extent may be truncated. */
  touchesMask: boolean;
  /** Primary and cross-check index areas disagree beyond the method's tolerance. */
  indexDisagreement: boolean;
}

export interface Measurement {
  _id?: string;
  meta: { lakeId: string; sensor: Sensor };
  /** Scene acquisition time (ISO 8601, UTC). */
  acquiredAt: string;
  sceneId: string;
  /** Null unless status is ok/partial; a gap is recorded, never filled. */
  areaM2: number | null;
  uncertainty: MeasurementUncertainty | null;
  threshold: MeasurementThreshold | null;
  method: MeasurementMethod;
  maskedFractions: MaskedFractions;
  /** Cloud fraction (0–1) over the lake zone, from the scene's own cloud classification. */
  cloudFraction: number | null;
  status: MeasurementStatus;
  reason: MeasurementReason | null;
  flags: MeasurementFlags;
  /** Delineated water polygon (WGS84); null when no area was measured. */
  waterGeometry: LakeGeometry | null;
  /** Set when this record was a candidate observation carried over at promotion. */
  carriedFrom: { candidateId: string; promotedAt: string } | null;
}
