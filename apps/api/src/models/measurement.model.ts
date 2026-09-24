import mongoose, { Schema, type InferSchemaType } from 'mongoose';
import { SENSORS } from '@sachet/shared';
import { observationFields, observationRuleViolations } from './observation.fields.js';

/**
 * Time-series bucket span: 365 days (the MongoDB maximum). Records are days apart, so a
 * 30-day span ('hours' granularity) left 2–3 records per bucket. Can only ever be raised.
 */
export const BUCKET_SPAN_SECONDS = 31_536_000;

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
    timeseries: { timeField: 'acquiredAt', metaField: 'meta', bucketMaxSpanSeconds: BUCKET_SPAN_SECONDS, bucketRoundingSeconds: BUCKET_SPAN_SECONDS },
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

/**
 * Raises an existing collection's bucket span to BUCKET_SPAN_SECONDS (irreversible: MongoDB
 * only allows increases). Affects buckets created afterwards. Returns the options before/after.
 */
export async function raiseBucketSpan() {
  const db = mongoose.connection.db!;
  const opts = async () => {
    const [c] = (await db.listCollections({ name: 'measurements' }).toArray()) as { options?: { timeseries?: Record<string, unknown> } }[];
    return c?.options?.timeseries;
  };
  const before = await opts();
  if (Number(before?.['bucketMaxSpanSeconds'] ?? 0) < BUCKET_SPAN_SECONDS) {
    await db.command({ collMod: 'measurements', timeseries: { bucketMaxSpanSeconds: BUCKET_SPAN_SECONDS, bucketRoundingSeconds: BUCKET_SPAN_SECONDS } });
  }
  return { before, after: await opts() };
}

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
