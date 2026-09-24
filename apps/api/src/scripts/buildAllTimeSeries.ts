/**
 * npm run timeseries-all -- --out <dir> [--exclude id,id] [--only id,id] [--list]
 * Builds (or resumes) the Sentinel-2 time series of every ACTIVE lake, one lake at a time,
 * with the current method and season scope (config/timeseries.json). Safe to stop and restart:
 * dates already stored are never re-measured. A failing lake is logged and the run continues.
 * Writes <out>/<lakeId>.json per lake and <out>/totals.json (rewritten after every lake).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { eeUsage } from '../ee/earthEngine.service.js';
import { LakeModel } from '../models/lake.model.js';
import { buildTimeSeries } from '../services/timeseries.service.js';

const { values } = parseArgs({ options: { out: { type: 'string' }, exclude: { type: 'string', default: '' }, only: { type: 'string', default: '' }, list: { type: 'boolean', default: false }, from: { type: 'string', default: '2015-06-23' } } });
if (!values.out && !values.list) { console.error('Usage: npm run timeseries-all -- --out <dir> [--exclude id,id] [--only id,id] [--list]'); process.exit(2); }
const split = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
const exclude = new Set(split(values.exclude!));
const only = new Set(split(values.only!));
const to = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const log = (l: string) => console.log(new Date().toISOString().slice(0, 19).replace('T', ' '), l);

await connectMongo();
try {
  const lakes = ((await LakeModel.find({ status: 'ACTIVE' }, { lakeId: 1 }).lean()).map((l) => l.lakeId) as string[])
    .filter((id) => !exclude.has(id) && (only.size === 0 || only.has(id))).sort();
  log(`${lakes.length} lakes${exclude.size ? ` (excluding ${[...exclude].join(', ')})` : ''}`);
  if (values.list) { console.log(lakes.join('\n')); process.exit(0); }
  mkdirSync(values.out!, { recursive: true });
  const t0 = Date.now();
  const totals = { lakesDone: 0, lakesFailed: [] as { lakeId: string; error: string }[], datesMeasured: 0, datesOutsideSeason: 0, datesSkippedTileCloud: 0, datesAlreadyStored: 0, datesFailed: 0 };
  for (const [i, lakeId] of lakes.entries()) {
    const t1 = Date.now();
    log(`[${i + 1}/${lakes.length}] ${lakeId}`);
    try {
      const s = await buildTimeSeries(lakeId, { from: values.from!, to, log: (l) => log(`  ${lakeId} ${l}`) });
      writeFileSync(`${values.out}/${lakeId}.json`, JSON.stringify({ ...s, minutes: +((Date.now() - t1) / 60000).toFixed(1) }, null, 1));
      totals.lakesDone++;
      totals.datesMeasured += s.datesMeasured; totals.datesOutsideSeason += s.datesOutsideSeason; totals.datesSkippedTileCloud += s.datesSkippedTileCloud;
      totals.datesAlreadyStored += s.datesAlreadyStored; totals.datesFailed += s.datesFailed.length;
      log(`  ${lakeId} done in ${((Date.now() - t1) / 60000).toFixed(1)} min: measured ${s.datesMeasured}, failed ${s.datesFailed.length}`);
    } catch (err) {
      totals.lakesFailed.push({ lakeId, error: (err as Error).message });
      log(`  ${lakeId} FAILED: ${(err as Error).message}`);
    }
    writeFileSync(`${values.out}/totals.json`, JSON.stringify({ ...totals, lakesTotal: lakes.length, hours: +((Date.now() - t0) / 3.6e6).toFixed(2), earthEngine: eeUsage() }, null, 1));
  }
  log(`finished: ${totals.lakesDone}/${lakes.length} lakes, ${totals.lakesFailed.length} failed`);
} finally {
  await disconnectMongo();
}
// The Earth Engine client keeps sockets open; exit explicitly once work is done.
process.exit(0);
