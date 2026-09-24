/**
 * Regression tests for the two bugs fixed in method 1.1.1. Both fail on 1.1.0.
 */
import { decide, sceneGate } from '../src/ee/s2/decide.js';
import type { ZoneMaskStats } from '../src/ee/s2/masking.js';
import { parseDelineation } from '../src/ee/s2/parse.js';

const clear: ZoneMaskStats = { cloud: 0, cloudShadow: 0, snowIce: 0, sclSnowLabel: 0, terrainShadow: 0, noData: 0, anyMasked: 0, obscuring: 0 };

describe('bug 1: a cloudy lake must never be recorded as frozen', () => {
  // Real case: Lower Barun, 6 Jul 2023 — 99% cloud, cloud is bright in NIR (interior 94% "bright").
  test('cloud over the lake is reported as cloud even when the interior is bright in NIR', () => {
    const referenceZone = { ...clear, cloud: 0.99, anyMasked: 0.99, obscuring: 0.99 };
    const d = sceneGate({ covered: true, referenceZone, interiorLakeIce: 0.94, snowLabelObscures: false });
    expect(d).toMatchObject({ status: 'obscured', reason: 'cloud' });
  });

  test('terrain shadow over the lake is reported as terrain shadow, not ice', () => {
    const referenceZone = { ...clear, terrainShadow: 0.4, anyMasked: 0.4, obscuring: 0.4 };
    expect(sceneGate({ covered: true, referenceZone, interiorLakeIce: 0.9, snowLabelObscures: false })).toMatchObject({ reason: 'terrain_shadow' });
  });

  test('a clear, bright interior is still lake ice', () => {
    expect(sceneGate({ covered: true, referenceZone: clear, interiorLakeIce: 0.9, snowLabelObscures: false })).toMatchObject({ reason: 'lake_ice' });
  });
});

describe('bug 2: "touches masked pixels" must be read from Earth Engine 1/0 as well as true/false', () => {
  // ee.Number(...).gt(0) evaluates to 1 or 0, not true/false.
  test('1 is true, 0 is false', () => {
    expect(parseDelineation({ touchesMask: 1, touchesBufferEdge: 1 })).toMatchObject({ touchesMask: true, touchesBufferEdge: true });
    expect(parseDelineation({ touchesMask: 0, touchesBufferEdge: 0 })).toMatchObject({ touchesMask: false, touchesBufferEdge: false });
  });

  test('booleans still work', () => {
    expect(parseDelineation({ touchesMask: true, touchesBufferEdge: false })).toMatchObject({ touchesMask: true, touchesBufferEdge: false });
  });

  test('water bordering a mask becomes partial, not ok', () => {
    const d = parseDelineation({ pixelCount: 500, touchesMask: 1, touchesBufferEdge: 0 });
    const otsu = { threshold: 0.2, separability: 0.9, lowerFraction: 0.7, upperFraction: 0.3, totalCount: 1000, separable: true };
    expect(decide({ covered: true, referenceZone: clear, otsu, waterPixelCount: d.pixelCount, touchesMask: d.touchesMask, touchesBufferEdge: d.touchesBufferEdge }).status).toBe('partial');
  });
});

describe('interior ice is measured over clear pixels only (1.1.1)', () => {
  test('cloud pixels in the interior never count as ice', async () => {
    const { clearInteriorIceFraction } = await import('../src/ee/s2/masking.js');
    // interior: 5% clear, all of it dark → 0 ice, however bright the cloud is
    expect(clearInteriorIceFraction(0, 0.05)).toBe(0);
    // interior: 60% clear, 45% bright-and-clear → 75% of the clear interior is ice
    expect(clearInteriorIceFraction(0.45, 0.6)).toBeCloseTo(0.75, 12);
    // fully obscured interior → no ice evidence
    expect(clearInteriorIceFraction(0, 0)).toBe(0);
    expect(clearInteriorIceFraction(undefined, null)).toBe(0);
  });
});
