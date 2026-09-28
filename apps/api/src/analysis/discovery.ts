/**
 * Discovery rules (pure): per-scene state of a detected water body, the filters that remove
 * bodies (each recorded), and the STABLE_NEW / EMERGING labels. Thresholds come from
 * config/discovery.json (all provisional).
 */
import type { CandidateType, FilterResult } from '@sachet/shared';

export interface DiscoveryParams {
  minAreaM2: number;
  maxMedianSlopeDeg: number;
  river: { minUpstreamAreaKm2: number; maxCompactness: number };
  frozen: { frozenShare: number; partlyFrozenShare: number };
  glacier: { perennialIceShare: number; adjacencyM: number; minAdjacentShare: number };
  emerging: { minConsecutive: number; perimeterShapeFactor: number };
  stable: { minYears: number };
  pixelAreaM2: number;
  edgeResolutionM: number;
}

/** no_result: Earth Engine failed for that date after retries (a gap, not an observation). */
export type SceneState = 'water' | 'no_water' | 'frozen' | 'partly_frozen' | 'obscured' | 'not_separable' | 'no_result';

export interface BodyDate {
  date: string;
  water: number;
  clear: number;
  snow: number;
  obscured: number;
  total: number;
  /** false when the body's lake-zone Otsu found no water/land split that date (water is then not counted). */
  separable?: boolean;
}

export interface SceneRow extends BodyDate {
  state: SceneState;
  areaM2: number;
  sigmaM2: number;
}

/** Uncertainty of an area, the method's rule (0.5 × perimeter × edge resolution), perimeter from a shape-adjusted circle. */
export function areaSigmaM2(areaM2: number, p: Pick<DiscoveryParams, 'edgeResolutionM' | 'emerging'>): number {
  const perimeter = p.emerging.perimeterShapeFactor * 2 * Math.sqrt(Math.PI * Math.max(0, areaM2));
  return 0.5 * perimeter * p.edgeResolutionM;
}

/**
 * What one date shows inside a body's footprint. Obscured when more than half the footprint is
 * hidden; frozen / partly frozen from the snow-ice share of what is visible (never water); water
 * when the water pixels reach the minimum measurable area. A clear, unfrozen date whose lake-zone
 * Otsu is not separable says nothing about water (not_separable), like an obscured date.
 */
export function sceneState(s: BodyDate, p: DiscoveryParams): SceneRow {
  const visible = s.clear + s.snow;
  const areaM2 = s.water * p.pixelAreaM2;
  const base = { ...s, areaM2, sigmaM2: areaSigmaM2(areaM2, p) };
  if (s.total <= 0 || s.obscured / s.total > 0.5 || visible <= 0) return { ...base, state: 'obscured' };
  const iceShare = s.snow / visible;
  if (iceShare >= p.frozen.frozenShare) return { ...base, state: 'frozen' };
  if (iceShare > p.frozen.partlyFrozenShare) return { ...base, state: 'partly_frozen' };
  if (s.separable === false) return { ...base, state: 'not_separable' };
  return { ...base, state: areaM2 >= p.minAreaM2 ? 'water' : 'no_water' };
}

/** A date with no result (Earth Engine failed after retries): no counts, never water or no water. */
export function noResultRow(date: string): SceneRow {
  return { date, water: 0, clear: 0, snow: 0, obscured: 0, total: 0, state: 'no_result', areaM2: 0, sigmaM2: 0 };
}

export interface BodyFacts {
  maxAreaM2: number;
  medianSlopeDeg: number | null;
  upstreamAreaKm2: number | null;
  /** 4πA/P² of the footprint (1 = circle, near 0 = long and thin). */
  compactness: number;
  perennialIceShareNearby: number | null;
}

export interface Classification {
  removedBy: 'too_small' | 'steep' | 'river' | 'only_frozen' | 'not_persistent' | null;
  type: CandidateType | null;
  filters: FilterResult[];
  summary: {
    waterScenes: number;
    frozenScenes: number;
    partlyFrozenScenes: number;
    obscuredScenes: number;
    notSeparableScenes: number;
    noResultScenes: number;
    yearsWithWater: number[];
    firstWater: string | null;
    lastWater: string | null;
    nearGlacier: boolean;
    run: { length: number; from: string | null; to: string | null; firstAreaM2: number | null; lastAreaM2: number | null; growthM2: number | null; combinedSigmaM2: number | null; growing: boolean };
  };
  /** Dates (water state) to use as evidence observations. */
  evidenceDates: string[];
}

/**
 * The most recent run of water observations: consecutive clear observations with water, ending
 * at the latest clear (non-obscured, non-frozen) observation. Frozen, partly frozen, obscured,
 * not-separable and no-result dates neither extend nor break the run; a clear date without water ends it.
 */
export function latestRun(rows: SceneRow[]): SceneRow[] {
  const informative = rows.filter((r) => r.state === 'water' || r.state === 'no_water');
  const run: SceneRow[] = [];
  for (let i = informative.length - 1; i >= 0; i--) {
    if (informative[i]!.state !== 'water') break;
    run.unshift(informative[i]!);
  }
  return run;
}

