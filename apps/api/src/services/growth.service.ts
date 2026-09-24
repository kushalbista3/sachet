/**
 * Runs the growth rules on a lake's stored time series (current method only) and stores the
 * resulting flags for review. Recomputing replaces this lake's unreviewed flags for the same
 * rule set and method; reviewed flags are kept.
 */
import { attachGeometry } from '../storage/measurementStorage.js';
import { CURRENT_METHOD, isGrowthEligible, type LakeGeometry } from '@sachet/shared';
import { GROWTH_CONFIG, GROWTH_PARAMS, type GrowthParams } from '../analysis/config.js';
import { detectEvents, gapSummary, lastFinishedWindowYear, sustainedGrowth, type Obs } from '../analysis/growth.js';
import { GrowthFlagModel } from '../models/growthFlag.model.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { invalidMarks } from '../models/measurementMark.model.js';
import { areaM2 } from '../registry/geometry.js';
import { findRegistryLakesAt } from './registry.service.js';

/**
 * The lake's current-method series, WITHOUT water polygons or method parameters (chart and
 * growth fields only). Polygons are loaded per record on request (seriesGeometries).
 * Sorted in Node; records marked invalid (measurement_marks) are excluded.
 */
/** Only the fields charts, gap statistics and growth rules read (keeps the transfer small). */
const SERIES_FIELDS = {
  acquiredAt: 1, meta: 1, sceneId: 1, status: 1, reason: 1, reasons: 1, areaM2: 1, areaBound: 1,
  'uncertainty.areaUncertaintyM2': 1, 'uncertainty.nearResolutionLimit': 1, 'quality.degraded': 1,
} as const;

export async function currentSeries(lakeId: string) {
  const [rows, invalid] = await Promise.all([
    MeasurementModel.find(
      { 'meta.lakeId': lakeId, 'method.name': CURRENT_METHOD.name, 'method.version': CURRENT_METHOD.version },
      SERIES_FIELDS,
    ).lean(),
    invalidMarks(lakeId),
  ]);
  return rows.filter((r) => !invalid.has(String(r._id))).sort((a, b) => new Date(a.acquiredAt).getTime() - new Date(b.acquiredAt).getTime());
}

type Stored = Awaited<ReturnType<typeof currentSeries>>[number];
export const toObs = (m: Stored): Obs => ({
  id: String(m._id),
  date: new Date(m.acquiredAt),
  areaM2: m.areaM2!,
  sigmaM2: m.uncertainty?.areaUncertaintyM2 ?? 0,
  bound: (m.areaBound as Obs['bound']) ?? (m.status === 'partial' ? 'lower_bound' : 'exact'),
});

/**
 * New water: a water polygon counts only if NO registry lake (any origin) monitors it, and it
 * is at least newWaterMinAreaM2. Returns the polygons that qualify.
 */
export async function newWaterCheck(polygons: { measurementId: string; date: Date; geometry: LakeGeometry }[], p: GrowthParams = GROWTH_PARAMS) {
  const checked: { measurementId: string; areaM2: number; registryLakes: string[] }[] = [];
  const outside: { measurementId: string; date: Date; geometry: LakeGeometry; areaM2: number }[] = [];
  for (const w of polygons) {
    const a = areaM2(w.geometry);
    if (a < p.newWaterMinAreaM2) continue;
    const hits = await findRegistryLakesAt(w.geometry);
    checked.push({ measurementId: w.measurementId, areaM2: a, registryLakes: hits.map((h) => h.lakeId) });
    if (hits.length === 0) outside.push({ ...w, areaM2: a });
  }
  return { checked, outside };
}

