/**
 * Review cards for registry lakes and for discovery candidates, computed from stored data only
 * (never Earth Engine): measurement confidence, review priority, and the last clear observation
 * with the gap since. The rules are in analysis/reviewTiers.ts; this module gathers the facts.
 *
 * Registry lake: its current-method records (invalid marks removed), its open flags.
 * Candidate: the stored per-date rows of its scan body (ONE record per date, the one that scan
 * used), classified with the scan's own scene-state function; the diagnostic values loaded into
 * candidate_diagnostics, where the body has any. Nothing here raises or changes a flag.
 */
import mongoose from 'mongoose';
import {
  CURRENT_METHOD, type Candidate, type CandidateCardItem, type CandidateCardsResponse, type LakeCardResponse, type LastClearObservation, type Review, type ReviewCard,
} from '@sachet/shared';
import { GROWTH_CONFIG, GROWTH_PARAMS, REVIEW_TIER_PARAMS, TIMESERIES_CONFIG } from '../analysis/config.js';
import { sceneState, type SceneRow } from '../analysis/discovery.js';
import { lastFinishedWindowYear } from '../analysis/growth.js';
import { evaluateCard, type CardArea, type CardEvaluation, type CardFacts, type NdwiLine } from '../analysis/reviewTiers.js';
import { PARAMS } from '../ee/s2/params.js';
import { HttpError } from '../http/errors.js';
import { CandidateDiagnosticModel } from '../models/candidateDiagnostic.model.js';
import { CandidateModel } from '../models/candidate.model.js';
import { DiscoveryDateModel } from '../models/discoveryDate.model.js';
import { DiscoveryScanModel } from '../models/discoveryScan.model.js';
import { GrowthFlagModel } from '../models/growthFlag.model.js';
import { LakeModel } from '../models/lake.model.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { MeasurementMarkModel } from '../models/measurementMark.model.js';
import { ReviewModel } from '../models/review.model.js';
import { withLakeName } from '../registry/lakeNames.js';
import { listCandidates } from './candidate.service.js';
import { DISCOVERY_PARAMS, DISCOVERY_RULES, waterDecision } from './discovery.service.js';
import { scanDateRecordIds } from './discoveryRows.js';

const DAY = 86_400_000;
const SEASON = TIMESERIES_CONFIG.seasonMonths.value;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2) : null;
};
const asOfYear = (now: Date) => lastFinishedWindowYear(GROWTH_PARAMS.sustainedWindows['may_november']!, now);

function cardOf(e: CardEvaluation, lastClear: LastClearObservation, basis: ReviewCard['basis'], now: Date): ReviewCard {
  return { tiersVersion: REVIEW_TIER_PARAMS.version, confidence: e.confidence, priority: e.priority, lastClear, basis, generatedAt: now.toISOString() };
}

// ---------------- registry lakes ----------------

/** The stored fields a lake card reads (areas and failed water/land splits; nothing else is needed). */
const LAKE_FIELDS = {
  meta: 1, acquiredAt: 1, sceneId: 1, status: 1, reason: 1, areaM2: 1, areaBound: 1,
  'uncertainty.areaUncertaintyM2': 1, 'uncertainty.nearResolutionLimit': 1, 'quality.degraded': 1, 'separation.score': 1, 'flags.indexDisagreement': 1,
} as const;
type LakeRecord = {
  _id: mongoose.Types.ObjectId; meta: { lakeId: string }; acquiredAt: Date; sceneId: string; status: string; reason: string | null; areaM2: number | null; areaBound?: string | null;
  uncertainty?: { areaUncertaintyM2?: number; nearResolutionLimit?: boolean } | null; quality?: { degraded?: boolean } | null; separation?: { score?: number } | null; flags?: { indexDisagreement?: boolean } | null;
};
const inSeason = (d: Date) => SEASON.includes(d.getUTCMonth() + 1);
const exactRecord = (m: LakeRecord) => (m.areaBound ?? (m.status === 'partial' ? 'lower_bound' : 'exact')) === 'exact';

export interface LakeFacts {
  facts: CardFacts;
  lastClear: LastClearObservation;
  /** Every clear observation (status ok or partial, any month), oldest first: for gap statistics. */
  clearDates: Date[];
}

