import type { LakeGeometry } from './geojson.js';

export const SENSORS = ['S2', 'S1', 'L5', 'L7', 'L8', 'L9'] as const;
export type Sensor = (typeof SENSORS)[number];

/**
 * ok               clear observation, area measured
 * partial          area measured, but the true extent may differ: masked pixels cover more
 *                  than a set share of the shoreline, the water reaches the search-buffer
 *                  edge (see flags/shoreline), or part of the lake is ice (reason partial_ice_cover)
 * obscured         no clear observation (cloud, shadow, snow/ice, no data); a gap, not a zero
 * below_resolution too few water pixels to resolve reliably at this sensor's resolution
 * failed           no usable result (see reason); needs review, never read as "no lake"
 * not_attempted    the date was deliberately not measured (see reason); a gap, not a zero,
 *                  and says nothing about the sky or the lake that day
 */
export const MEASUREMENT_STATUSES = ['ok', 'partial', 'obscured', 'below_resolution', 'failed', 'not_attempted'] as const;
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
  /**
   * Status partial only (1.2.0+): part of the lake interior is ice, so the area is not
   * open-water extent. Kept and shown, never used for growth flags.
   */
  'partial_ice_cover',
  /** Time series (1.2.0+): the scene's granule was almost entirely cloudy, so it was not measured (saves Earth Engine quota). */
  'not_attempted_tile_cloud',
  /** Time series (status not_attempted): the date is outside the configured measurement season (May–November). */
  'not_attempted_outside_season',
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
  /** Median B11 (SWIR) surface reflectance over the interior water pixels (1.2.0+; whole water body in 1.1.x). */
  swirMedian: number | null;
  swirThreshold: number;
  /** Where the SWIR check was evaluated (1.2.0+). Near the resolution limit it is not evaluated. */
  swirBasis?: 'interior_water' | 'not_evaluated_near_resolution_limit' | 'not_assessed_too_few_interior_pixels';
  /** Number of 20 m interior water pixels behind swirMedian (1.2.0+). */
  swirPixels?: number | null;
}

/** Share of the lake's shoreline (15 m ring outside the water) covered by masked pixels (1.2.0+). */
export interface MeasurementShoreline {
  maskedShare: number;
  /** Partial above this share (provisional). */
  threshold: number;
  /**
   * Per mask type, as shares of the shoreline ring; types can overlap. Counted: cloud,
   * cloudShadow, terrainShadow, noData, snowIceInOutline. Recorded only (not counted):
   * snowIceOnLand, which cannot hide water.
   */
  byType: {
    cloud: number;
    cloudShadow: number;
    terrainShadow: number;
    noData: number;
    snowIceInOutline: number;
    snowIceOnLand: number;
  };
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

export type AreaBound = 'exact' | 'lower_bound';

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
  /** Primary reason. */
  reason: MeasurementReason | null;
  /** All applicable reasons, primary first (1.2.0+; absent on older records). */
  reasons?: MeasurementReason[];
  flags: MeasurementFlags;
  /** Delineated water polygon (WGS84); null when no area was measured. */
  waterGeometry: LakeGeometry | null;
  /** The primary water index this record was (or would have been) delineated with. Absent on 1.0.0 records. */
  waterIndex?: WaterIndex | null;
  separation?: MeasurementSeparation | null;
  quality?: MeasurementQuality | null;
  overrides?: MeasurementOverrides | null;
  shoreline?: MeasurementShoreline | null;
  /**
   * 1.2.0+: 'exact' for ok; 'lower_bound' for partial — masking or the search edge can only
   * hide water, so the true area is at least areaM2. Null when there is no area.
   */
  areaBound?: AreaBound | null;
  /**
   * Attached on read from the append-only measurement_marks collection (the stored record is
   * never modified): the record is not a valid observation of this lake. Kept for the audit
   * trail; excluded from time series, gap statistics and growth.
   */
  invalid?: { reason: string; markedAt: string; markedBy: string } | null;
  /**
   * Multipart outlines: water connected only to outline parts other than the largest.
   * NOT included in areaM2, which is the main lake. Empty for single-part outlines and 1.0.0 records.
   */
  otherParts?: OtherPartWater[];
  /** Set when this record was a candidate observation carried over at promotion. */
  carriedFrom: { candidateId: string; promotedAt: string } | null;
}