export async function runGrowthAnalysis(lakeId: string, p: GrowthParams = GROWTH_PARAMS, now = new Date()) {
  const series = await currentSeries(lakeId);
  const eligible = series.filter((m) => isGrowthEligible({ ...m, method: CURRENT_METHOD } as never));
  const obs = eligible.map(toObs);
  const method = { ...CURRENT_METHOD };
  const flags: Record<string, unknown>[] = [];

  const events = [...detectEvents(obs, p, 'jump'), ...detectEvents(obs, p, 'loss')];
  for (const e of events) {
    const all = [e.start, ...e.confirmations];
    flags.push({
      lakeId, type: e.type, reasons: [e.reason], periodStart: e.start.date, periodEnd: all.at(-1)!.date,
      evidence: { measurements: all.map((o) => ({ id: o.id, date: o.date, areaM2: o.areaM2, sigmaM2: o.sigmaM2, bound: o.bound })), baseline: e.baseline },
      thresholds: e.type === 'sudden_jump'
        ? { jumpMinRelative: p.jumpMinRelative, seasonWindowDays: p.seasonWindowDays, minSeasonalBaseline: p.minSeasonalBaseline, confirmObservations: p.confirmObservations }
        : { lossMinRelative: p.lossMinRelative, seasonWindowDays: p.seasonWindowDays, minSeasonalBaseline: p.minSeasonalBaseline, confirmObservations: p.confirmObservations },
    });
  }

  // Sustained growth as of the last FINISHED window (1.4.0): an unfinished May–November would
  // shrink the window with a partial year. The unfinished year is reported, never used.
  const firstYear = obs.length ? obs[0]!.date.getUTCFullYear() : now.getUTCFullYear();
  const sustained: Record<string, unknown>[] = [];
  for (const window of Object.keys(p.sustainedWindows)) {
    const asOf = lastFinishedWindowYear(p.sustainedWindows[window]!, now);
    const current = sustainedGrowth(obs, window, asOf, p);
    const unfinished = sustainedGrowth(obs, window, asOf + 1, p).years.find((t) => t.year === asOf + 1) ?? null;
    let firstFlagYear: number | null = null;
    for (let y = firstYear; y <= asOf; y++) if (sustainedGrowth(obs, window, y, p).flagged) { firstFlagYear = y; break; }
    sustained.push({ ...current, firstYearRuleFired: firstFlagYear,
      seasonNotFinished: { year: asOf + 1, status: 'season_not_finished', n: unfinished?.n ?? 0, nExact: unfinished?.nExact ?? 0, medianKm2: unfinished?.medianKm2 ?? null, note: 'Shown for information; not used by the rule until the window ends.' } });
    if (current.flagged) {
      flags.push({
        lakeId, type: 'sustained_growth', reasons: [current.reason],
        periodStart: new Date(Date.UTC(current.years[0]!.year, Math.min(...p.sustainedWindows[window]!) - 1, 1)), periodEnd: new Date(Date.UTC(current.years.at(-1)!.year, Math.max(...p.sustainedWindows[window]!), 0)),
        evidence: { window, months: p.sustainedWindows[window], years: current.years, slopeKm2PerYear: current.slopeKm2PerYear, ci95: current.ci95, relativeRatePerYear: current.relativeRatePerYear, firstYearRuleFired: firstFlagYear },
        thresholds: { sustainedWindow: p.sustainedWindows[window], sustainedYears: p.sustainedYears, minScenesPerSeasonYear: p.minScenesPerSeasonYear, minExactShare: p.minExactShare, sustainedMinYearsWithData: p.sustainedMinYearsWithData, sustainedMinRelRatePerYear: p.sustainedMinRelRatePerYear, sustainedMinAbsRateKm2: p.sustainedMinAbsRateKm2, bootstrapResamples: p.bootstrapResamples, bootstrapSeed: p.bootstrapSeed },
      });
    }
  }

  // New water: every stored water polygon of this lake (main lake and other outline parts),
  // loaded only for the eligible records.
  const found = await MeasurementModel.find({ 'meta.lakeId': lakeId, _id: { $in: eligible.map((m) => m._id) } }, { waterGeometry: 1, geometryStored: 1, otherParts: 1, acquiredAt: 1 }).lean();
  const geoms = (await attachGeometry(found as unknown as Record<string, unknown>[])) as unknown as typeof found;
  const polys = geoms.flatMap((m) => [
    ...(m.waterGeometry ? [{ measurementId: String(m._id), date: new Date(m.acquiredAt), geometry: m.waterGeometry as unknown as LakeGeometry }] : []),
    ...((m.otherParts ?? []) as { waterGeometry: LakeGeometry | null }[]).filter((o) => o.waterGeometry).map((o) => ({ measurementId: String(m._id), date: new Date(m.acquiredAt), geometry: o.waterGeometry! })),
  ]);
  const nw = await newWaterCheck(polys, p);
  for (const w of nw.outside) {
    flags.push({
      lakeId: null, type: 'new_water', reasons: [`${(w.areaM2 / 1e6).toFixed(3)} km² of water on ${w.date.toISOString().slice(0, 10)} lies outside every registry lake's monitored region.`],
      periodStart: w.date, periodEnd: w.date, evidence: { measurementId: w.measurementId, areaM2: w.areaM2, geometry: w.geometry, seenFromLake: lakeId },
      thresholds: { newWaterMinAreaM2: p.newWaterMinAreaM2 },
    });
  }

  // Unreviewed flags from OTHER rule sets are superseded (kept for the record, not current).
  const lakeScope = { $or: [{ lakeId }, { lakeId: null, 'evidence.seenFromLake': lakeId }] };
  await GrowthFlagModel.updateMany(
    { ...lakeScope, status: 'flagged_for_review', ruleSet: { $ne: GROWTH_CONFIG.ruleSet } },
    { $set: { status: 'superseded', supersededAt: new Date(), supersededByRuleSet: GROWTH_CONFIG.ruleSet } },
  );
  // Replace this lake's unreviewed flags for the same rule set and method; keep reviewed ones.
  await GrowthFlagModel.deleteMany({ $or: [{ lakeId }, { lakeId: null, 'evidence.seenFromLake': lakeId }], status: 'flagged_for_review', ruleSet: GROWTH_CONFIG.ruleSet, 'method.version': method.version });
  const stored = flags.length ? await GrowthFlagModel.insertMany(flags.map((f) => ({ ...f, status: 'flagged_for_review', ruleSet: GROWTH_CONFIG.ruleSet, method }))) : [];

  const clear = series.filter((m) => m.status === 'ok' || m.status === 'partial').map((m) => new Date(m.acquiredAt));
  return {
    lakeId, ruleSet: GROWTH_CONFIG.ruleSet, method,
    series: { records: series.length, eligible: eligible.length, byStatus: countBy(series.map((m) => m.status + (m.reason ? '/' + m.reason : ''))) },
    gaps: gapSummary(clear, now),
    flags: stored.map((f) => ({ id: String(f._id), type: f.type, reasons: f.reasons, periodStart: f.periodStart, periodEnd: f.periodEnd })),
    sustained,
    newWater: { polygonsChecked: nw.checked.length, outsideRegistry: nw.outside.length, registryLakesHit: [...new Set(nw.checked.flatMap((c) => c.registryLakes))] },
  };
}

function countBy(xs: string[]) {
  const o: Record<string, number> = {};
  for (const x of xs) o[x] = (o[x] ?? 0) + 1;
  return o;
}
