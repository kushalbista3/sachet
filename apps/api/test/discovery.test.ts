/** Discovery rules (pure): scene states, filters, STABLE_NEW / EMERGING. Synthetic numbers only. */
import { canonicalRings } from '../src/ee/discovery/scanTile.js';
import { classifyBody, latestRun, noResultRow, sceneState, thin, type BodyDate, type BodyFacts, type DiscoveryParams } from '../src/analysis/discovery.js';

const p: DiscoveryParams = {
  minAreaM2: 10000, maxMedianSlopeDeg: 12,
  river: { minUpstreamAreaKm2: 50, maxCompactness: 0.2 },
  frozen: { frozenShare: 0.5, partlyFrozenShare: 0.05 },
  glacier: { perennialIceShare: 0.8, adjacencyM: 150, minAdjacentShare: 0.01 },
  emerging: { minConsecutive: 3, perimeterShapeFactor: 1.5 },
  stable: { minYears: 3 },
  pixelAreaM2: 100, edgeResolutionM: 20,
};
const d = (date: string, water: number, o: Partial<BodyDate> = {}): BodyDate => ({ date, water, clear: 2000, snow: 0, obscured: 0, total: 2000, ...o });
const facts = (o: Partial<BodyFacts> = {}): BodyFacts => ({ maxAreaM2: 150000, medianSlopeDeg: 3, upstreamAreaKm2: 5, compactness: 0.6, perennialIceShareNearby: 0.2, ...o });
const rows = (xs: BodyDate[]) => xs.map((x) => sceneState(x, p));

describe('scene state', () => {
  test('frozen and partly frozen are recorded as such, never as water', () => {
    expect(sceneState(d('2024-01-10', 900, { clear: 900, snow: 1100 }), p).state).toBe('frozen');
    expect(sceneState(d('2024-05-10', 1500, { clear: 1800, snow: 200 }), p).state).toBe('partly_frozen');
    expect(sceneState(d('2024-07-10', 1500), p).state).toBe('water');
  });
  test('mostly hidden is obscured; below the measurable area is no water', () => {
    expect(sceneState(d('2024-07-10', 1500, { obscured: 1200 }), p).state).toBe('obscured');
    expect(sceneState(d('2024-07-11', 50), p).state).toBe('no_water');
  });
  test('not separable says nothing about water; frozen still wins', () => {
    expect(sceneState(d('2024-07-12', 0, { separable: false }), p).state).toBe('not_separable');
    expect(sceneState(d('2024-01-12', 0, { clear: 900, snow: 1100, separable: false }), p).state).toBe('frozen');
    const r = rows([d('2026-01-01', 1500), d('2026-02-01', 1550), d('2026-02-10', 0, { separable: false }), d('2026-03-01', 1600)]);
    expect(latestRun(r).map((x) => x.date)).toEqual(['2026-01-01', '2026-02-01', '2026-03-01']);
  });
  test('a date with no result (Earth Engine failed) neither extends nor breaks a run, and is counted', () => {
    const r = [...rows([d('2026-01-01', 1500), d('2026-02-01', 1550)]), noResultRow('2026-02-10'), ...rows([d('2026-03-01', 1600)]), noResultRow('2026-03-10')];
    expect(noResultRow('2026-02-10').state).toBe('no_result');
    expect(latestRun(r).map((x) => x.date)).toEqual(['2026-01-01', '2026-02-01', '2026-03-01']);
    expect(classifyBody(facts(), r, p).summary).toMatchObject({ noResultScenes: 2, waterScenes: 3, obscuredScenes: 0 });
  });
});

