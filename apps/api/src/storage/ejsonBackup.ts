/**
 * Local backups of MongoDB collections: gzip-compressed canonical Extended JSON, one document
 * per line (types preserved exactly: ObjectId, Date, int vs double). Every export is read back
 * and compared document by document with the database before it is reported as good.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import mongoose from 'mongoose';

const { EJSON } = mongoose.mongo.BSON;
const line = (d: unknown) => EJSON.stringify(d as mongoose.mongo.BSON.Document, { relaxed: false });

export interface BackupReport { collection: string; path: string; documents: number; fileBytes: number; sha256: string; verified: boolean }

export function readBackup(path: string): mongoose.mongo.BSON.Document[] {
  const text = gunzipSync(readFileSync(path)).toString('utf8');
  return text.split('\n').filter(Boolean).map((l) => EJSON.parse(l, { relaxed: false }) as mongoose.mongo.BSON.Document);
}

/** Exports `collection` (optionally filtered) to `path` and verifies the file against the database. */
export async function exportCollection(collection: string, path: string, filter: Record<string, unknown> = {}): Promise<BackupReport> {
  const coll = mongoose.connection.db!.collection(collection);
  const docs = await coll.find(filter).toArray();
  mkdirSync(dirname(path), { recursive: true });
  const gz = gzipSync(Buffer.from(docs.map(line).join('\n') + '\n', 'utf8'), { level: 9 });
  writeFileSync(path, gz);
  // Verify: the file's documents equal a fresh read of the collection, by _id.
  const fromFile = new Map(readBackup(path).map((d) => [String(d['_id']), line(d)]));
  const fresh = await coll.find(filter).toArray();
  const verified = fromFile.size === docs.length && fresh.length === docs.length && fresh.every((d) => fromFile.get(String(d['_id'])) === line(d));
  return { collection, path, documents: docs.length, fileBytes: statSync(path).size, sha256: createHash('sha256').update(gz).digest('hex'), verified };
}
