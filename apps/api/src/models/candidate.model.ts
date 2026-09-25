import mongoose, { Schema, type InferSchemaType } from 'mongoose';
import { CANDIDATE_STATUSES, CANDIDATE_TYPES, SENSORS } from '@sachet/shared';
import { observationFields, observationRuleViolations, polygonalGeometrySchema } from './observation.fields.js';

const CandidateObservationSchema = new Schema(
  {
    sensor: { type: String, enum: SENSORS, required: true },
    ...observationFields(),
    suppressed: { type: Boolean, required: true, default: false },
    suppression: {
      type: new Schema({ areaChange: { type: Number, required: true }, iou: { type: Number, required: true } }, { _id: false }),
      default: null,
    },
  },
  { _id: false },
);

CandidateObservationSchema.pre('validate', function () {
  for (const [path, msg] of observationRuleViolations(this)) this.invalidate(path, msg);
});

const CandidateSchema = new Schema(
  {
    geometry: { type: polygonalGeometrySchema(), required: true },
    firstDetectedAt: { type: Date, required: true },
    lastDetectedAt: { type: Date, required: true },
    type: { type: String, enum: CANDIDATE_TYPES, required: true },
    filterResults: {
      type: [
        new Schema(
          {
            name: { type: String, required: true },
            passed: { type: Boolean, required: true },
            value: { type: Schema.Types.Mixed, default: null },
            threshold: { type: Schema.Types.Mixed, default: null },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    observations: { type: [CandidateObservationSchema], default: [] },
    status: { type: String, enum: CANDIDATE_STATUSES, required: true, default: 'PENDING' },
    reviewer: { type: String, default: null },
    reviewedAt: { type: Date, default: null },
    reason: { type: String, default: null },
    promotion: {
      type: new Schema(
        {
          lakeId: { type: String, required: true },
          startedAt: { type: Date, required: true },
          completedAt: { type: Date, default: null },
        },
        { _id: false },
      ),
      default: null,
    },
    dismissedGeometry: { type: polygonalGeometrySchema(), default: null },
    resurfacedFrom: { type: [String], default: [] },
    /**
     * How a discovery scan found this candidate (null for other sources): scan and tile, the
     * observation summary behind its label (including frozen and obscured dates), and whether
     * the Glacial Lake Observatory mapped a lake at the same place.
     */
    discovery: { type: Schema.Types.Mixed, default: null },
  },
  { collection: 'candidates', strict: 'throw', versionKey: false, timestamps: true, autoCreate: false, autoIndex: false },
);

CandidateSchema.index({ geometry: '2dsphere' });
CandidateSchema.index({ dismissedGeometry: '2dsphere' });
CandidateSchema.index({ status: 1, firstDetectedAt: 1 });
CandidateSchema.index({ status: 1, type: 1, firstDetectedAt: 1 });

// A review decision always names the reviewer, the date and the reason.
CandidateSchema.pre('validate', function () {
  if (this.status !== 'PENDING' && (!this.reviewer || !this.reviewedAt || !this.reason)) {
    this.invalidate('reviewer', `${this.status} candidates require reviewer, reviewedAt and reason`);
  }
  if (this.status === 'DISMISSED' && !this.dismissedGeometry) this.invalidate('dismissedGeometry', 'DISMISSED candidates require dismissedGeometry');
  if (this.status === 'CONFIRMED' && !this.promotion) this.invalidate('promotion', 'CONFIRMED candidates require promotion');
});

export type CandidateDoc = InferSchemaType<typeof CandidateSchema>;
export const CandidateModel = mongoose.model('Candidate', CandidateSchema);
