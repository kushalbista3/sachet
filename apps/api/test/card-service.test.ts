/**
 * Review cards read from stored data: which records count as an open-water area, which as a
 * clear observation, and which are left out; and, for a scan candidate, one stored record per
 * date. SYNTHETIC lake, tile, body and counts near 0°N 0°E.
 */
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { GROWTH_CONFIG } from '../src/analysis/config.js';
import { CandidateDiagnosticModel } from '../src/models/candidateDiagnostic.model.js';
import { CandidateModel } from '../src/models/candidate.model.js';
import { DiscoveryDateModel } from '../src/models/discoveryDate.model.js';
import { DiscoveryScanModel } from '../src/models/discoveryScan.model.js';
import { GrowthFlagModel } from '../src/models/growthFlag.model.js';
import { MeasurementModel } from '../src/models/measurement.model.js';
import { MeasurementMarkModel } from '../src/models/measurementMark.model.js';
import { ingestDetection } from '../src/services/candidate.service.js';
import { candidateCards, clearCardCache, lakeCard } from '../src/services/card.service.js';
import { DISCOVERY_CONFIG, DISCOVERY_ROWS_VERSION } from '../src/services/discovery.service.js';
import { reviewCandidate, reviewFlag } from '../src/services/review.service.js';
import { clearDb, clearObservation, createInventoryLake, square, startDb, stopDb } from './helpers/db.js';

let rs: MongoMemoryReplSet;
beforeAll(async () => { rs = await startDb(); });
afterAll(async () => stopDb(rs));
beforeEach(async () => { await clearDb(); clearCardCache(); });

const NOW = new Date('2026-10-02T06:00:00Z');
const at = (iso: string) => new Date(iso);
const texts = (r: { reasons: { key: string; mark: string; text: string }[] }) => Object.fromEntries(r.reasons.map((x) => [x.key, `${x.mark}: ${x.text}`]));

