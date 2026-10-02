/**
 * Offline reclassification reads ONE stored record per date, the one the scan used. A date that a
 * later scan computed again under changed inputs has two records and must not be counted twice
 * (seen on the Imja tile: 28 Sep 2026, whose Cloud Score+ image arrived after the first scan).
 * SYNTHETIC tile, body and counts.
 */
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { DiscoveryBodyModel } from '../src/models/discoveryBody.model.js';
import { DiscoveryDateModel } from '../src/models/discoveryDate.model.js';
import { DiscoveryScanModel } from '../src/models/discoveryScan.model.js';
import { DISCOVERY_CONFIG, DISCOVERY_ROWS_VERSION } from '../src/services/discovery.service.js';
import { reclassifyScan } from '../src/services/discoveryReclassify.js';
import { pickScanRecords } from '../src/services/discoveryRows.js';
import { clearDb, square, startDb, stopDb } from './helpers/db.js';

const at = (iso: string) => new Date(iso);

describe('which record of a date a scan used', () => {
  const recs = [
    { date: '2026-09-28', createdAt: at('2026-09-30T06:04:15Z'), id: 'old' },
    { date: '2026-09-28', createdAt: at('2026-10-02T02:42:32Z'), id: 'new' },
    { date: '2026-09-23', createdAt: at('2026-09-30T06:01:00Z'), id: 'only' },
  ];
  test('the newest record that existed when the scan finished, one per date', () => {
    expect(pickScanRecords(recs, at('2026-09-30T06:06:38Z')).map((r) => r.id)).toEqual(['only', 'old']);
    expect(pickScanRecords(recs, at('2026-10-02T02:46:01Z')).map((r) => r.id)).toEqual(['only', 'new']);
  });
  test('a scan that never finished takes the newest; a date with only later records takes its oldest', () => {
    expect(pickScanRecords(recs, null).map((r) => r.id)).toEqual(['only', 'new']);
    expect(pickScanRecords(recs, at('2026-09-01T00:00:00Z')).map((r) => r.id)).toEqual(['only', 'old']);
  });
});

describe('reclassifyScan with a date stored twice', () => {
  let rs: MongoMemoryReplSet;
  beforeAll(async () => { rs = await startDb(); });
  afterAll(async () => stopDb(rs));
  beforeEach(clearDb);

  const TILE = 'T0.00E0.00N', KEY = 'k1k1k1k1k1k1k1k1';
  const water = { bodyKey: KEY, threshold: 0.2, separability: 0.9, water: 1500, clear: 2000, snow: 0, obscured: 0, total: 2000 };
  const hidden = { bodyKey: KEY, threshold: null, separability: 0, water: 0, clear: 0, snow: 0, obscured: 2000, total: 2000 };
  const dateRecord = (date: string, key: string, row: typeof water | typeof hidden, createdAt: string) => ({
    tileId: TILE, date, dateKey: key, histKey: `h-${key}`, recordFormat: 3, discoveryVersion: DISCOVERY_ROWS_VERSION, s2MethodVersion: '1.2.0', paramsHash: 'p',
    otsuParams: {}, inputs: [{ sceneId: `${date}-granule`, s2ProductId: 'P', csPlusGenerated: key.endsWith('b') ? 'later' : null, csPlusModelVersion: null }],
    rows: [row], createdAt: at(createdAt), updatedAt: at(createdAt),
  });
  const scan = (finishedAt: string) => DiscoveryScanModel.create({
    tileId: TILE, bbox: [0, 0, 0.25, 0.25], configVersion: DISCOVERY_CONFIG.version, config: DISCOVERY_CONFIG, period: { start: '2016-01-01', end: '2026-09-29' },
    startedAt: at(finishedAt), finishedAt: at(finishedAt), scenes: {},
    bodies: { followed: [{ id: 'B1', bodyKey: KEY }], removed: [], locatingCheck: { glo: { lakes: [] } } },
    candidates: [{ bodyId: 'B1', type: 'STABLE_NEW', inventory: 'not_in_glo_or_registry', glo: null, facts: { maxAreaM2: 150000, medianSlopeDeg: 3, upstreamAreaKm2: 1, compactness: 0.6, perennialIceShareNearby: 0 } }],
  });

  test('each scan is classified from its own record of that date, and the date is counted once', async () => {
    await DiscoveryBodyModel.create({ _id: KEY, tileId: TILE, fullHash: KEY, footprint: square(0.1, 0.1, 0.001), zone: square(0.1, 0.1, 0.002), firstSeenAt: at('2026-09-30T05:00:00Z') });
    await DiscoveryDateModel.create([
      dateRecord('2022-07-10', 'a1', water, '2026-09-30T05:00:00Z'),
      dateRecord('2023-07-10', 'a2', water, '2026-09-30T05:00:00Z'),
      dateRecord('2024-07-10', 'a3', water, '2026-09-30T05:00:00Z'),
      // the same date twice: hidden under the first scan's inputs, clear water once the late input arrived
      dateRecord('2025-07-10', 'a4', hidden, '2026-09-30T05:30:00Z'),
      dateRecord('2025-07-10', 'a4b', water, '2026-10-02T02:40:00Z'),
    ]);
    const first = await scan('2026-09-30T06:00:00Z');
    const second = await scan('2026-10-02T02:46:00Z');

    const a = await reclassifyScan({ scanId: String(first._id), rules: 'current' });
    expect(a.dateRecords).toEqual({ dates: 4, datesWithSeveralRecords: 1 });
    expect(a.candidates).toHaveLength(1);
    expect(a.candidates[0]).toMatchObject({ id: 'B1', bodyKey: KEY, dates: 4, type: 'STABLE_NEW' });
    expect(a.candidates[0]!.summary).toMatchObject({ exactSeasonWaterScenes: 3, obscuredScenes: 1, yearsWithWater: [2022, 2023, 2024], lastWater: '2024-07-10' });

    const b = await reclassifyScan({ scanId: String(second._id), rules: 'current' });
    expect(b.dateRecords).toEqual({ dates: 4, datesWithSeveralRecords: 1 });
    expect(b.candidates[0]).toMatchObject({ dates: 4, type: 'STABLE_NEW' });
    expect(b.candidates[0]!.summary).toMatchObject({ exactSeasonWaterScenes: 4, obscuredScenes: 0, yearsWithWater: [2022, 2023, 2024, 2025], lastWater: '2025-07-10' });
  });
});
