/**
 * Builds a lake's Sentinel-2 area time series with the current method: one point per
 * acquisition date. Never re-measures a date already stored under the current method;
 * every no-area result is stored as a gap with its reasons. Resumable: records are stored
 * as they are produced.
 */
import { CURRENT_METHOD, type LakeGeometry } from '@sachet/shared';
import { TIMESERIES_CONFIG } from '../analysis/config.js';
import { ensureEarthEngine, findS2ScenesForIds, listS2ScenesForLake, measureS2, type S2SceneMeta } from '../ee/earthEngine.service.js';
import { plausibleFootprint } from '../ee/s2/measureS2.js';
import { LakeModel } from '../models/lake.model.js';
import { MeasurementModel } from '../models/measurement.model.js';
import { saveMeasurement } from '../storage/measurementStorage.js';
import { areaM2 } from '../registry/geometry.js';

export interface BuildOptions {
  from: string; // YYYY-MM-DD inclusive
  to: string; // YYYY-MM-DD exclusive
  /** UTC months (1–12) to measure; other dates are stored as not-attempted gaps. Default: config seasonMonths. */
  seasonMonths?: number[];
  log?: (line: string) => void;
}

export interface BuildSummary {
  lakeId: string;
  method: string;
  scenesListed: number;
  datesListed: number;
  datesAlreadyStored: number;
  datesSkippedTileCloud: number;
  datesOutsideSeason: number;
  seasonMonths: number[];
  datesMeasured: number;
  datesFailed: { date: string; error: string }[];
  byStatus: Record<string, number>;
  oddities: string[];
}

const utcDate = (iso: string) => iso.slice(0, 10);

/** Gap record for a date not attempted because every covering granule was almost entirely cloudy. */
export function tileCloudGapRecord(lakeId: string, scene: S2SceneMeta, others: S2SceneMeta[], skipMin: number) {
  return {
    meta: { lakeId, sensor: 'S2' as const },
    acquiredAt: scene.acquiredAt,
    sceneId: scene.sceneId,
    areaM2: null,
    uncertainty: null,
    threshold: null,
    method: {
      name: CURRENT_METHOD.name,
      version: CURRENT_METHOD.version,
      params: {
        notAttempted: true,
        tileCloudPercentage: scene.cloudyPixelPercentage,
        tileCloudSkipMin: skipMin,
        otherGranules: others.map((o) => ({ sceneId: o.sceneId, tileCloudPercentage: o.cloudyPixelPercentage })),
        note: 'Not measured: the granule was almost entirely cloudy (tile-level metadata), to save Earth Engine quota. A gap, not a zero.',
      },
    },
    maskedFractions: { cloud: null, cloudShadow: null, snowIce: null, terrainShadow: null, noData: null, layover: null, radarShadow: null },
    cloudFraction: null,
    status: 'obscured' as const,
    reason: 'not_attempted_tile_cloud' as const,
    reasons: ['not_attempted_tile_cloud' as const],
    flags: { touchesBufferEdge: false, touchesMask: false, indexDisagreement: false },
    waterGeometry: null,
    carriedFrom: null,
  };
}

/** Gap record for a date deliberately not measured because it is outside the measurement season. */
export function outsideSeasonGapRecord(lakeId: string, scene: S2SceneMeta, others: S2SceneMeta[], seasonMonths: number[]) {
  return {
    meta: { lakeId, sensor: 'S2' as const },
    acquiredAt: scene.acquiredAt,
    sceneId: scene.sceneId,
    areaM2: null,
    uncertainty: null,
    threshold: null,
    method: {
      name: CURRENT_METHOD.name,
      version: CURRENT_METHOD.version,
      params: {
        notAttempted: true,
        seasonMonths,
        tileCloudPercentage: scene.cloudyPixelPercentage,
        otherGranules: others.map((o) => ({ sceneId: o.sceneId, tileCloudPercentage: o.cloudyPixelPercentage })),
        note: 'Not measured: outside the measurement season (UTC month). A gap, not a zero; says nothing about the lake that day.',
      },
    },
    maskedFractions: { cloud: null, cloudShadow: null, snowIce: null, terrainShadow: null, noData: null, layover: null, radarShadow: null },
    cloudFraction: null,
    status: 'not_attempted' as const,
    reason: 'not_attempted_outside_season' as const,
    reasons: ['not_attempted_outside_season' as const],
    flags: { touchesBufferEdge: false, touchesMask: false, indexDisagreement: false },
    waterGeometry: null,
    carriedFrom: null,
  };
}

/** Primary granule for a date that is not measured: least tile cloud, then scene id. */
function primaryGranule(granules: S2SceneMeta[]) {
  const [best, ...others] = [...granules].sort((a, b) => (a.cloudyPixelPercentage ?? 101) - (b.cloudyPixelPercentage ?? 101) || a.sceneId.localeCompare(b.sceneId));
  return { best: best!, others };
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]!);
  }));
}

