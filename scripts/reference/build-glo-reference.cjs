#!/usr/bin/env node
/**
 * Builds apps/web/public/reference/glo-yearly-areas.json: GLO yearly lake areas for every
 * registry lake. Read-only (reads the GLO GeoPackage and the Sachet API; writes one file).
 *
 * Matching: a GLO lake belongs to a registry lake when its representative centre (LONGITUDE/
 * LATITUDE) lies inside the lake's ICIMOD reference outline or within 200 m of it; if several do,
 * the largest is used and the others are listed.
 *
 * Usage (Node >= 22.5 for node:sqlite; the Sachet API must be running):
 *   node scripts/reference/build-glo-reference.cjs \
 *     --gpkg <path to S2_20172024_NTB_GLOID_v1.02.gpkg> \
 *     [--api http://localhost:3099] [--out apps/web/public/reference/glo-yearly-areas.json] \
 *     [--lakes-out apps/api/reference/glo-lakes.json]
 * --lakes-out also writes every GLO lake's centre, years mapped and largest area (used by the
 * discovery scan to report whether GLO mapped a lake where a candidate is).
 *
 * Source: Rawlins et al. (2025), Glacial Lake Observatory (GLO) v1.02, Zenodo,
 * doi:10.5281/zenodo.17802333, CC BY 4.0.
 */
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const { parseArgs } = require('node:util');
// Geometry helpers (no dependencies): rings in lon/lat, distances in a local metric projection.
const rings = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).flat();
const polys = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
const inRing = (x, y, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
const inside = (x, y, g) => polys(g).some((p) => inRing(x, y, p[0]) && !p.slice(1).some((h) => inRing(x, y, h)));
const distM = (x, y, g) => {
  const k = 111320, kx = k * Math.cos((y * Math.PI) / 180);
  let best = Infinity;
  for (const r of rings(g)) for (let i = 1; i < r.length; i++) {
    const ax = (r[i - 1][0] - x) * kx, ay = (r[i - 1][1] - y) * k, bx = (r[i][0] - x) * kx, by = (r[i][1] - y) * k;
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
};
const bbox = (g) => { const xs = rings(g).flat().map((p) => p[0]), ys = rings(g).flat().map((p) => p[1]); return [Math.min(...xs) - 0.01, Math.min(...ys) - 0.01, Math.max(...xs) + 0.01, Math.max(...ys) + 0.01]; };
const { values } = parseArgs({ options: { gpkg: { type: 'string' }, api: { type: 'string', default: 'http://localhost:3099' }, out: { type: 'string', default: path.join(__dirname, '../../apps/web/public/reference/glo-yearly-areas.json') }, 'lakes-out': { type: 'string', default: path.join(__dirname, '../../apps/api/reference/glo-lakes.json') } } });
if (!values.gpkg) { console.error('Usage: node scripts/reference/build-glo-reference.cjs --gpkg <S2_20172024_NTB_GLOID_v1.02.gpkg> [--api URL] [--out FILE]'); process.exit(2); }
const { gpkg, api, out } = values;
const MATCH_BUFFER_M = 200;
(async () => {
  const db = new DatabaseSync(gpkg, { readOnly: true });
  const rows = db.prepare('select GLO_ID id, AREA_YEAR y, AREA a, AREA_UNCERTAINTY u, START_DATE s, END_DATE e, TS_OUTLIER o, LONGITUDE lon, LATITUDE lat from "s2_20172024_ntb_gloid_v1.02"').all();
  const byId = new Map();
  const lakesOut = values['lakes-out'];
  for (const r of rows) (byId.get(r.id) ?? byId.set(r.id, []).get(r.id)).push(r);
  const centres = [...byId.entries()].map(([id, rs]) => ({ id, lon: rs[0].lon, lat: rs[0].lat }));
  const list = await (await fetch(`${api}/api/lakes`)).json();
  const lakes = {};
  const report = [];
  for (const l of list.items) {
    const lake = await (await fetch(`${api}/api/lakes/${l.lakeId}`)).json();
    const g = lake.referenceGeometry;
    const [minX, minY, maxX, maxY] = bbox(g);
    const hits = centres.filter((c) => c.lon >= minX && c.lon <= maxX && c.lat >= minY && c.lat <= maxY && (inside(c.lon, c.lat, g) || distM(c.lon, c.lat, g) <= MATCH_BUFFER_M));
    // Several GLO lakes inside one outline: keep the largest (the main lake), list the others.
    const ranked = hits.map((h) => ({ ...h, maxArea: Math.max(...byId.get(h.id).map((r) => r.a)) })).sort((a, b) => b.maxArea - a.maxArea);
    report.push([l.lakeId, l.name ?? '', ranked.map((h) => `${h.id}(${h.maxArea.toFixed(3)})`).join(' ')]);
    if (!ranked.length) continue;
    const m = ranked[0];
    lakes[l.lakeId] = {
      gloId: m.id,
      otherGloIdsInOutline: ranked.slice(1).map((h) => h.id),
      years: byId.get(m.id).sort((a, b) => a.y - b.y).map((r) => ({ year: r.y, areaKm2: +r.a.toFixed(5), uncertaintyKm2: r.u, window: [r.s, r.e], outlier: r.o === 'TRUE' })),
    };
  }
  const file = {
    source: 'Glacial Lake Observatory (GLO), Sentinel-2 annual lake outlines 2017–2024, v1.02',
    citation: 'Rawlins, L., Watson, C. S., Bhambri, R., Khadka, N., & Chand, M. B. (2025). Datasets supporting - Glacial Lake Observatory (GLO): A dataset of glacial lakes in Nepal and transboundary catchments (2017–2024) [Data set]. Zenodo. https://doi.org/10.5281/zenodo.17802333. CC BY 4.0.',
    file: 'S2_20172024_NTB_GLOID_v1.02.gpkg (fields AREA_YEAR, AREA, AREA_UNCERTAINTY, START_DATE, END_DATE, TS_OUTLIER)',
    matching: 'A GLO lake is matched to a registry lake when its representative centre (LONGITUDE/LATITUDE) lies inside the registry lake\'s ICIMOD (2020) reference outline buffered by 200 m; if several do, the largest is used and the others are listed.',
    extractedAt: new Date().toISOString().slice(0, 10),
    lakes,
  };
  fs.writeFileSync(out, JSON.stringify(file, null, 1) + '\n');
  // All GLO lakes (for the discovery scan's cross-check).
  const allLakes = [...byId.entries()].map(([id, rs]) => ({ id, lon: rs[0].lon, lat: rs[0].lat, years: [...new Set(rs.map((r) => r.y))].sort(), maxAreaKm2: +Math.max(...rs.map((r) => r.a)).toFixed(5) }));
  fs.mkdirSync(path.dirname(lakesOut), { recursive: true });
  fs.writeFileSync(lakesOut, JSON.stringify({ source: file.source, citation: file.citation, note: 'Representative centre (LONGITUDE/LATITUDE), years with an outline, and largest yearly area of every GLO lake.', lakes: allLakes }) + '\n');
  console.log(`wrote ${allLakes.length} GLO lake centres to ${lakesOut}`);
  for (const r of report) console.log(r.join('\t'));
  console.log(`matched ${Object.keys(lakes).length} of ${list.items.length} registry lakes; wrote ${out}`);
})();
