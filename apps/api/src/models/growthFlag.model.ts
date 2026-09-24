import mongoose, { Schema, type InferSchemaType } from 'mongoose';

/**
 * A change signal flagged for human review. Never a ranking, a score or a statement about
 * outburst likelihood; no alert is issued from it automatically (CLAUDE.md).
 */
export const GROWTH_FLAG_TYPES = ['sustained_growth', 'sudden_jump', 'sudden_loss', 'new_water'] as const;

const GrowthFlagSchema = new Schema(
  {
    lakeId: { type: String, default: null }, // null for new water outside every registry lake
    type: { type: String, enum: GROWTH_FLAG_TYPES, required: true },
    status: { type: String, enum: ['flagged_for_review', 'reviewed', 'superseded'], required: true, default: 'flagged_for_review' },
    /** Set when a newer rule set recomputed this lake: the flag is kept for the record, not shown as current. */
    supersededAt: { type: Date, default: null },
    supersededByRuleSet: { type: String, default: null },
    reasons: { type: [String], required: true, validate: (v: string[]) => v.length > 0 },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    evidence: { type: Schema.Types.Mixed, required: true },
    thresholds: { type: Schema.Types.Mixed, required: true },
    ruleSet: { type: String, required: true },
    method: { type: new Schema({ name: String, version: String }, { _id: false }), required: true },
  },
  { collection: 'growth_flags', strict: 'throw', versionKey: false, timestamps: { createdAt: true, updatedAt: false }, autoCreate: false, autoIndex: false },
);
GrowthFlagSchema.index({ lakeId: 1, ruleSet: 1, 'method.version': 1, status: 1 });

export type GrowthFlagDoc = InferSchemaType<typeof GrowthFlagSchema>;
export const GrowthFlagModel = mongoose.model('GrowthFlag', GrowthFlagSchema);
