/**
 * npm run timeseries -- --lake <lakeId> [--from YYYY-MM-DD] [--to YYYY-MM-DD]
 * Builds (or resumes) the lake's Sentinel-2 time series with the current method, measuring
 * only the configured season months (config/timeseries.json seasonMonths).
 */
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { eeUsage } from '../ee/earthEngine.service.js';
import { buildTimeSeries } from '../services/timeseries.service.js';

import { writeFileSync } from 'node:fs';

const { values } = parseArgs({
  options: { lake: { type: 'string' }, from: { type: 'string', default: '2015-06-23' }, to: { type: 'string' }, summary: { type: 'string' } },
});
if (!values.lake) {
  console.error('Usage: npm run timeseries -- --lake <lakeId> [--from YYYY-MM-DD] [--to YYYY-MM-DD]');
  process.exit(2);
}
const to = values.to ?? new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
await connectMongo();
const t0 = Date.now();
try {
  const s = await buildTimeSeries(values.lake, { from: values.from!, to, log: (l) => console.log(new Date().toISOString().slice(11, 19), l) });
  const out = JSON.stringify({ ...s, minutes: +((Date.now() - t0) / 60000).toFixed(1), earthEngine: eeUsage() }, null, 1);
  console.log(out);
  if (values.summary) writeFileSync(values.summary, out);
} finally {
  await disconnectMongo();
}
// The Earth Engine client keeps sockets open; exit explicitly once work is done.
process.exit(0);