describe('lake card', () => {
  const LAKE = 'GL000001E00001N';
  const base = (iso: string, extra: Record<string, unknown>) => ({
    meta: { lakeId: LAKE, sensor: 'S2' }, acquiredAt: at(`${iso}T05:00:00Z`), sceneId: `scene-${iso}`,
    method: { name: 's2-mndwi-otsu', version: '1.2.0', params: {} },
    maskedFractions: { cloud: 0, cloudShadow: 0, snowIce: 0, terrainShadow: 0, noData: 0, layover: null, radarShadow: null },
    flags: { touchesBufferEdge: false, touchesMask: false, indexDisagreement: false }, ...extra,
  });
  const area = (iso: string, km2: number, extra: Record<string, unknown> = {}) => base(iso, {
    areaM2: km2 * 1e6, status: 'ok', reason: null, areaBound: 'exact', waterGeometry: square(0, 0, 0.001),
    uncertainty: { pixelCount: km2 * 1e4, resolutionM: 10, edgeResolutionM: 20, areaUncertaintyM2: 10_000, nearResolutionLimit: false },
    threshold: { index: 'MNDWI', value: 0.2, method: 'otsu', bufferM: 150 },
    separation: { index: 'MNDWI', score: 0.9, floor: 0.8, passed: true }, ...extra,
  });
  const noArea = (iso: string, status: string, reason: string, extra: Record<string, unknown> = {}) => base(iso, { areaM2: null, status, reason, reasons: [reason], ...extra });

  async function store() {
    await createInventoryLake(LAKE, square(0, 0, 0.002));
    const docs: Record<string, unknown>[] = [];
    for (let y = 2021; y <= 2025; y++) for (const d of ['07-01', '07-11', '07-21', '07-31']) docs.push(area(`${y}-${d}`, 0.5));
    docs.push(
      area('2025-08-10', 0.45, { status: 'partial', areaBound: 'lower_bound' }),                        // a lower bound: an area, not exact
      area('2025-05-05', 0.3, { status: 'partial', reason: 'partial_ice_cover', reasons: ['partial_ice_cover'], areaBound: 'lower_bound' }), // water and ice: not an open-water area
      area('2026-01-15', 0.48),                                                                          // winter: a clear observation, not a May–November area
      noArea('2025-09-05', 'failed', 'threshold_not_separable', { separation: { index: 'MNDWI', score: 0.4, floor: 0.8, passed: false } }), // the split was tried and failed
      noArea('2026-09-20', 'obscured', 'cloud'),                                                         // a gap after the last clear observation
      area('2026-08-01', 9.9),                                                                           // marked invalid below
      { ...area('2025-07-05', 5.0), method: { name: 's2-ndwi-otsu', version: '1.0.0', params: {} } },    // an older method: not counted
    );
    await MeasurementModel.insertMany(docs);
    const bad = await MeasurementModel.findOne({ sceneId: 'scene-2026-08-01' }).lean();
    await MeasurementMarkModel.create({ measurementId: bad!._id, lakeId: LAKE, kind: 'invalid', reason: 'test', markedAt: NOW, markedBy: 'test' });
  }

  test('counts open-water areas, lower bounds and failed splits; leaves out ice, winter, invalid and older-method records', async () => {
    await store();
    const { card, reviews } = await lakeCard(LAKE, NOW);
    expect(reviews).toEqual([]);
    expect(card.tiersVersion).toBe('review-tiers@0.1.0');
    expect(card.basis).toEqual({ method: 's2-mndwi-otsu@1.2.0', growthRuleSet: GROWTH_CONFIG.ruleSet, window: '2021–2025' });
    expect(card.confidence.tier).toBe('High');
    expect(texts(card.confidence)).toMatchObject({
      observations: 'met: 20 exact May–November areas in 5 years (2021–2025); 5 of those years have at least 3',
      lower_bounds: 'met: 1 of 21 areas are lower bounds: fewer than half',
      separability: 'met: water and land separated on 21 of 22 clear dates; median score 0.90 (floor 0.80)',
      ndwi: 'shown: diagnostic only, not counted: agrees with the measured outline on 21 of 21 areas',
    });
    expect(card.priority.tier).toBe('Low');
    expect(card.priority.summary).toBe('no change signal in the available clear images');
    expect(texts(card.priority)).toMatchObject({ size: 'yes: large: 0.500 km² (median of the 4 exact areas in 2025)', glacier: 'not_assessed: not assessed for registry lakes' });
  });

  test('the last clear observation is the latest record with an area, in any month, with the days since', async () => {
    await store();
    const { card } = await lakeCard(LAKE, NOW);
    expect(card.lastClear).toEqual({
      date: '2026-01-15', daysAgo: 260, areaM2: 480_000, sigmaM2: 10_000, bound: 'exact', nearResolutionLimit: false, note: null,
      sceneIds: ['scene-2026-01-15'], method: { name: 's2-mndwi-otsu', version: '1.2.0' }, imageryEnds: null,
    });
  });

  test('an open flag under the current growth rules makes growth significant; a flag of another rule set does not', async () => {
    await store();
    const flag = (ruleSet: string) => ({
      lakeId: LAKE, type: 'sustained_growth', status: 'flagged_for_review', reasons: ['x'], periodStart: at('2021-05-01T00:00:00Z'), periodEnd: at('2025-11-30T00:00:00Z'),
      evidence: { slopeKm2PerYear: 0.031 }, thresholds: {}, ruleSet, method: { name: 's2-mndwi-otsu', version: '1.2.0' },
    });
    await GrowthFlagModel.create(flag('growth-rules@0.9.0'));
    expect((await lakeCard(LAKE, NOW)).card.priority.tier).toBe('Low');

    const f = await GrowthFlagModel.create(flag(GROWTH_CONFIG.ruleSet));
    await reviewFlag(String(f._id), 'needs_more_data', 'A', 'checking the 2023 scenes', NOW);
    const { card, reviews } = await lakeCard(LAKE, NOW);
    expect(card.priority.tier).toBe('High');
    expect(card.priority.summary).toBe('growth is significant, and the lake is large');
    expect(texts(card.priority)['growth']).toBe('yes: significant: open flag, sustained growth +0.031 km² per year');
    expect(reviews.map((r) => r.action)).toEqual(['needs_more_data']);
  });

  test('a lake with no record says so, and an unknown lake is refused', async () => {
    await createInventoryLake(LAKE, square(0, 0, 0.002));
    const { card } = await lakeCard(LAKE, NOW);
    expect(card.confidence.tier).toBe('Low');
    expect(card.priority.tier).toBe('Low');
    expect(card.lastClear).toMatchObject({ date: null, daysAgo: null, areaM2: null, note: 'no clear observation is stored' });
    await expect(lakeCard('NOPE', NOW)).rejects.toMatchObject({ status: 404 });
  });
});

