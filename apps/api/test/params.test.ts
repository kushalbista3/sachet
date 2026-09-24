import { areaUncertainty, equivalentRadiusM, regionBuffers, PARAMS } from '../src/ee/s2/params.js';

describe('region buffers', () => {
  test('small lakes get the minimum buffers', () => {
    const b = regionBuffers(10_000); // r ≈ 56 m
    expect(b.lakeZoneBufferM).toBe(PARAMS.lakeZoneMinBufferM);
    expect(b.searchBufferM).toBe(PARAMS.searchMinBufferM);
    expect(b.referenceZoneBufferM).toBe(PARAMS.referenceZoneMarginM);
  });

  test('large lakes scale buffers with equivalent radius', () => {
    const area = Math.PI * 1000 ** 2; // r = 1000 m
    const b = regionBuffers(area);
    expect(b.equivalentRadiusM).toBeCloseTo(1000, 9);
    expect(b.lakeZoneBufferM).toBeCloseTo(1000, 9);
    expect(b.searchBufferM).toBeCloseTo(2000, 9);
  });

  test('search region is always larger than the lake zone', () => {
    for (const a of [0, 1e3, 1e5, 1e6, 1e7]) {
      const b = regionBuffers(a);
      expect(b.searchBufferM).toBeGreaterThan(b.lakeZoneBufferM);
    }
  });

  test('equivalent radius of zero or negative area is 0', () => {
    expect(equivalentRadiusM(0)).toBe(0);
    expect(equivalentRadiusM(-5)).toBe(0);
  });
});

describe('area uncertainty', () => {
  test('area is pixel count × pixel area and σ is half a pixel along the perimeter', () => {
    const u = areaUncertainty(10_000, 4_000); // 1 km², 4 km perimeter
    expect(u.areaM2).toBe(1_000_000);
    expect(u.areaUncertaintyM2).toBe(20_000);
    expect(u.nearResolutionLimit).toBe(false);
  });

  test('few pixels are labelled near the resolution limit', () => {
    expect(areaUncertainty(PARAMS.nearLimitPixels - 1, 10).nearResolutionLimit).toBe(true);
  });

  test('high relative uncertainty is labelled near the resolution limit', () => {
    // 200 px = 20,000 m²; a very convoluted 1,000 m perimeter gives σ = 5,000 m² (25%)
    expect(areaUncertainty(200, 1_000).nearResolutionLimit).toBe(true);
  });
});
