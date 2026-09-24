/**
 * npm run migrate-storage -- [--lake <id>] [--dry-run]
 * Moves shared method configuration and analysis regions out of every stored measurement
 * (see storage/measurementStorage.ts). Backs up to measurements_backup_2026_09_24 first.
 */
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { migrateLake } from '../storage/measurementStorage.js';

const { values } = parseArgs({ options: { lake: { type: 'string' }, 'dry-run': { type: 'boolean', default: false } } });
await connectMongo();
try {
  const lakes = values.lake ? [values.lake] : ((await MeasurementModel.distinct('meta.lakeId')) as string[]).sort();
  const results = [];
  for (const lakeId of lakes) {
    const r = await migrateLake(lakeId, { backupCollection: 'measurements_backup_2026_09_24', dryRun: values['dry-run']! });
    results.push(r);
    console.log(JSON.stringify(r));
  }
  const t = results.reduce((a, r) => ({ records: a.records + r.records, migrated: a.migrated + r.migrated, before: a.before + r.bytesBefore, after: a.after + r.bytesAfter }), { records: 0, migrated: 0, before: 0, after: 0 });
  console.log(`TOTAL ${values['dry-run'] ? '(dry run) ' : ''}records ${t.records}, migrated ${t.migrated}, JSON size ${(t.before / 1048576).toFixed(1)} MB -> ${(t.after / 1048576).toFixed(1)} MB`);
} finally {
  await disconnectMongo();
}
process.exit(0);
