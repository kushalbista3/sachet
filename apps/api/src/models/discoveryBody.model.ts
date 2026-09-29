import mongoose, { Schema, type InferSchemaType } from 'mongoose';

/**
 * A water body a discovery scan followed through time, identified by its GEOMETRY: `_id` (the
 * body key) is the first 16 hex characters of the SHA-256 of its canonical { footprint, zone }.
 * Every per-date row in discovery_dates refers to a body by this key, so the same geometry found
 * again by a later scan (even with other bodies around it, or other body IDs) reuses its rows.
 * Stored once; the scan record lists which bodies it followed under which scan-local IDs.
 */
const DiscoveryBodySchema = new Schema(
  {
    _id: { type: String, required: true },
    tileId: { type: String, required: true },
    /** Full SHA-256 of the canonical { footprint, zone } (the key is its first 16 hex characters). */
    fullHash: { type: String, required: true },
    /** Largest located outline + 30 m: the pixel counts' region. */
    footprint: { type: Schema.Types.Mixed, required: true },
    /** Footprint + max(150 m, 1 × equivalent radius): the histogram / Otsu region. */
    zone: { type: Schema.Types.Mixed, required: true },
    firstSeenAt: { type: Date, required: true },
    /**
     * How the zone was built: 'largest_outline' (discovery default: largest located outline +
     * 30 m + buffer) or 'frequent_water_core' (Phase 4.6b pilot: typical-water core + 30 m +
     * buffer), or 'fixed_buffer_75m' (pilot: footprint + a fixed 75 m ring). Null on bodies
     * stored before the pilots (largest_outline).
     */
    zoneSource: { type: String, enum: ['largest_outline', 'frequent_water_core', 'fixed_buffer_75m', null], default: null },
    /** Pilot: the typical-water core, its area, the max number of periods covering it, and the body key of the same body under the default zone. */
    core: { type: Schema.Types.Mixed, default: null },
    coreAreaM2: { type: Number, default: null },
    coreMaxCoverage: { type: Number, default: null },
    derivedFrom: { type: String, default: null },
  },
  { collection: 'discovery_bodies', strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false },
);
DiscoveryBodySchema.index({ tileId: 1 });

export type DiscoveryBodyDoc = InferSchemaType<typeof DiscoveryBodySchema>;
export const DiscoveryBodyModel = mongoose.model('DiscoveryBody', DiscoveryBodySchema);