export async function buildTimeSeries(lakeId: string, opts: BuildOptions): Promise<BuildSummary> {
  const log = opts.log ?? (() => {});
  const lake = await LakeModel.findOne({ lakeId }).lean();
  if (!lake) throw new Error(`No lake ${lakeId}`);
  await ensureEarthEngine();
  const target = { lakeId, referenceGeometry: lake.referenceGeometry as unknown as LakeGeometry, referenceAreaM2: areaM2(lake.referenceGeometry as unknown as LakeGeometry) };
  const skipMin = TIMESERIES_CONFIG.tileCloudSkipMin.value;
  const seasonMonths = opts.seasonMonths ?? TIMESERIES_CONFIG.seasonMonths.value;
  const summary: BuildSummary = {
    lakeId, method: `${CURRENT_METHOD.name}@${CURRENT_METHOD.version}`, scenesListed: 0, datesListed: 0, datesAlreadyStored: 0,
    datesSkippedTileCloud: 0, datesOutsideSeason: 0, seasonMonths, datesMeasured: 0, datesFailed: [], byStatus: {}, oddities: [],
  };

  // 1. Scene list (metadata only), one call per year.
  const metas: S2SceneMeta[] = [];
  for (let y = Number(opts.from.slice(0, 4)); y <= Number(opts.to.slice(0, 4)); y++) {
    const start = y === Number(opts.from.slice(0, 4)) ? opts.from : `${y}-01-01`;
    const end = y === Number(opts.to.slice(0, 4)) ? opts.to : `${y + 1}-01-01`;
    if (start >= end) continue;
    const rows = await listS2ScenesForLake(target, start, end);
    for (const r of rows) {
      if (plausibleFootprint(r)) metas.push(r);
      else summary.oddities.push(`${r.sceneId}: dropped, broken catalog footprint (${r.footprintKm2} km²)`);
    }
    log(`listed ${y}: ${rows.length} granules`);
  }
  summary.scenesListed = metas.length;
  const byDate = new Map<string, S2SceneMeta[]>();
  for (const m of metas) byDate.set(utcDate(m.acquiredAt), [...(byDate.get(utcDate(m.acquiredAt)) ?? []), m]);
  summary.datesListed = byDate.size;

  // 2. Never re-measure: dates already stored under the current method.
  const stored = await MeasurementModel.find(
    { 'meta.lakeId': lakeId, 'method.name': CURRENT_METHOD.name, 'method.version': CURRENT_METHOD.version },
    { acquiredAt: 1 },
  ).lean();
  const storedDates = new Set(stored.map((m) => utcDate(new Date(m.acquiredAt).toISOString())));

  const toSearch: string[] = [];
  for (const [date, granules] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
    if (storedDates.has(date)) { summary.datesAlreadyStored++; continue; }
    // 3a. Season scope (UTC month): outside it, record a not-attempted gap.
    if (!seasonMonths.includes(Number(date.slice(5, 7)))) {
      const { best, others } = primaryGranule(granules);
      await saveMeasurement(outsideSeasonGapRecord(lakeId, best, others, seasonMonths) as never);
      summary.datesOutsideSeason++;
      summary.byStatus['not_attempted/not_attempted_outside_season'] = (summary.byStatus['not_attempted/not_attempted_outside_season'] ?? 0) + 1;
      continue;
    }
    // 3b. Tile-cloud skip: only if EVERY granule that day is almost entirely cloudy.
    const allCloudy = granules.every((g) => g.cloudyPixelPercentage !== null && g.cloudyPixelPercentage >= skipMin);
    if (allCloudy) {
      const { best, others } = primaryGranule(granules);
      await saveMeasurement(tileCloudGapRecord(lakeId, best, others, skipMin) as never);
      summary.datesSkippedTileCloud++;
      summary.byStatus['obscured/not_attempted_tile_cloud'] = (summary.byStatus['obscured/not_attempted_tile_cloud'] ?? 0) + 1;
      continue;
    }
    toSearch.push(date);
  }
  log(`dates: ${summary.datesListed} | already stored ${summary.datesAlreadyStored} | outside season ${summary.datesOutsideSeason} | skipped (tile cloud) ${summary.datesSkippedTileCloud} | to measure ${toSearch.length}`);

  // 4. Batched scene search, then measure each date (steps B+C only when the gates pass).
  const batchSize = TIMESERIES_CONFIG.batchScenes.value;
  let done = 0;
  for (let i = 0; i < toSearch.length; ) {
    const dates: string[] = [];
    const ids: string[] = [];
    while (i < toSearch.length && (ids.length === 0 || ids.length + byDate.get(toSearch[i]!)!.length <= batchSize)) {
      dates.push(toSearch[i]!);
      ids.push(...byDate.get(toSearch[i]!)!.map((g) => g.sceneId));
      i++;
    }
    let searches: Map<string, Awaited<ReturnType<typeof findS2ScenesForIds>> extends Map<string, infer V> ? V : never>;
    try {
      searches = await findS2ScenesForIds(target, ids);
    } catch (err) {
      for (const d of dates) summary.datesFailed.push({ date: d, error: `scene search: ${(err as Error).message}` });
      log(`batch ${dates[0]}..${dates.at(-1)} failed: ${(err as Error).message}`);
      continue;
    }
    await pool(dates, TIMESERIES_CONFIG.concurrency.value, async (date) => {
      const search = searches.get(date);
      if (!search?.chosen) { summary.datesFailed.push({ date, error: 'no granule returned by the scene search' }); return; }
      try {
        const record = await measureS2(target, search);
        await saveMeasurement(record as never);
        summary.datesMeasured++;
        const k = record.status + (record.reason ? '/' + record.reason : '');
        summary.byStatus[k] = (summary.byStatus[k] ?? 0) + 1;
      } catch (err) {
        summary.datesFailed.push({ date, error: (err as Error).message });
      }
      done++;
      if (done % 20 === 0) log(`measured ${done}/${toSearch.length}`);
    });
  }
  return summary;
}
