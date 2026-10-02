/**
 * Growth change signals (pure). Every rule compares a lake only with ITS OWN history in the
 * same season, so normal seasonal change is not flagged. Lower bounds (partial areas) can
 * support growth but never loss. Output is "flagged for review" — never a ranking, a score
 * or a statement about outburst likelihood (CLAUDE.md).
 */
import type { AreaBound } from '@sachet/shared';
import type { GrowthParams } from './config.js';

export interface Obs {
  id: string;
  date: Date;
  areaM2: number;
  sigmaM2: number;
  bound: AreaBound;
}

const DAY = 86_400_000;
/**
 * Seasonal distance in days: from `a` to the nearest same month/day as `b` in the year before,
 * of, or after `a` (actual calendar days, so leap years are handled).
 */
export function doyDistance(a: Date, b: Date): number {
  const ta = Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate());
  let best = Infinity;
  for (const dy of [-1, 0, 1]) {
    const tb = Date.UTC(a.getUTCFullYear() + dy, b.getUTCMonth(), b.getUTCDate());
    best = Math.min(best, Math.abs(ta - tb) / DAY);
  }
  return Math.round(best);
}

/** Earlier-year, same-season EXACT observations (the only values that bound the true area). */
export function seasonalBaseline(o: Obs, all: Obs[], p: GrowthParams): Obs[] {
  const y = o.date.getUTCFullYear();
  return all.filter((b) => b.bound === 'exact' && b.date.getUTCFullYear() < y && doyDistance(b.date, o.date) <= p.seasonWindowDays);
}

export interface Event {
  type: 'sudden_jump' | 'sudden_loss';
  start: Obs;
  confirmations: Obs[];
  baseline: { n: number; minM2: number; maxM2: number; referenceM2: number; referenceSigmaM2: number; referenceId: string };
  reason: string;
}

const km2 = (m2: number) => (m2 / 1e6).toFixed(3);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

function judge(o: Obs, all: Obs[], p: GrowthParams, kind: 'jump' | 'loss') {
  const base = seasonalBaseline(o, all, p);
  if (base.length < p.minSeasonalBaseline) return { state: 'insufficient' as const, base };
  if (kind === 'jump') {
    const ref = base.reduce((a, b) => (b.areaM2 > a.areaM2 ? b : a));
    const beyond = o.areaM2 - o.sigmaM2 > ref.areaM2 * (1 + p.jumpMinRelative) + ref.sigmaM2; // lower bounds allowed
    return { state: beyond ? ('beyond' as const) : ('within' as const), base, ref };
  }
  const ref = base.reduce((a, b) => (b.areaM2 < a.areaM2 ? b : a));
  if (o.bound !== 'exact') return { state: 'no_evidence' as const, base, ref }; // a lower bound cannot show loss
  const beyond = o.areaM2 + o.sigmaM2 < ref.areaM2 * (1 - p.lossMinRelative) - ref.sigmaM2;
  return { state: beyond ? ('beyond' as const) : ('within' as const), base, ref };
}

/**
 * One observation against the lake's own same-season history: the sudden-jump comparison itself,
 * without the confirmation by later observations (used by the review cards, never to flag).
 */
export function sameSeasonJump(o: Obs, all: Obs[], p: GrowthParams): { state: 'insufficient' | 'within' | 'beyond'; baseline: number; reference: Obs | null } {
  const j = judge(o, all, p, 'jump');
  return { state: j.state === 'beyond' ? 'beyond' : j.state === 'insufficient' ? 'insufficient' : 'within', baseline: j.base.length, reference: j.ref ?? null };
}

/**
 * Sudden jump / loss: `confirmObservations` consecutive observations beyond the same-season
 * range (within confirmWithinDays of each other), where the observation before was within
 * range. For loss, lower bounds are skipped (neither evidence nor a break).
 */
