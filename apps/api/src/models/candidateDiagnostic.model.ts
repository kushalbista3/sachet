import mongoose, { Schema, type InferSchemaType } from 'mongoose';

/**
 * Diagnostic values for discovery-scan bodies, loaded from a run report (never computed here).
 * DIAGNOSTIC ONLY: nothing in classification, flags or tiers reads these; a card may show them.
 * Keyed by the body's geometry key (discovery_bodies), so they follow the body across scans.
 * kind 'ndwi_in_outline': band and index means over the 10 m pixels inside one evidence outline
 * (the 30 Sep 2026 spectral diagnostic). Append-only: a stored row is never changed.
 */
const CandidateDiagnosticSchema = new Schema(
  {
    kind: { type: String, enum: ['ndwi_in_outline'], required: true },
    tileId: { type: String, required: true },
    bodyKey: { type: String, required: true },
    /** The body's id in the scan the diagnostic was run on (scan-local). */
    bodyId: { type: String, required: true },
    sourceScanId: { type: String, required: true },
    /** UTC acquisition date, YYYY-MM-DD. */
    date: { type: String, required: true },
    /** The row's role in the diagnostic, as written in the report (e.g. "unmapped candidate"). */
    role: { type: String, required: true },
    gloId: { type: String, default: null },
    dateRule: { type: String, default: null },
    outlineFrom: { type: String, default: null },
    granules: { type: [String], required: true },
    productIds: { type: [String], required: true },
    outlinePixels: { type: Number, required: true },
    meanPixels: { type: Number, required: true },
    /** Means over the outline's pixels: B2, B3, B4, B8, B11, B12 (reflectance 0–1), MNDWI, NDWI. */
    mean: { type: Schema.Types.Mixed, required: true },
    /** 10th / 50th / 90th percentiles of B3, B8 and NDWI over the outline's pixels. */
    pct: { type: Schema.Types.Mixed, required: true },
    /** The scan's own stored values for that (body, date): state, exact, areaM2, sigmaM2, threshold, separability. */
    observation: { type: Schema.Types.Mixed, required: true },
    /** The report file the row came from: path, SHA-256, when it was made, its procedure text. */
    source: { type: Schema.Types.Mixed, required: true },
    loadedAt: { type: Date, required: true },
  },
  { collection: 'candidate_diagnostics', strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false },
);
CandidateDiagnosticSchema.index({ kind: 1, bodyKey: 1, date: 1 }, { unique: true });

export type CandidateDiagnosticDoc = InferSchemaType<typeof CandidateDiagnosticSchema>;
export const CandidateDiagnosticModel = mongoose.model('CandidateDiagnostic', CandidateDiagnosticSchema);
