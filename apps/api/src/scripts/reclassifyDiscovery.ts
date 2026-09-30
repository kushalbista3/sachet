/**
 * npm run reclassify-discovery -- [--scan <scanId>] [--rules scan|current] [--locate <locate-only report.json>] [--out result.json] [--with-removed]
 * Reclassifies a finished discovery scan offline from its stored rows (no Earth Engine): under the
 * rules the scan ran with (--rules scan, e.g. to check stored data is intact) or the current
 * discovery config (--rules current). --locate supplies the located outlines for GLO recall;
 * --with-removed also lists the bodies the classification removed.
 * Default scan: the latest one with followed bodies. Read-only; nothing is sent to review.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { LakeGeometry } from '@sachet/shared';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { DiscoveryScanModel } from '../models/discoveryScan.model.js';
import { reclassifyScan } from '../services/discoveryReclassify.js';

const { values } = parseArgs({ options: { scan: { type: 'string' }, rules: { type: 'string', default: 'scan' }, locate: { type: 'string' }, out: { type: 'string' }, 'with-removed': { type: 'boolean', default: false } } });
if (!['scan', 'current'].includes(values.rules!)) { console.error('--rules must be scan or current'); process.exit(2); }
await connectMongo();
try {
  const scanId = values.scan ?? String((await DiscoveryScanModel.findOne({ 'bodies.followed': { $exists: true }, finishedAt: { $ne: null }, error: null }, { _id: 1 }).sort({ startedAt: -1 }).lean())!._id);
  const parts = values.locate ? new Map((JSON.parse(readFileSync(values.locate, 'utf8')).outlines as { bodyId: string; geometry: LakeGeometry }[]).map((o) => [o.bodyId, o.geometry])) : undefined;
  const r = await reclassifyScan({ scanId, rules: values.rules as 'scan' | 'current', parts, withRemoved: values['with-removed'] });
  if (values.out) writeFileSync(values.out, JSON.stringify(r, null, 1));
  console.log(JSON.stringify({ scanId: r.scanId, rules: r.rules, classificationVersion: r.classificationVersion, rowsVersion: r.rowsVersion, followed: r.followed, removedByFilter: r.removedByFilter, candidates: r.candidates.length, byType: r.candidates.reduce<Record<string, number>>((a, c) => { a[c.type!] = (a[c.type!] ?? 0) + 1; return a; }, {}), unmapped: r.candidates.filter((c) => c.inventory === 'not_in_glo_or_registry').length, recall: r.recall ? `${r.recall.found}/${r.recall.of}` : null }, null, 1));
} finally {
  await disconnectMongo();
}
process.exit(0);
