/**
 * npm run review-pack -- --groups "B195;B416;B206;B115+B401" [--scan <scanId>] [--out <dir>] [--estimate]
 * By-eye review pack for discovery candidates. Read-only in Atlas; nothing stored, nothing sent to
 * review. Bodies joined with "+" share one chip.
 * For each group, from the stored per-date rows under the current decision rules:
 *  - two dates: the earliest and the latest May–November date on which every body of the group is
 *    exact water with none of its footprint obscured (falling back to exact, <= 10 % obscured);
 *  - per date, two PNG chips (natural B4/B3/B2, false colour B12/B8/B4), ~1 km across, of exactly
 *    the granules the scan used, with each body's water outline for that date (at that date's
 *    stored lake-zone Otsu threshold, as the scan's evidence outlines);
 *  - a Google Maps satellite link and Copernicus Browser links, and a one-line summary.
 * Writes the PNGs, README.md and pack.json (provenance) to --out. --reuse-images rebuilds README.md and
 * pack.json from an earlier run's pack.json and PNGs, without Earth Engine.
 * Earth Engine: 1 request for all outlines + 1 per chip (each chip is created, then downloaded).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { LakeGeometry } from '@sachet/shared';
import { classifyBody, maxWaterAreaM2, sceneState, type BodyFacts, type SceneRow } from '../analysis/discovery.js';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { ensureEarthEngine, evaluate } from '../ee/earthEngine.service.js';
import { CHIP_VIS, reviewChipPng, type ChipComposite } from '../ee/discovery/reviewChips.js';
import { evidenceOutlines, tileCrs, type Tile } from '../ee/discovery/scanTile.js';
import { METHOD_NAME as S2_METHOD_NAME, METHOD_VERSION as S2_METHOD_VERSION, PARAMS } from '../ee/s2/params.js';
import { DiscoveryBodyModel } from '../models/discoveryBody.model.js';
import { DiscoveryDateModel } from '../models/discoveryDate.model.js';
import { DiscoveryScanModel } from '../models/discoveryScan.model.js';
import { LakeModel } from '../models/lake.model.js';
import { withLakeName } from '../registry/lakeNames.js';
import { DISCOVERY_CONFIG, DISCOVERY_PARAMS, DISCOVERY_RULES, waterDecision } from '../services/discovery.service.js';
import { withRetry } from '../services/discoveryDates.js';

const { values } = parseArgs({ options: { groups: { type: 'string' }, scan: { type: 'string' }, out: { type: 'string', default: '../../runs/discovery/review-pack' }, estimate: { type: 'boolean', default: false }, 'reuse-images': { type: 'boolean', default: false } } });
if (!values.groups) { console.error('--groups "B195;B115+B401" is required'); process.exit(2); }
const groups = values.groups.split(';').map((g) => g.split('+').map((s) => s.trim()).filter(Boolean)).filter((g) => g.length);
const OUT = resolve(values.out!);
const HALF_WIDTH_M = 500, DIMENSIONS = 600, LINE_PX = 2;
const INK = '0F1B2D', OUTLINE_COLORS = [{ hex: 'B7791F', name: 'amber' }, { hex: 'F7F9FB', name: 'white' }]; // Review amber, Paper
const COMPOSITES: ChipComposite[] = ['natural', 'false'];
const log = (s: string) => console.log(`[review-pack] ${s}`);

interface Row extends SceneRow { threshold: number | null; separability: number | null; obscuredShare: number; sceneIds: string[]; productIds: (string | null)[]; exact: boolean; inSeason: boolean }
type Scan = { _id: unknown; tileId: string; bbox: number[]; configVersion: string; config: Record<string, { value: unknown } | undefined>; bodies: { followed: { id: string; bodyKey: string }[] }; candidates: { bodyId: string; elevationM: number | null; facts: BodyFacts }[] };

const km2 = (m2: number) => (m2 / 1e6).toFixed(3);
const elev = (m: number | null) => (m === null ? 'n/a' : `${m.toLocaleString('en-US')} m`);
const pm = (a: number, s: number) => `${km2(a)} ± ${km2(s)}`;
const polys = (g: LakeGeometry) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as unknown as number[][][][];
function bboxOf(gs: LakeGeometry[]) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const g of gs) for (const p of polys(g)) for (const r of p) for (const [x, y] of r) { w = Math.min(w, x!); e = Math.max(e, x!); s = Math.min(s, y!); n = Math.max(n, y!); }
  return { w, s, e, n };
}
const r5 = (v: number) => (Math.round(v * 1e5) / 1e5).toFixed(5);
const googleMaps = (lon: number, lat: number) => `https://www.google.com/maps/@?api=1&map_action=map&center=${r5(lat)},${r5(lon)}&zoom=17&basemap=satellite`;
const copernicus = (lon: number, lat: number, date: string) =>
  `https://browser.dataspace.copernicus.eu/?zoom=16&lat=${r5(lat)}&lng=${r5(lon)}&themeId=DEFAULT-THEME&datasetId=S2_L2A_CDAS&fromTime=${date}T00%3A00%3A00.000Z&toTime=${date}T23%3A59%3A59.999Z&layerId=1_TRUE_COLOR`;
/** The measurement method's near-resolution-limit rule, applied to discovery counts. */
const nearLimit = (r: Row) => r.areaM2 < PARAMS.reliableMinAreaM2 || r.water < PARAMS.nearLimitPixels || r.sigmaM2 / r.areaM2 > PARAMS.nearLimitRelativeUncertainty;

