/**
 * Review-card tiers (pure): measurement confidence and review priority, each High / Medium / Low
 * with its reasons. Thresholds: config/review-tiers.json (provisional) plus the growth rules'
 * own values. The two tiers are never blended, neither is a likelihood, and review priority says
 * nothing about whether or when a lake might drain: growth alone never gives High (CLAUDE.md,
 * Kahn et al. 2026).
 *
 * Measurement confidence: four checks decide; the NDWI line is shown and never counted.
 *   M1 Observations  exact May–November areas in enough different years, enough in each
 *   M2 Trend         the growth rules can compute a rate, and it is resolved: its 95 % interval
 *                    excludes zero, or is no wider than the smallest rate the rules would flag
 *   M3 Lower bounds  fewer than half of the areas are lower bounds
 *   M4 Separability  water and land were separated on at least half of the clear dates tried
 *   High: all four. Low: M1 not met, or fewer than two of M2–M4. Medium: the rest.
 *
 * Review priority: four inputs; "not assessed" never counts as a no.
 *   Growth       significant (an open flag, or the rules' test met) / not significant / cannot be assessed
 *   Size         large from largeMinAreaKm2 (median exact area of the latest year with exact areas)
 *   Glacier      visible ice within 150 m (scan candidates only; debris-covered ice is not detected)
 *   Own history  the latest exact usable area above the same-season range of earlier years
 *   High: growth significant and (large, or visible ice, or above its own history).
 *   Medium: growth significant alone; or above its own history; or large with growth that cannot
 *           be assessed; or large with visible ice.
 *   Low: the rest.
 */
import type { ReasonMark, Tier, TierReason, TierResult } from '@sachet/shared';
import type { GrowthParams } from './config.js';
import { sameSeasonJump, sustainedGrowth, type Obs, type SustainedResult } from './growth.js';

export interface TierParams {
  version: string;
  minYearsWithExact: number;
  minExactPerYear: number;
  maxLowerBoundShare: number;
  minSeparableShare: number;
  largeMinAreaKm2: number;
  ndwiOpenWaterMin: number;
}

/** One May–November open-water area (partial ice cover and invalid records are not areas). */
export interface CardArea {
  /** UTC date, YYYY-MM-DD. */
  date: string;
  areaM2: number;
  sigmaM2: number;
  exact: boolean;
  nearResolutionLimit: boolean;
  /** Registry lakes only (SWIR check); false for scan candidates. */
  degraded: boolean;
}

export type NdwiLine =
  /** Registry lakes: the method's own NDWI cross-check on every area. */
  | { kind: 'cross_check'; agree: number; of: number }
  /** Scan candidates: mean NDWI inside the outline on the dates a diagnostic measured. */
  | { kind: 'diagnostic'; madeOn: string; values: { date: string; meanNdwi: number }[] }
  | { kind: 'not_measured' };

export type GrowthSignal =
  /** A registry lake's open flag. */
  | { kind: 'flag'; type: string; slopeKm2PerYear: number | null }
  /** The scan labelled the candidate EMERGING. */
  | { kind: 'emerging' }
  | null;

export interface CardFacts {
  kind: 'lake' | 'candidate';
  /** A registry lake, or a candidate at a lake GLO maps (wording only). */
  knownLake: boolean;
  /** Oldest first. */
  areas: CardArea[];
  /** Clear May–November dates on which the water/land split was tried, and on how many it succeeded. */
  split: { tried: number; separated: number; medianScore: number | null; floor: number };
  ndwi: NdwiLine;
  signal: GrowthSignal;
  glacier: 'visible_ice' | 'no_visible_ice' | 'not_assessed';
  /** The last finished May–November window year (growth rules 1.4.0). */
  asOfYear: number;
}

export type TrendState = 'clear_of_zero' | 'narrow' | 'wide' | 'no_rate';
export type GrowthState = 'significant' | 'not_significant' | 'cannot_assess';

