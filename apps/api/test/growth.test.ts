/** Growth change signals (pure). Synthetic series: numbers only, no real places. */
import { GROWTH_PARAMS } from '../src/analysis/config.js';
import { detectEvents, doyDistance, gapSummary, seasonalBaseline, sustainedGrowth, theilSen, type Obs } from '../src/analysis/growth.js';

const p = { ...GROWTH_PARAMS };
let n = 0;
const o = (iso: string, km2: number, bound: Obs['bound'] = 'exact', sigmaKm2 = 0.01): Obs => ({ id: String(++n), date: new Date(iso + 'T05:00:00Z'), areaM2: km2 * 1e6, sigmaM2: sigmaKm2 * 1e6, bound });

/** Five years of stable autumn and summer observations; summer is seasonally larger every year. */
function history(): Obs[] {
  const h: Obs[] = [];
  for (let y = 2018; y <= 2022; y++) {
    h.push(o(`${y}-10-05`, 1.0), o(`${y}-10-15`, 1.01), o(`${y}-10-25`, 0.99));
    h.push(o(`${y}-08-05`, 1.3), o(`${y}-08-20`, 1.32));
  }
  return h;
}

describe('same-season comparison', () => {
  test('day-of-year distance wraps around the new year', () => {
    expect(doyDistance(new Date('2020-12-30'), new Date('2021-01-05'))).toBe(6); // across a leap-year end
    expect(doyDistance(new Date('2021-12-30'), new Date('2022-01-05'))).toBe(6);
    expect(doyDistance(new Date('2023-10-15'), new Date('2019-10-20'))).toBe(5);
  });
  test('baseline = earlier years, same season, exact only', () => {
    const all = [...history(), o('2023-10-10', 1.0, 'lower_bound')];
    const b = seasonalBaseline(o('2023-10-12', 1.0), all, p);
    expect(b.length).toBe(15);
    expect(b.every((x) => x.bound === 'exact' && x.date.getUTCFullYear() < 2023 && x.date.getUTCMonth() === 9)).toBe(true);
  });
  test('a seasonally larger summer is never a jump', () => {
    const all = [...history(), o('2023-08-05', 1.31), o('2023-08-20', 1.33)];
    expect(detectEvents(all, p, 'jump')).toEqual([]);
  });
});

describe('sudden jump', () => {
  test('two consecutive observations 20% above the same-season maximum are flagged, with the reason stored', () => {
    const all = [...history(), o('2023-10-05', 1.0), o('2023-10-15', 1.22), o('2023-10-25', 1.23, 'lower_bound')];
    const ev = detectEvents(all, p, 'jump');
    expect(ev).toHaveLength(1);
    expect(ev[0]!.type).toBe('sudden_jump');
    expect(ev[0]!.start.date.toISOString().slice(0, 10)).toBe('2023-10-15');
    expect(ev[0]!.confirmations.map((c) => c.bound)).toEqual(['lower_bound']); // lower bounds can confirm growth
    expect(ev[0]!.reason).toMatch(/more than 10% above the same-season maximum/);
  });
  test('a single spike is not flagged (needs confirmation)', () => {
    const all = [...history(), o('2023-10-05', 1.0), o('2023-10-15', 1.22), o('2023-10-25', 1.0)];
    expect(detectEvents(all, p, 'jump')).toEqual([]);
  });
  test('within the uncertainty it is not flagged', () => {
    const all = [...history(), o('2023-10-05', 1.0), o('2023-10-15', 1.14, 'exact', 0.05), o('2023-10-25', 1.14, 'exact', 0.05)];
    expect(detectEvents(all, p, 'jump')).toEqual([]);
  });
  test('with too little same-season history nothing is flagged', () => {
    const short = [o('2021-10-05', 1.0), o('2021-10-15', 1.0), o('2022-10-05', 1.5), o('2022-10-15', 1.5)];
    expect(detectEvents(short, p, 'jump')).toEqual([]);
  });
});

