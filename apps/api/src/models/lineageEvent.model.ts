import mongoose, { Schema, type InferSchemaType } from 'mongoose';
import { LINEAGE_EVENT_TYPES } from '@sachet/shared';

const LineageEventSchema = new Schema(
  {
    type: { type: String, enum: LINEAGE_EVENT_TYPES, required: true },
    parents: { type: [String], required: true },
    children: { type: [String], required: true },
    /** { measurementId } or { candidateId } per child, in child order. */
    childGeometrySources: { type: [Schema.Types.Mixed], required: true },
    effectiveDate: { type: Date, required: true },
    reviewer: { type: String, required: true },
    reason: { type: String, required: true },
  },
  { collection: 'lineage_events', strict: 'throw', versionKey: false, timestamps: { createdAt: true, updatedAt: false }, autoCreate: false, autoIndex: false },
);

LineageEventSchema.index({ parents: 1 });
LineageEventSchema.index({ children: 1 });

export type LineageEventDoc = InferSchemaType<typeof LineageEventSchema>;
export const LineageEventModel = mongoose.model('LineageEvent', LineageEventSchema);
