/**
 * Loads a maintainer-supplied glacial lake inventory into the `lakes` collection.
 *
 *   npm run load:inventory -- --file <inventory.geojson> --mapping <mapping.json> \
 *     --source "<dataset name and version>" --source-date YYYY-MM-DD [--commit]
 *
 * Without --commit this is a dry run: it validates, and (if MONGODB_URI is set)
 * reports how many lakes would be inserted or updated. Upserts by lakeId.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo, isMongoConfigured } from '../db/mongo.js';
import { assertFeatureCollection, mapFeatures, parseMapping, type MappedLake } from '../inventory/inventory.js';
import { LakeModel } from '../models/lake.model.js';
import { registryGeometryFields } from '../services/registry.service.js';

const BATCH_SIZE = 500;
const MAX_REJECTIONS_SHOWN = 50;

function usage(message: string): never {
  console.error(`Error: ${message}\n`);
  console.error(
    'Usage: npm run load:inventory -- --file <inventory.geojson> --mapping <mapping.json> --source "<name/version>" --source-date YYYY-MM-DD [--commit]',
  );
  process.exit(2);
}

async function readJson(path: string, what: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    throw new Error(`Cannot read ${what} file "${path}": ${(err as Error).message}`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${what} file "${path}" is not valid JSON: ${(err as Error).message}`);
  }
}

async function upsert(lakes: MappedLake[], meta: { source: string; sourceDate: Date; loadRunId: string }) {
  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  const failed: { lakeId: string; reason: string }[] = [];
  const loadedAt = new Date();

  for (let i = 0; i < lakes.length; i += BATCH_SIZE) {
    const batch = lakes.slice(i, i + BATCH_SIZE);
    const ops = batch.map((lake) => ({
      updateOne: {
        filter: { lakeId: lake.lakeId },
        update: {
          $set: {
            name: lake.name,
            basin: lake.basin,
            country: lake.country,
            elevationM: lake.elevationM,
            ...registryGeometryFields(lake.referenceGeometry),
            referenceGeometrySource: { kind: 'inventory' as const, ref: lake.sourceFeatureId, date: meta.sourceDate },
            inventory: {
              source: meta.source,
              sourceFeatureId: lake.sourceFeatureId,
              sourceDate: meta.sourceDate,
              loadedAt,
              loadRunId: meta.loadRunId,
            },
          },
          // Registry state is never reset by a reload: a retired (merged/split) lake stays retired.
          $setOnInsert: {
            origin: 'INVENTORY' as const,
            status: 'ACTIVE' as const,
            discovery: null,
            lineage: { mergedFrom: [], splitFrom: null, mergedInto: null, splitInto: [], eventIds: [] },
            retiredAt: null,
            retiredByEventId: null,
          },
        },
        upsert: true,
      },
    }));
    try {
      const r = await LakeModel.bulkWrite(ops, { ordered: false });
      inserted += r.upsertedCount;
      updated += r.modifiedCount;
      unchanged += r.matchedCount - r.modifiedCount;
    } catch (err) {
      // Unordered bulk write: record per-document failures (e.g. 2dsphere rejects a self-intersecting polygon).
      const e = err as { result?: { upsertedCount?: number; modifiedCount?: number; matchedCount?: number }; writeErrors?: { index: number; errmsg?: string }[] };
      if (!e.writeErrors) throw err;
      inserted += e.result?.upsertedCount ?? 0;
      updated += e.result?.modifiedCount ?? 0;
      unchanged += (e.result?.matchedCount ?? 0) - (e.result?.modifiedCount ?? 0);
      for (const we of e.writeErrors) {
        failed.push({ lakeId: batch[we.index]?.lakeId ?? '?', reason: we.errmsg ?? 'write error' });
      }
    }
  }
  return { inserted, updated, unchanged, failed };
}

async function main() {
  const { values } = parseArgs({
    options: {
      file: { type: 'string' },
      mapping: { type: 'string' },
      source: { type: 'string' },
      'source-date': { type: 'string' },
      commit: { type: 'boolean', default: false },
    },
    strict: true,
  });

  if (!values.file) usage('--file is required');
  if (!values.mapping) usage('--mapping is required');
  if (!values.source?.trim()) usage('--source is required (dataset name and version)');
  // TODO: support year-precision (and month-precision) source dates. Today a full date is
  // required, so an inventory dated only by imagery year is stored as YYYY-01-01 and the
  // real precision is recorded in the --source text (e.g. the ICIMOD PDGL 2015 load).
  const sourceDateRaw = values['source-date'];
  if (!sourceDateRaw || !/^\d{4}-\d{2}-\d{2}$/.test(sourceDateRaw)) usage('--source-date YYYY-MM-DD is required');
  const sourceDate = new Date(`${sourceDateRaw}T00:00:00Z`);
  if (Number.isNaN(sourceDate.getTime())) usage(`--source-date "${sourceDateRaw}" is not a valid date`);

  const mapping = parseMapping(await readJson(values.mapping, 'mapping'));
  const features = assertFeatureCollection(await readJson(values.file, 'inventory'));
  const { lakes, rejected } = mapFeatures(features, mapping);

  console.log(`Features in file: ${features.length}`);
  console.log(`Valid lakes:      ${lakes.length}`);
  console.log(`Rejected:         ${rejected.length}`);
  for (const r of rejected.slice(0, MAX_REJECTIONS_SHOWN)) {
    console.log(`  - feature #${r.index}${r.lakeId ? ` (${r.lakeId})` : ''}: ${r.reason}`);
  }
  if (rejected.length > MAX_REJECTIONS_SHOWN) console.log(`  … and ${rejected.length - MAX_REJECTIONS_SHOWN} more`);

  if (!isMongoConfigured()) {
    if (values.commit) throw new Error('MONGODB_URI is not set; cannot --commit');
    console.log('\nDry run (MONGODB_URI not set): validation only.');
    return;
  }

  await connectMongo();
  try {
    if (!values.commit) {
      const existing = await LakeModel.countDocuments({ lakeId: { $in: lakes.map((l) => l.lakeId) } });
      console.log(`\nDry run: would insert ${lakes.length - existing}, update/refresh ${existing}. Re-run with --commit to write.`);
      return;
    }
    const loadRunId = randomUUID();
    const result = await upsert(lakes, { source: values.source!.trim(), sourceDate, loadRunId });
    console.log(`\nLoad run ${loadRunId}`);
    console.log(`Inserted: ${result.inserted}  Updated: ${result.updated}  Unchanged: ${result.unchanged}  Failed: ${result.failed.length}`);
    for (const f of result.failed.slice(0, MAX_REJECTIONS_SHOWN)) console.log(`  - ${f.lakeId}: ${f.reason}`);
  } finally {
    await disconnectMongo();
  }
}

main().catch((err) => {
  console.error(`Error: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