export interface CardEvaluation {
  confidence: TierResult;
  priority: TierResult;
  trend: SustainedResult;
  /** The growth rules' window, e.g. "2021–2025". */
  window: string;
  checks: { observations: boolean; trend: boolean; lowerBounds: boolean; separability: boolean };
  inputs: { growth: GrowthState; large: boolean; visibleIce: boolean; aboveHistory: boolean };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "18 Sep 2026" from "2026-09-18". */
export const dmy = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(3)}`;
/** km² in words: two decimals from 1 km², three below. */
export const km2Text = (m2: number) => (m2 >= 1e6 ? (m2 / 1e6).toFixed(2) : (m2 / 1e6).toFixed(3));
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const usable = (a: CardArea) => !a.nearResolutionLimit && !a.degraded;
const toObs = (a: CardArea): Obs => ({ id: a.date, date: new Date(`${a.date}T00:00:00Z`), areaM2: a.areaM2, sigmaM2: a.sigmaM2, bound: a.exact ? 'exact' : 'lower_bound' });
const reason = (key: string, label: string, mark: ReasonMark, text: string): TierReason => ({ key, label, mark, text });

/** Is the rate resolved: clear of zero, or narrow enough to have shown a rate the rules would flag? */
export function trendState(t: SustainedResult, p: GrowthParams): TrendState {
  if (t.slopeKm2PerYear == null || !t.ci95) return 'no_rate';
  if (t.ci95[0] > 0 || t.ci95[1] < 0) return 'clear_of_zero';
  const level = median(t.years.filter((y) => y.qualifies).map((y) => y.medianKm2));
  const smallestFlaggedRate = Math.max(p.sustainedMinAbsRateKm2, p.sustainedMinRelRatePerYear * level);
  return (t.ci95[1] - t.ci95[0]) / 2 <= smallestFlaggedRate ? 'narrow' : 'wide';
}

/** Median exact area of the most recent year with exact areas (robust against one odd scene). */
export function sizeOf(areas: CardArea[]): { km2: number; year: string; n: number } | null {
  const exact = areas.filter((a) => a.exact);
  const year = exact.map((a) => a.date.slice(0, 4)).sort().at(-1);
  if (!year) return null;
  const inYear = exact.filter((a) => a.date.startsWith(year));
  return { km2: median(inYear.map((a) => a.areaM2)) / 1e6, year, n: inYear.length };
}

export function evaluateCard(f: CardFacts, t: TierParams, p: GrowthParams): CardEvaluation {
  const window = `${f.asOfYear - p.sustainedYears + 1}–${f.asOfYear}`;
  const usableObs = f.areas.filter(usable).map(toObs);
  const trend = sustainedGrowth(usableObs, 'may_november', f.asOfYear, p);
  const state = trendState(trend, p);
  const noun = f.knownLake ? 'lake' : 'water body';

  // ---- measurement confidence ----
  const exact = f.areas.filter((a) => a.exact);
  const perYear = new Map<string, number>();
  for (const a of exact) perYear.set(a.date.slice(0, 4), (perYear.get(a.date.slice(0, 4)) ?? 0) + 1);
  const years = [...perYear.keys()].sort();
  const goodYears = [...perYear.values()].filter((n) => n >= t.minExactPerYear).length;
  const m1 = goodYears >= t.minYearsWithExact;
  const span = years.length > 1 ? `${years[0]}–${years.at(-1)}` : (years[0] ?? '');
  const inYears = years.length === 1
    ? (goodYears ? `that year has at least ${t.minExactPerYear}` : `fewer than ${t.minExactPerYear} in that year`)
    : `${goodYears} of those years ${plural(goodYears, 'has', 'have')} at least ${t.minExactPerYear}`;
  const m1Text = exact.length === 0
    ? 'no exact May–November area'
    : `${exact.length} exact May–November ${plural(exact.length, 'area', 'areas')} in ${years.length} ${plural(years.length, 'year', 'years')} (${span}); ${inYears}`
      + (m1 ? '' : `, and ${t.minYearsWithExact} such years are needed`);

  const q = trend.years.filter((y) => y.qualifies);
  const m2 = state === 'clear_of_zero' || state === 'narrow';
  let m2Text: string;
  if (state === 'no_rate') {
    const nUsable = usableObs.length;
    let why: string;
    if (f.areas.length === 0) why = 'no May–November area';
    else if (nUsable === 0) {
      why = f.areas.every((a) => a.nearResolutionLimit)
        ? (f.areas.length === 1 ? 'its one area is near the resolution limit' : `all ${f.areas.length} areas are near the resolution limit`)
        : 'no area is usable for a rate (each is near the resolution limit or degraded)';
    } else {
      const lower = trend.years.filter((y) => y.excludedBecause === 'mostly_lower_bounds').length;
      const few = trend.years.filter((y) => y.excludedBecause === 'too_few_scenes').length;
      const none = p.sustainedYears - trend.years.length;
      const parts = [lower ? `${lower} with mostly lower bounds` : '', few ? `${few} with fewer than ${p.minScenesPerSeasonYear} usable areas` : '', none ? `${none} with none` : ''].filter(Boolean);
      why = `${q.length} qualifying ${plural(q.length, 'year', 'years')}, at least ${p.sustainedMinYearsWithData} needed${parts.length ? ` (${parts.join(', ')})` : ''}`;
    }
    m2Text = `no growth rate under the ${window} rule: ${why}`;
  } else {
    const rate = `${signed(trend.slopeKm2PerYear!)} km² per year, 95 % interval ${signed(trend.ci95![0])} to ${signed(trend.ci95![1])} (${window}, ${q.length} qualifying years)`;
    m2Text = `${rate}: ${state === 'clear_of_zero' ? 'clear of zero' : state === 'narrow' ? 'no change, and narrow enough to show a rate the rules would flag' : 'too wide to tell growth from no growth'}`;
  }

  const lowerBounds = f.areas.length - exact.length;
  const m3 = f.areas.length > 0 && lowerBounds / f.areas.length < t.maxLowerBoundShare;
  const m3Text = f.areas.length ? `${lowerBounds} of ${f.areas.length} ${plural(f.areas.length, 'area is a lower bound', 'areas are lower bounds')}: ${m3 ? 'fewer than half' : 'half or more'}` : 'no area';

  const m4 = f.split.tried > 0 && f.split.separated / f.split.tried >= t.minSeparableShare;
  const m4Text = f.split.tried
    ? `water and land separated on ${f.split.separated} of ${f.split.tried} clear ${plural(f.split.tried, 'date', 'dates')}` + (f.split.medianScore != null ? `; median score ${f.split.medianScore.toFixed(2)} (floor ${f.split.floor.toFixed(2)})` : '')
    : 'no clear date on which the split was tried';

  let ndwi: TierReason;
  if (f.ndwi.kind === 'cross_check') {
    ndwi = reason('ndwi', 'NDWI cross-check', 'shown', f.ndwi.of ? `diagnostic only, not counted: agrees with the measured outline on ${f.ndwi.agree} of ${f.ndwi.of} ${plural(f.ndwi.of, 'area', 'areas')}` : 'diagnostic only, not counted: no area to check');
  } else if (f.ndwi.kind === 'diagnostic' && f.ndwi.values.length) {
    const v = f.ndwi.values, min = t.ndwiOpenWaterMin.toFixed(3);
    const below = v.filter((x) => x.meanNdwi < t.ndwiOpenWaterMin).length;
    const word = below === v.length ? 'weak' : below === 0 ? 'water-like' : 'mixed';
    const against = below === v.length ? `below every reference lake observation classed as open water (lowest ${min})` : below === 0 ? `at or above the lowest reference lake observation classed as open water (${min})` : `on both sides of the lowest reference lake observation classed as open water (${min})`;
    const list = v.map((x) => `${x.meanNdwi.toFixed(3)} (${dmy(x.date)})`);
    ndwi = reason('ndwi', 'NDWI open-water check', 'shown', `diagnostic of ${dmy(f.ndwi.madeOn)}, not counted: ${word}. Mean NDWI ${list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0]}, ${against}`);
  } else {
    ndwi = reason('ndwi', 'NDWI open-water check', 'shown', 'diagnostic only, not counted: not measured for this candidate');
  }

  const others = [m2, m3, m4].filter(Boolean).length;
  const confTier: Tier = m1 && others === 3 ? 'High' : !m1 || others < 2 ? 'Low' : 'Medium';
  const unmet = [m2 ? '' : 'trend', m3 ? '' : 'lower-bound', m4 ? '' : 'separability'].filter(Boolean);
  const confSummary = confTier === 'High'
    ? 'all four checks are met'
    : !m1
      ? 'too few exact observations: the first check is not met'
      : confTier === 'Low'
        ? 'fewer than two of the trend, lower-bound and separability checks are met'
        : `the ${unmet.join(' and ')} ${plural(unmet.length, 'check is', 'checks are')} not met`;
  const confidence: TierResult = {
    tier: confTier, summary: confSummary,
    reasons: [
      reason('observations', 'Observations', m1 ? 'met' : 'not_met', m1Text),
      reason('trend', 'Trend', m2 ? 'met' : 'not_met', m2Text),
      reason('lower_bounds', 'Lower bounds', m3 ? 'met' : 'not_met', m3Text),
      reason('separability', 'Separability', m4 ? 'met' : 'not_met', m4Text),
      ndwi,
    ],
  };

  // ---- review priority ----
  const growth: GrowthState = f.signal || trend.flagged ? 'significant' : state === 'no_rate' ? 'cannot_assess' : 'not_significant';
  let growthText: string;
  if (f.signal?.kind === 'flag') {
    const what = f.signal.type === 'sustained_growth' ? `sustained growth${f.signal.slopeKm2PerYear != null ? ` ${signed(f.signal.slopeKm2PerYear)} km² per year` : ''}` : f.signal.type === 'sudden_jump' ? 'sudden increase in area' : f.signal.type === 'sudden_loss' ? 'sudden area loss' : f.signal.type.replace(/_/g, ' ');
    growthText = `significant: open flag, ${what}`;
  } else if (f.signal?.kind === 'emerging') {
    growthText = 'significant: the scan labelled it EMERGING (the last area of its latest run is above the first by more than their combined uncertainty)';
  } else if (trend.flagged) {
    growthText = `significant: the growth rules' test is met on the stored series, ${signed(trend.slopeKm2PerYear!)} km² per year (${f.kind === 'candidate' ? 'display only; no flag is raised for a candidate' : 'no flag has been stored yet'})`;
  } else if (growth === 'cannot_assess') {
    growthText = `cannot be assessed: no growth rate under the ${window} rule`;
  } else {
    growthText = `not significant: ${signed(trend.slopeKm2PerYear!)} km² per year, 95 % interval ${signed(trend.ci95![0])} to ${signed(trend.ci95![1])}; the growth rules' test is not met`;
  }

  const size = sizeOf(f.areas);
  const large = !!size && size.km2 >= t.largeMinAreaKm2;
  const sizeBasis = size ? (size.n === 1 ? `the one exact area in ${size.year}` : `median of the ${size.n} exact areas in ${size.year}`) : '';
  const sizeText = !size ? 'no exact area to size it by' : large ? `large: ${km2Text(size.km2 * 1e6)} km² (${sizeBasis})` : `${km2Text(size.km2 * 1e6)} km² (${sizeBasis}): below ${t.largeMinAreaKm2} km²`;

  const visibleIce = f.glacier === 'visible_ice';
  const glacierText = f.glacier === 'visible_ice' ? 'visible ice within 150 m' : f.glacier === 'no_visible_ice' ? 'no visible ice nearby (debris-covered ice is not detected)' : f.kind === 'lake' ? 'not assessed for registry lakes' : 'not assessed: this candidate has no discovery-scan record';

  const latest = usableObs.filter((o) => o.bound === 'exact').at(-1);
  const hist = latest ? sameSeasonJump(latest, usableObs, p) : null;
  const aboveHistory = hist?.state === 'beyond';
  const day = latest ? dmy(latest.id) : '';
  const histText = !latest
    ? 'no usable exact area to compare'
    : hist!.state === 'insufficient'
      ? `not enough same-season history (${hist!.baseline} earlier exact ${plural(hist!.baseline, 'area', 'areas')} within ${p.seasonWindowDays} days of the same date; ${p.minSeasonalBaseline} needed)`
      : hist!.state === 'beyond'
        ? `above its same-season range: ${km2Text(latest.areaM2)} km² on ${day} exceeds the largest earlier same-season area by more than the growth rules' margin and both uncertainties (${hist!.baseline} earlier areas)`
        : `within its same-season range (${day} against ${hist!.baseline} earlier ${plural(hist!.baseline, 'area', 'areas')})`;

  const also = [large ? `the ${noun} is large` : '', visibleIce ? 'visible ice lies within 150 m' : '', aboveHistory ? 'the latest area is above its same-season range' : ''].filter(Boolean);
  let prioTier: Tier, prioSummary: string;
  if (growth === 'significant' && also.length) { prioTier = 'High'; prioSummary = `growth is significant, and ${also.join(' and ')}`; }
  else if (growth === 'significant') { prioTier = 'Medium'; prioSummary = 'growth is significant; no other input is met'; }
  else if (aboveHistory) { prioTier = 'Medium'; prioSummary = 'the latest area is above its own same-season range'; }
  else if (growth === 'cannot_assess' && large) { prioTier = 'Medium'; prioSummary = `large ${noun}; growth can't be assessed from the available clear images`; }
  else if (large && visibleIce) { prioTier = 'Medium'; prioSummary = `large ${noun} with visible ice within 150 m; no growth signal`; }
  else { prioTier = 'Low'; prioSummary = growth === 'cannot_assess' ? `growth can't be assessed from the available clear images, and the ${noun} is not large` : 'no change signal in the available clear images'; }

  const priority: TierResult = {
    tier: prioTier, summary: prioSummary,
    reasons: [
      reason('growth', 'Growth', growth === 'significant' ? 'yes' : growth === 'cannot_assess' ? 'not_assessed' : 'no', growthText),
      reason('size', 'Size', !size ? 'not_assessed' : large ? 'yes' : 'no', sizeText),
      reason('glacier', 'Glacier contact', f.glacier === 'visible_ice' ? 'yes' : f.glacier === 'no_visible_ice' ? 'no' : 'not_assessed', glacierText),
      reason('history', 'Own history, same season', !latest || hist!.state === 'insufficient' ? 'not_assessed' : aboveHistory ? 'yes' : 'no', histText),
    ],
  };

  return { confidence, priority, trend, window, checks: { observations: m1, trend: m2, lowerBounds: m3, separability: m4 }, inputs: { growth, large, visibleIce, aboveHistory } };
}
