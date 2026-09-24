import mongoose, { Schema, type InferSchemaType } from 'mongoose';

/**
 * Append-only marks on stored measurements, kept apart from the measurements themselves so
 * the original records are never modified (and time-series documents need no updates).
 * kind 'invalid': the record is not a valid observation of the lake (e.g. a catalog
 * footprint error). Invalid records stay stored for the audit trail and are excluded from
 * time series, gap statistics and growth analysis.
 */
const MeasurementMarkSchema = new Schema(
  {
    measurementId: { type: Schema.Types.ObjectId, required: true },
    lakeId: { type: String, required: true },
    kind: { type: String, enum: ['invalid'], required: true },
    reason: { type: String, required: true, minlength: 1 },
    markedAt: { type: Date, required: true },
    markedBy: { type: String, required: true, minlength: 1 },
  },
  { collection: 'measurement_marks', strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false },
);
MeasurementMarkSchema.index({ measurementId: 1, kind: 1 }, { unique: true });
MeasurementMarkSchema.index({ lakeId: 1 });

export type MeasurementMarkDoc = InferSchemaType<typeof MeasurementMarkSchema>;
export const MeasurementMarkModel = mongoose.model('MeasurementMark', MeasurementMarkSchema);

/** Ids (as strings) of the lake's measurements marked invalid, with their marks. */
export async function invalidMarks(lakeId: string) {
  const marks = await MeasurementMarkModel.find({ lakeId, kind: 'invalid' }).lean();
  return new Map(marks.map((m) => [String(m.measurementId), { reason: m.reason, markedAt: m.markedAt.toISOString(), markedBy: m.markedBy }]));
}
