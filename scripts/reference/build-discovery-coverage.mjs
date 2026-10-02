#!/usr/bin/env node
/**
 * Reference file for the "Limits and coverage" page: the known (GLO) lakes that Sachet's discovery
 * scan did not re-find in the Imja test area, each with what the stored record of its body shows,
 * and the lake the Purepu scans did not locate. Built from run reports that already exist (they
 * are git-ignored, so each is named with its SHA-256); nothing is measured, scanned or estimated
 * here, and no database or Earth Engine is used.
 *
 *   node scripts/reference/build-discovery-coverage.mjs [outFile]
 *
 * The REASON a lake was not re-found is not derived here: it is the reason recorded in
 * docs/HANDOVER.md when the scan was analysed, quoted by line. The counts next to it are read
 * from the reclassification report, so a reader can check the reason against them.
 * Output: apps/web/public/reference/discovery-coverage.json (docs/pitch-numbers.md section 13).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const OUT = resolve(process.argv[2] ?? 'apps/web/public/reference/discovery-coverage.json');
const RUNS = 'runs/discovery/';
const used = [];
function read(file, what) {
  const raw = readFileSync(file);
  used.push({ file, sha256: createHash('sha256').update(raw).digest('hex'), what });
  return JSON.parse(raw.toString('utf8'));
}

const reclass = read(`${RUNS}reclass-v050.json`, 'Offline reclassification of the Imja scan under discovery-scan 0.5.0: which GLO lakes are re-found (recall), and each removed body with the filter that removed it and its date counts.');
const analysis = read(`${RUNS}report-v040.json`, 'Analysis of the Imja scan: for each GLO lake, the scan bodies within 200 m of its centre.');
const imja = read(`${RUNS}imja-v050-queue.json`, 'The Imja scan that sent its candidates to the review queue (2 Oct 2026): tile, dates, the locating check against GLO.');
const purepu = read(`${RUNS}purepu-v050.json`, 'The Purepu full-imagery scan (dry run): tile, dates, the locating check against GLO.');
const config = JSON.parse(readFileSync('apps/api/config/discovery.json', 'utf8'));

/**
 * Why each lake was not re-found, as recorded when the scans were analysed (docs/HANDOVER.md).
 * Quoted, never derived: the builder stops if this list and the report's list of lakes differ.
 */
const RECORDED = {
  not_separable: { lines: '536-539', text: 'Water and land could not be separated on its clear dates.', lakes: ['GLO_86.94233_27.79598', 'GLO_86.86355_27.75997', 'GLO_86.89786_27.88618', 'GLO_86.93415_27.82376', 'GLO_86.86723_27.91465'] },
  merged_body: { lines: '540-541', text: 'Located only as part of one large merged body next to Imja Tsho, which has no water date.', lakes: ['GLO_86.90105_27.91115', 'GLO_86.89353_27.90669', 'GLO_86.90625_27.90963'] },
  frozen: { lines: '542', text: 'Frozen on almost every clear date.', lakes: ['GLO_86.95857_27.83629'] },
  no_water_under_current_rules: { lines: '532-535, 543', text: 'An earlier match rested on land counted as water. Under the current zone and threshold floor, the body it was matched through has no water date.', lakes: ['GLO_86.81678_27.94078', 'GLO_86.82226_27.95', 'GLO_86.84394_27.88666'] },
  winter_only: { lines: '694-699', text: 'Its only water-like dates are in December–April, when the lake is ice-covered. No May–November date is clear, unfrozen and separable.', lakes: ['GLO_86.79328_27.89079'] },
};
const reasonOf = new Map(Object.entries(RECORDED).flatMap(([key, r]) => r.lakes.map((id) => [id, { key, ...r }])));

const fail = (msg) => { console.error(`build-discovery-coverage: ${msg}`); process.exit(1); };
const notRefound = reclass.recall.lakes.filter((l) => !l.found);
const recorded = [...reasonOf.keys()].sort(), reported = notRefound.map((l) => l.gloId).sort();
if (JSON.stringify(recorded) !== JSON.stringify(reported)) fail(`the lakes with a recorded reason differ from the report's not-re-found lakes:\n  recorded ${recorded.join(', ')}\n  report   ${reported.join(', ')}`);
if (imja.tile.id !== reclass.tileId) fail(`tile mismatch: ${imja.tile.id} vs ${reclass.tileId}`);

const removed = new Map(reclass.removed.map((b) => [b.id, b]));
const gloOf = (scan) => new Map(scan.locatingCheck.glo.lakes.map((l) => [l.gloId, l]));
const imjaGlo = gloOf(imja);
const datesUsed = imja.scenes.used;

/**
 * The body's date counts under 0.5.0. Each date used has exactly one state, and the report counts
 * every state but one: a clear, unfrozen, separable date with no water of measurable size. That
 * count is therefore the dates used minus the others (0 for every body at a lake's centre here).
 */
