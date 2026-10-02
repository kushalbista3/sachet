/**
 * Review-card tiers (analysis/reviewTiers.ts). Two fixtures hold REAL stored facts read from Atlas
 * on 2 Oct 2026 (test/fixtures: Imja Tsho and the snow/ice candidate B206); every other case uses
 * made-up areas.
 */
import { readFileSync } from 'node:fs';
import { GROWTH_PARAMS, REVIEW_TIER_PARAMS, REVIEW_TIERS_CONFIG } from '../src/analysis/config.js';
import { evaluateCard, sizeOf, trendState, type CardArea, type CardFacts } from '../src/analysis/reviewTiers.js';

const P = GROWTH_PARAMS, T = REVIEW_TIER_PARAMS;
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as { facts: CardFacts };
const texts = (r: { reasons: { key: string; mark: string; text: string }[] }) => Object.fromEntries(r.reasons.map((x) => [x.key, `${x.mark}: ${x.text}`]));

/** `n` exact areas per year around `km2`, growing by `perYear`; dates from 1 July, 10 days apart. */
function yearly(years: number[], km2: number, perYear = 0, n = 4, over: Partial<CardArea> = {}): CardArea[] {
  return years.flatMap((y, i) => Array.from({ length: n }, (_, k) => ({ date: `${y}-07-${String(1 + k * 6).padStart(2, '0')}`, areaM2: (km2 + perYear * i) * 1e6, sigmaM2: 0.02 * km2 * 1e6, exact: true, nearResolutionLimit: false, degraded: false, ...over })));
}
const facts = (areas: CardArea[], over: Partial<CardFacts> = {}): CardFacts => ({
  kind: 'lake', knownLake: true, areas, split: { tried: areas.length, separated: areas.length, medianScore: 0.9, floor: 0.8 }, ndwi: { kind: 'cross_check', agree: areas.length, of: areas.length },
  signal: null, glacier: 'not_assessed', asOfYear: 2025, ...over,
});
const YEARS = [2021, 2022, 2023, 2024, 2025];
/** Four exact areas a year at the given yearly levels (km²). */
const levels = (km2: number[], over: Partial<CardArea> = {}): CardArea[] => km2.flatMap((v, i) => yearly([YEARS[i]!], v, 0, 4, over));
/**
 * Below 0.1 km² throughout, growing by a rate the growth rules flag (Theil–Sen +0.012 km² per year),
 * and levelling off, so the latest area stays within 10 % of the earlier same-season maximum.
 */
const SMALL_GROWING = levels([0.05, 0.07, 0.09, 0.095, 0.097], { sigmaM2: 500 });

describe('rule set', () => {
  test('is versioned and provisional, and the thresholds are the approved ones', () => {
    expect(REVIEW_TIERS_CONFIG.version).toBe('review-tiers@0.1.0');
    expect(REVIEW_TIERS_CONFIG.status).toBe('provisional');
    expect(T).toMatchObject({ minYearsWithExact: 3, minExactPerYear: 3, maxLowerBoundShare: 0.5, minSeparableShare: 0.5, largeMinAreaKm2: 0.1, ndwiOpenWaterMin: 0.341 });
  });
});

