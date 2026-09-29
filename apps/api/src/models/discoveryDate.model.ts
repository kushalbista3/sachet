import mongoose, { Schema, type InferSchemaType } from 'mongoose';

/**
 * One date of a discovery scan's per-date step for one tile (record format 3): for each body
 * computed so far, its lake-zone Otsu threshold and its pixel counts at that threshold, keyed by
 * the body's GEOMETRY (bodyKey; see discovery_bodies), not by a scan's body IDs or body set. A
 * later scan whose body set differs reuses every body it shares and computes only the new ones,
 * which are pushed onto the same record. A (date, body) pair is done when its row exists; Earth
 * Engine failures after retries are kept in `failures` (a gap), never an abort.
 *
 * The record is valid only for exactly the inputs its dateKey hashes (tile, date, each granule's
 * Level-2A PRODUCT_ID and Cloud Score+ generation date and model version, the S2 method version
 * and masking parameters, the discovery version and the Otsu parameters); any change is a miss.
 * The full histograms are NOT here: they are compressed local files (histogramFiles), traced by
 * SHA-256; they depend only on histKey (no Otsu or discovery parameters) and the body keys listed.
 * Record format 2 documents (keyed by body set, `bodies` by body ID) may remain; they are inert.
 */
const RowSchema = new Schema(
  {
    bodyKey: { type: String, required: true },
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

const FileSchema = new Schema(
  {
    /** Relative to the histogram root; null when not written (see reason). */
    path: { type: String, default: null },
    sha256: { type: String, default: null },
    bytes: { type: Number, default: null },
    /** Why there is no file ('low_disk', 'write_failed: …'), or null. */
    reason: { type: String, default: null },
    /** The bodies whose histograms this file holds. */
    bodyKeys: { type: [String], required: true },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const DiscoveryDateSchema = new Schema(
  {
    tileId: { type: String, required: true },
    /** UTC acquisition date, YYYY-MM-DD. */
    date: { type: String, required: true },
    dateKey: { type: String, required: true },
    histKey: { type: String, required: true },
    recordFormat: { type: Number, required: true },
    discoveryVersion: { type: String, required: true },
    s2MethodVersion: { type: String, required: true },
    /** Hash of the S2 masking/resolution/histogram parameters (everything but Otsu). */
    paramsHash: { type: String, required: true },
    otsuParams: { type: Schema.Types.Mixed, required: true },
    inputs: {
      type: [new Schema({ sceneId: { type: String, required: true }, s2ProductId: { type: String, default: null }, csPlusGenerated: { type: String, default: null }, csPlusModelVersion: { type: String, default: null } }, { _id: false })],
      required: true,
    },
    rows: { type: [RowSchema], default: [] },
    histogramFiles: { type: [FileSchema], default: [] },
    /** Every failure on this date (the bodies it left without a result), kept after a later success (audit). */
    failures: {
      type: [new Schema({ at: { type: Date, required: true }, stage: { type: String, enum: ['histograms', 'counts'], required: true }, error: { type: String, required: true }, attempts: { type: Number, required: true }, bodies: { type: Number, required: true } }, { _id: false })],
      default: [],
    },
    /** Set when a record was converted from an earlier format (what, when, from which body set). */
    migratedFrom: { type: Schema.Types.Mixed, default: null },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: 'discovery_dates', strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false },
);
DiscoveryDateSchema.index({ tileId: 1, date: 1, dateKey: 1 }, { unique: true, partialFilterExpression: { recordFormat: 3 } });
DiscoveryDateSchema.index({ tileId: 1, histKey: 1 });

export type DiscoveryDateDoc = InferSchemaType<typeof DiscoveryDateSchema>;
export const DiscoveryDateModel = mongoose.model('DiscoveryDate', DiscoveryDateSchema);
