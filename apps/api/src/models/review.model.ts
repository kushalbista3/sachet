import mongoose, { Schema, type InferSchemaType } from 'mongoose';
import { REVIEW_ACTIONS, REVIEW_SUBJECT_KINDS } from '@sachet/shared';

/**
 * What a person recorded about a candidate or a lake flag. APPEND-ONLY: a review is added and
 * then never changed or deleted (every update and delete through this model throws), and it
 * never removes evidence. A later review of the same subject is another record.
 */
const ReviewSchema = new Schema(
  {
    subject: {
      type: new Schema(
        {
          kind: { type: String, enum: REVIEW_SUBJECT_KINDS, required: true },
          candidateId: { type: String, default: null },
          /** The discovery-scan body the candidate was queued from (bodyId is scan-local; bodyKey is the geometry key). */
          body: {
            type: new Schema({ scanId: { type: String, required: true }, bodyId: { type: String, required: true }, bodyKey: { type: String, required: true } }, { _id: false }),
            default: null,
          },
          lakeId: { type: String, default: null },
          /** A flag is identified by its content: a growth run deletes and re-creates open flags, so ids change. */
          flag: {
            type: new Schema(
              { type: { type: String, required: true }, ruleSet: { type: String, required: true }, periodStart: { type: Date, required: true }, periodEnd: { type: Date, required: true } },
              { _id: false },
            ),
            default: null,
          },
        },
        { _id: false },
      ),
      required: true,
    },
    action: { type: String, enum: REVIEW_ACTIONS, required: true },
    reviewer: { type: String, required: true, trim: true, minlength: 1 },
    /** When the review took place (a note can record an earlier review). */
    reviewedAt: { type: Date, required: true },
    /** When this record was written. */
    recordedAt: { type: Date, required: true },
    /** The note, or the reason for the action. */
    text: { type: String, required: true, trim: true, minlength: 1 },
    /** What the review rests on: source files with their SHA-256, values, references. */
    evidence: { type: Schema.Types.Mixed, default: null },
    /** growth_flag: the flag's evidence as it was when reviewed. */
    snapshot: { type: Schema.Types.Mixed, default: null },
    recordedBy: { type: String, enum: ['api', 'script'], required: true },
  },
  { collection: 'reviews', strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false },
);
ReviewSchema.index({ 'subject.candidateId': 1, recordedAt: 1 });
ReviewSchema.index({ 'subject.lakeId': 1, recordedAt: 1 });

ReviewSchema.pre('validate', function () {
  const s = this.subject;
  if (s?.kind === 'candidate' && !s.candidateId) this.invalidate('subject.candidateId', 'a candidate review names the candidate');
  if (s?.kind === 'growth_flag' && (!s.lakeId || !s.flag)) this.invalidate('subject.flag', 'a flag review names the lake and the flag (type, rule set, period)');
});

// Append-only: no path through this model changes or removes a stored review.
export const REVIEWS_APPEND_ONLY = 'reviews are append-only: a review is never changed or deleted';
const refuse = () => { throw new Error(REVIEWS_APPEND_ONLY); };
ReviewSchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete'], refuse);
ReviewSchema.pre('deleteOne', { document: true, query: false }, refuse);
ReviewSchema.pre('bulkWrite', refuse);
ReviewSchema.pre('save', function () { if (!this.isNew) refuse(); });

export type ReviewDoc = InferSchemaType<typeof ReviewSchema>;
export const ReviewModel = mongoose.model('Review', ReviewSchema);