describe('sudden loss', () => {
  test('two consecutive exact observations 25% below the same-season minimum are flagged', () => {
    const all = [...history(), o('2023-10-05', 1.0), o('2023-10-15', 0.75), o('2023-10-25', 0.74)];
    const ev = detectEvents(all, p, 'loss');
    expect(ev).toHaveLength(1);
    expect(ev[0]!.type).toBe('sudden_loss');
  });
  test('lower bounds never show loss (masking may hide water)', () => {
    const all = [...history(), o('2023-10-05', 1.0), o('2023-10-15', 0.6, 'lower_bound'), o('2023-10-25', 0.6, 'lower_bound')];
    expect(detectEvents(all, p, 'loss')).toEqual([]);
  });
});

describe('sustained growth', () => {
  const growing = (rate: number) => {
    const s: Obs[] = [];
    for (let y = 2018; y <= 2023; y++) for (const d of ['10-05', '10-15', '10-25', '11-05']) s.push(o(`${y}-${d}`, 1.0 * (1 + rate) ** (y - 2018) + (d === '10-15' ? 0.003 : 0)));
    return s;
  };
  test('3%/yr growth in May–November is flagged with an interval above zero', () => {
    const r = sustainedGrowth(growing(0.03), 'may_november', 2023, p);
    expect(r.flagged).toBe(true);
    expect(r.ci95![0]).toBeGreaterThan(0);
    expect(r.relativeRatePerYear!).toBeCloseTo(0.03, 1);
  });
  test('flat series is not flagged', () => {
    expect(sustainedGrowth(growing(0), 'may_november', 2023, p).flagged).toBe(false);
  });
  test('1%/yr is below the 2%/yr rate and is not flagged', () => {
    expect(sustainedGrowth(growing(0.01), 'may_november', 2023, p).flagged).toBe(false);
  });
  test('too few years with data is insufficient history, not a flag', () => {
    expect(sustainedGrowth(growing(0.05).filter((x) => x.date.getUTCFullYear() >= 2021), 'may_november', 2023, p).status).toBe('insufficient_history');
  });
  test('the bootstrap interval is deterministic (same inputs, same interval)', () => {
    const a = sustainedGrowth(growing(0.03), 'may_november', 2023, p);
    const b = sustainedGrowth(growing(0.03), 'may_november', 2023, p);
    expect(a.ci95).toEqual(b.ci95);
  });
  test('Theil–Sen slope', () => {
    // one outlier among 5 points does not move the median of the 10 pairwise slopes
    expect(theilSen([1, 2, 3, 4, 5], [1, 2, 3, 4, 100])).toBe(1);
  });
});

describe('gaps are data', () => {
  test('longest period without a clear observation and days since the last one', () => {
    const g = gapSummary([new Date('2023-01-01'), new Date('2023-01-11'), new Date('2023-03-12')], new Date('2023-03-22'));
    expect(g).toEqual({ clearObservations: 3, longestGap: { days: 60, from: '2023-01-11', to: '2023-03-12' }, lastClear: '2023-03-12', daysSinceLastClear: 10 });
  });
});

describe('broken catalog footprints are dropped from time-series listings', () => {
  test('world-covering or non-finite footprints are implausible; a normal granule is fine', async () => {
    const { plausibleFootprint } = await import('../src/ee/s2/measureS2.js');
    expect(plausibleFootprint({ footprintKm2: 12_100 })).toBe(true);
    expect(plausibleFootprint({ footprintKm2: Infinity })).toBe(false); // 20260921T081631_20260921T082016_T39WXT
    expect(plausibleFootprint({ footprintKm2: null })).toBe(false);
    expect(plausibleFootprint({ footprintKm2: 510_000_000 })).toBe(false);
  });
});

