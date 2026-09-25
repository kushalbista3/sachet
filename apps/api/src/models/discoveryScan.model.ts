import mongoose, { Schema, type InferSchemaType } from 'mongoose';

/**
 * One discovery scan of one tile: parameters, scene counts, every detected water body and the
 * filter that removed it (or the candidate it became), and Earth Engine usage. Append-only.
 */
const DiscoveryScanSchema = new Schema(
  {
    tileId: { type: String, required: true },
    bbox: { type: [Number], required: true },
    configVersion: { type: String, required: true },
    config: { type: Schema.Types.Mixed, required: true },
    period: { type: new Schema({ start: String, end: String }, { _id: false }), required: true },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
    scenes: { type: Schema.Types.Mixed, required: true },
    bodies: { type: Schema.Types.Mixed, required: true },
    candidates: { type: Schema.Types.Mixed, required: true },
    earthEngine: { type: Schema.Types.Mixed, default: null },
    error: { type: String, default: null },
  },
  { collection: 'discovery_scans', strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false },
);
DiscoveryScanSchema.index({ tileId: 1, startedAt: -1 });

export type DiscoveryScanDoc = InferSchemaType<typeof DiscoveryScanSchema>;
export const DiscoveryScanModel = mongoose.model('DiscoveryScan', DiscoveryScanSchema);
