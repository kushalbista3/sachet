/**
 * npm run load-diagnostics -- --file <spectral.json> [--dry-run]
 * Loads the rows of a spectral diagnostic report (band and index means inside evidence outlines)
 * into candidate_diagnostics, keyed by each body's geometry key. Nothing is computed: every value
 * is the report's. DIAGNOSTIC ONLY: no rule, flag or tier reads these rows. A row already stored
 * is left as it is (a stored row with other values is reported as a conflict, not overwritten).
 * The report names the scan it was run on; that scan's record gives each body's geometry key.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { CandidateDiagnosticModel } from '../models/candidateDiagnostic.model.js';
import { DiscoveryScanModel } from '../models/discoveryScan.model.js';

const { values } = parseArgs({ options: { file: { type: 'string' }, 'dry-run': { type: 'boolean', default: false } } });
if (!values.file) { console.error('Give --file <spectral diagnostic report.json>'); process.exit(2); }

type Row = {
  id: string; type: string; date: string; dateRule: string | null; outlineFrom: string | null; gloId: string | null;
  state: string; exact: boolean; obscuredShare: number; areaM2: number; sigmaM2: number; storedWater: number; threshold: number; separability: number;
  granules: string[]; productIds: string[]; outlinePixels: number; meanPixels: number; mean: Record<string, number>; pct: Record<string, number>; sunZenith: number; sunAzimuth: number;
};
const raw = readFileSync(values.file);
const report = JSON.parse(raw.toString('utf8')) as { madeAt: string; scanId: string; rowsVersion: string; classificationVersion: string; earthEngineRequests: number; procedure: string; table: Row[] };
const source = {
  file: values.file.replaceAll('\\', '/').split('/').slice(-4).join('/'), sha256: createHash('sha256').update(raw).digest('hex'), madeAt: report.madeAt,
  rowsVersion: report.rowsVersion, classificationVersion: report.classificationVersion, earthEngineRequests: report.earthEngineRequests, procedure: report.procedure,
};

await connectMongo();
let conflicts = 0;
try {
  const scan = (await DiscoveryScanModel.findById(report.scanId, { tileId: 1, 'bodies.followed': 1 }).lean()) as unknown as { tileId: string; bodies: { followed?: { id: string; bodyKey: string }[] } } | null;
  if (!scan) throw new Error(`the report names scan ${report.scanId}, which is not stored`);
  const keyOf = new Map((scan.bodies.followed ?? []).map((f) => [f.id, f.bodyKey]));
  const out: Record<string, unknown>[] = [];
  for (const t of report.table) {
    const bodyKey = keyOf.get(t.id);
    if (!bodyKey) throw new Error(`${t.id}: scan ${report.scanId} did not follow a body with this id`);
    const doc = {
      kind: 'ndwi_in_outline' as const, tileId: scan.tileId, bodyKey, bodyId: t.id, sourceScanId: report.scanId, date: t.date, role: t.type, gloId: t.gloId ?? null,
      dateRule: t.dateRule ?? null, outlineFrom: t.outlineFrom ?? null, granules: t.granules, productIds: t.productIds, outlinePixels: t.outlinePixels, meanPixels: t.meanPixels,
      mean: t.mean, pct: t.pct,
      observation: { state: t.state, exact: t.exact, obscuredShare: t.obscuredShare, areaM2: t.areaM2, sigmaM2: t.sigmaM2, storedWater: t.storedWater, threshold: t.threshold, separability: t.separability, sunZenith: t.sunZenith, sunAzimuth: t.sunAzimuth },
      source,
    };
    const stored = await CandidateDiagnosticModel.findOne({ kind: doc.kind, bodyKey, date: t.date }).lean();
    if (stored) {
      const same = JSON.stringify(stored.mean) === JSON.stringify(doc.mean) && (stored.source as { sha256?: string }).sha256 === source.sha256;
      if (!same) conflicts++;
      out.push({ body: t.id, date: t.date, bodyKey, result: same ? 'already stored' : 'CONFLICT: a different row is stored; left as it is' });
      continue;
    }
    if (!values['dry-run']) await CandidateDiagnosticModel.create({ ...doc, loadedAt: new Date() });
    out.push({ body: t.id, date: t.date, bodyKey, meanNdwi: t.mean['NDWI'], result: values['dry-run'] ? 'would store' : 'stored' });
  }
  console.log(JSON.stringify({ file: source.file, sha256: source.sha256, scanId: report.scanId, dryRun: values['dry-run'], rows: out.length, bodies: new Set(report.table.map((t) => t.id)).size, stored: out.filter((o) => o['result'] === 'stored').length, conflicts, detail: out }, null, 1));
} finally {
  await disconnectMongo();
}
process.exit(conflicts ? 1 : 0);
