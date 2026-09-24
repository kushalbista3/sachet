/**
 * npm run mark-invalid -- --id <measurementId> --reason "<why>" --by "<who>"
 * Marks a stored measurement as not a valid observation. Nothing is deleted.
 */
import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { MeasurementMarkModel } from '../models/measurementMark.model.js';

const { values } = parseArgs({ options: { id: { type: 'string' }, reason: { type: 'string' }, by: { type: 'string' } } });
if (!values.id || !values.reason?.trim() || !values.by?.trim() || !mongoose.isValidObjectId(values.id)) {
  console.error('Usage: npm run mark-invalid -- --id <measurementId> --reason "<why>" --by "<who>"');
  process.exit(2);
}
await connectMongo();
try {
  const before = await MeasurementModel.findById(values.id, { acquiredAt: 1, sceneId: 1, status: 1, reason: 1, 'meta.lakeId': 1 }).lean();
  if (!before) throw new Error(`No measurement ${values.id}`);
  const existing = await MeasurementMarkModel.findOne({ measurementId: values.id, kind: 'invalid' }).lean();
  if (existing) throw new Error(`Already marked invalid: ${existing.reason}`);
  // The measurement itself is not modified; the mark is a separate, append-only record.
  const mark = await MeasurementMarkModel.create({
    measurementId: before._id, lakeId: before.meta.lakeId, kind: 'invalid', reason: values.reason.trim(), markedAt: new Date(), markedBy: values.by.trim(),
  });
  console.log(JSON.stringify({ id: values.id, lakeId: before.meta.lakeId, date: before.acquiredAt, sceneId: before.sceneId, status: before.status, reason: before.reason, mark: mark.toObject() }, null, 1));
} finally {
  await disconnectMongo();
}
process.exit(0);