export function classifyBody(facts: BodyFacts, rowsIn: SceneRow[], p: DiscoveryParams): Classification {
  const rows = [...rowsIn].sort((a, b) => a.date.localeCompare(b.date));
  const water = rows.filter((r) => r.state === 'water');
  const years = [...new Set(water.map((r) => Number(r.date.slice(0, 4))))].sort();
  const run = latestRun(rows);
  const first = run[0], last = run.at(-1);
  const growthM2 = first && last ? last.areaM2 - first.areaM2 : null;
  const combinedSigmaM2 = first && last ? Math.hypot(first.sigmaM2, last.sigmaM2) : null;
  const growing = run.length >= p.emerging.minConsecutive && growthM2 !== null && combinedSigmaM2 !== null && growthM2 > combinedSigmaM2;
  const nearGlacier = (facts.perennialIceShareNearby ?? 0) >= p.glacier.minAdjacentShare;

  const filters: FilterResult[] = [
    { name: 'min_area_m2', passed: facts.maxAreaM2 >= p.minAreaM2, value: Math.round(facts.maxAreaM2), threshold: p.minAreaM2 },
    { name: 'max_median_slope_deg', passed: facts.medianSlopeDeg === null || facts.medianSlopeDeg <= p.maxMedianSlopeDeg, value: facts.medianSlopeDeg, threshold: p.maxMedianSlopeDeg },
    {
      name: 'not_river',
      passed: !((facts.upstreamAreaKm2 ?? 0) >= p.river.minUpstreamAreaKm2 && facts.compactness < p.river.maxCompactness),
      value: `upstream ${facts.upstreamAreaKm2 === null ? 'n/a' : facts.upstreamAreaKm2.toFixed(1)} km², compactness ${facts.compactness.toFixed(3)}`,
      threshold: `river if upstream ≥ ${p.river.minUpstreamAreaKm2} km² and compactness < ${p.river.maxCompactness}`,
    },
    { name: 'open_water_observed', passed: water.length > 0, value: water.length, threshold: 1 },
    { name: 'stable_years_with_water', passed: years.length >= p.stable.minYears, value: years.length, threshold: p.stable.minYears },
    { name: 'near_glacier_perennial_ice_share', passed: nearGlacier, value: facts.perennialIceShareNearby, threshold: p.glacier.minAdjacentShare },
    { name: 'emerging_consecutive_water', passed: run.length >= p.emerging.minConsecutive, value: run.length, threshold: p.emerging.minConsecutive },
    { name: 'emerging_growth_m2_over_uncertainty', passed: growing, value: growthM2 === null ? null : Math.round(growthM2), threshold: combinedSigmaM2 === null ? null : Math.round(combinedSigmaM2) },
  ];
  const summary = {
    waterScenes: water.length,
    frozenScenes: rows.filter((r) => r.state === 'frozen').length,
    partlyFrozenScenes: rows.filter((r) => r.state === 'partly_frozen').length,
    obscuredScenes: rows.filter((r) => r.state === 'obscured').length,
    notSeparableScenes: rows.filter((r) => r.state === 'not_separable').length,
    noResultScenes: rows.filter((r) => r.state === 'no_result').length,
    yearsWithWater: years,
    firstWater: water[0]?.date ?? null,
    lastWater: water.at(-1)?.date ?? null,
    nearGlacier,
    run: { length: run.length, from: first?.date ?? null, to: last?.date ?? null, firstAreaM2: first?.areaM2 ?? null, lastAreaM2: last?.areaM2 ?? null, growthM2, combinedSigmaM2, growing },
  };

  let removedBy: Classification['removedBy'] = null;
  if (!filters[0]!.passed) removedBy = 'too_small';
  else if (!filters[1]!.passed) removedBy = 'steep';
  else if (!filters[2]!.passed) removedBy = 'river';
  else if (!filters[3]!.passed) removedBy = 'only_frozen';

  let type: CandidateType | null = null;
  if (!removedBy) {
    if (nearGlacier && growing) type = 'EMERGING';
    else if (years.length >= p.stable.minYears) type = 'STABLE_NEW';
    else removedBy = 'not_persistent';
  }

  // Evidence: EMERGING -> the run; STABLE_NEW -> the last water scene of each year (at most 10).
  let evidenceDates: string[] = [];
  if (type === 'EMERGING') evidenceDates = thin(run.map((r) => r.date), 10);
  else if (type === 'STABLE_NEW') evidenceDates = thin(years.map((y) => water.filter((r) => r.date.startsWith(String(y))).at(-1)!.date), 10);
  return { removedBy, type, filters, summary, evidenceDates };
}

/** At most n items, always keeping the first and the last. */
export function thin<T>(xs: T[], n: number): T[] {
  if (xs.length <= n) return xs;
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(xs[Math.round((i * (xs.length - 1)) / (n - 1))]!);
  return [...new Set(out)];
}
