import mongoose, { Schema, type InferSchemaType } from 'mongoose';
import { polygonalGeometrySchema } from './observation.fields.js';

/**
 * Water polygons of a measurement, stored outside the time-series collection (large nested
 * arrays pack badly into time-series buckets). _id is the measurement's _id; the measurement
 * carries geometryStored: true. Coordinates are rounded to 6 decimals when stored.
 */
const MeasurementGeometrySchema = new Schema(
  {
    _id: { type: Schema.Types.ObjectId, required: true },
    lakeId: { type: String, required: true },
    acquiredAt: { type: Date, required: true },
    waterGeometry: { type: polygonalGeometrySchema(), default: null },
    otherParts: {
      type: [new Schema({ partIndex: { type: Number, required: true, min: 0 }, waterGeometry: { type: polygonalGeometrySchema(), default: null } }, { _id: false })],
      default: [],
    },
    createdAt: { type: Date, required: true },
  },
  { collection: 'measurement_geometries', strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false },
);
MeasurementGeometrySchema.index({ lakeId: 1, acquiredAt: 1 });

export type MeasurementGeometryDoc = InferSchemaType<typeof MeasurementGeometrySchema>;
export const MeasurementGeometryModel = mongoose.model('MeasurementGeometry', MeasurementGeometrySchema);