describe('candidate cards', () => {
  const TILE = 'T0.00E0.00N', KEY = 'k1k1k1k1k1k1k1k1';
  type Row = { bodyKey: string; threshold: number | null; separability: number; water: number; clear: number; snow: number; obscured: number; total: number };
  const row = (over: Partial<Row>): Row => ({ bodyKey: KEY, threshold: 0.2, separability: 0.9, water: 1500, clear: 2000, snow: 0, obscured: 0, total: 2000, ...over });
  const dateRecord = (date: string, r: Row, createdAt = '2026-09-30T05:00:00Z', key = date) => ({
    tileId: TILE, date, dateKey: key, histKey: `h-${key}`, recordFormat: 3, discoveryVersion: DISCOVERY_ROWS_VERSION, s2MethodVersion: '1.2.0', paramsHash: 'p',
    otsuParams: {}, inputs: [{ sceneId: `${date}-granule`, s2ProductId: 'P', csPlusGenerated: null, csPlusModelVersion: null }],
    rows: [r, { ...r, bodyKey: 'another-body-key0', water: 9 }], createdAt: at(createdAt), updatedAt: at(createdAt),
  });

  /** A scan with one queued body, B7, and its stored rows. Returns the candidate's id. */
  async function scanWithCandidate(inventory = 'not_in_glo_or_registry') {
    const scanId = new mongoose.Types.ObjectId();
    const r = await ingestDetection({
      observation: { ...clearObservation(square(0.1, 0.1, 0.001), '2025-07-21T00:00:00Z', 'scene-a'), method: { name: 'discovery-scan', version: '0.5.0', params: { scanId: String(scanId), bodyId: 'B7' } } },
      type: 'STABLE_NEW', filterResults: [],
    });
    const candidateId = (r as { candidateId: string }).candidateId;
    await CandidateModel.updateOne({ _id: candidateId }, { $set: { discovery: { scanId: String(scanId), tileId: TILE, scannedAt: '2026-10-02T02:46:00.000Z', configVersion: DISCOVERY_CONFIG.version, inventory, glo: null, summary: { nearGlacier: true } } } });
    await DiscoveryScanModel.create({
      _id: scanId, tileId: TILE, bbox: [0, 0, 0.25, 0.25], configVersion: DISCOVERY_CONFIG.version, config: DISCOVERY_CONFIG, period: { start: '2016-01-01', end: '2026-09-29' },
      startedAt: at('2026-10-02T02:30:00Z'), finishedAt: at('2026-10-02T02:46:00Z'), scenes: {},
      bodies: { followed: [{ id: 'B7', bodyKey: KEY }], removed: [] }, candidates: [{ bodyId: 'B7', candidateId, type: 'STABLE_NEW', inventory }],
    });
    const docs = [];
    for (let y = 2021; y <= 2025; y++) for (const d of ['07-01', '07-11', '07-21']) docs.push(dateRecord(`${y}-${d}`, row({})));
    docs.push(
      dateRecord('2024-01-15', row({})),                                           // winter water: ice-covered extent, not an area
      dateRecord('2024-08-05', row({ threshold: null, separability: 0.3 })),       // clear, split failed
      dateRecord('2024-08-15', row({ water: 0, clear: 400, snow: 1600 })),         // frozen
      dateRecord('2024-08-25', row({ water: 0, clear: 0, obscured: 2000 })),       // hidden by cloud
      dateRecord('2025-08-10', row({ water: 1200, clear: 1500, obscured: 500 })),  // a quarter hidden: a lower bound
      dateRecord('2026-08-01', row({ water: 0 })),                                 // clear, no water of measurable size
      // the same date stored twice: only the record this scan used is read
      dateRecord('2026-09-28', row({}), '2026-09-30T05:30:00Z', '2026-09-28-first'),               // clear water under an earlier scan's inputs
      dateRecord('2026-09-28', row({ water: 0, clear: 0, obscured: 2000 }), '2026-10-02T02:40:00Z', '2026-09-28-second'),
    );
    await DiscoveryDateModel.create(docs);
    return candidateId;
  }

  test('a scan candidate: areas, lower bounds and failed splits from its body’s rows; the last clear date; the scan’s end', async () => {
    const id = await scanWithCandidate();
    const { items, tiersVersion } = await candidateCards(NOW);
    expect(tiersVersion).toBe('review-tiers@0.1.0');
    expect(items).toHaveLength(1);
    const { card, bodyId, tileId, candidate, reviews } = items[0]!;
    expect([String(candidate._id), bodyId, tileId, reviews]).toEqual([id, 'B7', TILE, []]);
    expect(card.basis).toMatchObject({ method: 'discovery-scan@0.5.0', rowsVersion: 'discovery-scan@0.4.0', window: '2021–2025' });
    expect(card.confidence.tier).toBe('High');
    expect(texts(card.confidence)).toMatchObject({
      observations: 'met: 15 exact May–November areas in 5 years (2021–2025); 5 of those years have at least 3',
      lower_bounds: 'met: 1 of 16 areas are lower bounds: fewer than half',
      separability: 'met: water and land separated on 17 of 18 clear dates; median score 0.90 (floor 0.80)',
      ndwi: 'shown: diagnostic only, not counted: not measured for this candidate',
    });
    // large, with visible ice, and no growth: Medium, never High
    expect(card.priority.tier).toBe('Medium');
    expect(card.priority.summary).toBe('large water body with visible ice within 150 m; no growth signal');
    expect(card.lastClear).toMatchObject({ date: '2026-08-01', daysAgo: 62, areaM2: null, bound: null, note: 'clear and unfrozen, with no water of measurable size', sceneIds: ['2026-08-01-granule'], method: { name: 'discovery-scan', version: '0.5.0' }, imageryEnds: '2026-09-28' });
  });

  test('a candidate at a lake GLO maps is called a lake; the diagnostic values and the reviews are attached', async () => {
    const id = await scanWithCandidate('in_glo_not_registry');
    const diagnostic = (date: string, ndwi: number) => ({
      kind: 'ndwi_in_outline', tileId: TILE, bodyKey: KEY, bodyId: 'B206', sourceScanId: 'earlier-scan', date, role: 'unmapped candidate', granules: ['g'], productIds: ['p'],
      outlinePixels: 200, meanPixels: 200, mean: { NDWI: ndwi }, pct: { NDWI: [0.01, 0.06, 0.1] }, observation: { state: 'water' }, source: { path: 'spectral.json', sha256: 'x', madeAt: '2026-09-30T12:00:00.000Z' }, loadedAt: NOW,
    });
    await CandidateDiagnosticModel.create([diagnostic('2025-07-21', 0.067), diagnostic('2023-07-11', 0.058)]);
    await reviewCandidate(id, 'note', 'Reviewer A', 'snow, not open water', NOW);
    const [item] = (await candidateCards(NOW)).items;
    expect(item!.card.priority.summary).toBe('large lake with visible ice within 150 m; no growth signal');
    expect(texts(item!.card.confidence)['ndwi']).toBe('shown: diagnostic of 30 Sep 2026, not counted: weak. Mean NDWI 0.058 (11 Jul 2023) and 0.067 (21 Jul 2025), below every reference lake observation classed as open water (lowest 0.341)');
    expect(item!.card.confidence.tier).toBe('High'); // the diagnostic is shown and decides nothing
    expect(item!.reviews.map((r) => [r.action, r.reviewer, r.subject.body?.bodyKey])).toEqual([['note', 'Reviewer A', KEY]]);
  });

  test('a candidate with no scan record has a card that says there is no stored series', async () => {
    const r = await ingestDetection({ observation: clearObservation(square(0.2, 0, 0.001), '2024-07-01T05:00:00Z', 'scene-a'), type: 'STABLE_NEW', filterResults: [] });
    const [item] = (await candidateCards(NOW)).items;
    expect(String(item!.candidate._id)).toBe((r as { candidateId: string }).candidateId);
    expect([item!.bodyId, item!.tileId]).toEqual([null, null]);
    expect([item!.card.confidence.tier, item!.card.priority.tier]).toEqual(['Low', 'Low']);
    expect(item!.card.lastClear).toMatchObject({ date: null, method: null, note: 'no stored series for this candidate: it has no discovery-scan record to read' });
    expect(texts(item!.card.priority)['glacier']).toBe('not_assessed: not assessed: this candidate has no discovery-scan record');
  });
});
