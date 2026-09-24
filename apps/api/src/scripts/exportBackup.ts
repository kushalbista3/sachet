/**
 * npm run export-backup -- --collection <name> --out <file.ejson.gz> [--drop]
 * Exports a collection to a verified local gzip file; with --drop, drops the collection from
 * the database only after the file has been verified document by document.
 */
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { exportCollection } from '../storage/ejsonBackup.js';

const { values } = parseArgs({ options: { collection: { type: 'string' }, out: { type: 'string' }, drop: { type: 'boolean', default: false } } });
if (!values.collection || !values.out) { console.error('Usage: npm run export-backup -- --collection <name> --out <file.ejson.gz> [--drop]'); process.exit(2); }
if (values.collection === 'measurements' && values.drop) { console.error('Refusing to drop the live measurements collection'); process.exit(2); }
await connectMongo();
try {
  const r = await exportCollection(values.collection, values.out);
  console.log(JSON.stringify(r));
  if (values.drop) {
    if (!r.verified) throw new Error('export did not verify; collection NOT dropped');
    await MeasurementModel.db.db!.dropCollection(values.collection);
    console.log(`dropped ${values.collection}`);
  }
} finally {
  await disconnectMongo();
}
process.exit(0);
