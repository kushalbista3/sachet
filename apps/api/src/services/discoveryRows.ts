/**
 * Which stored per-date records belong to a scan. A date can have MORE THAN ONE record in
 * discovery_dates: a record is valid for exactly one set of inputs (its dateKey), so when the
 * catalog changes between two scans (e.g. a Cloud Score+ image arrives late) the later scan
 * computes the date again under a new key and the older record is kept. Anything that reads a
 * scan's rows must take ONE record per date, the one that scan used; reading every record of the
 * tile counts such a date twice.
 *
 * The scan record does not store its date keys, so the record is chosen by time: a scan reads, or
 * creates, the record for the inputs current while it runs, so for each date it is the newest
 * record that existed when the scan finished. (If the catalog ever went back to an earlier input
 * set, this would pick the wrong one of the two; that has not happened.)
 */
import type { Types } from 'mongoose';
import { DiscoveryDateModel } from '../models/discoveryDate.model.js';
import { DATE_RECORD_FORMAT } from './discoveryDates.js';

export interface DateRecordRef {
  date: string;
  createdAt: Date;
}

/** One record per date: the newest created at or before `scanFinishedAt` (the oldest, if none is that old). */
export function pickScanRecords<T extends DateRecordRef>(records: T[], scanFinishedAt: Date | null): T[] {
  const limit = scanFinishedAt?.getTime() ?? Infinity;
  const byDate = new Map<string, T[]>();
  for (const r of records) byDate.set(r.date, [...(byDate.get(r.date) ?? []), r]);
  const picked: T[] = [];
  for (const rs of byDate.values()) {
    const sorted = [...rs].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    picked.push(sorted.filter((r) => r.createdAt.getTime() <= limit).at(-1) ?? sorted[0]!);
  }
  return picked.sort((a, b) => a.date.localeCompare(b.date));
}

export interface ScanRowsRef {
  tileId: string;
  /** Version keying the scan's stored rows (config rowsVersion, or the scan's own version before it existed). */
  rowsVersion: string;
  finishedAt: Date | null;
}

/** The ids of the records a scan used, one per date, with how many dates had more than one record. */
export async function scanDateRecordIds(scan: ScanRowsRef): Promise<{ ids: Types.ObjectId[]; dates: number; datesWithSeveralRecords: number }> {
  const refs = await DiscoveryDateModel.find({ tileId: scan.tileId, recordFormat: DATE_RECORD_FORMAT, discoveryVersion: scan.rowsVersion }, { date: 1, createdAt: 1 }).lean();
  const picked = pickScanRecords(refs, scan.finishedAt);
  const perDate = new Map<string, number>();
  for (const r of refs) perDate.set(r.date, (perDate.get(r.date) ?? 0) + 1);
  return { ids: picked.map((r) => r._id), dates: picked.length, datesWithSeveralRecords: [...perDate.values()].filter((n) => n > 1).length };
}
