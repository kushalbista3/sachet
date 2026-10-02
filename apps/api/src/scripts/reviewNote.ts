/**
 * npm run review-note -- --file <notes.json> --scan <scanId> [--dry-run]
 * Records review notes on the review-queue entries of a discovery scan's bodies. The notes file
 * names each body by its geometry key (bodyKey); the scan record gives the queue entry.
 * --dry-run prints exactly what would be stored and writes nothing. Reviews are append-only: a
 * note that is already stored (same entry, reviewer, review date and text) is skipped, never
 * rewritten.
 *
 * Notes file:
 *   { "reviewer": "...", "reviewedAt": "YYYY-MM-DD", "sources": [{ "name": "...", "file"?: "<path from the repo root>", "ref"?: "..." }],
 *     "notes": [{ "bodyKey": "...", "bodyId": "<id in the scan the review was made on>", "text": "...",
 *                 "spectral"?: [{ "date": "YYYY-MM-DD", "class": "...", "meanNdwi": 0.058 }], "earlierRemark"?: { ... }, "byEye"?: { ... } }] }
 * A source with a "file" is stored with its SHA-256. Every "meanNdwi" quoted in "spectral" is
 * checked against the diagnostic file named by --diagnostic (default: the first source whose file
 * ends in spectral.json), to 3 decimals; a mismatch stops the run.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { CandidateModel } from '../models/candidate.model.js';
import { DiscoveryScanModel } from '../models/discoveryScan.model.js';
import { ReviewModel } from '../models/review.model.js';
import { addReview } from '../services/review.service.js';

const { values } = parseArgs({ options: { file: { type: 'string' }, scan: { type: 'string' }, diagnostic: { type: 'string' }, 'dry-run': { type: 'boolean', default: false } } });
if (!values.file || !values.scan) { console.error('Give --file <notes.json> and --scan <scanId>'); process.exit(2); }

const REPO = new URL('../../../../', import.meta.url);
const fromRepo = (p: string) => new URL(p, REPO);
type Source = { name: string; file?: string; ref?: string };
type Note = { bodyKey: string; bodyId: string; text: string; spectral?: { date: string; class: string; meanNdwi: number }[]; earlierRemark?: Record<string, unknown>; byEye?: Record<string, unknown> };
const input = JSON.parse(readFileSync(values.file, 'utf8')) as { reviewer: string; reviewedAt: string; sources: Source[]; notes: Note[] };
if (!/^\d{4}-\d{2}-\d{2}$/.test(input.reviewedAt)) throw new Error('reviewedAt must be YYYY-MM-DD');
const reviewedAt = new Date(`${input.reviewedAt}T00:00:00Z`);

const sources = input.sources.map((s) => (s.file ? { ...s, sha256: createHash('sha256').update(readFileSync(fromRepo(s.file))).digest('hex') } : s));

// the quoted mean NDWI values must be the diagnostic file's
const diagFile = values.diagnostic ?? input.sources.find((s) => s.file?.endsWith('spectral.json'))?.file;
const diag = diagFile ? (JSON.parse(readFileSync(values.diagnostic ? diagFile : fromRepo(diagFile), 'utf8')) as { table: { id: string; date: string; mean: { NDWI: number; MNDWI: number }; pct: Record<string, number>; outlinePixels: number }[] }) : null;
const spectralOf = (n: Note) => (n.spectral ?? []).map((q) => {
  const row = diag?.table.find((t) => t.id === n.bodyId && t.date === q.date);
  if (!row) throw new Error(`${n.bodyId} ${q.date}: no row in the diagnostic file${diagFile ? ` ${diagFile}` : ' (no diagnostic file named)'}`);
  if (Math.abs(row.mean.NDWI - q.meanNdwi) >= 0.0005) throw new Error(`${n.bodyId} ${q.date}: the note quotes mean NDWI ${q.meanNdwi}, the diagnostic file has ${row.mean.NDWI}`);
  return { date: q.date, class: q.class, meanNdwi: row.mean.NDWI, meanMndwi: row.mean.MNDWI, ndwiP10: row.pct['NDWI_p10'] ?? null, ndwiP50: row.pct['NDWI_p50'] ?? null, ndwiP90: row.pct['NDWI_p90'] ?? null, outlinePixels: row.outlinePixels };
});

await connectMongo();
let failed = false;
try {
  const scan = (await DiscoveryScanModel.findById(values.scan).lean()) as unknown as { _id: unknown; error: string | null; bodies: { followed?: { id: string; bodyKey: string }[] }; candidates: { bodyId: string; candidateId: string | null; type: string; inventory: string }[] } | null;
  if (!scan) throw new Error(`no scan ${values.scan}`);
  const idOfKey = new Map((scan.bodies.followed ?? []).map((f) => [f.bodyKey, f.id]));
  const out: Record<string, unknown>[] = [];
  for (const n of input.notes) {
    const bodyId = idOfKey.get(n.bodyKey);
    const cand = bodyId ? scan.candidates.find((c) => c.bodyId === bodyId) : undefined;
    if (!bodyId || !cand?.candidateId) { failed = true; out.push({ bodyKey: n.bodyKey, bodyId: n.bodyId, problem: !bodyId ? 'the scan did not follow a body with this geometry key' : 'the scan has no review-queue entry for this body' }); continue; }
    if (!(await CandidateModel.exists({ _id: cand.candidateId }))) { failed = true; out.push({ bodyKey: n.bodyKey, bodyId, problem: `review-queue entry ${cand.candidateId} does not exist` }); continue; }
    const review = {
      subject: { kind: 'candidate' as const, candidateId: cand.candidateId, body: { scanId: String(scan._id), bodyId, bodyKey: n.bodyKey }, lakeId: null, flag: null },
      action: 'note' as const, reviewer: input.reviewer, reviewedAt, text: n.text,
      evidence: { sources, ...(n.spectral ? { spectral: spectralOf(n) } : {}), ...(n.earlierRemark ? { earlierRemark: n.earlierRemark } : {}), ...(n.byEye ? { byEye: n.byEye } : {}), reviewedOnScanBodyId: n.bodyId, notesFile: values.file!.replaceAll('\\', '/').split('/').slice(-3).join('/') },
      recordedBy: 'script' as const,
    };
    if (values['dry-run']) { out.push({ wouldStore: review, queueEntry: { type: cand.type, inventory: cand.inventory } }); continue; }
    const already = await ReviewModel.findOne({ 'subject.candidateId': cand.candidateId, action: 'note', reviewer: input.reviewer, reviewedAt, text: n.text }, { _id: 1 }).lean();
    if (already) { out.push({ bodyId, candidateId: cand.candidateId, skipped: `already stored as ${String(already._id)}` }); continue; }
    const stored = await addReview(review);
    out.push({ bodyId, candidateId: cand.candidateId, stored: String(stored._id), recordedAt: stored.recordedAt });
  }
  console.log(JSON.stringify({ scanId: values.scan, dryRun: values['dry-run'], reviewer: input.reviewer, reviewedAt: input.reviewedAt, notes: out }, null, 1));
} finally {
  await disconnectMongo();
}
process.exit(failed ? 1 : 0);
