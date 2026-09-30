/** discovery-scan 0.5.0 decision rules (classification only): exact May–November observations decide. Synthetic numbers only. */
import { classifyBody, maxWaterAreaM2, sceneState, type BodyDate, type BodyFacts, type DecisionRules, type DiscoveryParams } from '../src/analysis/discovery.js';
import { DISCOVERY_CONFIG, DISCOVERY_ROWS_VERSION, DISCOVERY_RULES, ICE_COVERED_LABEL } from '../src/services/discovery.service.js';

const p: DiscoveryParams = {
  minAreaM2: 10000, maxMedianSlopeDeg: 12,
  river: { minUpstreamAreaKm2: 50, maxCompactness: 0.2 },
  frozen: { frozenShare: 0.5, partlyFrozenShare: 0.05 },
  glacier: { perennialIceShare: 0.8, adjacencyM: 150, minAdjacentShare: 0.01 },
  emerging: { minConsecutive: 3, perimeterShapeFactor: 1.5 },
  stable: { minYears: 3 },
  pixelAreaM2: 100, edgeResolutionM: 20,
};
const R: DecisionRules = { seasonMonths: [5, 6, 7, 8, 9, 10, 11], exactMaxObscuredShare: 0.1 };
const d = (date: string, water: number, o: Partial<BodyDate> = {}): BodyDate => ({ date, water, clear: 2000, snow: 0, obscured: 0, total: 2000, ...o });
/** 30 % of the footprint hidden: a lower bound (not obscured, which needs more than half). */
const lb = (date: string, water: number) => d(date, water, { clear: 1400, obscured: 600 });
const facts = (o: Partial<BodyFacts> = {}): BodyFacts => ({ maxAreaM2: 150000, medianSlopeDeg: 3, upstreamAreaKm2: 5, compactness: 0.6, perennialIceShareNearby: 0.2, ...o });
const rows = (xs: BodyDate[]) => xs.map((x) => sceneState(x, p));

describe('discovery-scan 0.5.0 config', () => {
  test('version, season, exact share, rows version', () => {
    expect(DISCOVERY_CONFIG.version).toBe('discovery-scan@0.5.0');
    expect(DISCOVERY_RULES).toEqual(R);
    expect(DISCOVERY_ROWS_VERSION).toBe('discovery-scan@0.4.0'); // classification-only change: stored 0.4.0 rows are reused
    expect(ICE_COVERED_LABEL).toBe('ice-covered extent (winter; not open water; not used in any decision)');
  });
});

describe('season: May–November decides, December–April is ice-covered extent', () => {
  test('month boundaries (UTC date)', () => {
    const c = classifyBody(facts(), rows([d('2024-04-30', 1500), d('2024-05-01', 1500), d('2024-11-30', 1500), d('2024-12-01', 1500)]), p, R);
    expect(c.summary.waterScenes).toBe(2);
    expect(c.iceCoveredExtent.map((x) => x.date)).toEqual(['2024-04-30', '2024-12-01']);
  });
  test('water only in December–April is removed as only_frozen; 0.4.0 (no rules) kept it', () => {
    const winter = rows([d('2022-01-10', 1500), d('2023-02-10', 1500), d('2024-03-10', 1500), d('2024-12-20', 1500)]);
    expect(classifyBody(facts({ maxAreaM2: maxWaterAreaM2(winter) }), winter, p).type).toBe('STABLE_NEW');
    const c = classifyBody(facts({ maxAreaM2: maxWaterAreaM2(winter, R) }), winter, p, R); // season size 0: still only_frozen, not too_small
    expect(c.removedBy).toBe('only_frozen');
    expect(c.type).toBeNull();
    expect(c.summary).toMatchObject({ waterScenes: 0, seasonWaterScenes: 0, exactSeasonWaterScenes: 0, iceCoveredScenes: 4, yearsWithWater: [] });
    expect(c.iceCoveredExtent).toHaveLength(4);
  });
  test('no water at all is still too_small (as in 0.4.0)', () => {
    const r = rows([d('2024-07-10', 0), d('2024-12-10', 0)]);
    expect(classifyBody(facts({ maxAreaM2: maxWaterAreaM2(r, R) }), r, p, R).removedBy).toBe('too_small');
  });
  test('winter years do not count for persistence', () => {
    const r = rows([d('2022-07-10', 1500), d('2023-07-10', 1500), d('2024-01-10', 1500)]);
    expect(classifyBody(facts(), r, p).type).toBe('STABLE_NEW');
    const c = classifyBody(facts(), r, p, R);
    expect(c.removedBy).toBe('not_persistent');
    expect(c.summary.yearsWithWater).toEqual([2022, 2023]);
  });
  test('ice-covered extent keeps area, sigma and the lower-bound flag', () => {
    const c = classifyBody(facts(), rows([d('2022-07-10', 1500), lb('2023-01-10', 1200), d('2023-02-10', 1300)]), p, R);
    expect(c.iceCoveredExtent).toEqual([
      { date: '2023-01-10', areaM2: 120000, sigmaM2: expect.any(Number), lowerBound: true },
      { date: '2023-02-10', areaM2: 130000, sigmaM2: expect.any(Number), lowerBound: false },
    ]);
    expect(c.iceCoveredExtent[1]!.sigmaM2).toBeGreaterThan(0);
  });
  test('without rules there is no ice-covered series (0.4.0 behaviour unchanged)', () => {
    expect(classifyBody(facts(), rows([d('2023-01-10', 1500)]), p).iceCoveredExtent).toEqual([]);
  });
});

