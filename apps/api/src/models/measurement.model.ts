import mongoose, { Schema, type InferSchemaType } from 'mongoose';
import { SENSORS } from '@sachet/shared';
import { observationFields, observationRuleViolations } from './observation.fields.js';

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
    ...observationFields(),
    carriedFrom: {
      type: new Schema(
        {
          candidateId: { type: String, required: true },
          promotedAt: { type: Date, required: true },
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

MeasurementSchema.pre('validate', function () {
  for (const [path, msg] of observationRuleViolations(this)) this.invalidate(path, msg);
});

// Time-series collections cannot have unique indexes; the "never re-measure a scene"
// check is done in the service against this secondary index. method.name is part of
// the key because carried-over candidate observations may use a different method.
MeasurementSchema.index({ 'meta.lakeId': 1, sceneId: 1, 'method.name': 1, 'method.version': 1 });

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
