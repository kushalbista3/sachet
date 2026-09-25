/**
 * npm run growth-all -- --out <file.json>
 * Runs the growth rules for every ACTIVE lake (stores flags for review exactly as `npm run growth`
 * does) and writes one report: which lakes flag, which rule fired, over which dates.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { LakeModel } from '../models/lake.model.js';
import { withLakeName } from '../registry/lakeNames.js';
import { runGrowthAnalysis } from '../services/growth.service.js';

const { values } = parseArgs({ options: { out: { type: 'string' } } });
if (!values.out) { console.error('Usage: npm run growth-all -- --out <file.json>'); process.exit(2); }
await connectMongo();
try {
  const lakes = (await LakeModel.find({ status: 'ACTIVE' }, { lakeId: 1, name: 1 }).sort({ lakeId: 1 }).lean()).map((l) => withLakeName(l));
  const results = [];
  for (const l of lakes) {
    const r = await runGrowthAnalysis(l.lakeId);
    results.push({ ...r, name: l.name });
    const f = r.flags.map((x) => `${x.type} ${new Date(x.periodStart).toISOString().slice(0, 10)}..${new Date(x.periodEnd).toISOString().slice(0, 10)}`).join('; ');
    console.log(`${l.lakeId} ${l.name ?? ''} | records ${r.series.records} eligible ${r.series.eligible} | ${f || 'no flags'}`);
  }
  mkdirSync(dirname(values.out), { recursive: true });
  writeFileSync(values.out, JSON.stringify({ ranAt: new Date().toISOString(), lakes: results }, null, 1));
  console.log(`flagged: ${results.filter((r) => r.flags.length).length} of ${results.length} lakes`);
} finally {
  await disconnectMongo();
}
process.exit(0);