/** Card facts of one lake from its records that carry an area or failed the water/land split. */
export function lakeFactsFrom(records: LakeRecord[], flags: { type: string; evidence?: { slopeKm2PerYear?: number | null } | null }[], now: Date): LakeFacts {
  const rows = [...records].sort((a, b) => a.acquiredAt.getTime() - b.acquiredAt.getTime());
  const withArea = rows.filter((m) => m.areaM2 != null && (m.status === 'ok' || m.status === 'partial'));
  // Open-water areas: partial ice cover is an area of water and ice, not open-water extent.
  const areaRows = withArea.filter((m) => inSeason(m.acquiredAt) && m.reason !== 'partial_ice_cover');
  const areas: CardArea[] = areaRows.map((m) => ({
    date: isoDay(m.acquiredAt), areaM2: m.areaM2!, sigmaM2: m.uncertainty?.areaUncertaintyM2 ?? 0, exact: exactRecord(m),
    nearResolutionLimit: !!m.uncertainty?.nearResolutionLimit, degraded: !!m.quality?.degraded,
  }));
  const notSeparable = rows.filter((m) => inSeason(m.acquiredAt) && m.reason === 'threshold_not_separable').length;
  const flag = flags.find((f) => f.type === 'sustained_growth') ?? flags[0] ?? null;
  const facts: CardFacts = {
    kind: 'lake', knownLake: true, areas,
    // Clear dates on which the split was tried: those that gave an open-water area, and those where it failed.
    split: { tried: areas.length + notSeparable, separated: areas.length, medianScore: median(areaRows.map((m) => m.separation?.score).filter((s): s is number => typeof s === 'number')), floor: PARAMS.otsu.minSeparability },
    ndwi: { kind: 'cross_check', agree: areaRows.filter((m) => !m.flags?.indexDisagreement).length, of: areaRows.length },
    signal: flag ? { kind: 'flag', type: flag.type, slopeKm2PerYear: flag.evidence?.slopeKm2PerYear ?? null } : null,
    glacier: 'not_assessed',
    asOfYear: asOfYear(now),
  };
  const last = withArea.at(-1) ?? null;
  const lastClear: LastClearObservation = last
    ? {
        date: isoDay(last.acquiredAt), daysAgo: Math.floor((now.getTime() - last.acquiredAt.getTime()) / DAY), areaM2: last.areaM2, sigmaM2: last.uncertainty?.areaUncertaintyM2 ?? null,
        bound: exactRecord(last) ? 'exact' : 'lower_bound', nearResolutionLimit: !!last.uncertainty?.nearResolutionLimit,
        note: last.reason === 'partial_ice_cover' ? 'part of the lake is ice, so this is not open-water extent' : null,
        sceneIds: [last.sceneId], method: { ...CURRENT_METHOD }, imageryEnds: null,
      }
    : { date: null, daysAgo: null, areaM2: null, sigmaM2: null, bound: null, nearResolutionLimit: false, note: 'no clear observation is stored', sceneIds: [], method: { ...CURRENT_METHOD }, imageryEnds: null };
  return { facts, lastClear, clearDates: withArea.map((m) => m.acquiredAt) };
}

const lakeBasis = (window: string): ReviewCard['basis'] => ({ method: `${CURRENT_METHOD.name}@${CURRENT_METHOD.version}`, growthRuleSet: GROWTH_CONFIG.ruleSet, window });

async function lakeRecords(filter: Record<string, unknown>): Promise<LakeRecord[]> {
  const invalid = (await MeasurementMarkModel.find({ kind: 'invalid' }, { measurementId: 1 }).lean()).map((x) => x.measurementId);
  return (await MeasurementModel.find(
    { ...filter, 'method.name': CURRENT_METHOD.name, 'method.version': CURRENT_METHOD.version, _id: { $nin: invalid }, $or: [{ areaM2: { $ne: null } }, { reason: 'threshold_not_separable' }] },
    LAKE_FIELDS,
  ).lean()) as unknown as LakeRecord[];
}

const openFlags = (filter: Record<string, unknown>) =>
  GrowthFlagModel.find({ ...filter, status: 'flagged_for_review', ruleSet: GROWTH_CONFIG.ruleSet }, { lakeId: 1, type: 1, 'evidence.slopeKm2PerYear': 1 }).lean();

