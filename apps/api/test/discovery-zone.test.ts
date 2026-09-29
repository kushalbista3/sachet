/** Phase 4.6b pilot: the Otsu zone built from a "typical water" core. SYNTHETIC geometries near 0°N 0°E. */
import { footprintOf, MIN_CORE_AREA_M2, zoneFixedBuffer, zoneFromCore, zoneOf } from '../src/services/discovery.service.js';
import { areaM2 } from '../src/registry/geometry.js';
import { square } from './helpers/db.js';

describe('zone from a typical-water core', () => {
  const core = square(0, 0, 0.001); // ~222 m × 222 m ≈ 0.049 km²
  test('no core, or a core below 0.01 km², keeps the current zone (null)', () => {
    expect(zoneFromCore(null)).toBeNull();
    const tiny = square(0, 0, 0.0004); // ~0.008 km²
    expect(areaM2(tiny)).toBeLessThan(MIN_CORE_AREA_M2);
    expect(zoneFromCore(tiny)).toBeNull();
  });
  test('the zone is the usual rule applied to core + 30 m, and it is reproducible', () => {
    const z = zoneFromCore(core)!;
    expect(z).toEqual(zoneOf(footprintOf(core)));
    expect(JSON.stringify(zoneFromCore(square(0, 0, 0.001)))).toBe(JSON.stringify(z));
    // buffer = max(150 m, equivalent radius of the core footprint): the zone is several times the core
    expect(areaM2(z)).toBeGreaterThan(3 * areaM2(core));
  });
  test('a smaller core gives a smaller zone than the largest located outline would', () => {
    const largestOutline = square(0, 0, 0.004); // a wet margin 4× wider than the lake
    expect(areaM2(zoneFromCore(core)!)).toBeLessThan(areaM2(zoneOf(footprintOf(largestOutline))) / 4);
  });
});

describe('zone with a fixed ring (second pilot)', () => {
  test('footprint + 75 m: much smaller than the default zone for a large footprint, and reproducible', () => {
    const fp = footprintOf(square(0, 0, 0.003)); // ~0.4 km² footprint, equivalent radius ~360 m
    const z = zoneFixedBuffer(fp);
    expect(JSON.stringify(zoneFixedBuffer(fp))).toBe(JSON.stringify(z));
    expect(areaM2(z)).toBeGreaterThan(areaM2(fp));
    expect(areaM2(z)).toBeLessThan(areaM2(zoneOf(fp)) / 2);
  });
});