export function detectEvents(series: Obs[], p: GrowthParams, kind: 'jump' | 'loss'): Event[] {
  const obs = [...series].sort((a, b) => a.date.getTime() - b.date.getTime());
  const usable = kind === 'loss' ? obs.filter((o) => o.bound === 'exact') : obs;
  const events: Event[] = [];
  let prevWithin = false;
  for (let i = 0; i < usable.length; i++) {
    const j = judge(usable[i]!, obs, p, kind);
    if (j.state !== 'beyond') {
      prevWithin = j.state === 'within';
      continue;
    }
    if (!prevWithin) continue; // must be sudden: the previous judged observation was within range
    const run = [usable[i]!];
    let k = i + 1;
    while (run.length < p.confirmObservations && k < usable.length) {
      const next = usable[k]!;
      if ((next.date.getTime() - run.at(-1)!.date.getTime()) / DAY > p.confirmWithinDays) break;
      if (judge(next, obs, p, kind).state !== 'beyond') break;
      run.push(next);
      k++;
    }
    if (run.length < p.confirmObservations) continue;
    const ref = j.ref!;
    const start = run[0]!;
    const areas = j.base.map((b) => b.areaM2);
    const word = kind === 'jump' ? 'above' : 'below';
    const limit = kind === 'jump' ? p.jumpMinRelative : p.lossMinRelative;
    events.push({
      type: kind === 'jump' ? 'sudden_jump' : 'sudden_loss',
      start,
      confirmations: run.slice(1),
      baseline: { n: j.base.length, minM2: Math.min(...areas), maxM2: Math.max(...areas), referenceM2: ref.areaM2, referenceSigmaM2: ref.sigmaM2, referenceId: ref.id },
      reason:
        `Area ${km2(start.areaM2)} ± ${km2(start.sigmaM2)} km² on ${isoDay(start.date)}${start.bound === 'lower_bound' ? ' (lower bound)' : ''} is more than ` +
        `${Math.round(limit * 100)}% ${word} the same-season ${kind === 'jump' ? 'maximum' : 'minimum'} of earlier years ` +
        `(${km2(ref.areaM2)} ± ${km2(ref.sigmaM2)} km², ${j.base.length} observations within ±${p.seasonWindowDays} days of the same date), ` +
        `confirmed by ${run.length - 1} later observation(s) (${run.slice(1).map((r) => isoDay(r.date)).join(', ')}).`,
    });
    prevWithin = false;
    i = k - 1;
  }
  return events;
}

/** Deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
/** Theil–Sen slope of (x, y). */
export function theilSen(xs: number[], ys: number[]): number {
  const slopes: number[] = [];
  for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) if (xs[j] !== xs[i]) slopes.push((ys[j]! - ys[i]!) / (xs[j]! - xs[i]!));
  return slopes.length ? median(slopes) : NaN;
}

export interface SustainedResult {
  /** Name of the month window (config sustainedWindows), e.g. may_november. */
  window: string;
  asOfYear: number;
  /**
   * Every season-year in the window. `qualifies` = at least minScenesPerSeasonYear scenes AND at
   * least minExactShare of them exact; `excludedBecause` says why a year does not qualify.
   */
  years: { year: number; n: number; nExact: number; medianKm2: number; qualifies: boolean; excludedBecause: 'too_few_scenes' | 'mostly_lower_bounds' | null }[];
  qualifyingYears: number;
  slopeKm2PerYear: number | null;
  ci95: [number, number] | null;
  relativeRatePerYear: number | null;
  flagged: boolean;
  status: 'flagged' | 'not_flagged' | 'insufficient_history';
  reason: string;
}

/**
 * Sustained growth for one month window (e.g. May–November) as of a year: one median per
 * window-year. A window-year qualifies with at least minScenesPerSeasonYear scenes, at least
 * minExactShare of them exact; the flag needs sustainedMinYearsWithData qualifying years.
 * Slope: Theil–Sen of the qualifying yearly medians. 95% interval: seeded block bootstrap
 * over WHOLE YEARS.
 */