export async function lakeCard(lakeId: string, now = new Date()): Promise<LakeCardResponse> {
  if (!(await LakeModel.exists({ lakeId }))) throw new HttpError(404, 'lake_not_found', `No lake with lakeId "${lakeId}"`);
  const [records, flags, reviews] = await Promise.all([
    lakeRecords({ 'meta.lakeId': lakeId }),
    openFlags({ lakeId }),
    ReviewModel.find({ 'subject.lakeId': lakeId }).sort({ recordedAt: 1, _id: 1 }).lean(),
  ]);
  const { facts, lastClear } = lakeFactsFrom(records, flags as never, now);
  const e = evaluateCard(facts, REVIEW_TIER_PARAMS, GROWTH_PARAMS);
  return { lakeId, card: cardOf(e, lastClear, lakeBasis(e.window), now), reviews: reviews as unknown as Review[] };
}

/** Every registry lake's facts and evaluation in two queries (the coverage page and the lake list of cards). */
export async function allLakeEvaluations(now = new Date()) {
  const [lakes, records, flags] = await Promise.all([
    LakeModel.find({}, { _id: 0, lakeId: 1, name: 1, origin: 1, status: 1 }).sort({ lakeId: 1 }).lean(),
    lakeRecords({}),
    openFlags({}),
  ]);
  const byLake = new Map<string, LakeRecord[]>();
  for (const r of records) byLake.set(r.meta.lakeId, [...(byLake.get(r.meta.lakeId) ?? []), r]);
  return lakes.map((l) => {
    const f = lakeFactsFrom(byLake.get(l.lakeId) ?? [], flags.filter((x) => x.lakeId === l.lakeId) as never, now);
    return { lake: withLakeName(l), ...f, evaluation: evaluateCard(f.facts, REVIEW_TIER_PARAMS, GROWTH_PARAMS) };
  });
}

// ---------------- discovery candidates ----------------

type StoredRow = { bodyKey: string; threshold: number | null; separability: number; water: number; clear: number; snow: number; obscured: number; total: number };
type BodyRow = SceneRow & { separability: number; sceneIds: string[] };

interface ScanContext {
  scanId: string;
  tileId: string;
  configVersion: string;
  rowsVersion: string;
  /** candidateId -> the scan body it was queued from. */
  bodyOf: Map<string, { bodyId: string; bodyKey: string }>;
  rowsOf: Map<string, BodyRow[]>;
  /** The last date of the scan's imagery (its last stored date record). */
  imageryEnds: string | null;
}

/** A finished scan's rows never change, so its context is read once per process. */
const scanContexts = new Map<string, Promise<ScanContext | null>>();
export function clearCardCache(): void {
  scanContexts.clear();
}

async function loadScanContext(scanId: string): Promise<ScanContext | null> {
  if (!mongoose.isValidObjectId(scanId)) return null;
  const scan = (await DiscoveryScanModel.findById(scanId, { tileId: 1, configVersion: 1, 'config.rowsVersion': 1, finishedAt: 1, 'bodies.followed': 1, 'candidates.bodyId': 1, 'candidates.candidateId': 1 }).lean()) as unknown as
    | { tileId: string; configVersion: string; config?: { rowsVersion?: { value?: string } }; finishedAt: Date | null; bodies?: { followed?: { id: string; bodyKey: string }[] }; candidates?: { bodyId: string; candidateId: string | null }[] }
    | null;
  if (!scan) return null;
  const keyOf = new Map((scan.bodies?.followed ?? []).map((f) => [f.id, f.bodyKey]));
  const bodyOf = new Map<string, { bodyId: string; bodyKey: string }>();
  for (const c of scan.candidates ?? []) if (c.candidateId && keyOf.has(c.bodyId)) bodyOf.set(c.candidateId, { bodyId: c.bodyId, bodyKey: keyOf.get(c.bodyId)! });
  const rowsVersion = scan.config?.rowsVersion?.value ?? scan.configVersion;
  const keys = [...new Set([...bodyOf.values()].map((b) => b.bodyKey))];
  const { ids } = await scanDateRecordIds({ tileId: scan.tileId, rowsVersion, finishedAt: scan.finishedAt });
  const docs = await DiscoveryDateModel.aggregate<{ date: string; sceneIds: string[]; rows: StoredRow[] }>([
    { $match: { _id: { $in: ids } } },
    { $project: { _id: 0, date: 1, sceneIds: '$inputs.sceneId', rows: { $filter: { input: '$rows', as: 'r', cond: { $in: ['$$r.bodyKey', keys] } } } } },
  ]);
  const rowsOf = new Map<string, BodyRow[]>(keys.map((k) => [k, []]));
  for (const d of docs) {
    for (const r of d.rows) {
      rowsOf.get(r.bodyKey)!.push({
        ...sceneState({ date: d.date, water: r.water, clear: r.clear, snow: r.snow, obscured: r.obscured, total: r.total, separable: waterDecision(r.threshold) }, DISCOVERY_PARAMS),
        separability: r.separability, sceneIds: d.sceneIds,
      });
    }
  }
  for (const rows of rowsOf.values()) rows.sort((a, b) => a.date.localeCompare(b.date));
  return { scanId, tileId: scan.tileId, configVersion: scan.configVersion, rowsVersion, bodyOf, rowsOf, imageryEnds: docs.map((d) => d.date).sort().at(-1) ?? null };
}

