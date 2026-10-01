#!/usr/bin/env node
/**
 * River lines and the Rasuwagadhi place for the Purepu case-study map, from OpenStreetMap (two
 * small Overpass API requests; Node >= 22 for fetch). Map data only: every `waterway=river` way inside
 * the frame is written as mapped. Nothing is selected, joined, extended or computed, and no flow
 * path is derived (that is a later, separate experiment).
 *
 *   node scripts/reference/build-purepu-rivers.mjs [outFile]
 *
 * Output (default apps/web/public/story/purepu-rivers.geojson): a GeoJSON FeatureCollection with
 * one LineString per OSM way (its OSM id and name tags) and one Point per OSM object whose name
 * matches Rasuwagadhi, plus the query, the time fetched and the licence.
 * © OpenStreetMap contributors, Open Database Licence (ODbL) 1.0.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const OUT = resolve(process.argv[2] ?? 'apps/web/public/story/purepu-rivers.geojson');
const ENDPOINT = 'https://overpass-api.de/api/interpreter';
/** south, west, north, east: the lake site (28.4026 N, 85.6467 E) to Rasuwagadhi, with a margin. */
const BBOX = [28.2, 85.3, 28.47, 85.72];
const PLACE = 'Rasuwa.?ga[dr]h?i|रसुवागढी';
/** Two small requests: one combined query with the name search timed out at the gateway (HTTP 504, 2 Oct 2026). */
const RIVERS_QUERY = `[out:json][timeout:25];way["waterway"="river"](${BBOX.join(',')});out tags geom;`;
const PLACES_QUERY = `[out:json][timeout:25];(node["name"~"${PLACE}",i](${BBOX.join(',')});node["name:en"~"${PLACE}",i](${BBOX.join(',')});way["name"~"${PLACE}",i](${BBOX.join(',')});way["name:en"~"${PLACE}",i](${BBOX.join(',')}););out tags geom;`;

const r5 = (v) => Math.round(v * 1e5) / 1e5;
const names = (t = {}) => Object.fromEntries(Object.entries(t).filter(([k]) => k === 'name' || k.startsWith('name:')));

let attempts = 0;
/** The public instance answers some requests with HTTP 504 (gateway timeout); retry up to twice, 15 s apart. */
async function overpass(label, query) {
  for (let attempt = 1; ; attempt++) {
    attempts++;
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Sachet/0.1 (glacial lake screening; one-off reference fetch)' },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (res.ok) return res.json();
    const detail = `Overpass API (${label}): HTTP ${res.status}`;
    if (attempt > 2) throw new Error(detail);
    console.log(`${detail}; retry ${attempt} of 2 in 15 s`);
    await new Promise((r) => setTimeout(r, 15_000));
  }
}
const riverData = await overpass('rivers', RIVERS_QUERY);
const placeData = await overpass('places', PLACES_QUERY);
const data = { osm3s: riverData.osm3s, elements: [...(riverData.elements ?? []), ...(placeData.elements ?? [])] };

const rivers = [];
const places = [];
const seen = new Set();
for (const e of data.elements ?? []) {
  if (seen.has(`${e.type}/${e.id}`)) continue;
  seen.add(`${e.type}/${e.id}`);
  const t = e.tags ?? {};
  if (e.type === 'way' && t.waterway === 'river' && Array.isArray(e.geometry)) {
    rivers.push({ type: 'Feature', properties: { kind: 'river', osm: `way/${e.id}`, ...names(t) }, geometry: { type: 'LineString', coordinates: e.geometry.map((p) => [r5(p.lon), r5(p.lat)]) } });
  } else if (Object.values(names(t)).some((n) => new RegExp(PLACE, 'i').test(n))) {
    // a node has its own position; a way or relation is placed at the centre of its bounds
    const lon = e.lon ?? (e.bounds ? (e.bounds.minlon + e.bounds.maxlon) / 2 : null);
    const lat = e.lat ?? (e.bounds ? (e.bounds.minlat + e.bounds.maxlat) / 2 : null);
    if (lon == null || lat == null) continue;
    const kind = ['place', 'barrier', 'historic', 'tourism', 'amenity', 'highway', 'boundary', 'office', 'building'].filter((k) => t[k]).map((k) => `${k}=${t[k]}`).join(', ');
    places.push({ type: 'Feature', properties: { kind: 'place', osm: `${e.type}/${e.id}`, tags: kind || null, positionFrom: e.lon != null ? 'node' : 'centre of bounds', ...names(t) }, geometry: { type: 'Point', coordinates: [r5(lon), r5(lat)] } });
  }
}
rivers.sort((a, b) => a.properties.osm.localeCompare(b.properties.osm));
places.sort((a, b) => a.properties.osm.localeCompare(b.properties.osm));

const out = {
  type: 'FeatureCollection',
  source: 'OpenStreetMap, via the Overpass API',
  licence: '© OpenStreetMap contributors, Open Database Licence (ODbL) 1.0, https://www.openstreetmap.org/copyright',
  note: 'Map data only: every waterway=river way inside the frame, as mapped. Nothing selected, joined, extended or computed; no flow path.',
  endpoint: ENDPOINT,
  queries: [RIVERS_QUERY, PLACES_QUERY],
  bbox: { south: BBOX[0], west: BBOX[1], north: BBOX[2], east: BBOX[3] },
  osmBase: data.osm3s?.timestamp_osm_base ?? null,
  fetchedAt: new Date().toISOString(),
  features: [...rivers, ...places],
};
mkdirSync(dirname(OUT), { recursive: true });
const text = JSON.stringify(out) + '\n';
writeFileSync(OUT, text);

const byName = new Map();
for (const f of rivers) { const n = f.properties['name:en'] ?? f.properties.name ?? '(no name)'; byName.set(n, (byName.get(n) ?? 0) + 1); }
console.log(`rivers: ${rivers.length} ways, ${rivers.reduce((a, f) => a + f.geometry.coordinates.length, 0)} vertices; by name: ${[...byName].map(([n, c]) => `${n} (${c})`).join('; ')}`);
for (const p of places) console.log(`place: ${p.properties.osm} ${JSON.stringify(Object.fromEntries(Object.entries(p.properties).filter(([k]) => k.startsWith('name'))))} ${p.properties.tags ?? ''} at ${p.geometry.coordinates[1]} N, ${p.geometry.coordinates[0]} E (${p.properties.positionFrom})`);
console.log(`OSM data as of ${out.osmBase}; ${attempts} Overpass requests; wrote ${OUT} (${(Buffer.byteLength(text) / 1024).toFixed(1)} KB)`);
