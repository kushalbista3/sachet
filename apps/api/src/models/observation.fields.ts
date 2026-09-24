/**
 * Fields and rules shared by every observation of water: a stored Measurement and a
 * Candidate observation (which becomes a Measurement on promotion). One definition,
 * so both are held to the same provenance rules.
 */
import { Schema } from 'mongoose';
import { MEASUREMENT_REASONS, MEASUREMENT_STATUSES, WATER_INDICES } from '@sachet/shared';

// Null = not applicable to this sensor; never coerced to 0.
const fraction = { type: Number, default: null, min: 0, max: 1 };

export const polygonalGeometrySchema = () =>
  new Schema(
    {
      type: { type: String, enum: ['Polygon', 'MultiPolygon'], required: true },
      // Shape is checked by MongoDB's 2dsphere index where indexed, and by turf where used.
      coordinates: { type: Schema.Types.Mixed, required: true },
    },
    { _id: false },
  );

export const observationFields = () => ({
  acquiredAt: { type: Date, required: true },
  sceneId: { type: String, required: true },
  areaM2: { type: Number, default: null, min: 0 },
  uncertainty: {
    type: new Schema(
      {
        pixelCount: { type: Number, required: true, min: 0 },
        resolutionM: { type: Number, required: true, min: 0 },
        areaUncertaintyM2: { type: Number, required: true, min: 0 },
        // Absent on method 1.0.0 records.
        edgeResolutionM: { type: Number, default: null, min: 0 },
        nearResolutionLimit: { type: Boolean, required: true },
      },
      { _id: false },
    ),
    default: null,
  },
  threshold: {
    type: new Schema(
      {
        index: { type: String, enum: WATER_INDICES, required: true },
        value: { type: Number, required: true },
        method: { type: String, enum: ['otsu'], required: true },
        bufferM: { type: Number, required: true, min: 0 },
      },
      { _id: false },
    ),
    default: null,
  },
  method: {
    type: new Schema(
      {
        name: { type: String, required: true },
        version: { type: String, required: true },
        params: { type: Schema.Types.Mixed, required: true },
      },
      { _id: false },
    ),
    required: true,
  },
  maskedFractions: {
    type: new Schema(
      {
        cloud: fraction,
        cloudShadow: fraction,
        snowIce: fraction,
        terrainShadow: fraction,
        layover: fraction,
        radarShadow: fraction,
        noData: fraction,
      },
      { _id: false },
    ),
    required: true,
  },
  cloudFraction: { type: Number, default: null, min: 0, max: 1 },
  status: { type: String, enum: MEASUREMENT_STATUSES, required: true },
  reason: { type: String, enum: [...MEASUREMENT_REASONS, null], default: null },
  // All applicable reasons, primary first (1.2.0+). Empty for ok and for older records.
  reasons: { type: [{ type: String, enum: MEASUREMENT_REASONS }], default: [] },
  flags: {
    type: new Schema(
      {
        touchesBufferEdge: { type: Boolean, required: true },
        touchesMask: { type: Boolean, required: true },
        indexDisagreement: { type: Boolean, required: true },
      },
      { _id: false },
    ),
    required: true,
  },
  waterGeometry: { type: polygonalGeometrySchema(), default: null },
  /** True when the water polygons are stored in measurement_geometries (same _id), not inline. */
  geometryStored: { type: Boolean, default: false },
  // The fields below are absent (null) on method 1.0.0 records.
  waterIndex: { type: String, enum: [...WATER_INDICES, null], default: null },
  separation: {
    type: new Schema(
      {
        index: { type: String, enum: WATER_INDICES, required: true },
        score: { type: Number, required: true, min: 0, max: 1 },
        floor: { type: Number, required: true, min: 0, max: 1 },
        passed: { type: Boolean, required: true },
      },
      { _id: false },
    ),
    default: null,
  },
  quality: {
    type: new Schema(
      {
        degraded: { type: Boolean, required: true },
        swirMedian: { type: Number, default: null },
        swirThreshold: { type: Number, required: true },
        swirBasis: {
          type: String,
          enum: ['interior_water', 'not_evaluated_near_resolution_limit', 'not_assessed_too_few_interior_pixels', null],
          default: null,
        },
        swirPixels: { type: Number, default: null, min: 0 },
      },
      { _id: false },
    ),
    default: null,
  },
  areaBound: { type: String, enum: ['exact', 'lower_bound', null], default: null },
  shoreline: {
    type: new Schema(
      {
        maskedShare: { type: Number, required: true, min: 0, max: 1 },
        threshold: { type: Number, required: true, min: 0, max: 1 },
        byType: {
          type: new Schema(
            {
              cloud: { type: Number, required: true, min: 0, max: 1 },
              cloudShadow: { type: Number, required: true, min: 0, max: 1 },
              terrainShadow: { type: Number, required: true, min: 0, max: 1 },
              noData: { type: Number, required: true, min: 0, max: 1 },
              snowIceInOutline: { type: Number, required: true, min: 0, max: 1 },
              snowIceOnLand: { type: Number, required: true, min: 0, max: 1 },
            },
            { _id: false },
          ),
          required: true,
        },
      },
      { _id: false },
    ),
    default: null,
  },
  otherParts: {
    type: [
      new Schema(
        {
          partIndex: { type: Number, required: true, min: 0 },
          pixelCount: { type: Number, required: true, min: 0 },
          areaM2: { type: Number, required: true, min: 0 },
          waterGeometry: { type: polygonalGeometrySchema(), default: null },
        },
        { _id: false },
      ),
    ],
    default: [],
  },
  overrides: {
    type: new Schema(
      {
        sclSnowToWaterPixels: { type: Number, required: true, min: 0 },
        sclSnowToWaterFraction: { type: Number, required: true, min: 0, max: 1 },
      },
      { _id: false },
    ),
    default: null,
  },
});

