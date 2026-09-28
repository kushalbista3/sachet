/**
 * npm run storage-stats [-- --json]
 * MongoDB storage per collection (documents, dataSize, indexSize, average document size) and the
 * database total (dataSize + indexSize) against the 512 MB Atlas free tier. Read-only.
 */
import mongoose from 'mongoose';
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo } from '../db/mongo.js';

const { values } = parseArgs({ options: { json: { type: 'boolean', default: false } } });
const MB = 1024 * 1024;
const FREE_TIER_MB = 512;

await connectMongo();
try {
  const db = mongoose.connection.db!;
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.')).sort();
  const rows: { collection: string; documents: number | null; dataMB: number | null; indexMB: number | null; avgObjBytes: number | null; error?: string }[] = [];
  for (const name of names) {
    try {
      const s = await db.command({ collStats: name }) as { count?: number; size?: number; totalIndexSize?: number; avgObjSize?: number };
      rows.push({ collection: name, documents: s.count ?? null, dataMB: +((s.size ?? 0) / MB).toFixed(2), indexMB: +((s.totalIndexSize ?? 0) / MB).toFixed(2), avgObjBytes: s.avgObjSize ? Math.round(s.avgObjSize) : null });
    } catch (e) {
      rows.push({ collection: name, documents: null, dataMB: null, indexMB: null, avgObjBytes: null, error: (e as Error).message });
    }
  }
  const d = await db.command({ dbStats: 1 }) as { dataSize: number; indexSize: number; storageSize: number };
  const totalMB = +((d.dataSize + d.indexSize) / MB).toFixed(1);
  const total = { dataMB: +(d.dataSize / MB).toFixed(1), indexMB: +(d.indexSize / MB).toFixed(1), totalMB, freeTierMB: FREE_TIER_MB, usedShare: +(totalMB / FREE_TIER_MB).toFixed(3), storageOnDiskMB: +(d.storageSize / MB).toFixed(1) };
  if (values.json) console.log(JSON.stringify({ collections: rows, total }, null, 1));
  else {
    console.table(rows);
    console.log(`database: ${total.dataMB} MB data + ${total.indexMB} MB indexes = ${total.totalMB} MB of ${FREE_TIER_MB} MB (${(total.usedShare * 100).toFixed(1)} %); ${total.storageOnDiskMB} MB compressed on disk`);
  }
} finally {
  await disconnectMongo();
}
process.exit(0);
