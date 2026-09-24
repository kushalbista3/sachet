import mongoose, { Schema, type InferSchemaType } from 'mongoose';

const SeedGeometrySchema = new Schema(
  {
    type: { type: String, enum: ['Polygon', 'MultiPolygon'], required: true },
    // Polygon: number[][][]; MultiPolygon: number[][][][]. Shape is checked by the
    // loader and by MongoDB's 2dsphere index, which rejects invalid geometries.
    coordinates: { type: Schema.Types.Mixed, required: true },
  },
  { _id: false },
);

const PointSchema = new Schema(
  {
    type: { type: String, enum: ['Point'], required: true },
    coordinates: { type: [Number], required: true },
  },
  { _id: false },
);

const LakeSchema = new Schema(
  {
    lakeId: { type: String, required: true, unique: true, trim: true },
    name: { type: String, default: null },
    seedGeometry: { type: SeedGeometrySchema, required: true },
    centroid: { type: PointSchema, required: true },
    basin: { type: String, default: null },
    country: { type: String, default: null },
    elevationM: { type: Number, default: null },
    source: { type: String, required: true, trim: true },
    sourceFeatureId: { type: String, required: true },
    sourceDate: { type: Date, required: true },
    loadedAt: { type: Date, required: true },
    loadRunId: { type: String, required: true },
  },
  { collection: 'lakes', strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false },
);

LakeSchema.index({ seedGeometry: '2dsphere' });
LakeSchema.index({ centroid: '2dsphere' });

/** Server-side validation so documents written outside Mongoose are held to the same shape. */
export const lakeJsonSchema = {
  bsonType: 'object',
  required: ['lakeId', 'seedGeometry', 'centroid', 'source', 'sourceFeatureId', 'sourceDate', 'loadedAt', 'loadRunId'],
  properties: {
    lakeId: { bsonType: 'string', minLength: 1 },
    name: { bsonType: ['string', 'null'] },
    seedGeometry: {
      bsonType: 'object',
      required: ['type', 'coordinates'],
      properties: {
        type: { enum: ['Polygon', 'MultiPolygon'] },
        coordinates: { bsonType: 'array', minItems: 1 },
      },
    },
    centroid: {
      bsonType: 'object',
      required: ['type', 'coordinates'],
      properties: {
        type: { enum: ['Point'] },
        coordinates: { bsonType: 'array', minItems: 2, maxItems: 3 },
      },
    },
    basin: { bsonType: ['string', 'null'] },
    country: { bsonType: ['string', 'null'] },
    elevationM: { bsonType: ['double', 'int', 'long', 'decimal', 'null'] },
    source: { bsonType: 'string', minLength: 1 },
    sourceFeatureId: { bsonType: 'string', minLength: 1 },
    sourceDate: { bsonType: 'date' },
    loadedAt: { bsonType: 'date' },
    loadRunId: { bsonType: 'string' },
  },
} as const;

export type LakeDoc = InferSchemaType<typeof LakeSchema>;
export const LakeModel = mongoose.model('Lake', LakeSchema);

/** Creates the lakes collection with its $jsonSchema validator, or updates the validator if it exists. */
export async function ensureLakeCollection(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB not connected');
  const existing = await db.listCollections({ name: 'lakes' }).toArray();
  if (existing.length === 0) {
    await db.createCollection('lakes', {
      validator: { $jsonSchema: lakeJsonSchema },
      validationLevel: 'strict',
      validationAction: 'error',
    });
  } else {
    await db.command({
      collMod: 'lakes',
      validator: { $jsonSchema: lakeJsonSchema },
      validationLevel: 'strict',
      validationAction: 'error',
    });
  }
  await LakeModel.syncIndexes();
}
