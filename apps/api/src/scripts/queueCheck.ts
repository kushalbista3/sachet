/**
 * npm run queue-check -- --precheck <locate-only report.json> --ref <scanId> [--end <YYYY-MM-DD>] [--start <YYYY-MM-DD>]
 *                        [--max-dates 10] [--no-dates] [--out result.json]
 * npm run queue-check -- --scan <scanId> --report <reclassification report.json> [--out result.json]
 *
 * Read-only: nothing is written to MongoDB (connecting ensures the collections exist) and nothing
 * is adjusted.
 *  --precheck  before sending a scan's candidates to review: would the scan reuse the rows an
 *              earlier scan (--ref) stored? Compares the geometry keys of the bodies a locate-only
 *              run returned with the stored ones, and (2 Earth Engine metadata requests, skipped
 *              with --no-dates) counts the dates whose inputs changed, i.e. that the scan would
 *              compute again. Prints go / stop under the rule agreed at Phase 3 STOP 1.
 *  --scan      after the scan: compares its classification with a reclassification report body by
 *              body (joined by geometry key), and lists the review-queue entry of every body.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { LakeGeometry } from '@sachet/shared';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { ensureEarthEngine, eeUsage, evaluate } from '../ee/earthEngine.service.js';
import { inputVersions, listTileDates, type Tile } from '../ee/discovery/scanTile.js';
import { METHOD_VERSION as S2_METHOD_VERSION, PARAMS } from '../ee/s2/params.js';
import { CandidateModel } from '../models/candidate.model.js';
import { DiscoveryBodyModel } from '../models/discoveryBody.model.js';
import { DiscoveryDateModel } from '../models/discoveryDate.model.js';
import { DiscoveryScanModel } from '../models/discoveryScan.model.js';
import { DISCOVERY_CONFIG, DISCOVERY_PARAMS_HASH, DISCOVERY_ROWS_VERSION } from '../services/discovery.service.js';
import { bodyKeyOf, DATE_RECORD_FORMAT, dateKeys } from '../services/discoveryDates.js';
import { checkQueue, compareBodyKeys, compareScanToReport, reuseVerdict, type KeyedBody, type QueueEntry, type ReportCandidate, type ScanCandidate } from '../services/queueCheck.js';

const { values } = parseArgs({
  options: {
    precheck: { type: 'string' }, ref: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, 'max-dates': { type: 'string', default: '10' }, 'no-dates': { type: 'boolean', default: false },
    scan: { type: 'string' }, report: { type: 'string' }, out: { type: 'string' },
  },
});
if (!values.precheck === !values.scan) { console.error('Give either --precheck <locate-only report> --ref <scanId>, or --scan <scanId> --report <reclassification report>'); process.exit(2); }

type StoredScan = {
  _id: unknown; tileId: string; configVersion: string; period: { start: string; end: string }; finishedAt: Date | null; error: string | null;
  scenes: { inputs?: Record<string, unknown>; dates?: number; used?: number; pairsStoredEarlier?: number; pairsComputed?: number; datesComputed?: number; gaps?: unknown[] };
  bodies: { followed?: { id: string; bodyKey: string }[]; candidates?: number; removedByFilter?: Record<string, number> };
  candidates: (ScanCandidate & { glo?: unknown; maxAreaM2?: number })[];
  earthEngine: Record<string, unknown> | null;
};
const loadScan = async (id: string) => {
  const s = (await DiscoveryScanModel.findById(id).lean()) as unknown as StoredScan | null;
  if (!s) throw new Error(`no scan ${id}`);
  return s;
};
const followedOf = (s: StoredScan): KeyedBody[] => (s.bodies.followed ?? []).map((f) => ({ bodyId: f.id, bodyKey: f.bodyKey }));

let result: Record<string, unknown>;
await connectMongo();
try {
  if (values.precheck) {
    if (!values.ref) throw new Error('--precheck needs --ref <scanId>: the scan whose stored rows should be reused');
    const located = JSON.parse(readFileSync(values.precheck, 'utf8')) as {
      tile: Tile; inputs: Record<string, unknown>; earthEngine?: unknown; minutes?: number;
      outlines: { bodyId: string; fate: string; footprint: LakeGeometry; zone: LakeGeometry }[];
    };
    const ref = await loadScan(values.ref);
    if (ref.tileId !== located.tile.id) throw new Error(`the locate-only report is for tile ${located.tile.id}, scan ${values.ref} for ${ref.tileId}`);
    const start = values.start ?? ref.period.start, end = values.end ?? ref.period.end;

    // 1. bodies: the same geometry keys as the stored ones?
    const follow: KeyedBody[] = located.outlines.filter((o) => o.fate === 'follow').map((o) => ({ bodyId: o.bodyId, bodyKey: bodyKeyOf(o.footprint, o.zone).bodyKey }));
    const keys = compareBodyKeys(follow, followedOf(ref));
    const inBodies = await DiscoveryBodyModel.countDocuments({ _id: { $in: follow.map((b) => b.bodyKey) } });

    // 2. inputs as the two runs summarised them
    const inputFields = ['granules', 's2Images', 's2LatestVersion', 'csPlusImages', 'csPlusLatestVersion'] as const;
    const inputs = Object.fromEntries(inputFields.map((f) => [f, { ref: ref.scenes.inputs?.[f] ?? null, now: located.inputs[f] ?? null, same: (ref.scenes.inputs?.[f] ?? null) === (located.inputs[f] ?? null) }]));

    // 3. dates: which would the scan compute again? (its own keying: a date is reused only under exactly the same inputs)
    let dates: Record<string, unknown> = { skipped: true };
    let toRecompute = 0;
    if (!values['no-dates']) {
      await ensureEarthEngine();
      const ee0 = eeUsage();
      const all = await listTileDates(evaluate, located.tile, start, end);
      const usable = all.filter((d) => (d.minCloudyPercent ?? 0) < DISCOVERY_CONFIG.sceneCloudyMax.value);
      const { byScene } = await inputVersions(evaluate, usable.flatMap((d) => d.sceneIds));
      const ctx = { tileId: located.tile.id, discoveryVersion: DISCOVERY_ROWS_VERSION, s2MethodVersion: S2_METHOD_VERSION, paramsHash: DISCOVERY_PARAMS_HASH, otsuParams: PARAMS.otsu };
      const keyed = usable.map((d) => {
        const now = d.sceneIds.map((id) => ({ sceneId: id, ...(byScene.get(id) ?? { s2ProductId: null, csPlusGenerated: null, csPlusModelVersion: null }) }));
        return { date: d.date, inputs: now, dateKey: dateKeys(ctx, d.date, now).dateKey };
      });
      const bodyKeys = follow.map((b) => b.bodyKey);
      const stored = await DiscoveryDateModel.aggregate<{ dateKey: string; missing: number }>([
        { $match: { tileId: located.tile.id, recordFormat: DATE_RECORD_FORMAT, dateKey: { $in: keyed.map((k) => k.dateKey) } } },
        { $project: { _id: 0, dateKey: 1, missing: { $size: { $setDifference: [bodyKeys, '$rows.bodyKey'] } } } },
      ]);
      const missingOf = new Map(stored.map((s) => [s.dateKey, s.missing]));
      const todo = keyed.filter((k) => (missingOf.get(k.dateKey) ?? bodyKeys.length) > 0);
      toRecompute = todo.length;
      // why: the stored record(s) of the same date, under their own inputs
      const earlier = await DiscoveryDateModel.find({ tileId: located.tile.id, recordFormat: DATE_RECORD_FORMAT, date: { $in: todo.map((t) => t.date) } }, { date: 1, dateKey: 1, inputs: 1 }).lean();
      const changes = todo.map((t) => {
        const was = earlier.filter((e) => e.date === t.date && e.dateKey !== t.dateKey);
        const before = new Map((was[0]?.inputs ?? []).map((i) => [i.sceneId, i]));
        const changed = t.inputs.flatMap((n) => {
          const b = before.get(n.sceneId);
          if (!b) return [{ sceneId: n.sceneId, change: was.length ? 'granule not in the stored record' : 'date not stored' }];
          return (['s2ProductId', 'csPlusGenerated', 'csPlusModelVersion'] as const).filter((f) => (b[f] ?? null) !== (n[f] ?? null)).map((f) => ({ sceneId: n.sceneId, change: f, stored: b[f] ?? null, now: n[f] ?? null }));
        });
        const gone = [...before.keys()].filter((id) => !t.inputs.some((n) => n.sceneId === id)).map((id) => ({ sceneId: id, change: 'granule no longer listed' }));
        return { date: t.date, pairsMissing: missingOf.get(t.dateKey) ?? bodyKeys.length, storedUnderSameInputs: missingOf.has(t.dateKey), changed: [...changed, ...gone] };
      });
      const ee1 = eeUsage();
      dates = {
        period: { start, end }, listed: all.length, skippedCloudy: all.length - usable.length, usable: usable.length,
        reusedInFull: keyed.length - todo.length, toRecompute: todo.length, requestsForThem: 2 * todo.length, changes,
        earthEngineRequests: ee1.calls - ee0.calls,
      };
    }
    const verdict = reuseVerdict(keys, toRecompute, Number(values['max-dates']));
    result = {
      mode: 'precheck', tileId: located.tile.id, locateReport: values.precheck, refScan: String(ref._id), refVersion: ref.configVersion,
      bodies: { ...keys, newBodies: keys.newBodies, storedInDiscoveryBodies: inBodies }, inputs, dates, verdict,
    };
    console.log(JSON.stringify({ ...result, bodies: { ...keys, newBodies: keys.newBodies.length, goneBodies: keys.goneBodies.length, renumbered: keys.renumbered.length, storedInDiscoveryBodies: inBodies } }, null, 1));
    console.log(verdict.go ? 'GO: the scan would reuse the stored rows.' : `STOP: ${verdict.reasons.join('; ')}.`);
  } else {
    if (!values.report) throw new Error('--scan needs --report <reclassification report.json>');
    const scan = await loadScan(values.scan!);
    const report = JSON.parse(readFileSync(values.report, 'utf8')) as { scanId: string; classificationVersion: string; rowsVersion: string; candidates: ReportCandidate[] };
    const followed = followedOf(scan);
    const candidates = Array.isArray(scan.candidates) ? scan.candidates : [];
    const comparison = compareScanToReport(report.candidates, candidates, followed);

    // review-queue entries: those the scan names, and any other entry holding an observation of this scan
    const ids = [...new Set(candidates.map((c) => c.candidateId).filter((x): x is string => !!x))];
    const docs = await CandidateModel.find(
      { $or: [{ _id: { $in: ids } }, { 'discovery.scanId': String(scan._id) }, { 'observations.method.params.scanId': String(scan._id) }] },
      { status: 1, type: 1, 'discovery.inventory': 1, 'discovery.scanId': 1, 'observations.method.params.bodyId': 1, 'observations.method.params.scanId': 1 },
    ).lean();
    const entries: QueueEntry[] = docs.map((d) => ({
      candidateId: String(d._id), status: d.status, type: d.type,
      inventory: ((d.discovery as { inventory?: string } | null)?.inventory) ?? null,
      observations: d.observations.length,
      bodies: [...new Set(d.observations.map((o) => String((o.method.params as { bodyId?: unknown }).bodyId)))],
    }));
    const queue = checkQueue(candidates, entries);
    const byBody = new Map(candidates.map((c) => [c.bodyId, c]));
    const rows = comparison.bodies.map((b) => ({
      report: b.reportId, scan: b.scanId, bodyKey: b.bodyKey, type: `${b.report.type} / ${b.scan?.type}`, inventory: `${b.report.inventory} / ${b.scan?.inventory}`,
      differences: b.differences.length, candidateId: b.queue?.candidateId ?? null, outcomes: (b.queue?.outcomes ?? []).join('+'), stored: entries.find((e) => e.candidateId === b.queue?.candidateId)?.observations ?? 0, sent: b.queue?.detections ?? 0,
      maxAreaM2: (byBody.get(b.scanId ?? '') as { maxAreaM2?: number } | undefined)?.maxAreaM2 ?? null,
    }));
    result = {
      mode: 'scan', scanId: String(scan._id), tileId: scan.tileId, scanVersion: scan.configVersion, period: scan.period, finished: scan.finishedAt, error: scan.error,
      scenes: { ...scan.scenes, gaps: (scan.scenes.gaps ?? []).length }, earthEngine: scan.earthEngine, followed: followed.length, removedByFilter: scan.bodies.removedByFilter ?? null,
      report: { file: values.report, ofScan: report.scanId, classificationVersion: report.classificationVersion, rowsVersion: report.rowsVersion },
      counts: comparison.counts, onlyInScan: comparison.onlyInScan, onlyInReport: comparison.onlyInReport,
      differences: comparison.bodies.filter((b) => b.differences.length).map((b) => ({ report: b.reportId, scan: b.scanId, bodyKey: b.bodyKey, differences: b.differences })),
      queue: { ...queue, byStatus: entries.reduce<Record<string, number>>((a, e) => { a[e.status] = (a[e.status] ?? 0) + 1; return a; }, {}), byInventory: entries.reduce<Record<string, number>>((a, e) => { a[String(e.inventory)] = (a[String(e.inventory)] ?? 0) + 1; return a; }, {}), byType: entries.reduce<Record<string, number>>((a, e) => { a[e.type] = (a[e.type] ?? 0) + 1; return a; }, {}), observationsStored: entries.reduce((a, e) => a + e.observations, 0), detectionsSent: candidates.reduce((a, c) => a + c.observations, 0) },
      bodies: rows,
    };
    const { bodies: _b, ...head } = result;
    console.log(JSON.stringify(head, null, 1));
    console.log('report id | scan id | type (report / scan) | inventory (report / scan) | differences | queue entry | outcomes | observations stored / sent');
    for (const r of rows) console.log([r.report.padEnd(5), String(r.scan).padEnd(5), r.type, r.inventory, r.differences, r.candidateId ?? '-', r.outcomes || '-', `${r.stored} / ${r.sent}`].join(' | '));
  }
  if (values.out) writeFileSync(values.out, JSON.stringify({ madeAt: new Date().toISOString(), ...result }, null, 1));
} finally {
  await disconnectMongo();
}
process.exit(0);