/**
 * Whether a measurement may feed growth flags. Only the current method (CURRENT_METHOD)
 * and only measured areas count. Partial
 * measurements DO count, as lower bounds (areaBound; use compareAreas). Partial ice cover
 * never counts (the area is not open-water extent). Degraded observations and lakes near
 * the resolution limit are excluded unless the caller opts in explicitly.
 */
export function isGrowthEligible(
  m: Pick<Measurement, 'status' | 'areaM2' | 'quality' | 'reason' | 'uncertainty'> & { method?: { name: string; version: string }; invalid?: unknown },
  opts: { includeDegraded?: boolean; includeNearResolutionLimit?: boolean } = {},
): boolean {
  if (m.invalid) return false;
  // Only the current method enters time series and growth; older records stay stored but are excluded.
  if (m.method && !isCurrentMethod({ method: m.method })) return false;
  if ((m.status !== 'ok' && m.status !== 'partial') || m.areaM2 == null) return false;
  if (m.reason === 'partial_ice_cover') return false;
  if (m.quality?.degraded && !opts.includeDegraded) return false;
  if (m.uncertainty?.nearResolutionLimit && !opts.includeNearResolutionLimit) return false;
  return true;
}

/** One area observation for comparison: the value, its ± uncertainty, and whether it is a lower bound. */
export interface AreaObservation {
  areaM2: number;
  uncertaintyM2: number;
  bound: AreaBound;
}

export type AreaComparison = 'increase' | 'decrease' | 'no_detectable_change' | 'inconclusive';

/**
 * Compares an earlier and a later area, honouring lower bounds (partial measurements:
 * the true area is at least the measured area).
 *  - increase: later − σ exceeds earlier + σ, and the EARLIER value is exact
 *    (a lower-bound earlier value could itself be larger than measured).
 *  - decrease: later + σ is below earlier − σ, and the LATER value is exact.
 *  - no_detectable_change: both exact and within the combined uncertainty.
 *  - inconclusive: anything else (a lower bound cannot rule out change).
 * This is a change signal for human review, never a statement about outburst likelihood.
 */
export function compareAreas(earlier: AreaObservation, later: AreaObservation): AreaComparison {
  const up = later.areaM2 - later.uncertaintyM2 > earlier.areaM2 + earlier.uncertaintyM2;
  const down = later.areaM2 + later.uncertaintyM2 < earlier.areaM2 - earlier.uncertaintyM2;
  if (up && earlier.bound === 'exact') return 'increase';
  if (down && later.bound === 'exact') return 'decrease';
  if (!up && !down && earlier.bound === 'exact' && later.bound === 'exact') return 'no_detectable_change';
  return 'inconclusive';
}

/** The only method whose measurements enter time series and growth analysis. Older records stay stored. */
export const CURRENT_METHOD = Object.freeze({ name: 's2-mndwi-otsu', version: '1.2.0' });

export function isCurrentMethod(m: { method: { name: string; version: string } }): boolean {
  return m.method.name === CURRENT_METHOD.name && m.method.version === CURRENT_METHOD.version;
}

/**
 * All reasons of a record, primary first. Records stored before `reasons` existed (and that
 * cannot be updated in place: time-series documents) are read as [reason].
 */
export function reasonsOf(m: { reason?: MeasurementReason | null; reasons?: MeasurementReason[] | null }): MeasurementReason[] {
  if (m.reasons && m.reasons.length > 0) return m.reasons;
  return m.reason ? [m.reason] : [];
}
