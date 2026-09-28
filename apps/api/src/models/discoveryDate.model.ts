import mongoose, { Schema, type InferSchemaType } from 'mongoose';

/**
 * One date of a discovery scan's per-date step for one tile: each followed body's lake-zone Otsu
 * threshold and its pixel counts at that threshold, or a gap when Earth Engine still failed after
 * retries. Written as soon as the date is done, so a rerun continues where a scan stopped.
 *
 * The record is valid only for exactly the inputs its cacheKey hashes (tile, date, each granule's
 * Level-2A PRODUCT_ID and Cloud Score+ generation date and model version, the body set, the S2
 * method version and masking parameters, the discovery version and the Otsu parameters); any
 * change is a cache miss.
 * The full histograms are NOT here: they are in a compressed local file (histogramFile), traced by
 * its SHA-256. A file depends only on histKey (no Otsu or discovery parameters in it).
 */
const BodyRowSchema = new Schema(
  {
    bodyId: { type: String, required: true },
    /** MNDWI threshold from the lake-zone Otsu; null = not separable (water not counted). */
    threshold: { type: Number, default: null },
    separability: { type: Number, required: true },
    water: { type: Number, required: true },
    clear: { type: Number, required: true },
    snow: { type: Number, required: true },
    obscured: { type: Number, required: true },
    total: { type: Number, required: true },
  },
  { _id: false },
);

const DiscoveryDateSchema = new Schema(
  {
    tileId: { type: String, required: true },
    /** UTC acquisition date, YYYY-MM-DD. */
    date: { type: String, required: true },
    cacheKey: { type: String, required: true },
    histKey: { type: String, required: true },
    recordFormat: { type: Number, required: true },
    discoveryVersion: { type: String, required: true },
    s2MethodVersion: { type: String, required: true },
    /** Hash of the S2 masking/resolution/histogram parameters (everything but Otsu). */
    paramsHash: { type: String, required: true },
    otsuParams: { type: Schema.Types.Mixed, required: true },
    bodySetHash: { type: String, required: true },
    inputs: {
      type: [new Schema({ sceneId: { type: String, required: true }, s2ProductId: { type: String, default: null }, csPlusGenerated: { type: String, default: null }, csPlusModelVersion: { type: String, default: null } }, { _id: false })],
      required: true,
    },
    status: { type: String, enum: ['ok', 'gap'], required: true },
    /** Why a gap has no result ('earth_engine_failure'); null when ok. */
    reason: { type: String, default: null },
    bodies: { type: [BodyRowSchema], default: [] },
    histogramFile: {
      type: new Schema({ path: { type: String, required: true }, sha256: { type: String, required: true }, bytes: { type: Number, required: true } }, { _id: false }),
      default: null,
    },
    /** Why there is no histogram file ('low_disk', 'write_failed: …'), or null. */
    histogramFileReason: { type: String, default: null },
    /** Every failure of this date, kept after a later success (audit). */
    failures: {
      type: [new Schema({ at: { type: Date, required: true }, stage: { type: String, enum: ['histograms', 'counts'], required: true }, error: { type: String, required: true }, attempts: { type: Number, required: true } }, { _id: false })],
      default: [],
    },
    computedAt: { type: Date, default: null },
    seconds: { type: Number, default: null },
    updatedAt: { type: Date, required: true },
  },
  { collection: 'discovery_dates', strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false },
);
DiscoveryDateSchema.index({ tileId: 1, date: 1, cacheKey: 1 }, { unique: true });
DiscoveryDateSchema.index({ tileId: 1, histKey: 1 });

export type DiscoveryDateDoc = InferSchemaType<typeof DiscoveryDateSchema>;
export const DiscoveryDateModel = mongoose.model('DiscoveryDate', DiscoveryDateSchema);
