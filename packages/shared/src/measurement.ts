export const SENSORS = ['S2', 'S1', 'L5', 'L7', 'L8', 'L9'] as const;
export type Sensor = (typeof SENSORS)[number];

/**
 * ok               clear observation, area measured
 * partial          area measured but part of the lake buffer was masked
 * obscured         no usable observation (cloud, shadow, layover); a gap, not a zero
 * below_resolution lake too small to resolve reliably at this sensor's resolution
 * failed           processing error; see method.params / logs
 */
export const MEASUREMENT_STATUSES = ['ok', 'partial', 'obscured', 'below_resolution', 'failed'] as const;
export type MeasurementStatus = (typeof MEASUREMENT_STATUSES)[number];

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

/** Fractions (0–1) of the lake buffer excluded, per reason. */
export interface MaskedFractions {
  cloud: number;
  cloudShadow: number;
  terrainShadow: number;
  layover: number;
  radarShadow: number;
  noData: number;
}

export interface Measurement {
  meta: { lakeId: string; sensor: Sensor };
  /** Scene acquisition time (ISO 8601, UTC). */
  acquiredAt: string;
  sceneId: string;
  /** Null whenever status is not ok/partial; a gap is recorded, never filled. */
  areaM2: number | null;
  uncertainty: MeasurementUncertainty | null;
  threshold: MeasurementThreshold | null;
  method: MeasurementMethod;
  maskedFractions: MaskedFractions;
  status: MeasurementStatus;
}