describe('the two cards shown at STOP 1, from stored data', () => {
  test('Imja Tsho: High confidence, High review priority', () => {
    const e = evaluateCard(fixture('imja-tsho-card-facts.json').facts, T, P);
    expect(e.window).toBe('2021–2025');
    expect(e.confidence.tier).toBe('High');
    expect(e.confidence.summary).toBe('all four checks are met');
    expect(texts(e.confidence)).toEqual({
      observations: 'met: 69 exact May–November areas in 8 years (2019–2026); 7 of those years have at least 3',
      trend: 'met: +0.062 km² per year, 95 % interval +0.013 to +0.099 (2021–2025, 4 qualifying years): clear of zero',
      lower_bounds: 'met: 51 of 120 areas are lower bounds: fewer than half',
      separability: 'met: water and land separated on 120 of 130 clear dates; median score 0.86 (floor 0.80)',
      ndwi: 'shown: diagnostic only, not counted: agrees with the measured outline on 119 of 120 areas',
    });
    expect(e.priority.tier).toBe('High');
    expect(e.priority.summary).toBe('growth is significant, and the lake is large');
    expect(texts(e.priority)).toEqual({
      growth: 'yes: significant: open flag, sustained growth +0.062 km² per year',
      size: 'yes: large: 1.97 km² (median of the 2 exact areas in 2026)',
      glacier: 'not_assessed: not assessed for registry lakes',
      history: 'no: within its same-season range (18 Sep 2026 against 30 earlier areas)',
    });
  });

  test('B206, a snow/ice candidate: Low confidence with a weak open-water check, Low review priority', () => {
    const e = evaluateCard(fixture('b206-card-facts.json').facts, T, P);
    expect(e.confidence.tier).toBe('Low');
    expect(e.confidence.summary).toBe('too few exact observations: the first check is not met');
    expect(texts(e.confidence)).toEqual({
      observations: 'not_met: 6 exact May–November areas in 3 years (2023–2025); 1 of those years has at least 3, and 3 such years are needed',
      trend: 'not_met: no growth rate under the 2021–2025 rule: all 6 areas are near the resolution limit',
      lower_bounds: 'met: 0 of 6 areas are lower bounds: fewer than half',
      separability: 'met: water and land separated on 6 of 12 clear dates; median score 0.84 (floor 0.80)',
      ndwi: 'shown: diagnostic of 30 Sep 2026, not counted: weak. Mean NDWI 0.058 (16 Jul 2023) and 0.067 (25 Jun 2025), below every reference lake observation classed as open water (lowest 0.341)',
    });
    expect(e.priority.tier).toBe('Low');
    expect(texts(e.priority)).toMatchObject({
      growth: 'not_assessed: cannot be assessed: no growth rate under the 2021–2025 rule',
      size: 'no: 0.016 km² (median of the 3 exact areas in 2025): below 0.1 km²',
      glacier: 'yes: visible ice within 150 m',
    });
  });
});