describe('rule set 1.1.0: harder to fool with thin data', () => {
  test('a window-year needs at least 3 usable scenes to count', () => {
    // Strong growth, but two of the five years have only 2 scenes → 3 qualifying years < 4 → no flag.
    const s: Obs[] = [];
    for (let y = 2019; y <= 2023; y++) {
      const k = y === 2020 || y === 2022 ? 2 : 4;
      for (let i = 0; i < k; i++) s.push(o(`${y}-07-${String(5 + i * 5).padStart(2, '0')}`, 1.0 + 0.08 * (y - 2019)));
    }
    const r = sustainedGrowth(s, 'may_november', 2023, p);
    expect(p.minScenesPerSeasonYear).toBe(3);
    expect(r.years.filter((t) => !t.qualifies).map((t) => t.year)).toEqual([2020, 2022]);
    expect(r.qualifyingYears).toBe(3);
    expect(r.status).toBe('insufficient_history');
  });

  test('resampling whole years: tight scenes inside noisy years cannot make a narrow interval', () => {
    // Within each year the scenes agree closely; the yearly medians swing up and down.
    const meds = [1.0, 1.1, 0.95, 1.12, 1.0];
    const s: Obs[] = [];
    meds.forEach((m, i) => { for (const d of ['10-05', '10-15', '10-25', '11-05']) s.push(o(`${2019 + i}-${d}`, m + 0.001)); });
    const r = sustainedGrowth(s, 'may_november', 2023, p);
    expect(r.ci95![0]).toBeLessThanOrEqual(0);
    expect(r.flagged).toBe(false);
  });

  test('steady growth over qualifying years is still flagged', () => {
    const s: Obs[] = [];
    for (let y = 2019; y <= 2023; y++) for (const d of ['10-05', '10-15', '10-25']) s.push(o(`${y}-${d}`, 1.0 * 1.04 ** (y - 2019)));
    expect(sustainedGrowth(s, 'may_november', 2023, p).flagged).toBe(true);
  });
});

describe('invalid records', () => {
  test('are never growth-eligible', async () => {
    const { isGrowthEligible } = await import('@sachet/shared');
    const ok = { status: 'ok' as const, reason: null, areaM2: 1e6, quality: null, uncertainty: null };
    expect(isGrowthEligible(ok)).toBe(true);
    expect(isGrowthEligible({ ...ok, invalid: { reason: 'catalog footprint error — not an observation of this lake', markedAt: '2026-09-24', markedBy: 'maintainer' } })).toBe(false);
  });
});

describe('rule set 1.2.0: years made mostly of lower bounds do not enter the slope', () => {
  test('a year with fewer than half exact scenes is shown but excluded', () => {
    const s: Obs[] = [];
    for (let y = 2019; y <= 2023; y++) for (const d of ['10-05', '10-15', '10-25', '11-05'])
      s.push(o(`${y}-${d}`, 1.0 * 1.04 ** (y - 2019), y === 2023 && d !== '10-05' ? 'lower_bound' : 'exact'));
    const r = sustainedGrowth(s, 'may_november', 2023, p);
    const y2023 = r.years.find((t) => t.year === 2023)!;
    expect(y2023).toMatchObject({ n: 4, nExact: 1, qualifies: false, excludedBecause: 'mostly_lower_bounds' });
    expect(r.qualifyingYears).toBe(4);
    expect(r.flagged).toBe(true); // 2019–2022 still show steady 4%/yr growth
  });
  test('exactly half exact qualifies', () => {
    const s: Obs[] = [];
    for (let y = 2019; y <= 2023; y++) for (const [d, b] of [['10-05', 'exact'], ['10-15', 'lower_bound'], ['10-25', 'exact'], ['11-05', 'lower_bound']] as const) s.push(o(`${y}-${d}`, 1.0, b));
    expect(sustainedGrowth(s, 'may_november', 2023, p).years.every((t) => t.qualifies)).toBe(true);
  });
});