export function sustainedGrowth(series: Obs[], window: string, asOfYear: number, p: GrowthParams): SustainedResult {
  const months = p.sustainedWindows[window] ?? [];
  const wrapsYear = months.includes(12) && months.includes(1);
  const byYear: Record<number, Obs[]> = {};
  for (const o of series) {
    if (!months.includes(o.date.getUTCMonth() + 1)) continue;
    // A window spanning the year boundary (e.g. Dec–Feb): December counts toward the following year.
    const y = wrapsYear && o.date.getUTCMonth() === 11 ? o.date.getUTCFullYear() + 1 : o.date.getUTCFullYear();
    if (y > asOfYear - p.sustainedYears && y <= asOfYear) (byYear[y] ??= []).push(o);
  }
  const years = Object.keys(byYear).map(Number).sort((a, b) => a - b).map((y) => {
    const obs = byYear[y]!;
    const nExact = obs.filter((o) => o.bound === 'exact').length;
    const excludedBecause =
      obs.length < p.minScenesPerSeasonYear ? ('too_few_scenes' as const) : nExact / obs.length < p.minExactShare ? ('mostly_lower_bounds' as const) : null;
    return { year: y, n: obs.length, nExact, medianKm2: median(obs.map((o) => o.areaM2)) / 1e6, qualifies: excludedBecause === null, excludedBecause };
  });
  const q = years.filter((t) => t.qualifies);
  const base = { window, asOfYear, years, qualifyingYears: q.length };
  const span = `${asOfYear - p.sustainedYears + 1}–${asOfYear}`;
  if (q.length < p.sustainedMinYearsWithData) {
    return { ...base, slopeKm2PerYear: null, ci95: null, relativeRatePerYear: null, flagged: false, status: 'insufficient_history',
      reason: `${window}: ${q.length} qualifying year(s) (≥ ${p.minScenesPerSeasonYear} scenes, ≥ ${Math.round(p.minExactShare * 100)}% exact) in ${span}; at least ${p.sustainedMinYearsWithData} needed.` };
  }
  const xs = q.map((t) => t.year);
  const ys = q.map((t) => t.medianKm2);
  const slope = theilSen(xs, ys);
  // Block bootstrap: resample whole years with replacement; skip draws with fewer than 2 distinct years.
  const rand = rng(p.bootstrapSeed);
  const boot: number[] = [];
  let guard = 0;
  while (boot.length < p.bootstrapResamples && guard++ < p.bootstrapResamples * 20) {
    const idx = Array.from({ length: q.length }, () => Math.floor(rand() * q.length));
    if (new Set(idx.map((i) => xs[i])).size < 2) continue;
    boot.push(theilSen(idx.map((i) => xs[i]!), idx.map((i) => ys[i]!)));
  }
  boot.sort((a, b) => a - b);
  const ci: [number, number] = [boot[Math.floor(0.025 * boot.length)]!, boot[Math.min(boot.length - 1, Math.ceil(0.975 * boot.length) - 1)]!];
  const level = median(ys);
  const rel = level > 0 ? slope / level : null;
  const flagged = slope >= p.sustainedMinAbsRateKm2 && rel !== null && rel >= p.sustainedMinRelRatePerYear && ci[0] > 0;
  return {
    ...base, slopeKm2PerYear: slope, ci95: ci, relativeRatePerYear: rel, flagged, status: flagged ? 'flagged' : 'not_flagged',
    reason:
      `${window} yearly median area changed by ${slope >= 0 ? '+' : ''}${slope.toFixed(4)} km²/yr ` +
      `(95% interval ${ci[0].toFixed(4)} to ${ci[1].toFixed(4)}, resampling whole years; ${rel === null ? 'n/a' : (rel * 100).toFixed(1) + '%'}/yr of ${level.toFixed(3)} km²) ` +
      `over ${q.length} qualifying years (${xs.join(', ')}; ≥ ${p.minScenesPerSeasonYear} scenes, ≥ ${Math.round(p.minExactShare * 100)}% exact) in ${span}. ` +
      `Flag needs ≥ ${p.sustainedMinYearsWithData} qualifying years, ≥ ${(p.sustainedMinRelRatePerYear * 100).toFixed(0)}%/yr, ≥ ${p.sustainedMinAbsRateKm2} km²/yr and an interval above zero.`,
  };
}

/**
 * The latest window-year whose window has ENDED by `now` (UTC). For May–November, year Y is
 * finished from 1 December Y. A window spanning the new year (e.g. Dec–Feb) belongs to the
 * year of its later months and ends with them.
 */
export function lastFinishedWindowYear(months: number[], now: Date): number {
  const wraps = months.includes(12) && months.includes(1);
  const endMonth = wraps ? Math.max(...months.filter((m) => m < 7)) : Math.max(...months);
  const y = now.getUTCFullYear();
  // First instant after the window of year Y: the first day of the month after endMonth.
  const endOf = (year: number) => Date.UTC(year, endMonth, 1);
  return now.getTime() >= endOf(y) ? y : y - 1;
}

/** Longest stretch without a clear observation, and days since the last one (CLAUDE.md: gaps are data). */
export function gapSummary(clearDates: Date[], now: Date) {
  const d = [...clearDates].sort((a, b) => a.getTime() - b.getTime());
  let longest = { days: 0, from: null as string | null, to: null as string | null };
  for (let i = 1; i < d.length; i++) {
    const days = Math.round((d[i]!.getTime() - d[i - 1]!.getTime()) / DAY);
    if (days > longest.days) longest = { days, from: isoDay(d[i - 1]!), to: isoDay(d[i]!) };
  }
  const last = d.at(-1) ?? null;
  return { clearObservations: d.length, longestGap: longest, lastClear: last ? isoDay(last) : null, daysSinceLastClear: last ? Math.floor((now.getTime() - last.getTime()) / DAY) : null };
}
