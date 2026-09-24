/**
 * npm run migrate-storage -- [--lake <id>] [--dry-run] [--backup-dir <dir>]
 * Brings every stored measurement to the current stored form (see storage/measurementStorage.ts):
 * shared method configuration and analysis regions referenced by hash, water polygons in
 * measurement_geometries, 365-day time-series buckets.
 *   1. Backs up measurements (+ the collections it references) to a local gzip file, verified.
 *   2. Raises the time-series bucket span (irreversible; skipped on --dry-run).
 *   3. Migrates lake by lake, verifying every record before and after the write.
 *   4. If measurements_backup_2026_09_24 exists, verifies every live record against those originals.
 */
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { MeasurementModel, raiseBucketSpan } from '../models/measurement.model.js';
import { exportCollection } from '../storage/ejsonBackup.js';
import { attachGeometry, canonical, expectedFull, migrateLake, resolveParams } from '../storage/measurementStorage.js';

const { values } = parseArgs({ options: { lake: { type: 'string' }, 'dry-run': { type: 'boolean', default: false }, 'backup-dir': { type: 'string', default: '../../backups' } } });
const dryRun = values['dry-run']!;
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
await connectMongo();
try {
  const db = MeasurementModel.db.db!;
  const coll = db.collection('measurements');
  if (!dryRun) {
    for (const c of ['measurements', 'measurement_geometries', 'method_configs', 'analysis_regions']) {
      const r = await exportCollection(c, `${values['backup-dir']}/pre-migration-${stamp}/${c}.ejson.gz`);
      console.log('backup', JSON.stringify(r));
      if (!r.verified) throw new Error(`backup of ${c} did not verify; nothing migrated`);
    }
    console.log('bucket span', JSON.stringify(await raiseBucketSpan()));
  }
  const lakes = values.lake ? [values.lake] : ((await MeasurementModel.distinct('meta.lakeId')) as string[]).sort();
  const t = { records: 0, migrated: 0, polygons: 0, verified: 0, before: 0, after: 0 };
  for (const lakeId of lakes) {
    const r = await migrateLake(lakeId, await coll.find({ 'meta.lakeId': lakeId }).toArray(), { dryRun });
    console.log(JSON.stringify(r));
    t.records += r.records; t.migrated += r.migrated; t.polygons += r.polygonsMoved; t.verified += r.verifiedAfterWrite; t.before += r.bytesBefore; t.after += r.bytesAfter;
  }
  console.log(`TOTAL ${dryRun ? '(dry run) ' : ''}records ${t.records}, migrated ${t.migrated}, polygons moved ${t.polygons}, verified after write ${t.verified}, BSON ${(t.before / 1e6).toFixed(1)} MB -> ${(t.after / 1e6).toFixed(1)} MB (documents, before bucketing)`);

  // Against the true originals (before the 2026-09-24 params split), where they exist.
  if (!dryRun && (await db.listCollections({ name: 'measurements_backup_2026_09_24' }).toArray()).length) {
    const originals = await db.collection('measurements_backup_2026_09_24').find({}).toArray();
    const live = new Map((await attachGeometry(await coll.find({ _id: { $in: originals.map((o) => o._id) } }).toArray())).map((d) => [String(d._id), d]));
    let same = 0; const differ: string[] = [];
    for (const o of originals) {
      const d = live.get(String(o._id));
      if (!d) { differ.push(`${String(o._id)} missing`); continue; }
      const { geometryStored: _g, ...rest } = d;
      const got = canonical({ ...rest, method: { ...d['method'], params: await resolveParams(d['method'].params) } });
      const exp = canonical(expectedFull(o as never, o['method'].params));
      if (got === exp) same++; else differ.push(String(o._id));
    }
    console.log(`ORIGINALS measurements_backup_2026_09_24: ${originals.length} records, ${same} reconstruct exactly, ${differ.length} differ${differ.length ? ': ' + differ.slice(0, 10).join(', ') : ''}`);
  }
} finally {
  await disconnectMongo();
}
process.exit(0);