await connectMongo();
try {
  const scan = (values.scan ? await DiscoveryScanModel.findById(values.scan).lean() : await DiscoveryScanModel.findOne({ 'bodies.followed': { $exists: true }, finishedAt: { $ne: null }, error: null }).sort({ startedAt: -1 }).lean()) as unknown as Scan | null;
  if (!scan) throw new Error('no scan');
  const tile: Tile = { id: scan.tileId, west: scan.bbox[0]!, south: scan.bbox[1]!, east: scan.bbox[2]!, north: scan.bbox[3]! };
  const rowsVersion = (scan.config['rowsVersion']?.value as string | undefined) ?? scan.configVersion;
  const keyOf = new Map(scan.bodies.followed.map((f) => [f.id, f.bodyKey]));
  const candOf = new Map(scan.candidates.map((c) => [c.bodyId, c]));
  const ids = groups.flat();
  for (const id of ids) if (!keyOf.has(id)) throw new Error(`${id} is not a followed body of scan ${String(scan._id)}`);

  // stored rows of the bodies (Atlas, read-only)
  const rowsOf = new Map<string, Row[]>(ids.map((id) => [id, []]));
  const keys = ids.map((id) => keyOf.get(id)!);
  for await (const d of DiscoveryDateModel.find({ tileId: scan.tileId, recordFormat: 3, discoveryVersion: rowsVersion, 'rows.bodyKey': { $in: keys } }, { date: 1, inputs: 1, rows: 1 }).lean().cursor()) {
    for (const r of d.rows as unknown as { bodyKey: string; threshold: number | null; separability: number | null; water: number; clear: number; snow: number; obscured: number; total: number }[]) {
      const id = ids.find((x) => keyOf.get(x) === r.bodyKey);
      if (!id) continue;
      const s = sceneState({ date: d.date, water: r.water, clear: r.clear, snow: r.snow, obscured: r.obscured, total: r.total, separable: waterDecision(r.threshold) }, DISCOVERY_PARAMS);
      const obscuredShare = r.total > 0 ? r.obscured / r.total : 1;
      rowsOf.get(id)!.push({ ...s, threshold: r.threshold, separability: r.separability, obscuredShare, exact: obscuredShare <= DISCOVERY_RULES.exactMaxObscuredShare, inSeason: DISCOVERY_RULES.seasonMonths.includes(Number(d.date.slice(5, 7))), sceneIds: d.inputs.map((i) => i.sceneId), productIds: d.inputs.map((i) => i.s2ProductId ?? null) });
    }
  }
  for (const rs of rowsOf.values()) rs.sort((a, b) => a.date.localeCompare(b.date));
  const decisive = (r: Row) => r.state === 'water' && r.inSeason && r.exact;
  const footprints = new Map((await DiscoveryBodyModel.find({ _id: { $in: keys } }, { footprint: 1 }).lean()).map((b) => [b._id, b.footprint as LakeGeometry]));

  // per body: current label and summary; per group: the two dates
  const bodies = new Map(ids.map((id) => {
    const rows = rowsOf.get(id)!, c = candOf.get(id);
    const cls = c ? classifyBody({ ...c.facts, maxAreaM2: maxWaterAreaM2(rows, DISCOVERY_RULES) }, rows, DISCOVERY_PARAMS, DISCOVERY_RULES) : null;
    const exact = rows.filter(decisive);
    const min = exact.reduce((a, r) => (r.areaM2 < a.areaM2 ? r : a), exact[0]!), max = exact.reduce((a, r) => (r.areaM2 > a.areaM2 ? r : a), exact[0]!);
    return [id, { id, bodyKey: keyOf.get(id)!, elevationM: c?.elevationM ?? null, label: cls ? (cls.removedBy ?? cls.type) : 'not a 0.4.0 candidate (static facts unknown)', rows: rows.length, exact, years: [...new Set(exact.map((r) => r.date.slice(0, 4)))], min, max, nearLimitDates: exact.filter(nearLimit).length }];
  }));
  const plan = groups.map((g) => {
    const dates = [...new Set(g.flatMap((id) => rowsOf.get(id)!.map((r) => r.date)))].sort();
    const at = (id: string, d: string) => rowsOf.get(id)!.find((r) => r.date === d);
    const both = dates.filter((d) => g.every((id) => { const r = at(id, d); return !!r && decisive(r); }));
    const clear0 = both.filter((d) => g.every((id) => at(id, d)!.obscuredShare === 0));
    const pool0 = clear0.length ? clear0 : both;
    const chosen = [...new Set([pool0[0], pool0.at(-1)].filter((x): x is string => !!x))];
    return { name: g.join('-'), ids: g, sharedExactDates: both.length, zeroObscured: clear0.length > 0, dates: chosen, at };
  });
  const nChips = plan.reduce((a, p) => a + p.dates.length * COMPOSITES.length, 0);
  log(`scan ${String(scan._id)} (${scan.configVersion}; rows ${rowsVersion}; classification ${DISCOVERY_CONFIG.version}), tile ${tile.id}`);
  for (const p of plan) log(`${p.name}: ${p.dates.join(', ') || 'NO shared exact May–November water date'} (${p.sharedExactDates} shared exact dates; ${p.zeroObscured ? 'nothing obscured' : 'fallback: exact'})`);
  log(`Earth Engine estimate: ${nChips + 1} requests (1 outline request for ${plan.reduce((a, p) => a + p.dates.length * p.ids.length, 0)} (body, date) pairs + ${nChips} chips)`);
  if (values.estimate) { await disconnectMongo(); process.exit(0); }
  if (plan.some((p) => !p.dates.length)) throw new Error('a group has no shared exact May–November water date');

  // Earth Engine 1: water outlines for every (body, date) shown (or the earlier run's, with --reuse-images)
  type Prev = { earthEngineRequests: number; imagesMadeAt?: string; madeAt: string; pixelCheck: { key: string; stored: number; outline: number }[]; groups: { name: string; files: { date: string; composite: ChipComposite; file: string; bytes: number }[]; outlines: Record<string, LakeGeometry | null>; outlinePixels?: Record<string, number> }[] };
  const prev: Prev | null = values['reuse-images'] ? JSON.parse(readFileSync(join(OUT, 'pack.json'), 'utf8')) : null;
  let eeRequests = prev?.earthEngineRequests ?? 0;
  const imagesMadeAt = prev ? (prev.imagesMadeAt ?? prev.madeAt) : new Date().toISOString();
  const counted = <T>(label: string, f: () => Promise<T>) => withRetry(label, () => { eeRequests++; return f(); }, log);
  const reqs = plan.flatMap((p) => p.dates.flatMap((date) => p.ids.map((id) => { const r = p.at(id, date)!; return { key: `${id}|${date}`, sceneIds: r.sceneIds, threshold: r.threshold!, footprint: footprints.get(keyOf.get(id)!)! }; })));
  let outlines: Map<string, { key: string; geometry: LakeGeometry | null; pixels: number }>;
  if (prev) {
    const pix = new Map(prev.pixelCheck.map((x) => [x.key, x.outline]));
    outlines = new Map(prev.groups.flatMap((g) => Object.entries(g.outlines)).map(([key, geometry]) => [key, { key, geometry, pixels: pix.get(key) ?? 0 }]));
    for (const q of reqs) if (!outlines.has(q.key)) throw new Error(`--reuse-images: ${q.key} is not in the earlier pack.json`);
    for (const g of prev.groups) for (const f of g.files) if (!existsSync(join(OUT, f.file))) throw new Error(`--reuse-images: ${f.file} is missing`);
    log(`reusing the outlines and ${prev.groups.reduce((a, g) => a + g.files.length, 0)} chips of the earlier run (${imagesMadeAt}); no Earth Engine requests`);
  } else {
    await ensureEarthEngine();
    outlines = new Map((await counted('outlines', () => evidenceOutlines(evaluate, tile, reqs))).map((o) => [o.key, o]));
  }
  // stored counts are Earth Engine sums (pixels cut by the footprint edge weighted by their overlap); outline counts are unweighted
  const pixelCheck = reqs.map((q) => { const [id, date] = q.key.split('|') as [string, string]; const stored = rowsOf.get(id)!.find((r) => r.date === date)!.water; return { key: q.key, stored, outline: Number(outlines.get(q.key)?.pixels ?? 0) }; });
  const excess = pixelCheck.map((x) => (x.outline - x.stored) / x.stored);
  const pixelNote = excess.every((e) => e >= 0)
    ? `The outline's unweighted pixel count is ${(Math.min(...excess) * 100).toFixed(1)}–${(Math.max(...excess) * 100).toFixed(1)} % above the stored count on all ${pixelCheck.length} (body, date) pairs. The stored count is an Earth Engine sum that weights pixels cut by the footprint edge by their overlap, so it can only be lower.`
    : `Outline and stored pixel counts differ unexpectedly (outline below stored) for ${excess.filter((e) => e < 0).length} of ${pixelCheck.length} pairs: ${pixelCheck.filter((_x, i) => excess[i]! < 0).map((x) => `${x.key} stored ${x.stored.toFixed(1)}, outline ${x.outline}`).join('; ')}.`;
  log(`outlines: ${outlines.size}. ${pixelNote}`);

  // Earth Engine 2..: chips
  mkdirSync(OUT, { recursive: true });
  const results: ((typeof plan)[number] & { center: [number, number]; halfWidthM: number; files: { date: string; composite: ChipComposite; file: string; bytes: number }[] })[] = [];
  for (const p of plan) {
    const recent = p.dates.at(-1)!;
    const recentOutlines = p.ids.map((id) => outlines.get(`${id}|${recent}`)?.geometry).filter((g): g is LakeGeometry => !!g);
    const bb = bboxOf(recentOutlines);
    const center: [number, number] = [(bb.w + bb.e) / 2, (bb.s + bb.n) / 2];
    const all = bboxOf(p.dates.flatMap((d) => p.ids.map((id) => outlines.get(`${id}|${d}`)?.geometry).filter((g): g is LakeGeometry => !!g)));
    const kx = 111320 * Math.cos((center[1] * Math.PI) / 180);
    const reach = Math.max((center[0] - all.w) * kx, (all.e - center[0]) * kx, (center[1] - all.s) * 111320, (all.n - center[1]) * 111320);
    const halfWidthM = Math.max(HALF_WIDTH_M, Math.ceil((reach + 100) / 50) * 50);
    const files: { date: string; composite: ChipComposite; file: string; bytes: number }[] = [];
    for (const date of p.dates) {
      const r0 = p.at(p.ids[0]!, date)!;
      for (const composite of COMPOSITES) {
        const file = `${p.name}_${date}_${composite}.png`;
        if (prev) { const f = prev.groups.find((g) => g.name === p.name)?.files.find((x) => x.file === file); if (!f) throw new Error(`--reuse-images: ${file} not in the earlier run`); files.push(f); continue; }
        const png = await counted(file, () => reviewChipPng({
          tile, sceneIds: r0.sceneIds, center, halfWidthM, composite, casingColor: INK, lineWidthPx: LINE_PX, dimensions: DIMENSIONS,
          outlines: p.ids.map((id, i) => ({ geometry: outlines.get(`${id}|${date}`)!.geometry!, color: OUTLINE_COLORS[i]!.hex })).filter((o) => o.geometry),
        }));
        writeFileSync(join(OUT, file), png);
        files.push({ date, composite, file, bytes: png.length });
        log(`${file} (${Math.round(png.length / 1024)} KB)`);
      }
    }
    results.push({ ...p, center, halfWidthM, files });
  }

  // mapped lakes inside each chip (context for the reviewer; offline): GLO centres and registry outlines
  const glo = (JSON.parse(readFileSync(new URL('../../reference/glo-lakes.json', import.meta.url), 'utf8')) as { lakes: { id: string; lon: number; lat: number; maxAreaKm2: number; years: number[] }[] }).lakes;
  const registry = (await LakeModel.find({ status: 'ACTIVE' }, { lakeId: 1, name: 1, referenceGeometry: 1 }).lean()).map((l) => withLakeName(l as never) as unknown as { lakeId: string; name: string | null; referenceGeometry: LakeGeometry });
  const offset = (c: [number, number], lon: number, lat: number) => {
    const dx = (lon - c[0]) * 111320 * Math.cos((c[1] * Math.PI) / 180), dy = (lat - c[1]) * 111320;
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    return { dx, dy, text: `${Math.round(Math.hypot(dx, dy))} m ${dirs[Math.round(((Math.atan2(dx, dy) * 180) / Math.PI + 360) / 45) % 8]} of the chip centre` };
  };
  const mappedIn = (p: (typeof results)[number]) => {
    const inside = (dx: number, dy: number) => Math.abs(dx) <= p.halfWidthM && Math.abs(dy) <= p.halfWidthM;
    const g = glo.map((l) => ({ l, o: offset(p.center, l.lon, l.lat) })).filter((x) => inside(x.o.dx, x.o.dy)).map((x) => `GLO lake \`${x.l.id}\` (${x.l.maxAreaKm2.toFixed(3)} km², GLO years ${x.l.years[0]}–${x.l.years.at(-1)}), centre ${x.o.text}`);
    const reg = registry.filter((l) => { const b = bboxOf([l.referenceGeometry]); const a = offset(p.center, b.w, b.s), z = offset(p.center, b.e, b.n); return a.dx <= p.halfWidthM && z.dx >= -p.halfWidthM && a.dy <= p.halfWidthM && z.dy >= -p.halfWidthM; })
      .map((l) => { const b = bboxOf([l.referenceGeometry]); return `registry lake \`${l.lakeId}\`${l.name ? ` (${l.name})` : ''}, outline centre ${offset(p.center, (b.w + b.e) / 2, (b.s + b.n) / 2).text}`; });
    return [...g, ...reg];
  };

  // README + pack.json
  const line = (id: string, p: (typeof results)[number]) => {
    const b = bodies.get(id)!;
    const shown = p.dates.map((d) => { const r = p.at(id, d)!; return `${d} ${pm(r.areaM2, r.sigmaM2)} km²`; }).join('; ');
    const bb = bboxOf([outlines.get(`${id}|${p.dates.at(-1)}`)!.geometry!]);
    return `**${id}**: centre ${r5((bb.s + bb.n) / 2)}° N, ${r5((bb.w + bb.e) / 2)}° E (its ${p.dates.at(-1)} outline); elevation ${elev(b.elevationM)}; ${b.exact.length} exact May–November water dates (${b.exact.map((r) => r.date).join(', ')}); years with water ${b.years.join(', ')}; area ${pm(b.min.areaM2, b.min.sigmaM2)} to ${pm(b.max.areaM2, b.max.sigmaM2)} km², near the resolution limit on ${b.nearLimitDates} of ${b.exact.length} dates; shown: ${shown}.`;
  };
  const md: string[] = [];
  md.push('# Review pack: unmapped discovery candidates, Imja tile', '');
  md.push(`Flagged for review, not confirmed. Each body below is a **discovery-scan ${DISCOVERY_CONFIG.version.split('@')[1]} unmapped candidate**: Sachet's screening found exact May–November water in at least 3 years, no Glacial Lake Observatory (GLO) lake centre lies inside it or within ${DISCOVERY_CONFIG.gloMatchBufferM.value} m, and it touches no registry lake outline. This pack is for checking by eye whether it is a lake. It is screening, never a forecast.`, '');
  md.push('## Summary', '');
  md.push('| Chip | Bodies | Dates shown | Exact May–Nov water dates | Years with water | Area range (km²) | Elevation |', '|---|---|---|---|---|---|---|');
  for (const p of results) for (const id of p.ids) { const b = bodies.get(id)!; md.push(`| ${p.name} | ${id}${p.ids.length > 1 ? ` (${OUTLINE_COLORS[p.ids.indexOf(id)]!.name} outline)` : ''} | ${p.dates.join(', ')} | ${b.exact.length} | ${b.years.join(', ')} | ${pm(b.min.areaM2, b.min.sigmaM2)} to ${pm(b.max.areaM2, b.max.sigmaM2)} | ${elev(b.elevationM)} |`); }
  md.push('');
  for (const p of results) {
    md.push(`## ${p.ids.join(' and ')}`, '');
    for (const id of p.ids) md.push(line(id, p), '');
    if (p.ids.length > 1) md.push(`Both outlines are on the same chips: ${p.ids.map((id, i) => `${id} ${OUTLINE_COLORS[i]!.name}`).join(', ')}. The dates shown are the ones on which both are exact water (${p.sharedExactDates} such dates).`, '');
    md.push('| Date | Natural colour (B4/B3/B2) | False colour (B12/B8/B4) | Copernicus Browser | Granules (Sentinel-2 L2A) |', '|---|---|---|---|---|');
    for (const d of p.dates) {
      const r0 = p.ids.map((id) => rowsOf.get(id)!.find((r) => r.date === d)!)[0]!;
      md.push(`| ${d} | [${p.name}_${d}_natural.png](${p.name}_${d}_natural.png) | [${p.name}_${d}_false.png](${p.name}_${d}_false.png) | [open](${copernicus(p.center[0], p.center[1], d)}) | ${r0.productIds.map((x, i) => `\`${x ?? r0.sceneIds[i]}\``).join('<br>')} |`);
    }
    md.push('', `Google Maps satellite: [${r5(p.center[1])}, ${r5(p.center[0])}](${googleMaps(p.center[0], p.center[1])}) (Google's imagery date is unknown and is not one of the dates above).`, '');
    const mapped = mappedIn(p);
    md.push(`Mapped lakes inside the chip: ${mapped.length ? mapped.join('; ') : 'none (no GLO lake centre, no registry outline)'}.`, '');
    md.push(`Chip: ${(2 * p.halfWidthM / 1000).toFixed(1)} km × ${(2 * p.halfWidthM / 1000).toFixed(1)} km, centred on the ${p.dates.at(-1)} outline${p.ids.length > 1 ? 's' : ''} (centre of the bounding box), ${tileCrs(tile)}, ${DIMENSIONS} × ${DIMENSIONS} px.`, '');
  }
  md.push('## How the chips are made', '');
  md.push(`- **Imagery:** exactly the Sentinel-2 L2A granules (\`COPERNICUS/S2_SR_HARMONIZED\`) that the scan used on that date, mosaicked, not masked. Stretch for every chip: reflectance × 10⁴ from ${CHIP_VIS.natural.min} to ${CHIP_VIS.natural.max}, gamma ${CHIP_VIS.natural.gamma}. Nearest-neighbour resampling, so 10 m pixels (20 m for B12) show as blocks.`);
  md.push(`- **Outline:** Sachet's water on that date: pixels inside the body's footprint (largest located outline + 30 m) with MNDWI above that date's stored lake-zone Otsu threshold and clear (not cloud, cloud shadow, terrain shadow or snow/ice), vectorised at 10 m. It is the scan's own evidence-outline method. ${pixelNote} Areas in this README are the stored counts.`);
  md.push(`- **Colours:** coloured line (${OUTLINE_COLORS.map((c) => `#${c.hex} ${c.name}`).join(', ')}) with a dark casing (#${INK}) so it stays visible on water, snow and rock. For the pair, the text above names which outline is which body.`);
  md.push('- **False colour B12/B8/B4:** open water is near black (low in SWIR and NIR); snow and ice are cyan (bright in NIR and red, dark in SWIR); rock and debris are brown to pink. Shadow is dark in every band, so compare the two dates and the sun direction.');
  md.push(`- **Dates:** the earliest and the latest May–November date on which the body (for the pair: both bodies) is exact water (at most ${DISCOVERY_RULES.exactMaxObscuredShare * 100} % of the footprint obscured), preferring dates with none of the footprint obscured.`);
  md.push(`- **Areas:** water pixels × 100 m² inside the footprint on that date; ± is the scan's uncertainty (0.5 × perimeter × 20 m, perimeter of a circle of that area × 1.5). These are discovery counts, not registry measurements (${S2_METHOD_NAME}@${S2_METHOD_VERSION}). "Near the resolution limit" uses the measurement method's rule: below ${km2(PARAMS.reliableMinAreaM2)} km², under ${PARAMS.nearLimitPixels} pixels, or uncertainty above ${PARAMS.nearLimitRelativeUncertainty * 100} % of the area.`);
  md.push('- **Elevation:** the body\'s pixel-weighted mean of the Copernicus DEM GLO-30, from the scan record.');
  md.push('- **Links:** the Copernicus Browser link opens the same place and date (true colour; other layers, such as SWIR, are in its layer list). The Google Maps link shows the same place at Google\'s own imagery date.', '');
  md.push('## Provenance', '');
  md.push(`- Scan \`${String(scan._id)}\` (tile ${tile.id}, ${scan.configVersion}, dry run), stored rows \`${rowsVersion}\`, classified under \`${DISCOVERY_CONFIG.version}\` (current label of each body: ${ids.map((id) => `${id} ${bodies.get(id)!.label}`).join(', ')}).`);
  md.push(`- Earth Engine: ${eeRequests} requests (1 for the outlines, ${nChips} chips${eeRequests > nChips + 1 ? `, ${eeRequests - nChips - 1} retries` : ''}), images made ${imagesMadeAt}. Nothing was written to Atlas.`);
  md.push(`- Made ${new Date().toISOString()} with \`npm run review-pack -- --groups "${values.groups}"\`${values.scan ? ` --scan ${values.scan}` : ''}; all numbers and granule IDs are in \`pack.json\`.`, '');
  writeFileSync(join(OUT, 'README.md'), md.join('\n'));
  writeFileSync(join(OUT, 'pack.json'), JSON.stringify({
    scanId: String(scan._id), tileId: tile.id, scanVersion: scan.configVersion, rowsVersion, classificationVersion: DISCOVERY_CONFIG.version, madeAt: new Date().toISOString(), imagesMadeAt, earthEngineRequests: eeRequests,
    vis: CHIP_VIS, dimensions: DIMENSIONS, crs: tileCrs(tile), outlineColors: OUTLINE_COLORS, casing: INK, pixelCheck,
    groups: results.map((p) => ({ name: p.name, ids: p.ids, center: p.center, chipWidthM: 2 * p.halfWidthM, files: p.files, mappedLakesInChip: mappedIn(p), googleMaps: googleMaps(p.center[0], p.center[1]), copernicus: Object.fromEntries(p.dates.map((d) => [d, copernicus(p.center[0], p.center[1], d)])), outlines: Object.fromEntries(p.dates.flatMap((d) => p.ids.map((id) => [`${id}|${d}`, outlines.get(`${id}|${d}`)?.geometry ?? null]))) })),
    bodies: ids.map((id) => { const b = bodies.get(id)!; return { id, bodyKey: b.bodyKey, label: b.label, elevationM: b.elevationM, yearsWithWater: b.years, nearLimitDates: b.nearLimitDates, footprint: footprints.get(b.bodyKey), exactSeasonWater: b.exact.map((r) => ({ date: r.date, areaM2: r.areaM2, sigmaM2: Math.round(r.sigmaM2), waterPixels: r.water, obscuredShare: +r.obscuredShare.toFixed(4), threshold: r.threshold, separability: r.separability, granules: r.sceneIds, productIds: r.productIds })) }; }),
  }, null, 1));
  log(`wrote ${results.reduce((a, p) => a + p.files.length, 0)} chips, README.md and pack.json to ${OUT}; Earth Engine requests: ${eeRequests}`);
} finally {
  await disconnectMongo();
}
process.exit(0);
