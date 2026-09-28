/**
 * npm run scan-tile -- (--lon <deg> --lat <deg> | --lake <lakeId>) [--start 2016-01-01] [--end <tomorrow>]
 *                      [--estimate] [--dry-run] [--locate-only [--nir-max 0.15]] [--out report.json]
 * Discovery scan of the tile containing the point (or lake). --estimate only lists scenes and
 * estimates Earth Engine requests; --dry-run scans but sends nothing to review (per-date results
 * are still stored, so a later run resumes from them).
 * Ctrl-C / SIGTERM: the dates in flight finish and are stored, then the scan stops and its record
 * says "interrupted"; rerun the same command to continue. A second signal exits at once.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { eeUsage } from '../ee/earthEngine.service.js';
import { LakeModel } from '../models/lake.model.js';
import { estimateScan, scanTile, tileGrid } from '../services/discovery.service.js';

const { values } = parseArgs({
  options: {
    lon: { type: 'string' }, lat: { type: 'string' }, lake: { type: 'string' },
    start: { type: 'string', default: '2016-01-01' }, end: { type: 'string' },
    estimate: { type: 'boolean', default: false }, 'locate-only': { type: 'boolean', default: false }, 'nir-max': { type: 'string' }, 'dry-run': { type: 'boolean', default: false }, out: { type: 'string' },
  },
});
const end = values.end ?? new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const log = (s: string) => console.log(new Date().toISOString().slice(11, 19), s);
const stop = new AbortController();
let signals = 0;
const onSignal = (sig: string) => {
  if (++signals > 1) process.exit(130);
  log(`${sig}: finishing the dates in flight, storing them, then stopping (send again to stop now)`);
  stop.abort();
};
process.on('SIGINT', () => onSignal('SIGINT'));
process.on('SIGTERM', () => onSignal('SIGTERM'));
let exitCode = 0;
await connectMongo();
try {
  let lon = Number(values.lon), lat = Number(values.lat);
  if (values.lake) {
    const l = await LakeModel.findOne({ lakeId: values.lake }, { centroid: 1 }).lean();
    if (!l) throw new Error(`No lake ${values.lake}`);
    [lon, lat] = l.centroid.coordinates as [number, number];
  }
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new Error('Give --lon and --lat, or --lake');
  const tile = tileGrid(lon, lat);
  log(`tile ${tile.id} [${tile.west}, ${tile.south}, ${tile.east}, ${tile.north}]`);
  if (values.estimate) {
    const e = await estimateScan(tile, { start: values.start!, end });
    const batches = Math.ceil(e.usableDates / 20);
    // Requests: histograms (20 dates each) + one outline pass and one statistics pass per year + glacier + evidence.
    console.log(JSON.stringify({ ...e, dateList: undefined, requestsEstimate: 1 + batches + 2 * e.years + 1 + 3 }, null, 1));
  } else {
    const t0 = Date.now();
    try {
      const r = await scanTile(tile, { start: values.start!, end, dryRun: values['dry-run'], locateOnly: values['locate-only'], locatingOverride: values['nir-max'] ? { nirMax: Number(values['nir-max']) } : undefined, log, signal: stop.signal });
      const out = JSON.stringify({ ...r, minutes: +((Date.now() - t0) / 60000).toFixed(1), earthEngineTotal: eeUsage() }, null, 1);
      if (values.out) writeFileSync(values.out, out);
      console.log(out);
    } catch (e) {
      if (!stop.signal.aborted) throw e;
      log(`${(e as Error).message}; Earth Engine this run: ${JSON.stringify(eeUsage())}`);
      exitCode = 130;
    }
  }
} finally {
  await disconnectMongo();
}
process.exit(exitCode);
