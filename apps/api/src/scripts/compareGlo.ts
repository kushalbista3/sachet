/**
 * npm run compare-glo -- [--glo ../web/public/reference/glo-yearly-areas.json] [--out file.json]
 *                          [--publish ../web/public/reference/glo-comparison.json]
 * Read-only. For every lake in the GLO reference file, compares Sachet's growth rate with GLO's
 * over the same years (2017–2024):
 *   Sachet: Theil–Sen slope of May–November medians of growth-eligible measurements, using the
 *           growth rules' year qualification (>= 3 scenes, >= 50% exact) and whole-year bootstrap
 *           95% interval (growth-rules window widened to 2017–2024, at least 4 qualifying years).
 *   GLO:    least-squares slope of GLO's yearly areas (years GLO marks as outliers left out) with
 *           a 95% t-interval.
 * "Disagree" means |Sachet − GLO| is larger than the combined half-widths of the two intervals
 * (sqrt(hS² + hG²)).
 * Where Sachet has no rate, the reason is recorded: no growth-eligible measurement because every
 * clear one is near the resolution limit, or too few qualifying years (most scenes are lower
 * bounds, i.e. part of the shoreline is usually hidden). --publish writes the summary the viewer shows.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { CURRENT_METHOD, isGrowthEligible } from '@sachet/shared';
import { GROWTH_PARAMS } from '../analysis/config.js';
import { sustainedGrowth } from '../analysis/growth.js';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { LakeModel } from '../models/lake.model.js';
import { withLakeName } from '../registry/lakeNames.js';
import { currentSeries, toObs } from '../services/growth.service.js';

const { values } = parseArgs({ options: { glo: { type: 'string', default: new URL('../../../web/public/reference/glo-yearly-areas.json', import.meta.url).pathname }, out: { type: 'string' }, publish: { type: 'string' } } });
type GloYear = { year: number; areaKm2: number; uncertaintyKm2: number; outlier: boolean };
const glo = JSON.parse(readFileSync(values.glo!, 'utf8')) as { lakes: Record<string, { gloId: string; years: GloYear[] }> };

const T975: Record<number, number> = { 1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365, 8: 2.306 };
function ols(xs: number[], ys: number[]) {
  const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  const b = xs.reduce((a, x, i) => a + (x - mx) * (ys[i]! - my), 0) / sxx;
  const res = ys.map((y, i) => y - (my + b * (xs[i]! - mx)));
  const se = Math.sqrt(res.reduce((a, r) => a + r * r, 0) / (n - 2) / sxx);
  const t = T975[n - 2] ?? 2.0;
  return { slope: b, ci95: [b - t * se, b + t * se] as [number, number], n };
}

await connectMongo();
try {
  const p = { ...GROWTH_PARAMS, sustainedYears: 8, sustainedMinYearsWithData: 4 };
  const rows: { verdict: string; [k: string]: unknown }[] = [];
  for (const [lakeId, g] of Object.entries(glo.lakes).sort(([a], [b]) => a.localeCompare(b))) {
    const lake = await LakeModel.findOne({ lakeId }, { lakeId: 1, name: 1 }).lean();
    const name = lake ? withLakeName(lake).name : null;
    const series = await currentSeries(lakeId);
    const obs = series.filter((m) => isGrowthEligible({ ...m, method: CURRENT_METHOD } as never)).map(toObs);
    const withArea = series.filter((m) => m.areaM2 != null && m.reason !== 'partial_ice_cover');
    const allNearLimit = withArea.length > 0 && withArea.every((m) => m.uncertainty?.nearResolutionLimit);
    const s = sustainedGrowth(obs, 'may_november', 2024, p);
    const gy = g.years.filter((y) => !y.outlier && y.year >= 2017 && y.year <= 2024);
    const G = gy.length >= 3 ? ols(gy.map((y) => y.year), gy.map((y) => y.areaKm2)) : null;
    let verdict = 'insufficient Sachet years';
    let diff: number | null = null, combined: number | null = null;
    if (!G) verdict = 'insufficient GLO years';
    else if (s.slopeKm2PerYear != null && s.ci95) {
      diff = s.slopeKm2PerYear - G.slope;
      combined = Math.hypot((s.ci95[1] - s.ci95[0]) / 2, (G.ci95[1] - G.ci95[0]) / 2);
      verdict = Math.abs(diff) > combined ? 'disagree' : 'agree';
    }
    rows.push({
      lakeId, name, gloId: g.gloId,
      sachet: { slope: s.slopeKm2PerYear, ci95: s.ci95, qualifyingYears: s.years.filter((y) => y.qualifies).map((y) => y.year), years: s.years.map((y) => ({ year: y.year, n: y.n, nExact: y.nExact, medianKm2: y.medianKm2, qualifies: y.qualifies })) },
      glo: G ? { slope: G.slope, ci95: G.ci95, years: gy.map((y) => y.year) } : null,
      diff, combined, verdict,
      reason: verdict !== 'insufficient Sachet years' ? null : obs.length === 0 && allNearLimit ? 'near_resolution_limit' : 'shoreline_usually_hidden',
    });
    const f = (v: number | null | undefined) => (v == null ? '   —   ' : (v >= 0 ? '+' : '') + v.toFixed(4));
    console.log(`${lakeId} ${(name ?? '').padEnd(11)} Sachet ${f(s.slopeKm2PerYear)} [${f(s.ci95?.[0])},${f(s.ci95?.[1])}] (${s.qualifyingYears} yrs) | GLO ${f(G?.slope)} [${f(G?.ci95[0])},${f(G?.ci95[1])}] | ${verdict}`);
  }
  const count = (v: string) => rows.filter((r) => r.verdict === v).length;
  console.log(`agree ${count('agree')}, disagree ${count('disagree')}, insufficient Sachet years ${count('insufficient Sachet years')}, insufficient GLO years ${count('insufficient GLO years')}`);
  if (values.publish) {
    const insufficient = rows.filter((r) => r.verdict === 'insufficient Sachet years');
    const summary = {
      ranAt: new Date().toISOString(),
      years: '2017–2024',
      method: 'Sachet: Theil–Sen slope of May–November medians (growth-rule year qualification, whole-year bootstrap 95% interval). GLO: least-squares slope of yearly areas (outlier years left out), 95% t-interval. Agree = difference within the combined half-widths of the two intervals.',
      source: 'Rawlins et al. (2025), Glacial Lake Observatory v1.02, doi:10.5281/zenodo.17802333, CC BY 4.0',
      counts: {
        compared: rows.length,
        agree: count('agree'),
        disagree: count('disagree'),
        cannotCompute: insufficient.length,
        cannotComputeShorelineHidden: insufficient.filter((r) => r.reason === 'shoreline_usually_hidden').length,
        cannotComputeNearResolutionLimit: insufficient.filter((r) => r.reason === 'near_resolution_limit').length,
      },
      rows: rows.map((r) => ({ lakeId: r['lakeId'], name: r['name'], verdict: r.verdict, reason: r['reason'], diff: r['diff'], combined: r['combined'], sachet: { slope: (r['sachet'] as { slope: number | null }).slope, ci95: (r['sachet'] as { ci95: unknown }).ci95 }, glo: r['glo'] ? { slope: (r['glo'] as { slope: number }).slope, ci95: (r['glo'] as { ci95: unknown }).ci95 } : null })),
    };
    mkdirSync(dirname(values.publish), { recursive: true });
    writeFileSync(values.publish, JSON.stringify(summary, null, 1) + '\n');
    console.log(`published ${values.publish}`);
  }
  if (values.out) { mkdirSync(dirname(values.out), { recursive: true }); writeFileSync(values.out, JSON.stringify({ ranAt: new Date().toISOString(), method: 'see script header', rows }, null, 1)); }
} finally {
  await disconnectMongo();
}
process.exit(0);
