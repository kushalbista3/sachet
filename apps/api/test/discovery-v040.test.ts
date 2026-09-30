/** discovery-scan 0.4.0 rules (discovery only). SYNTHETIC geometries near 0°N 0°E. */
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { DISCOVERY_CONFIG, footprintOf, waterDecision, zoneOf } from '../src/services/discovery.service.js';
import { findRegistryLakesAt, findRegistryLakesTouchingOutline } from '../src/services/registry.service.js';
import { areaM2 } from '../src/registry/geometry.js';
import { clearDb, createInventoryLake, square, startDb, stopDb } from './helpers/db.js';

describe('discovery-scan 0.4.0 settings', () => {
  test('config: the four 0.4.0 settings (unchanged in 0.5.0)', () => {
    expect(DISCOVERY_CONFIG.version).toBe('discovery-scan@0.5.0'); // 0.5.0 changed classification only; the 0.4.0 settings stay
    expect(DISCOVERY_CONFIG.zoneBufferM.value).toBe(75);
    expect(DISCOVERY_CONFIG.minWaterThreshold.value).toBe(0);
    expect(DISCOVERY_CONFIG.maxElevationM.value).toBe(5850);
    expect(DISCOVERY_CONFIG.registryOverlap.value).toBe('outline');
  });
  test('zone = footprint + a fixed 75 m ring (not ~4x the footprint), reproducible', () => {
    const fp = footprintOf(square(0, 0, 0.003)); // ~0.4 km2, equivalent radius ~360 m
    const z = zoneOf(fp);
    expect(JSON.stringify(zoneOf(fp))).toBe(JSON.stringify(z));
    const r = Math.sqrt(areaM2(fp) / Math.PI);
    expect(areaM2(z)).toBeGreaterThan(areaM2(fp));
    expect(areaM2(z)).toBeLessThan(Math.PI * (r + 90) ** 2); // ~ (r + 75 m)^2, far below (2r)^2
  });
  test('threshold floor: a date below MNDWI 0 is not a water decision', () => {
    expect(waterDecision(null)).toBe(false);
    expect(waterDecision(undefined)).toBe(false);
    expect(waterDecision(-0.01)).toBe(false);
    expect(waterDecision(0)).toBe(true);
    expect(waterDecision(0.25)).toBe(true);
  });
});

describe('registry filter by OUTLINE (not monitored region)', () => {
  let rs: MongoMemoryReplSet;
  beforeAll(async () => { rs = await startDb(); });
  afterAll(async () => { await stopDb(rs); });
  beforeEach(async () => { await clearDb(); await createInventoryLake('REG', square(0, 0, 0.002)); });
  test('a body touching the outline is the registry lake', async () => {
    expect((await findRegistryLakesTouchingOutline(square(0.0025, 0, 0.001))).map((h) => h.lakeId)).toEqual(['REG']);
  });
  test('a separate lake ~300 m away is kept, although it lies in the monitored region', async () => {
    const nearby = square(0.0055, 0, 0.0005); // edge ~280 m from the outline
    expect((await findRegistryLakesAt(nearby)).map((h) => h.lakeId)).toEqual(['REG']); // the old rule dropped it
    expect(await findRegistryLakesTouchingOutline(nearby)).toEqual([]);
  });
  test('a MultiPolygon body counts if any of its outlines touches', async () => {
    const body = { type: 'MultiPolygon', coordinates: [square(0.0055, 0, 0.0005).coordinates, square(0.0015, 0, 0.0008).coordinates] } as never;
    expect((await findRegistryLakesTouchingOutline(body)).map((h) => h.lakeId)).toEqual(['REG']);
  });
});