describe('exact: at most 10 % of the footprint hidden', () => {
  test('lower-bound water does not count for persistence but counts as open water observed', () => {
    const r = rows([d('2022-07-10', 1500), d('2023-07-10', 1500), lb('2024-07-10', 1500)]);
    expect(classifyBody(facts(), r, p).type).toBe('STABLE_NEW');
    const c = classifyBody(facts(), r, p, R);
    expect(c.removedBy).toBe('not_persistent');
    expect(c.filters.find((f) => f.name === 'open_water_observed')).toMatchObject({ passed: true, value: 3 });
    expect(c.summary).toMatchObject({ waterScenes: 2, seasonWaterScenes: 3, exactSeasonWaterScenes: 2 });
  });
  test('exactly 10 % hidden is exact', () => {
    const r = rows([d('2022-07-10', 1500), d('2023-07-10', 1500), d('2024-07-10', 1500, { clear: 1800, obscured: 200 })]);
    expect(classifyBody(facts(), r, p, R).type).toBe('STABLE_NEW');
  });
  test('size check uses season water, lower bounds included, winter excluded', () => {
    const r = rows([d('2023-01-10', 5000), lb('2023-07-10', 2000), d('2023-08-10', 1200)]);
    expect(maxWaterAreaM2(r)).toBe(500000);
    expect(maxWaterAreaM2(r, R)).toBe(200000);
    expect(maxWaterAreaM2(rows([d('2023-01-10', 5000)]), R)).toBe(0);
  });
});

describe('EMERGING run from exact season decisions only', () => {
  test('lower-bound and out-of-season dates neither extend nor break the run', () => {
    const r = rows([
      d('2025-09-01', 1500), d('2025-10-01', 2000),
      lb('2025-11-01', 2600), // lower-bound water: does not extend
      d('2025-12-15', 0), // winter, clear, no water: does not break
      lb('2026-05-10', 50), // lower-bound no water: does not break
      d('2026-06-01', 3000),
    ]);
    const without = classifyBody(facts(), r, p);
    expect(without.type).not.toBe('EMERGING'); // 0.4.0: the December and May dates end the run
    const c = classifyBody(facts(), r, p, R);
    expect(c.type).toBe('EMERGING');
    expect(c.summary.run).toMatchObject({ length: 3, from: '2025-09-01', to: '2026-06-01', firstAreaM2: 150000, lastAreaM2: 300000, growing: true });
    expect(c.evidenceDates).toEqual(['2025-09-01', '2025-10-01', '2026-06-01']);
  });
  test('winter water does not extend a run', () => {
    const r = rows([d('2025-10-01', 1500), d('2025-11-01', 2000), d('2026-01-10', 3000)]);
    expect(classifyBody(facts(), r, p).type).toBe('EMERGING');
    const c = classifyBody(facts(), r, p, R);
    expect(c.summary.run.length).toBe(2);
    expect(c.type).not.toBe('EMERGING');
  });
  test('an exact season date without water still ends the run', () => {
    const r = rows([d('2025-06-01', 1500), d('2025-07-01', 2000), d('2025-08-01', 0), d('2025-09-01', 3000)]);
    expect(classifyBody(facts(), r, p, R).summary.run).toMatchObject({ length: 1, from: '2025-09-01' });
  });
});

describe('STABLE_NEW evidence: the last exact May–November water date of each year', () => {
  test('lower-bound and winter water dates are not evidence', () => {
    const r = rows(['2022', '2023', '2024'].flatMap((y) => [d(`${y}-07-10`, 1500), lb(`${y}-10-10`, 1500), d(`${y}-12-20`, 1500)]));
    const c = classifyBody(facts(), r, p, R);
    expect(c.type).toBe('STABLE_NEW');
    expect(c.evidenceDates).toEqual(['2022-07-10', '2023-07-10', '2024-07-10']);
    expect(c.summary).toMatchObject({ firstWater: '2022-07-10', lastWater: '2024-07-10', iceCoveredScenes: 3 });
  });
});