function bodyRecord(hit) {
  const b = removed.get(hit.id);
  if (!b) fail(`body ${hit.id} is not among the removed bodies of ${RUNS}reclass-v050.json`);
  const s = b.summary;
  const counted = {
    exactSeasonWater: s.exactSeasonWaterScenes, lowerBoundSeasonWater: s.seasonWaterScenes - s.exactSeasonWaterScenes, iceCoveredWinter: s.iceCoveredScenes,
    frozen: s.frozenScenes, partlyFrozen: s.partlyFrozenScenes, obscured: s.obscuredScenes, notSeparable: s.notSeparableScenes, noResult: s.noResultScenes,
  };
  const clearNoWater = datesUsed - Object.values(counted).reduce((a, n) => a + n, 0);
  if (clearNoWater < 0) fail(`body ${hit.id}: its date counts add up to more than the ${datesUsed} dates used`);
  return { id: hit.id, distanceM: hit.m, removedBy: b.removedBy, yearsWithWater: s.yearsWithWater, dates: { ...counted, clearNoWater } };
}

const lakes = notRefound.map((l) => {
  const where = imjaGlo.get(l.gloId), hits = analysis.recall.find((x) => x.gloId === l.gloId)?.hits ?? [];
  if (!where) fail(`${l.gloId} is not in the scan's GLO list`);
  if (!hits.length) fail(`${l.gloId}: no scan body within 200 m in ${RUNS}report-v040.json`);
  const why = reasonOf.get(l.gloId);
  return {
    gloId: l.gloId, lon: where.lon, lat: where.lat, maxAreaKm2: where.maxAreaKm2, elevationM: Math.round(where.elevationM),
    reason: why.key, reasonText: why.text, reasonSource: `docs/HANDOVER.md:${why.lines}`,
    // bodies at the lake's centre first
    bodies: hits.map(bodyRecord).sort((a, b) => a.distanceM - b.distanceM || a.id.localeCompare(b.id, 'en', { numeric: true })),
  };
}).sort((a, b) => Object.keys(RECORDED).indexOf(a.reason) - Object.keys(RECORDED).indexOf(b.reason) || b.maxAreaKm2 - a.maxAreaKm2);

const tile = (scan, name) => {
  const t = scan.tile, g = scan.locatingCheck.glo;
  // a quarter-degree tile on a sphere of the Earth's mean radius, at the tile's middle latitude
  const R = 6371.0088, rad = Math.PI / 180, mid = (t.south + t.north) / 2;
  return {
    name, tileId: t.id, bbox: [t.west, t.south, t.east, t.north], scanId: scan.scanId, sentToReview: !scan.dryRun,
    widthKm: Math.round(R * Math.cos(mid * rad) * (t.east - t.west) * rad * 10) / 10, heightKm: Math.round(R * (t.north - t.south) * rad * 10) / 10,
    datesUsed: scan.scenes.used,
    glo: { minAreaKm2: g.minAreaKm2, matchBufferM: g.matchBufferM, inTile: g.inTile, located: g.found },
  };
};

const imjaTile = tile(imja, 'Imja test area');
const purepuTile = tile(purepu, 'Purepu test area');
const out = {
  builtAt: new Date().toISOString(),
  note: 'Known lakes of the Glacial Lake Observatory (GLO) that Sachet\'s discovery scan did not re-find or did not locate, in the two test areas scanned so far. Built by scripts/reference/build-discovery-coverage.mjs from existing run reports; nothing is measured here. "Located" means a scan body lies within the match distance of the GLO lake\'s centre; "re-found" means that body was flagged for review by the scan, or is a registry lake.',
  gloSource: 'Rawlins et al. (2025), Glacial Lake Observatory v1.02, doi:10.5281/zenodo.17802333, CC BY 4.0',
  rules: reclass.classificationVersion,
  sources: [...used, { file: 'docs/HANDOVER.md', lines: '532-543, 694-699', what: 'The recorded reason each lake was not re-found.' }, { file: 'apps/api/config/discovery.json', what: 'Scan limits (tile size, elevation range, smallest measurable water, decision season).' }],
  limits: {
    tileSizeDeg: config.tileSizeDeg.value, minElevationM: config.minElevationM.value, maxElevationM: config.maxElevationM.value,
    minAreaKm2: config.minAreaM2.value / 1e6, decisionSeasonMonths: config.decisionSeasonMonths.value, glacierAdjacencyM: config.glacier.value.adjacencyM,
  },
  tiles: [
    { ...imjaTile, glo: { ...imjaTile.glo, refound: reclass.recall.found, of: reclass.recall.of, notRefound: lakes } },
    { ...purepuTile, glo: { ...purepuTile.glo, notLocated: purepu.locatingCheck.glo.missed.map((m) => ({ gloId: m.gloId, lon: m.lon, lat: m.lat, maxAreaKm2: m.maxAreaKm2, elevationM: Math.round(m.elevationM) })) } },
  ],
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(out, null, 1)}\n`);
console.log(`${OUT}\n  ${imjaTile.name}: ${out.tiles[0].glo.refound} of ${out.tiles[0].glo.of} GLO lakes re-found, ${lakes.length} not (${Object.entries(RECORDED).map(([k, r]) => `${k} ${r.lakes.length}`).join(', ')}); ${imjaTile.glo.located} of ${imjaTile.glo.inTile} located`);
console.log(`  ${purepuTile.name}: ${purepuTile.glo.located} of ${purepuTile.glo.inTile} GLO lakes located, ${out.tiles[1].glo.notLocated.length} not`);
for (const l of lakes) console.log(`  ${l.gloId} ${l.maxAreaKm2} km² ${l.elevationM} m | ${l.reason} | ${l.bodies.map((b) => `${b.id}@${b.distanceM}m ${b.removedBy} ${JSON.stringify(b.dates)}`).join(' ; ')}`);