describe('filters, recorded in order', () => {
  const persistent = rows([d('2019-08-01', 1500), d('2020-08-01', 1500), d('2021-08-01', 1500)]);
  test('too small, steep, river, only frozen', () => {
    expect(classifyBody(facts({ maxAreaM2: 5000 }), persistent, p).removedBy).toBe('too_small');
    expect(classifyBody(facts({ medianSlopeDeg: 20 }), persistent, p).removedBy).toBe('steep');
    expect(classifyBody(facts({ upstreamAreaKm2: 300, compactness: 0.05 }), persistent, p).removedBy).toBe('river');
    // A compact lake on a large drainage is NOT a river.
    expect(classifyBody(facts({ upstreamAreaKm2: 300, compactness: 0.5 }), persistent, p).removedBy).toBeNull();
    expect(classifyBody(facts(), rows([d('2024-01-10', 900, { clear: 900, snow: 1100 })]), p).removedBy).toBe('only_frozen');
  });
  test('every filter is reported with its value and threshold', () => {
    const c = classifyBody(facts(), persistent, p);
    expect(c.filters.map((f) => f.name)).toContain('not_river');
    expect(c.filters.every((f) => 'value' in f && 'threshold' in f)).toBe(true);
  });
});

describe('labels', () => {
  test('STABLE_NEW: water in at least 3 different years', () => {
    const c = classifyBody(facts({ perennialIceShareNearby: 0 }), rows([d('2019-08-01', 1500), d('2021-08-01', 1500), d('2023-08-01', 1500)]), p);
    expect(c).toMatchObject({ type: 'STABLE_NEW', removedBy: null });
    expect(c.evidenceDates).toEqual(['2019-08-01', '2021-08-01', '2023-08-01']);
  });
  test('EMERGING: next to a glacier, a recent run of 3+ water observations that grows; no multi-year need; winter counts', () => {
    const c = classifyBody(facts(), rows([
      d('2025-12-05', 200), d('2026-01-10', 400, { snow: 200, clear: 1800 }), d('2026-02-10', 800), d('2026-03-15', 1500), d('2026-05-01', 3000),
    ]), p);
    expect(c.type).toBe('EMERGING');
    expect(c.summary.run.length).toBe(4);
    expect(c.summary.yearsWithWater).toEqual([2025, 2026]);
  });
  test('not next to a glacier -> not EMERGING; one or two years -> not persistent', () => {
    const c = classifyBody(facts({ perennialIceShareNearby: 0 }), rows([d('2026-02-10', 800), d('2026-03-15', 1500), d('2026-05-01', 3000)]), p);
    expect(c).toMatchObject({ type: null, removedBy: 'not_persistent' });
  });
  test('a run that does not grow beyond its uncertainty is not EMERGING', () => {
    const c = classifyBody(facts(), rows([d('2026-02-10', 1500), d('2026-03-15', 1510), d('2026-05-01', 1520)]), p);
    expect(c.type).toBeNull();
    expect(c.summary.run.growing).toBe(false);
  });
  test('obscured and frozen dates do not break a run; a clear dry date does', () => {
    const r = rows([d('2026-01-01', 1500), d('2026-02-01', 0), d('2026-03-01', 1500), d('2026-03-10', 1500, { obscured: 1500 }), d('2026-04-01', 1600)]);
    expect(latestRun(r).map((x) => x.date)).toEqual(['2026-03-01', '2026-04-01']);
  });
});

test('thin keeps the first and the last', () => {
  expect(thin([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 4)).toEqual([1, 5, 8, 12]);
});

describe('reproducible outlines', () => {
  test('the same ring started at a different vertex gives the same outline', () => {
    const a = { type: 'Polygon' as const, coordinates: [[[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]]] };
    const b = { type: 'Polygon' as const, coordinates: [[[2, 2], [1, 2], [1, 1], [2, 1], [2, 2]]] };
    expect(canonicalRings(a as never)).toEqual(canonicalRings(b as never));
    expect((canonicalRings(b as never) as { coordinates: number[][][] }).coordinates[0]).toEqual([[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]]);
  });
});

test('holes listed in a different order give the same outline', () => {
  const outer = [[0, 0], [9, 0], [9, 9], [0, 9], [0, 0]], h1 = [[1, 1], [2, 1], [2, 2], [1, 1]], h2 = [[5, 5], [6, 5], [6, 6], [5, 5]];
  expect(canonicalRings({ type: 'Polygon', coordinates: [outer, h2, h1] } as never)).toEqual(canonicalRings({ type: 'Polygon', coordinates: [outer, h1, h2] } as never));
});
