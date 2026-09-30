/**
 * npm run migrate-discovery-dates -- --body-set <hash or prefix> [--dry-run]
 * npm run migrate-discovery-dates -- --body-set <hash or prefix> --delete-old [--dry-run]
 * npm run migrate-discovery-dates -- --compare <hash or prefix>
 * Converts one stored body set's per-date records (format 2) to record format 3 (rows keyed by body
 * geometry) so later scans reuse them; re-encodes their histogram files with body keys; writes and
 * verifies everything new and reports what the delete step would remove. It never deletes.
 * --delete-old: the separate delete step (take a backup first): deletes that set's format-2
 * records and old files only if every one has a verified format-3 counterpart.
 * --dry-run: check and count only. --compare (read-only): rows of another stored body set against
 * the migrated rows for the same geometry, date and inputs. Do not run while a scan is running.
 */
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { METHOD_VERSION as S2_METHOD_VERSION, PARAMS } from '../ee/s2/params.js';
import { DISCOVERY_PARAMS_HASH, DISCOVERY_ROWS_VERSION } from '../services/discovery.service.js';
import { compareBodySet, deleteMigrated, migrateBodySet } from '../services/discoveryMigration.js';
import { histogramRoot } from '../storage/histogramFiles.js';

const { values } = parseArgs({ options: { 'body-set': { type: 'string' }, 'dry-run': { type: 'boolean', default: false }, 'delete-old': { type: 'boolean', default: false }, compare: { type: 'string' } } });
if (!values['body-set'] && !values.compare) { console.error('Usage: npm run migrate-discovery-dates -- --body-set <hash> [--dry-run] [--compare <hash>]'); process.exit(2); }
const log = (s: string) => console.log(new Date().toISOString().slice(11, 19), s);
const current = { discoveryVersion: DISCOVERY_ROWS_VERSION, s2MethodVersion: S2_METHOD_VERSION, paramsHash: DISCOVERY_PARAMS_HASH, otsuParams: PARAMS.otsu };
await connectMongo();
try {
  if (values['body-set'] && values['delete-old']) {
    console.log(JSON.stringify(await deleteMigrated({ bodySet: values['body-set'], histogramRoot: histogramRoot(), dryRun: values['dry-run'], log }), null, 1));
  } else if (values['body-set']) {
    const r = await migrateBodySet({ bodySet: values['body-set'], current, histogram: PARAMS.histogram, histogramRoot: histogramRoot(), dryRun: values['dry-run'], log });
    console.log(JSON.stringify({ ...r, skipped: r.skipped.length ? r.skipped : [] }, null, 1));
  }
  if (values.compare) console.log(JSON.stringify(await compareBodySet({ bodySet: values.compare, current }), null, 1));
} finally {
  await disconnectMongo();
}
process.exit(0);
