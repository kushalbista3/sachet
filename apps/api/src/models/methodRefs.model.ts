import mongoose, { Schema, type InferSchemaType } from 'mongoose';

/**
 * Method configuration and per-lake analysis regions, stored ONCE and referenced from each
 * measurement by content hash (method.params.methodConfigRef / regionsRef). Content is
 * immutable: the _id is the SHA-256 of its canonical JSON, so identical content is stored once
 * and a reference always resolves to exactly what the measurement used.
 */
const MethodConfigSchema = new Schema(
  {
    _id: { type: String, required: true },
    method: { type: new Schema({ name: String, version: String }, { _id: false }), required: true },
    content: { type: Schema.Types.Mixed, required: true },
    createdAt: { type: Date, required: true },
  },
  { collection: 'method_configs', strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false },
);
MethodConfigSchema.index({ 'method.name': 1, 'method.version': 1 });

const AnalysisRegionsSchema = new Schema(
  {
    _id: { type: String, required: true },
    lakeId: { type: String, required: true },
    method: { type: new Schema({ name: String, version: String }, { _id: false }), required: true },
    content: { type: Schema.Types.Mixed, required: true },
    createdAt: { type: Date, required: true },
  },
  { collection: 'analysis_regions', strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false },
);
AnalysisRegionsSchema.index({ lakeId: 1, 'method.version': 1 });

export type MethodConfigDoc = InferSchemaType<typeof MethodConfigSchema>;
export type AnalysisRegionsDoc = InferSchemaType<typeof AnalysisRegionsSchema>;
export const MethodConfigModel = mongoose.model('MethodConfig', MethodConfigSchema);
export const AnalysisRegionsModel = mongoose.model('AnalysisRegions', AnalysisRegionsSchema);