describe('measurement confidence', () => {
  test('a stable, well-measured lake is High: no trend is not low confidence', () => {
    const e = evaluateCard(facts(yearly(YEARS, 0.5)), T, P);
    expect(trendState(e.trend, P)).toBe('narrow');
    expect(e.confidence.tier).toBe('High');
    expect(texts(e.confidence)['trend']).toMatch(/no change, and narrow enough to show a rate the rules would flag$/);
  });

  test('a rate too wide to tell growth from no growth fails the trend check: Medium', () => {
    const noisy = yearly(YEARS, 0.5).map((a) => ({ ...a, areaM2: a.areaM2 * (a.date.startsWith('2022') || a.date.startsWith('2024') ? 1.4 : 0.8) }));
    const e = evaluateCard(facts(noisy), T, P);
    expect(trendState(e.trend, P)).toBe('wide');
    expect(e.checks).toEqual({ observations: true, trend: false, lowerBounds: true, separability: true });
    expect(e.confidence.tier).toBe('Medium');
    expect(e.confidence.summary).toBe('the trend check is not met');
  });

  test('exact areas in too few years: Low, whatever else holds', () => {
    const e = evaluateCard(facts(yearly([2024, 2025], 0.5)), T, P);
    expect(e.checks.observations).toBe(false);
    expect(e.confidence.tier).toBe('Low');
    expect(texts(e.confidence)['trend']).toBe('not_met: no growth rate under the 2021–2025 rule: 2 qualifying years, at least 4 needed (3 with none)');
  });

  test('many exact areas, every one near the resolution limit: no rate, but not Low when the other checks hold', () => {
    const e = evaluateCard(facts(yearly(YEARS, 0.02, 0, 4, { nearResolutionLimit: true })), T, P);
    expect(e.checks).toEqual({ observations: true, trend: false, lowerBounds: true, separability: true });
    expect(e.confidence.tier).toBe('Medium');
    expect(texts(e.confidence)['trend']).toBe('not_met: no growth rate under the 2021–2025 rule: all 20 areas are near the resolution limit');
  });

  test('mostly lower bounds and a split that usually fails: Low', () => {
    const areas = yearly(YEARS, 0.5).map((a, i) => ({ ...a, exact: i % 4 === 0 })); // 1 exact of 4 each year
    const e = evaluateCard(facts(areas, { split: { tried: 60, separated: 20, medianScore: 0.81, floor: 0.8 } }), T, P);
    expect(e.checks).toEqual({ observations: false, trend: false, lowerBounds: false, separability: false });
    expect(e.confidence.tier).toBe('Low');
    expect(texts(e.confidence)['lower_bounds']).toBe('not_met: 15 of 20 areas are lower bounds: half or more');
    expect(texts(e.confidence)['separability']).toBe('not_met: water and land separated on 20 of 60 clear dates; median score 0.81 (floor 0.80)');
  });

  test('the NDWI line never changes the tier', () => {
    const areas = yearly(YEARS, 0.5);
    const tiers = [
      { kind: 'cross_check' as const, agree: 0, of: areas.length },
      { kind: 'diagnostic' as const, madeOn: '2026-09-30', values: [{ date: '2025-07-01', meanNdwi: 0.01 }] },
      { kind: 'diagnostic' as const, madeOn: '2026-09-30', values: [{ date: '2025-07-01', meanNdwi: 0.9 }] },
      { kind: 'not_measured' as const },
    ].map((ndwi) => evaluateCard(facts(areas, { ndwi }), T, P).confidence.tier);
    expect(tiers).toEqual(['High', 'High', 'High', 'High']);
  });

  test('the diagnostic is labelled weak, mixed or water-like against the lowest open-water reference', () => {
    const line = (values: number[]) => evaluateCard(facts(yearly(YEARS, 0.5), { kind: 'candidate', ndwi: { kind: 'diagnostic', madeOn: '2026-09-30', values: values.map((v, i) => ({ date: `2025-0${7 + i}-01`, meanNdwi: v })) } }), T, P).confidence.reasons.at(-1)!.text;
    expect(line([0.062, 0.069])).toMatch(/not counted: weak\. .* below every reference lake observation classed as open water \(lowest 0\.341\)$/);
    expect(line([0.404, 0.175])).toMatch(/not counted: mixed\. /);
    expect(line([0.494, 0.594])).toMatch(/not counted: water-like\. /);
    expect(evaluateCard(facts(yearly(YEARS, 0.5), { kind: 'candidate', ndwi: { kind: 'not_measured' } }), T, P).confidence.reasons.at(-1)!.text).toBe('diagnostic only, not counted: not measured for this candidate');
  });
});

