/**
 * npm run pilot-zone -- --locate <locate-only report.json> [--rule core|fixed75] [--months 6-10] [--end 2026-09-29] [--out report.json] [--pairs-per-request N]
 * --rule fixed75: the second pilot (zone = footprint + a fixed 75 m ring; its own body set);
 * --months: only dates in that month range (both ends included), to stay within a request budget.
 * PHASE 4.6b PILOT (dry run; discovery only; the measurement method for registry lakes is not
 * touched). For a fixed set of bodies from the 29 Sep Imja scan, builds the Otsu zone from each
 * body's "typical water" core (src/ee/discovery/scanTile.ts frequentWaterCores) instead of its
 * largest located outline, and computes their per-date results with the usual resumable step
 * (stored in discovery_dates, histograms on disk). Bodies never followed (the registry-outline
 * fix) also get their current-rule zone, for a before/after comparison. Nothing goes to review.
 * The locate-only report must come from the same body set as the scan (checked by body keys).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { LakeGeometry } from '@sachet/shared';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { eeUsage, ensureEarthEngine, evaluate } from '../ee/earthEngine.service.js';
import { bodyDateStats, frequentWaterCores, inputVersions, listTileDates, zoneHistograms } from '../ee/discovery/scanTile.js';
import { METHOD_VERSION as S2_METHOD_VERSION, PARAMS } from '../ee/s2/params.js';
import { DiscoveryBodyModel } from '../models/discoveryBody.model.js';
import { LakeModel } from '../models/lake.model.js';
import { areaM2 } from '../registry/geometry.js';
import { DISCOVERY_CONFIG, DISCOVERY_PARAMS_HASH, tileGrid, zoneFixedBuffer, zoneFromCore } from '../services/discovery.service.js';
import { bodyKeyOf, runDates, withRetry } from '../services/discoveryDates.js';
import { histogramRoot } from '../storage/histogramFiles.js';

/** The pilot's bodies (29 Sep Imja scan IDs), chosen in Phase 4.6b; see HANDOVER. */
export const PILOT_GROUPS: Record<string, string[]> = {
  lost_to_separability: ['B11', 'B67', 'B45', 'B53', 'B50', 'B18', 'B22', 'B65', 'B23', 'B58', 'B118', 'B501', 'B39', 'B95', 'B41'],
  passing_glo: ['B15', 'B21', 'B34', 'B36', 'B52', 'B63', 'B66', 'B88', 'B109', 'B105', 'B107', 'B153', 'B193', 'B104', 'B111'],
  unmapped_candidates: ['B308', 'B401', 'B519', 'B195', 'B142', 'B416', 'B412', 'B232', 'B120', 'B115', 'B60', 'B282', 'B206', 'B240', 'B223', 'B121', 'B472', 'B94', 'B38', 'B98'],
  registry_outline_fix: ['B33', 'B44', 'B62', 'B46', 'B71', 'B6'],
};
/** The fixed-75 m-buffer pilot's bodies (Phase 4.6b, second pilot): smaller, within ~80 requests. */
export const BUFFER_PILOT_GROUPS: Record<string, string[]> = {
  lost_to_separability: PILOT_GROUPS['lost_to_separability']!,
  passing_glo: ['B15', 'B21', 'B34', 'B36', 'B52', 'B88', 'B105', 'B111'],
  unmapped_candidates: ['B240', 'B223', 'B121', 'B94', 'B519', 'B195', 'B60'],
};

const { values } = parseArgs({ options: { locate: { type: 'string' }, start: { type: 'string', default: '2016-01-01' }, end: { type: 'string', default: '2026-09-29' }, out: { type: 'string' }, 'pairs-per-request': { type: 'string' }, rule: { type: 'string', default: 'core' }, months: { type: 'string' } } });
if (!['core', 'fixed75'].includes(values.rule!)) { console.error('--rule must be core or fixed75'); process.exit(2); }
const GROUPS = values.rule === 'fixed75' ? BUFFER_PILOT_GROUPS : PILOT_GROUPS;
const [m0, m1] = (values.months ?? '1-12').split('-').map(Number) as [number, number];
if (!values.locate) { console.error('Usage: npm run pilot-zone -- --locate <locate-only report.json> [--end 2026-09-29] [--out report.json]'); process.exit(2); }
const log = (s: string) => console.log(new Date().toISOString().slice(11, 19), s);
const stop = new AbortController();
let signals = 0;
const onSignal = (sig: string) => { if (++signals > 1) process.exit(130); log(`${sig}: finishing the dates in flight, then stopping (send again to stop now)`); stop.abort(); };
process.on('SIGINT', () => onSignal('SIGINT'));
process.on('SIGTERM', () => onSignal('SIGTERM'));

