import mongoose, { Schema, type InferSchemaType } from 'mongoose';
import { LAKE_ORIGINS, LAKE_STATUSES } from '@sachet/shared';
import { polygonalGeometrySchema } from './observation.fields.js';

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
    origin: { type: String, enum: LAKE_ORIGINS, required: true },
    status: { type: String, enum: LAKE_STATUSES, required: true, default: 'ACTIVE' },
    name: { type: String, default: null },
    referenceGeometry: { type: polygonalGeometrySchema(), required: true },
    referenceGeometrySource: {
      type: new Schema(
        {
          kind: { type: String, enum: ['inventory', 'candidate', 'measurement'], required: true },
          ref: { type: String, required: true },
          date: { type: Date, required: true },
        },
        { _id: false },
      ),
      required: true,
    },
    monitoredRegion: { type: polygonalGeometrySchema(), required: true },
    centroid: { type: PointSchema, required: true },
    basin: { type: String, default: null },
    country: { type: String, default: null },
    elevationM: { type: Number, default: null },
    inventory: {
      type: new Schema(
        {
          source: { type: String, required: true, trim: true },
          sourceFeatureId: { type: String, required: true },
          sourceDate: { type: Date, required: true },
          loadedAt: { type: Date, required: true },
          loadRunId: { type: String, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    discovery: {
      type: new Schema(
        {
          candidateId: { type: String, required: true },
          firstDetectedAt: { type: Date, required: true },
          reviewer: { type: String, required: true },
          reviewedAt: { type: Date, required: true },
          reason: { type: String, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    lineage: {
      type: new Schema(
        {
          mergedFrom: { type: [String], default: [] },
          splitFrom: { type: String, default: null },
          mergedInto: { type: String, default: null },
          splitInto: { type: [String], default: [] },
          eventIds: { type: [String], default: [] },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    retiredAt: { type: Date, default: null },
    retiredByEventId: { type: String, default: null },
  },
  { collection: 'lakes', strict: 'throw', versionKey: false, autoCreate: false, autoIndex: false },
);

LakeSchema.index({ referenceGeometry: '2dsphere' });
LakeSchema.index({ monitoredRegion: '2dsphere' });
LakeSchema.index({ centroid: '2dsphere' });
LakeSchema.index({ origin: 1, status: 1 });

type LakeLike = {
  origin?: string | null;
  status?: string | null;
  inventory?: unknown;
  discovery?: unknown;
  lineage?: { mergedFrom?: string[]; splitFrom?: string | null; mergedInto?: string | null; splitInto?: string[] } | null;
  retiredAt?: unknown;
  retiredByEventId?: unknown;
};

/** Origin ⇔ provenance sub-document, and RETIRED ⇔ retirement fields. Returns [path, message] pairs. */
export function lakeRuleViolations(l: LakeLike): [string, string][] {
  const out: [string, string][] = [];
  const lin = l.lineage ?? {};
  if (l.origin === 'INVENTORY' && l.inventory == null) out.push(['inventory', 'INVENTORY lakes require inventory provenance']);
  if (l.origin !== 'INVENTORY' && l.inventory != null) out.push(['inventory', `${l.origin} lakes must not carry inventory provenance`]);
  if (l.origin === 'DISCOVERED' && l.discovery == null) out.push(['discovery', 'DISCOVERED lakes require discovery provenance']);
  if (l.origin !== 'DISCOVERED' && l.discovery != null) out.push(['discovery', `${l.origin} lakes must not carry discovery provenance`]);
  if (l.origin === 'DERIVED' && !(lin.mergedFrom?.length || lin.splitFrom)) {
    out.push(['lineage', 'DERIVED lakes require mergedFrom or splitFrom']);
  }
  const retired = l.status === 'RETIRED';
  if (retired !== (l.retiredAt != null && l.retiredByEventId != null)) {
    out.push(['status', 'RETIRED status and retiredAt/retiredByEventId must be set together']);
  }
  if (retired && !(lin.mergedInto || lin.splitInto?.length)) out.push(['lineage', 'RETIRED lakes require mergedInto or splitInto']);
  return out;
}

LakeSchema.pre('validate', function () {
  for (const [path, msg] of lakeRuleViolations(this as unknown as LakeLike)) this.invalidate(path, msg);
});

const geometryJson = {
  bsonType: 'object',
  required: ['type', 'coordinates'],
  properties: { type: { enum: ['Polygon', 'MultiPolygon'] }, coordinates: { bsonType: 'array', minItems: 1 } },
} as const;

/** Server-side validation so documents written outside Mongoose are held to the same shape. */
export const lakeJsonSchema = {
  bsonType: 'object',
  required: ['lakeId', 'origin', 'status', 'referenceGeometry', 'referenceGeometrySource', 'monitoredRegion', 'centroid', 'lineage'],
  properties: {
    lakeId: { bsonType: 'string', minLength: 1 },
    origin: { enum: [...LAKE_ORIGINS] },
    status: { enum: [...LAKE_STATUSES] },
    name: { bsonType: ['string', 'null'] },
    referenceGeometry: geometryJson,
    referenceGeometrySource: {
      bsonType: 'object',
      required: ['kind', 'ref', 'date'],
      properties: { kind: { enum: ['inventory', 'candidate', 'measurement'] }, ref: { bsonType: 'string' }, date: { bsonType: 'date' } },
    },
    monitoredRegion: geometryJson,
    centroid: {
      bsonType: 'object',
      required: ['type', 'coordinates'],
      properties: { type: { enum: ['Point'] }, coordinates: { bsonType: 'array', minItems: 2, maxItems: 3 } },
    },
    basin: { bsonType: ['string', 'null'] },
    country: { bsonType: ['string', 'null'] },
    elevationM: { bsonType: ['double', 'int', 'long', 'decimal', 'null'] },
    lineage: { bsonType: 'object' },
  },
  // Origin decides which provenance sub-document must be present.
  oneOf: [
    {
      properties: {
        origin: { enum: ['INVENTORY'] },
        inventory: {
          bsonType: 'object',
          required: ['source', 'sourceFeatureId', 'sourceDate', 'loadedAt', 'loadRunId'],
          properties: {
            source: { bsonType: 'string', minLength: 1 },
            sourceFeatureId: { bsonType: 'string', minLength: 1 },
            sourceDate: { bsonType: 'date' },
            loadedAt: { bsonType: 'date' },
            loadRunId: { bsonType: 'string' },
          },
        },
        discovery: { bsonType: 'null' },
      },
      required: ['inventory'],
    },
    {
      properties: {
        origin: { enum: ['DISCOVERED'] },
        discovery: {
          bsonType: 'object',
          required: ['candidateId', 'firstDetectedAt', 'reviewer', 'reviewedAt', 'reason'],
        },
        inventory: { bsonType: 'null' },
      },
      required: ['discovery'],
    },
    {
      properties: {
        origin: { enum: ['DERIVED'] },
        inventory: { bsonType: 'null' },
        discovery: { bsonType: 'null' },
      },
    },
  ],
} as const;

export type LakeDoc = InferSchemaType<typeof LakeSchema>;
export const LakeModel = mongoose.model('Lake', LakeSchema);

/** Creates the lakes collection with its $jsonSchema validator, or updates the validator if it exists. */
export async function ensureLakeCollection(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB not connected');
  const options = { validator: { $jsonSchema: lakeJsonSchema }, validationLevel: 'strict', validationAction: 'error' } as const;
  const existing = await db.listCollections({ name: 'lakes' }).toArray();
  if (existing.length === 0) await db.createCollection('lakes', options);
  else await db.command({ collMod: 'lakes', ...options });
  await LakeModel.syncIndexes();
}
