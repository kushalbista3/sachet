/**
 * npm run repeat-locate -- [--lake <lakeId> | --lon <deg> --lat <deg>] [--from 2021-01-01] [--to 2021-07-01] [--n 3] [--parallel]
 * Reproducibility check: runs one locate chunk of the discovery scan n times with identical
 * inputs and prints outline count, pixel total and a hash of the (sorted) outlines per run,
 * plus the catalog versions read. Identical hashes = same inputs gave the same output.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { ensureEarthEngine, evaluate } from '../ee/earthEngine.service.js';
import { inputVersions, listTileDates, locateBodies } from '../ee/discovery/scanTile.js';
import { LakeModel } from '../models/lake.model.js';
import { DISCOVERY_CONFIG as C, tileGrid } from '../services/discovery.service.js';

const { values } = parseArgs({
  options: {
    lake: { type: 'string', default: 'GL086925E27898N' }, lon: { type: 'string' }, lat: { type: 'string' },
    from: { type: 'string', default: '2021-01-01' }, to: { type: 'string', default: '2021-07-01' },
    n: { type: 'string', default: '3' }, parallel: { type: 'boolean', default: false }, dump: { type: 'string' },
  },
});
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
let lon = Number(values.lon), lat = Number(values.lat);
if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
  await connectMongo();
  const l = await LakeModel.findOne({ lakeId: values.lake }, { centroid: 1 }).lean();
  await disconnectMongo();
  if (!l) throw new Error(`No lake ${values.lake}`);
  [lon, lat] = l.centroid.coordinates as [number, number];
}
await ensureEarthEngine();
const tile = tileGrid(lon, lat);
const L = C.locating.value;
const from = values.from!, to = values.to!;
// Same chunk as the scan: window starts every windowStepDays from 2016-01-01, dates up to windowDays after the chunk.
const all = await listTileDates(evaluate, tile, from, addDays(to, L.windowDays));
const usable = all.filter((d) => (d.minCloudyPercent ?? 0) < C.sceneCloudyMax.value);
const windows: [string, string][] = [];
for (let ws = '2016-01-01'; ws < to; ws = addDays(ws, L.windowStepDays)) if (ws >= from) windows.push([ws, addDays(ws, L.windowDays)]);
const minPixels = Math.ceil((0.5 * C.minAreaM2.value) / C.detectionScaleM.value ** 2);
console.log(JSON.stringify({ tile: tile.id, chunk: `${from}..${to}`, dates: usable.length, inputs: (({ byScene: _b, ...summary }) => summary)(await inputVersions(evaluate, usable.flatMap((d) => d.sceneIds))) }));
const one = async (i: number) => {
  const t0 = Date.now();
  const r = await locateBodies(evaluate, tile, usable, { minElevationM: C.minElevationM.value, scaleM: C.detectionScaleM.value, seedMndwiMin: L.seedMndwiMin, nirMax: L.nirMax, windows, minSeedScenes: L.minSeedScenes, minSeedShare: L.minSeedShare, minPixels });
  const keys = r.bodies.map((b) => JSON.stringify(b.geometry, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e7) / 1e7 : v))).sort();
  if (values.dump) writeFileSync(`${values.dump}-${i + 1}.txt`, keys.join('\n'));
  const hash = createHash('sha256').update(keys.join('\n')).digest('hex').slice(0, 12);
  console.log(JSON.stringify({ run: i + 1, outlines: r.bodies.length, tooSmall: r.tooSmall, pixels: Math.round(r.bodies.reduce((a, b) => a + b.pixels, 0)), outlineHash: hash, seconds: Math.round((Date.now() - t0) / 1000) }));
};
const n = Number(values.n);
if (values.parallel) await Promise.all(Array.from({ length: n }, (_, i) => one(i)));
else for (let i = 0; i < n; i++) await one(i);
process.exit(0);