interface ObservationLike {
  status?: string | null;
  reasons?: string[] | null;
  areaM2?: number | null;
  uncertainty?: unknown;
  threshold?: unknown;
  waterGeometry?: unknown;
  geometryStored?: boolean | null;
  sceneId?: string | null;
  method?: { version?: string | null } | null;
  separation?: { score?: number | null } | null;
  reason?: string | null;
}

/**
 * An area value must carry its uncertainty, threshold and polygon; a record without
 * an area must say why and must not carry an area or polygon. Returns [path, message] pairs.
 */
export function observationRuleViolations(o: ObservationLike): [string, string][] {
  const out: [string, string][] = [];
  const hasArea = o.status === 'ok' || o.status === 'partial';
  if (hasArea && (o.areaM2 == null || o.uncertainty == null || o.threshold == null || (o.waterGeometry == null && !o.geometryStored))) {
    out.push(['areaM2', `status "${o.status}" requires areaM2, uncertainty, threshold and waterGeometry`]);
  }
  // An area record carries no reason, except partial ice cover (1.2.0+), which is only valid as partial.
  if (hasArea && o.reason != null && !(o.status === 'partial' && o.reason === 'partial_ice_cover')) {
    out.push(['reason', `status "${o.status}" must not carry reason "${o.reason}"`]);
  }
  if (!hasArea && (o.areaM2 != null || o.waterGeometry != null || o.geometryStored)) {
    out.push(['areaM2', `status "${o.status}" must not carry an area value or polygon`]);
  }
  if (!hasArea && o.reason == null) out.push(['reason', `status "${o.status}" requires a reason`]);
  // A threshold failure keeps its scene and separability score, so a later method version can
  // re-measure exactly these records (maintainer decision 2026-09-24). 1.0.0 records predate the field.
  if (o.reason === 'threshold_not_separable' && o.method?.version !== '1.0.0' && (!o.sceneId || typeof o.separation?.score !== 'number')) {
    out.push(['separation', 'reason "threshold_not_separable" requires sceneId and separation.score']);
  }
  if (o.status === 'not_attempted' && o.reason !== 'not_attempted_outside_season') {
    out.push(['reason', `status "not_attempted" must carry reason "not_attempted_outside_season", not "${o.reason}"`]);
  }
  if (o.reason === 'not_attempted_outside_season' && o.status !== 'not_attempted') {
    out.push(['status', `reason "not_attempted_outside_season" is only valid with status "not_attempted"`]);
  }
  // When all reasons are recorded, the primary one comes first.
  if (o.reasons && o.reasons.length > 0 && o.reasons[0] !== o.reason) {
    out.push(['reasons', `reasons[0] ("${o.reasons[0]}") must equal the primary reason ("${o.reason}")`]);
  }
  return out;
}