type Outline = { bodyId: string; fate: string; geometry: LakeGeometry; footprint: LakeGeometry; zone: LakeGeometry };
const loc = JSON.parse(readFileSync(values.locate, 'utf8')) as { tile: { id: string }; outlines: Outline[] };
let exitCode = 0;
await connectMongo();
try {
  const lake = await LakeModel.findOne({ lakeId: 'GL086925E27898N' }, { centroid: 1 }).lean();
  const tile = tileGrid(...(lake!.centroid.coordinates as [number, number]));
  if (tile.id !== loc.tile.id) throw new Error(`locate report is for ${loc.tile.id}, not ${tile.id}`);
  const byId = new Map(loc.outlines.map((o) => [o.bodyId, o]));

  // 1. same body set as the scan: every followed body's key is stored already
  const followed = loc.outlines.filter((o) => o.fate === 'follow');
  const keys = followed.map((o) => bodyKeyOf(o.footprint, o.zone).bodyKey);
  const stored = new Set((await DiscoveryBodyModel.find({ _id: { $in: keys } }, { _id: 1 }).lean()).map((b) => b._id));
  if (stored.size !== followed.length) throw new Error(`locate report differs from the stored scan: ${stored.size} of ${followed.length} followed body keys found; nothing computed`);
  log(`body set checked: ${followed.length} followed bodies, all keys stored`);

  // 2. cores (vectors only), in batches
  const pilot = Object.entries(GROUPS).flatMap(([group, ids]) => ids.map((id) => ({ group, id, o: byId.get(id)! })));
  const missing = pilot.filter((p) => !p.o);
  if (missing.length) throw new Error(`bodies not in the locate report: ${missing.map((m) => m.id).join(', ')}`);
  await ensureEarthEngine();
  const ee0 = eeUsage();
  const cores = new Map<string, { maxCoverage: number | null; core: LakeGeometry | null; pixels: number | null }>();
  for (let i = 0; values.rule === 'core' && i < pilot.length; i += 15) {
    const batch = pilot.slice(i, i + 15);
    for (const c of await withRetry(`cores ${i}`, () => frequentWaterCores(evaluate, tile, batch.map((p) => ({ id: p.id, parts: p.o.geometry }))), log)) cores.set(c.id, c);
  }
  const round6 = (g: LakeGeometry): LakeGeometry => JSON.parse(JSON.stringify(g, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v)));

  // 3. zones and bodies: new (core) zone for every pilot body; the current zone too for bodies never followed
  type Z = { key: string; fullHash: string; footprint: LakeGeometry; zone: LakeGeometry; source: 'largest_outline' | 'frequent_water_core' | 'fixed_buffer_75m'; core: LakeGeometry | null; coreAreaM2: number | null; maxCoverage: number | null; derivedFrom: string | null };
  const zones = new Map<string, Z>(); // body key -> zone record
  const plan = pilot.map((p) => {
    const cur = bodyKeyOf(p.o.footprint, p.o.zone);
    const c = cores.get(p.id) ?? { maxCoverage: null, core: null, pixels: null };
    const core = c.core ? round6(c.core) : null;
    const zone = values.rule === 'fixed75' ? zoneFixedBuffer(p.o.footprint, 75) : zoneFromCore(core);
    const source = values.rule === 'fixed75' ? 'fixed_buffer_75m' as const : 'frequent_water_core' as const;
    const after = zone ? bodyKeyOf(p.o.footprint, zone) : cur;
    if (p.group === 'registry_outline_fix') zones.set(cur.bodyKey, { key: cur.bodyKey, fullHash: cur.fullHash, footprint: p.o.footprint, zone: p.o.zone, source: 'largest_outline', core: null, coreAreaM2: null, maxCoverage: null, derivedFrom: null });
    if (zone) zones.set(after.bodyKey, { key: after.bodyKey, fullHash: after.fullHash, footprint: p.o.footprint, zone, source, core, coreAreaM2: core ? Math.round(areaM2(core)) : null, maxCoverage: c.maxCoverage, derivedFrom: cur.bodyKey });
    return {
      group: p.group, bodyId: p.id, fate: p.o.fate, before: cur.bodyKey, after: after.bodyKey, zoneSource: zone ? source : 'largest_outline',
      maxCoverage: c.maxCoverage, corePixels: c.pixels, coreKm2: core ? +(areaM2(core) / 1e6).toFixed(4) : 0,
      footprintKm2: +(areaM2(p.o.footprint) / 1e6).toFixed(4), zoneBeforeKm2: +(areaM2(p.o.zone) / 1e6).toFixed(4), zoneAfterKm2: +(areaM2(zone ?? p.o.zone) / 1e6).toFixed(4),
    };
  });
  log(`zones (${values.rule}): ${plan.filter((x) => x.zoneSource !== 'largest_outline').length} of ${plan.length} bodies get a new zone; ${plan.filter((x) => x.zoneSource === 'largest_outline').length} keep the current zone`);
  await DiscoveryBodyModel.bulkWrite([...zones.values()].map((z) => ({
    updateOne: { filter: { _id: z.key }, update: { $setOnInsert: { tileId: tile.id, fullHash: z.fullHash, footprint: z.footprint, zone: z.zone, firstSeenAt: new Date(), zoneSource: z.source, core: z.core, coreAreaM2: z.coreAreaM2, coreMaxCoverage: z.maxCoverage, derivedFrom: z.derivedFrom } }, upsert: true },
  })));

  // 4. per-date results for those keys (stored pairs are reused; resumable)
  const all = await listTileDates(evaluate, tile, values.start!, values.end!);
  const usable = all.filter((d) => (d.minCloudyPercent ?? 0) < DISCOVERY_CONFIG.sceneCloudyMax.value && +d.date.slice(5, 7) >= m0 && +d.date.slice(5, 7) <= m1);
  const { byScene } = await inputVersions(evaluate, usable.flatMap((d) => d.sceneIds));
  log(`dates: ${all.length}; used ${usable.length} (months ${m0}-${m1}, not ≥ ${DISCOVERY_CONFIG.sceneCloudyMax.value}% cloudy); pilot zone-bodies: ${zones.size}`);
  const r = await runDates({
    ctx: { tileId: tile.id, discoveryVersion: DISCOVERY_CONFIG.version, s2MethodVersion: S2_METHOD_VERSION, paramsHash: DISCOVERY_PARAMS_HASH, otsuParams: PARAMS.otsu },
    dates: usable.map((d) => ({ date: d.date, sceneIds: d.sceneIds, inputs: d.sceneIds.map((id) => ({ sceneId: id, ...(byScene.get(id) ?? { s2ProductId: null, csPlusGenerated: null, csPlusModelVersion: null }) })) })),
    bodyKeys: [...zones.keys()],
    fetch: {
      histograms: async (ds) => (await zoneHistograms(evaluate, tile, ds.map((d) => ({ date: d.date, sceneIds: d.sceneIds, zones: d.bodyKeys.map((k) => ({ id: k, zone: zones.get(k)!.zone })) })))).map((x) => ({ date: x.date, bodyKey: x.bodyId, hist: x.hist })),
      counts: async (ds) => (await bodyDateStats(evaluate, tile, ds.map((d) => ({ date: d.date, sceneIds: d.sceneIds, bodies: d.bodies.map((x) => ({ id: x.bodyKey, footprint: zones.get(x.bodyKey)!.footprint, threshold: x.threshold })) })))).map(({ bodyId, ...c }) => ({ ...c, bodyKey: bodyId })),
    },
    histogram: PARAMS.histogram, otsuCriteria: PARAMS.otsu, histogramRoot: histogramRoot(),
    signal: stop.signal, log, progressEvery: 10,
    // smaller requests for a retry of dates whose multi-date requests timed out
    ...(values['pairs-per-request'] ? { pairsPerRequest: Number(values['pairs-per-request']) } : {}),
  });
  const ee1 = eeUsage();
  const report = { tile: tile.id, rule: values.rule, period: { start: values.start, end: values.end, months: [m0, m1] }, discoveryVersion: DISCOVERY_CONFIG.version, groups: GROUPS, bodies: plan, pairsStoredEarlier: r.pairsStoredEarlier, pairsComputed: r.pairsComputed, gaps: r.gaps, earthEngine: { requests: ee1.calls - ee0.calls, failures: ee1.failures - ee0.failures } };
  if (values.out) writeFileSync(values.out, JSON.stringify(report, null, 1));
  log(`done: pairs stored earlier ${r.pairsStoredEarlier}, computed ${r.pairsComputed}, gaps ${r.gaps.length}; Earth Engine ${report.earthEngine.requests} requests`);
} catch (e) {
  if (!stop.signal.aborted) throw e;
  log(`${(e as Error).message}; Earth Engine this run: ${JSON.stringify(eeUsage())}`);
  exitCode = 130;
} finally {
  await disconnectMongo();
}
process.exit(exitCode);
