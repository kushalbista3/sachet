import mongoose, { Schema, type InferSchemaType } from 'mongoose';
import { MEASUREMENT_REASONS, MEASUREMENT_STATUSES, SENSORS, WATER_INDICES } from '@sachet/shared';

// Null = not applicable to this sensor; never coerced to 0.
const fraction = { type: Number, default: null, min: 0, max: 1 };

const MeasurementSchema = new Schema(
  {
    meta: {
      type: new Schema(
        {
          lakeId: { type: String, required: true },
          sensor: { type: String, enum: SENSORS, required: true },
        },
        { _id: false },
      ),
      required: true,
    },
    acquiredAt: { type: Date, required: true },
    sceneId: { type: String, required: true },
    areaM2: { type: Number, default: null, min: 0 },
    uncertainty: {
      type: new Schema(
        {
          pixelCount: { type: Number, required: true, min: 0 },
          resolutionM: { type: Number, required: true, min: 0 },
          areaUncertaintyM2: { type: Number, required: true, min: 0 },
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
    waterGeometry: {
      type: new Schema(
        {
          type: { type: String, enum: ['Polygon', 'MultiPolygon'], required: true },
          coordinates: { type: Schema.Types.Mixed, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
  },
  {
    collection: 'measurements',
    strict: 'throw',
    versionKey: false,
    timeseries: { timeField: 'acquiredAt', metaField: 'meta', granularity: 'hours' },
    autoCreate: false,
    autoIndex: false,
  },
);

// An area value must carry its uncertainty, threshold and polygon; a record without an
// area must say why and must not carry an area or polygon.
MeasurementSchema.pre('validate', function () {
  const hasArea = this.status === 'ok' || this.status === 'partial';
  if (hasArea && (this.areaM2 == null || this.uncertainty == null || this.threshold == null || this.waterGeometry == null)) {
    this.invalidate('areaM2', `status "${this.status}" requires areaM2, uncertainty, threshold and waterGeometry`);
  }
  if (hasArea && this.reason != null) {
    this.invalidate('reason', `status "${this.status}" must not carry a reason`);
  }
  if (!hasArea && (this.areaM2 != null || this.waterGeometry != null)) {
    this.invalidate('areaM2', `status "${this.status}" must not carry an area value or polygon`);
  }
  if (!hasArea && this.reason == null) {
    this.invalidate('reason', `status "${this.status}" requires a reason`);
  }
});

// Time-series collections cannot have unique indexes; the "never re-measure a scene"
// check is done in the service against this secondary index.
MeasurementSchema.index({ 'meta.lakeId': 1, sceneId: 1, 'method.version': 1 });

export type MeasurementDoc = InferSchemaType<typeof MeasurementSchema>;
export const MeasurementModel = mongoose.model('Measurement', MeasurementSchema);

/** Creates `measurements` as a time-series collection; refuses to proceed if a non-time-series one exists. */
export async function ensureMeasurementCollection(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB not connected');
  const [existing] = await db.listCollections({ name: 'measurements' }).toArray();
  if (!existing) {
    await MeasurementModel.createCollection();
  } else if (existing.type !== 'timeseries') {
    throw new Error('Collection "measurements" exists but is not a time-series collection');
  }
  await MeasurementModel.syncIndexes();
}