const scanContext = (scanId: string) => {
  let c = scanContexts.get(scanId);
  if (!c) {
    c = loadScanContext(scanId).catch((err: unknown) => { scanContexts.delete(scanId); throw err; });
    scanContexts.set(scanId, c);
  }
  return c;
};

const rowInSeason = (r: { date: string }) => DISCOVERY_RULES.seasonMonths.includes(Number(r.date.slice(5, 7)));
const rowExact = (r: SceneRow) => (r.total > 0 ? r.obscured / r.total : 1) <= DISCOVERY_RULES.exactMaxObscuredShare;
/** Near the resolution limit, as for every count-based area (review pack, story chips): small, few pixels, or a wide ±. */
const rowNearLimit = (r: SceneRow) => r.areaM2 < PARAMS.reliableMinAreaM2 || r.water < PARAMS.nearLimitPixels || r.sigmaM2 / r.areaM2 > PARAMS.nearLimitRelativeUncertainty;

type ListedCandidate = Omit<Candidate, 'observations'> & { _id: unknown };

/**
 * Card facts of a candidate from its scan body's stored rows. `rows` is null for a candidate that
 * has no stored series (it did not come from a discovery scan, or its scan record is gone): its
 * card then says so instead of reading as a body the scan never saw clearly.
 */
export function candidateFactsFrom(c: Pick<ListedCandidate, 'type' | 'discovery'>, rows: BodyRow[] | null, ndwi: NdwiLine, ctx: { configVersion: string; imageryEnds: string | null }, now: Date): { facts: CardFacts; lastClear: LastClearObservation } {
  const season = (rows ?? []).filter(rowInSeason);
  const water = season.filter((r) => r.state === 'water');
  const areas: CardArea[] = water.map((r) => ({ date: r.date, areaM2: r.areaM2, sigmaM2: r.sigmaM2, exact: rowExact(r), nearResolutionLimit: rowNearLimit(r), degraded: false }));
  // Clear, unfrozen May–November dates: the split gave a decision (water or no water) or failed (not separable).
  const decided = season.filter((r) => r.state === 'water' || r.state === 'no_water');
  const failed = season.filter((r) => r.state === 'not_separable').length;
  const facts: CardFacts = {
    kind: 'candidate', knownLake: c.discovery?.inventory === 'in_glo_not_registry', areas,
    split: { tried: decided.length + failed, separated: decided.length, medianScore: median(water.map((r) => r.separability)), floor: PARAMS.otsu.minSeparability },
    ndwi,
    signal: c.type === 'EMERGING' ? { kind: 'emerging' } : null,
    glacier: c.discovery ? (c.discovery.summary.nearGlacier ? 'visible_ice' : 'no_visible_ice') : 'not_assessed',
    asOfYear: asOfYear(now),
  };
  const last = decided.at(-1) ?? null;
  const method = { name: 'discovery-scan', version: ctx.configVersion.split('@')[1] ?? ctx.configVersion };
  const lastClear: LastClearObservation = last
    ? {
        date: last.date, daysAgo: Math.floor((now.getTime() - Date.parse(`${last.date}T00:00:00Z`)) / DAY),
        areaM2: last.state === 'water' ? last.areaM2 : null, sigmaM2: last.state === 'water' ? last.sigmaM2 : null,
        bound: last.state === 'water' ? (rowExact(last) ? 'exact' : 'lower_bound') : null, nearResolutionLimit: last.state === 'water' && rowNearLimit(last),
        note: last.state === 'water' ? null : 'clear and unfrozen, with no water of measurable size', sceneIds: last.sceneIds, method, imageryEnds: ctx.imageryEnds,
      }
    : { date: null, daysAgo: null, areaM2: null, sigmaM2: null, bound: null, nearResolutionLimit: false, note: rows ? 'no clear, unfrozen May–November date in the scan' : 'no stored series for this candidate: it has no discovery-scan record to read', sceneIds: [], method: rows ? method : null, imageryEnds: ctx.imageryEnds };
  return { facts, lastClear };
}

