/** npm run growth -- --lake <lakeId> [--out summary.json] : run the growth rules and store flags for review. */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { runGrowthAnalysis } from '../services/growth.service.js';

const { values } = parseArgs({ options: { lake: { type: 'string' }, out: { type: 'string' } } });
if (!values.lake) {
  console.error('Usage: npm run growth -- --lake <lakeId> [--out summary.json]');
  process.exit(2);
}
await connectMongo();
try {
  const r = await runGrowthAnalysis(values.lake);
  const out = JSON.stringify(r, null, 1);
  console.log(out);
  if (values.out) writeFileSync(values.out, out);
} finally {
  await disconnectMongo();
}
process.exit(0);
