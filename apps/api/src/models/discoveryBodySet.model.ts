import mongoose, { Schema, type InferSchemaType } from 'mongoose';

/**
 * The bodies a discovery scan follows through time (after locating, merging and the static
 * filters): each body's footprint (counts) and lake zone (histogram / Otsu). Stored ONCE and
 * referenced by content hash from every per-date record (discovery_dates.bodySetHash), so each
 * cached threshold and count traces to the geometry it was measured over.
 */
const DiscoveryBodySetSchema = new Schema(
  {
    _id: { type: String, required: true },
    tileId: { type: String, required: true },
    configVersion: { type: String, required: true },
    bodies: {
      type: [new Schema({ id: { type: String, required: true }, footprint: { type: Schema.Types.Mixed, required: true }, zone: { type: Schema.Types.Mixed, required: true } }, { _id: false })],
      required: true,
    },
    createdAt: { type: Date, required: true },
  },
  { collection: 'discovery_body_sets', strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false },
);
DiscoveryBodySetSchema.index({ tileId: 1, createdAt: -1 });

export type DiscoveryBodySetDoc = InferSchemaType<typeof DiscoveryBodySetSchema>;
export const DiscoveryBodySetModel = mongoose.model('DiscoveryBodySet', DiscoveryBodySetSchema);