describe('review priority', () => {
  const growing = yearly(YEARS, 0.5, 0.03);

  test('growth alone never gives High', () => {
    const small = SMALL_GROWING;
    const e = evaluateCard(facts(small, { kind: 'candidate', knownLake: false, glacier: 'no_visible_ice' }), T, P);
    expect(e.inputs).toMatchObject({ growth: 'significant', large: false, visibleIce: false, aboveHistory: false });
    expect(e.priority.tier).toBe('Medium');
    expect(e.priority.summary).toBe('growth is significant; no other input is met');
  });

  test('significant growth with a large lake, or with visible ice: High', () => {
    expect(evaluateCard(facts(growing, { signal: { kind: 'flag', type: 'sustained_growth', slopeKm2PerYear: 0.03 } }), T, P).priority.tier).toBe('High');
    const small = SMALL_GROWING;
    const e = evaluateCard(facts(small, { kind: 'candidate', knownLake: false, glacier: 'visible_ice' }), T, P);
    expect(e.priority.tier).toBe('High');
    expect(e.priority.summary).toBe('growth is significant, and visible ice lies within 150 m');
  });

  test('a candidate the scan labelled EMERGING counts as significant growth', () => {
    const e = evaluateCard(facts(yearly([2025], 0.2), { kind: 'candidate', knownLake: false, glacier: 'visible_ice', signal: { kind: 'emerging' } }), T, P);
    expect(e.inputs.growth).toBe('significant');
    expect(e.priority.tier).toBe('High');
  });

  test('a large lake whose growth cannot be assessed is Medium, with the agreed reason', () => {
    const lowerBounds = yearly(YEARS, 0.5).map((a, i) => ({ ...a, exact: i % 4 === 0 }));
    const e = evaluateCard(facts(lowerBounds), T, P);
    expect(e.inputs).toMatchObject({ growth: 'cannot_assess', large: true });
    expect(e.priority.tier).toBe('Medium');
    expect(e.priority.summary).toBe("large lake; growth can't be assessed from the available clear images");
    expect(texts(e.priority)['growth']).toBe('not_assessed: cannot be assessed: no growth rate under the 2021–2025 rule');
  });

  test('a small water body whose growth cannot be assessed stays Low, and says why', () => {
    const e = evaluateCard(facts(yearly(YEARS, 0.02, 0, 4, { nearResolutionLimit: true }), { kind: 'candidate', knownLake: false, glacier: 'visible_ice' }), T, P);
    expect(e.priority.tier).toBe('Low');
    expect(e.priority.summary).toBe("growth can't be assessed from the available clear images, and the water body is not large");
  });

  test('no signal on a well-measured lake: Low', () => {
    const e = evaluateCard(facts(yearly(YEARS, 0.5)), T, P);
    expect(e.priority.tier).toBe('Low');
    expect(e.priority.summary).toBe('no change signal in the available clear images');
  });

  test('a latest area above its own same-season range is Medium without significant growth', () => {
    const areas = [...yearly([2021, 2022, 2023, 2024], 0.5), ...yearly([2025], 0.5), { date: '2026-07-10', areaM2: 0.7e6, sigmaM2: 0.01e6, exact: true, nearResolutionLimit: false, degraded: false }];
    const e = evaluateCard(facts(areas), T, P);
    expect(e.inputs).toMatchObject({ growth: 'not_significant', aboveHistory: true });
    expect(e.priority.tier).toBe('Medium');
    expect(texts(e.priority)['history']).toMatch(/^yes: above its same-season range: 0\.700 km² on 10 Jul 2026 /);
  });

  test('glacier contact: a negative result never reads as no contact, and registry lakes are not assessed', () => {
    const g = (glacier: CardFacts['glacier'], kind: CardFacts['kind'] = 'candidate') => texts(evaluateCard(facts(yearly(YEARS, 0.5), { kind, glacier }), T, P).priority)['glacier'];
    expect(g('no_visible_ice')).toBe('no: no visible ice nearby (debris-covered ice is not detected)');
    expect(g('visible_ice')).toBe('yes: visible ice within 150 m');
    expect(g('not_assessed', 'lake')).toBe('not_assessed: not assessed for registry lakes');
    expect(g('not_assessed')).toBe('not_assessed: not assessed: this candidate has no discovery-scan record');
  });
});

describe('size', () => {
  test('is the median exact area of the most recent year with exact areas', () => {
    const areas = [...yearly([2024], 0.3), { date: '2025-07-01', areaM2: 0.2e6, sigmaM2: 1, exact: true, nearResolutionLimit: false, degraded: false }, { date: '2025-08-01', areaM2: 0.9e6, sigmaM2: 1, exact: false, nearResolutionLimit: false, degraded: false }];
    expect(sizeOf(areas)).toEqual({ km2: 0.2, year: '2025', n: 1 });
    expect(sizeOf([])).toBeNull();
  });
});

describe('wording', () => {
  test('no reason or summary uses a word the project rules exclude, and no tier is a percentage', () => {
    const cases = [fixture('imja-tsho-card-facts.json').facts, fixture('b206-card-facts.json').facts, facts(yearly(YEARS, 0.5)), facts(yearly([2025], 0.02, 0, 1, { nearResolutionLimit: true }), { kind: 'candidate', knownLake: false, glacier: 'no_visible_ice', ndwi: { kind: 'not_measured' } })];
    for (const f of cases) {
      const e = evaluateCard(f, T, P);
      for (const tier of [e.confidence, e.priority]) {
        expect(['High', 'Medium', 'Low']).toContain(tier.tier);
        for (const s of [tier.summary, ...tier.reasons.map((r) => `${r.label} ${r.text}`)]) expect(s).not.toMatch(/risk|danger|warning|predict|forecast|imminent|will burst|will flood|no glacier contact/i);
      }
    }
  });
});
