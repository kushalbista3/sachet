/**
 * Offline reclassification of a finished discovery scan (no Earth Engine): the stored per-(date,
 * body) rows of the scan's followed bodies are classified again, under the rules the scan ran
 * with ('scan') or the current config ('current'). Static facts (slope, drainage, glacier context)
 * come from the scan record: exact for the scan's candidates; for bodies the classification
 * removed, only the failed filters are stored, and passed filters count as passed.
 * Optionally computes recall of GLO lakes by the scan's matching rule (any located outline of a
 * candidate within the GLO match buffer, or a registry lake outline), given the located outlines.
 */
import type { LakeGeometry } from '@sachet/shared';
import { classifyBody, maxWaterAreaM2, sceneState, type BodyFacts, type DecisionRules, type SceneRow } from '../analysis/discovery.js';
import { DiscoveryBodyModel } from '../models/discoveryBody.model.js';
import { DiscoveryDateModel } from '../models/discoveryDate.model.js';
import { DiscoveryScanModel } from '../models/discoveryScan.model.js';
import { LakeModel } from '../models/lake.model.js';
import { DISCOVERY_CONFIG, DISCOVERY_PARAMS, gloMatch } from './discovery.service.js';
import { scanDateRecordIds } from './discoveryRows.js';

type Cfg = Record<string, { value: unknown } | undefined>;
const polys = (g: LakeGeometry) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as unknown as number[][][][];
const inRing = (x: number, y: number, r: number[][]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i]!, [xj, yj] = r[j]!; if ((yi! > y) !== (yj! > y) && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!) c = !c; } return c; };
function distanceM(x: number, y: number, g: LakeGeometry): number {
  if (polys(g).some((p) => inRing(x, y, p[0]!) && !p.slice(1).some((h) => inRing(x, y, h)))) return 0;
  const k = 111320, kx = k * Math.cos((y * Math.PI) / 180);
  let best = Infinity;
  for (const p of polys(g)) for (const r of p) for (let i = 1; i < r.length; i++) {
    const ax = (r[i - 1]![0]! - x) * kx, ay = (r[i - 1]![1]! - y) * k, bx = (r[i]![0]! - x) * kx, by = (r[i]![1]! - y) * k;
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

export interface ReclassifyOptions {
  scanId: string;
  rules: 'scan' | 'current';
  /** Located outlines per body ID (the locate-only report), for GLO recall. */
  parts?: Map<string, LakeGeometry>;
  /** Also list the bodies the classification removed (ID, reason, summary). Off by default, so the output format of the 0.4.0 baseline is unchanged. */
  withRemoved?: boolean;
}

export async function reclassifyScan(o: ReclassifyOptions) {
  const scan = await DiscoveryScanModel.findById(o.scanId).lean() as unknown as { _id: unknown; tileId: string; configVersion: string; config: Cfg; finishedAt: Date | null; bodies: { followed: { id: string; bodyKey: string }[]; removed: { bodyId: string; removedBy: string; detail?: { filters?: { name: string; value: unknown }[] } }[]; locatingCheck: { glo: { lakes: { gloId: string; lon: number; lat: number; maxAreaKm2: number }[] } } }; candidates: { bodyId: string; type: string; inventory: string; facts: BodyFacts; glo: unknown }[] } | null;
  if (!scan) throw new Error(`no scan ${o.scanId}`);
  const cfg: Cfg = o.rules === 'scan' ? scan.config : (DISCOVERY_CONFIG as unknown as Cfg);
  const floor = (cfg['minWaterThreshold']?.value as number | undefined) ?? -Infinity;
  const rules: DecisionRules | undefined = cfg['decisionSeasonMonths'] ? { seasonMonths: cfg['decisionSeasonMonths'].value as number[], exactMaxObscuredShare: cfg['exactMaxObscuredShare']!.value as number } : undefined;
  const rowsVersion = (scan.config['rowsVersion']?.value as string | undefined) ?? scan.configVersion;
  const p = DISCOVERY_PARAMS;

  // rows of the followed bodies: ONE record per date, the one this scan used. A date computed again
  // by a later scan under changed inputs has two records; reading both would count it twice.
  const keyOf = new Map(scan.bodies.followed.map((f) => [f.id, f.bodyKey]));
  const keys = new Set(keyOf.values());
  const rowsOf = new Map<string, { date: string; r: Record<string, number | null> }[]>();
  const records = await scanDateRecordIds({ tileId: scan.tileId, rowsVersion, finishedAt: scan.finishedAt });
  for await (const d of DiscoveryDateModel.find({ _id: { $in: records.ids } }, { date: 1, rows: 1 }).lean().cursor()) {
    for (const r of d.rows as unknown as Record<string, number | null & string>[]) {
      const key = r['bodyKey'] as unknown as string;
      if (keys.has(key)) rowsOf.set(key, [...(rowsOf.get(key) ?? []), { date: d.date, r }]);
    }
  }

  // static facts from the scan record
  const candById = new Map(scan.candidates.map((c) => [c.bodyId, c]));
  const removedById = new Map(scan.bodies.removed.map((r) => [r.bodyId, r]));
  const staticFacts = (id: string): Omit<BodyFacts, 'maxAreaM2'> => {
    const c = candById.get(id);
    if (c) { const { maxAreaM2: _m, ...f } = c.facts; return f; }
    const failed = new Map((removedById.get(id)?.detail?.filters ?? []).map((f) => [f.name, f]));
    return {
      medianSlopeDeg: failed.has('max_median_slope_deg') ? (failed.get('max_median_slope_deg')!.value as number) : 0,
      upstreamAreaKm2: failed.has('not_river') ? 1e6 : 0, compactness: failed.has('not_river') ? 0 : 1,
      perennialIceShareNearby: failed.has('near_glacier_perennial_ice_share') ? (failed.get('near_glacier_perennial_ice_share')!.value as number) : 1,
    };
  };

  const footprints = new Map((await DiscoveryBodyModel.find({ _id: { $in: [...keys] } }, { footprint: 1 }).lean()).map((b) => [b._id, b.footprint as LakeGeometry]));
  const bodies = scan.bodies.followed.map((f) => {
    const rows: SceneRow[] = (rowsOf.get(f.bodyKey) ?? []).sort((a, b) => a.date.localeCompare(b.date)).map(({ date, r }) => sceneState({
      date, water: r['water'] as number, clear: r['clear'] as number, snow: r['snow'] as number, obscured: r['obscured'] as number, total: r['total'] as number,
      separable: r['threshold'] != null && (r['threshold'] as number) >= floor,
    }, p));
    const c = classifyBody({ maxAreaM2: maxWaterAreaM2(rows, rules), ...staticFacts(f.id) }, rows, p, rules);
    const prior = candById.get(f.id);
    const inventory = prior?.inventory ?? (gloMatch(footprints.get(f.bodyKey)!) ? 'in_glo_not_registry' : 'not_in_glo_or_registry');
    return { id: f.id, bodyKey: f.bodyKey, dates: rows.length, removedBy: c.removedBy, type: c.type, inventory, summary: c.summary, evidenceDates: c.evidenceDates, iceCoveredExtent: c.iceCoveredExtent };
  });
  const candidates = bodies.filter((b) => !b.removedBy);
  const removedByFilter: Record<string, number> = {};
  for (const r of scan.bodies.removed) if (['in_registry', 'river', 'steep', 'above_ceiling'].includes(r.removedBy)) removedByFilter[r.removedBy] = (removedByFilter[r.removedBy] ?? 0) + 1;
  for (const b of bodies) if (b.removedBy) removedByFilter[b.removedBy] = (removedByFilter[b.removedBy] ?? 0) + 1;

  // recall of the scan's GLO lakes (> 0.028 km²): registry outline or a candidate's located outline within the match buffer
  let recall: { gloId: string; areaKm2: number; found: boolean; via: string | null }[] | null = null;
  if (o.parts) {
    const buf = DISCOVERY_CONFIG.gloMatchBufferM.value;
    const registry = await LakeModel.find({ status: 'ACTIVE' }, { lakeId: 1, referenceGeometry: 1 }).lean();
    const candIds = new Set(candidates.map((c) => c.id));
    recall = scan.bodies.locatingCheck.glo.lakes.map((g) => {
      const reg = registry.filter((l) => distanceM(g.lon, g.lat, l.referenceGeometry as LakeGeometry) <= buf).map((l) => l.lakeId);
      const hits = [...candIds].map((id) => ({ id, m: o.parts!.has(id) ? distanceM(g.lon, g.lat, o.parts!.get(id)!) : Infinity })).filter((h) => h.m <= buf).sort((a, b) => a.m - b.m);
      return { gloId: g.gloId, areaKm2: g.maxAreaKm2, found: reg.length > 0 || hits.length > 0, via: reg.length ? `registry ${reg.join('+')}` : hits.length ? hits.map((h) => `${h.id}${h.m === 0 ? '' : ` (${Math.round(h.m)} m)`}`).join(', ') : null };
    });
  }
  return {
    scanId: String(scan._id), tileId: scan.tileId, scanVersion: scan.configVersion, rules: o.rules, classificationVersion: o.rules === 'scan' ? scan.configVersion : DISCOVERY_CONFIG.version, rowsVersion,
    dateRecords: { dates: records.dates, datesWithSeveralRecords: records.datesWithSeveralRecords },
    followed: bodies.length, removedByFilter, candidates: candidates.map(({ removedBy: _r, ...c }) => c),
    recall: recall ? { found: recall.filter((x) => x.found).length, of: recall.length, lakes: recall } : null,
    ...(o.withRemoved ? { removed: bodies.filter((b) => b.removedBy).map((b) => ({ id: b.id, removedBy: b.removedBy, summary: b.summary, iceCoveredExtent: b.iceCoveredExtent })) } : {}),
  };
}
