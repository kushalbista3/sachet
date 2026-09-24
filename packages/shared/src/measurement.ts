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
  /** SCL snow/ice label (method 1.0.0 only). */
  'snow_ice',
  /** The lake surface is too bright in near-infrared to be open water: frozen (1.1.0+). */
  'lake_ice',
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
  /** Resolution that sets the edge position (20 m for MNDWI, whose B11 is 20 m). Absent on 1.0.0 records. */
  edgeResolutionM?: number | null;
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

/** How well the scene's index histogram split water from land (Otsu between/total variance). */
export interface MeasurementSeparation {
  index: WaterIndex;
  /** 0–1; stored on every measurement that reached the threshold step, pass or fail. */
  score: number;
  /** The floor in force (provisional). */
  floor: number;
  passed: boolean;
}

/**
 * Observation quality. A degraded observation keeps its area and is shown, but is
 * excluded from growth flags by default (see isGrowthEligible).
 */
export interface MeasurementQuality {
  degraded: boolean;
  /** Median B11 (SWIR) surface reflectance over the delineated water. */
  swirMedian: number | null;
  swirThreshold: number;
}

/** Pixels where a mask label was overridden by the water evidence. Every override is counted. */
export interface MeasurementOverrides {
  /** Water pixels labelled snow/ice by SCL but dark in NIR and above the water threshold. */
  sclSnowToWaterPixels: number;
  /** As a fraction of the water pixels. */
  sclSnowToWaterFraction: number;
}

export interface OtherPartWater {
  /** Index of the part within the reference MultiPolygon. */
  partIndex: number;
  pixelCount: number;
  areaM2: number;
  waterGeometry: LakeGeometry | null;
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
  /** The primary water index this record was (or would have been) delineated with. Absent on 1.0.0 records. */
  waterIndex?: WaterIndex | null;
  separation?: MeasurementSeparation | null;
  quality?: MeasurementQuality | null;
  overrides?: MeasurementOverrides | null;
  /**
   * Multipart outlines: water connected only to outline parts other than the largest.
   * NOT included in areaM2, which is the main lake. Empty for single-part outlines and 1.0.0 records.
   */
  otherParts?: OtherPartWater[];
  /** Set when this record was a candidate observation carried over at promotion. */
  carriedFrom: { candidateId: string; promotedAt: string } | null;
}

/**
 * Whether a measurement may feed growth flags. Only measured areas count, and degraded
 * observations are excluded unless the caller opts in explicitly.
 */
export function isGrowthEligible(m: Pick<Measurement, 'status' | 'areaM2' | 'quality'>, opts: { includeDegraded?: boolean } = {}): boolean {
  if ((m.status !== 'ok' && m.status !== 'partial') || m.areaM2 == null) return false;
  if (m.quality?.degraded && !opts.includeDegraded) return false;
  return true;
}
