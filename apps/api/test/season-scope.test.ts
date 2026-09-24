/** May–November scope: out-of-season dates are stored as not-attempted gaps, never measured. */
import { jest } from '@jest/globals';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { isGrowthEligible } from '@sachet/shared';
import { clearDb, createInventoryLake, startDb, stopDb } from './helpers/db.js';

// SYNTHETIC scenes; the Earth Engine module is replaced so no request is made.
const scene = (date: string, cloud = 10) => ({ sceneId: `S-${date}`, acquiredAt: `${date}T05:00:00.000Z`, cloudyPixelPercentage: cloud, footprintKm2: 12000, mgrsTile: 'T00AAA' });
const scenes = [scene('2024-04-30'), scene('2024-05-01'), scene('2024-11-30'), scene('2024-12-01', 99), scene('2024-06-15', 99)];
const measured: string[] = [];
jest.unstable_mockModule('../src/ee/earthEngine.service.js', () => ({
  ensureEarthEngine: async () => {},
  listS2ScenesForLake: async (_l: unknown, start: string, end: string) => scenes.filter((s) => s.acquiredAt >= start && s.acquiredAt < end),
  findS2ScenesForIds: async (_l: unknown, ids: string[]) => new Map(ids.map((id) => [id.slice(2), { chosen: { sceneId: id }, date: id.slice(2) }])),
  measureS2: async (_l: unknown, search: { date: string; chosen: { sceneId: string } }) => {
    measured.push(search.date);
    return {
      meta: { lakeId: 'SYN', sensor: 'S2' }, acquiredAt: new Date(`${search.date}T05:00:00Z`), sceneId: search.chosen.sceneId,
      areaM2: null, uncertainty: null, threshold: null, method: { name: 's2-mndwi-otsu', version: '1.2.0', params: {} },
      maskedFractions: { cloud: 1, cloudShadow: 0, snowIce: 0, terrainShadow: 0, noData: 0, layover: null, radarShadow: null },
      status: 'obscured', reason: 'cloud', reasons: ['cloud'], flags: { touchesBufferEdge: false, touchesMask: false, indexDisagreement: false }, waterGeometry: null,
    };
  },
}));
const { buildTimeSeries, outsideSeasonGapRecord } = await import('../src/services/timeseries.service.js');
const { MeasurementModel } = await import('../src/models/measurement.model.js');

let rs: MongoMemoryReplSet;
beforeAll(async () => { rs = await startDb(); });
afterAll(async () => stopDb(rs));
beforeEach(async () => { await clearDb(); measured.length = 0; });

const SEASON = [5, 6, 7, 8, 9, 10, 11];

test('out-of-season gap record is valid, not_attempted, and never growth-eligible', async () => {
  const r = outsideSeasonGapRecord('SYN', scene('2024-01-10') as never, [scene('2024-01-10', 50) as never], SEASON);
  expect(r).toMatchObject({ status: 'not_attempted', reason: 'not_attempted_outside_season', reasons: ['not_attempted_outside_season'], areaM2: null, waterGeometry: null });
  await expect(new MeasurementModel(r).validate()).resolves.toBeUndefined();
  expect(isGrowthEligible(r as never)).toBe(false);
});

test('not_attempted status and the out-of-season reason only go together', async () => {
  const r = outsideSeasonGapRecord('SYN', scene('2024-01-10') as never, [], SEASON);
  await expect(new MeasurementModel({ ...r, reason: 'cloud', reasons: ['cloud'] }).validate()).rejects.toThrow(/not_attempted/);
  await expect(new MeasurementModel({ ...r, status: 'obscured' }).validate()).rejects.toThrow(/only valid with status "not_attempted"/);
});

test('builder: Dec–Apr dates are stored as gaps without measuring; season boundaries by UTC month; rerun adds nothing', async () => {
  // SYNTHETIC lake: a small square near 0°N 0°E.
  await createInventoryLake('SYN', { type: 'Polygon', coordinates: [[[0, 0], [0.01, 0], [0.01, 0.01], [0, 0.01], [0, 0]]] });
  const s = await buildTimeSeries('SYN', { from: '2024-01-01', to: '2025-01-01', seasonMonths: SEASON });
  expect(s).toMatchObject({ datesListed: 5, datesOutsideSeason: 2, datesSkippedTileCloud: 1, datesMeasured: 2 });
  expect(measured.sort()).toEqual(['2024-05-01', '2024-11-30']);
  const gaps = await MeasurementModel.find({ 'meta.lakeId': 'SYN', status: 'not_attempted' }).lean();
  expect(gaps.map((g) => new Date(g.acquiredAt).toISOString().slice(0, 10)).sort()).toEqual(['2024-04-30', '2024-12-01']);
  expect(gaps.every((g) => g.reason === 'not_attempted_outside_season')).toBe(true);
  // Out-of-season wins over tile cloud: 1 Dec is 99% cloudy but recorded as outside the season.
  const again = await buildTimeSeries('SYN', { from: '2024-01-01', to: '2025-01-01', seasonMonths: SEASON });
  expect(again).toMatchObject({ datesAlreadyStored: 5, datesOutsideSeason: 0, datesMeasured: 0 });
});

test('a "not separable" record must keep its scene ID and separability score (for a later partial re-measure)', async () => {
  const base = { ...outsideSeasonGapRecord('SYN', scene('2024-06-10') as never, [], SEASON), status: 'failed', reason: 'threshold_not_separable', reasons: ['threshold_not_separable'] };
  await expect(new MeasurementModel({ ...base, separation: null }).validate()).rejects.toThrow(/requires sceneId and separation.score/);
  await expect(new MeasurementModel({ ...base, separation: { index: 'MNDWI', score: 0.79, floor: 0.8, passed: false } }).validate()).resolves.toBeUndefined();
});