describe('rule set 1.3.0: one May–November median per year for sustained growth', () => {
  test('config: ruleSet 1.3.0 and a single May–November window', () => {
    expect(p.sustainedWindows).toEqual({ may_november: [5, 6, 7, 8, 9, 10, 11] });
  });

  test('two monsoon + two autumn scenes a year: too few per season, but one May–November median qualifies', () => {
    const s: Obs[] = [];
    for (let y = 2019; y <= 2023; y++) for (const d of ['07-10', '08-20', '10-15', '11-01']) s.push(o(`${y}-${d}`, 1.0 * 1.04 ** (y - 2019)));
    // The old per-season split (1.2.0 style) cannot see it ...
    const seasonal = { ...p, sustainedWindows: { monsoon: [6, 7, 8, 9], post_monsoon: [10, 11] } };
    expect(sustainedGrowth(s, 'monsoon', 2023, seasonal).status).toBe('insufficient_history');
    expect(sustainedGrowth(s, 'post_monsoon', 2023, seasonal).status).toBe('insufficient_history');
    // ... the May–November window can.
    const r = sustainedGrowth(s, 'may_november', 2023, p);
    expect(r.years.every((t) => t.n === 4 && t.qualifies)).toBe(true);
    expect(r.flagged).toBe(true);
    expect(r.window).toBe('may_november');
  });

  test('scenes outside May–November never enter the yearly median', () => {
    const s: Obs[] = [];
    for (let y = 2019; y <= 2023; y++) {
      for (const d of ['06-10', '09-10', '10-20']) s.push(o(`${y}-${d}`, 1.0));
      for (const d of ['01-10', '02-10', '03-10', '12-10']) s.push(o(`${y}-${d}`, 5.0 * (y - 2018))); // huge winter values
    }
    const r = sustainedGrowth(s, 'may_november', 2023, p);
    expect(r.years.every((t) => t.n === 3 && t.medianKm2 === 1.0)).toBe(true);
    expect(r.flagged).toBe(false);
  });

  test('a window spanning the new year counts December toward the next year', () => {
    const q = { ...p, sustainedWindows: { dec_feb: [12, 1, 2] } };
    const r = sustainedGrowth([o('2022-12-10', 1), o('2023-01-10', 1), o('2023-02-10', 1)], 'dec_feb', 2023, q);
    expect(r.years).toEqual([expect.objectContaining({ year: 2023, n: 3 })]);
  });
});

describe('rule set 1.4.0: evaluate as of the last finished window', () => {
  test('May–November is finished from 1 December (UTC)', async () => {
    const { lastFinishedWindowYear } = await import('../src/analysis/growth.js');
    const MN = [5, 6, 7, 8, 9, 10, 11];
    expect(lastFinishedWindowYear(MN, new Date('2026-09-24T00:00:00Z'))).toBe(2025);
    expect(lastFinishedWindowYear(MN, new Date('2026-11-30T23:59:59Z'))).toBe(2025);
    expect(lastFinishedWindowYear(MN, new Date('2026-12-01T00:00:00Z'))).toBe(2026);
    expect(lastFinishedWindowYear(MN, new Date('2027-03-01T00:00:00Z'))).toBe(2026);
    // A Dec–Feb window belongs to the later year and ends with February.
    expect(lastFinishedWindowYear([12, 1, 2], new Date('2027-02-15T00:00:00Z'))).toBe(2026);
    expect(lastFinishedWindowYear([12, 1, 2], new Date('2027-03-01T00:00:00Z'))).toBe(2027);
  });

  test('a thin unfinished year cannot push qualifying years out of the window', () => {
    // Steady growth 2021–2025, but 2022 has only 2 scenes; 2026 has only 2 scenes so far.
    const s: Obs[] = [];
    for (let y = 2021; y <= 2025; y++) for (const d of y === 2022 ? ['06-10', '09-10'] : ['06-10', '09-10', '10-20']) s.push(o(`${y}-${d}`, 1.0 * 1.04 ** (y - 2021)));
    s.push(o('2026-06-01', 1.3), o('2026-07-01', 1.3));
    expect(sustainedGrowth(s, 'may_november', 2026, p).status).toBe('insufficient_history'); // 1.3.0 behaviour in September 2026
    expect(sustainedGrowth(s, 'may_november', 2025, p).flagged).toBe(true); // 1.4.0: as of the last finished window
  });
});