export async function candidateCards(now = new Date()): Promise<CandidateCardsResponse> {
  const candidates = (await listCandidates()) as unknown as ListedCandidate[];
  const ids = candidates.map((c) => String(c._id));
  const scanIds = [...new Set(candidates.map((c) => c.discovery?.scanId).filter((s): s is string => !!s))];
  const [contexts, reviews] = await Promise.all([
    Promise.all(scanIds.map(async (s) => [s, await scanContext(s)] as const)),
    ReviewModel.find({ 'subject.candidateId': { $in: ids } }).sort({ recordedAt: 1, _id: 1 }).lean(),
  ]);
  const ctxOf = new Map(contexts);
  const bodyKeys = [...new Set(contexts.flatMap(([, x]) => (x ? [...x.bodyOf.values()].map((b) => b.bodyKey) : [])))];
  const diagnostics = await CandidateDiagnosticModel.find({ kind: 'ndwi_in_outline', bodyKey: { $in: bodyKeys } }, { bodyKey: 1, date: 1, 'mean.NDWI': 1, 'source.madeAt': 1 }).sort({ date: 1 }).lean();
  const reviewsOf = new Map<string, Review[]>();
  for (const r of reviews as unknown as Review[]) reviewsOf.set(r.subject.candidateId!, [...(reviewsOf.get(r.subject.candidateId!) ?? []), r]);

  const items: CandidateCardItem[] = candidates.map((c) => {
    const id = String(c._id);
    const ctx = c.discovery?.scanId ? (ctxOf.get(c.discovery.scanId) ?? null) : null;
    const body = ctx?.bodyOf.get(id) ?? null;
    const mine = body ? diagnostics.filter((d) => d.bodyKey === body.bodyKey) : [];
    const ndwi: NdwiLine = mine.length
      ? { kind: 'diagnostic', madeOn: String((mine[0]!.source as { madeAt?: string }).madeAt ?? '').slice(0, 10), values: mine.map((d) => ({ date: d.date, meanNdwi: (d.mean as { NDWI: number }).NDWI })) }
      : { kind: 'not_measured' };
    const { facts, lastClear } = candidateFactsFrom(c, body ? (ctx!.rowsOf.get(body.bodyKey) ?? []) : null, ndwi, { configVersion: ctx?.configVersion ?? c.discovery?.configVersion ?? 'discovery-scan', imageryEnds: ctx?.imageryEnds ?? null }, now);
    const e = evaluateCard(facts, REVIEW_TIER_PARAMS, GROWTH_PARAMS);
    const basis: ReviewCard['basis'] = { method: ctx?.configVersion ?? c.discovery?.configVersion ?? 'discovery-scan', growthRuleSet: GROWTH_CONFIG.ruleSet, window: e.window, ...(ctx ? { scanId: ctx.scanId, rowsVersion: ctx.rowsVersion } : {}) };
    return { candidate: { ...c, _id: id } as CandidateCardItem['candidate'], bodyId: body?.bodyId ?? null, tileId: ctx?.tileId ?? c.discovery?.tileId ?? null, card: cardOf(e, lastClear, basis, now), reviews: reviewsOf.get(id) ?? [] };
  });
  return { generatedAt: now.toISOString(), tiersVersion: REVIEW_TIER_PARAMS.version, items };
}
