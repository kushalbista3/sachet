/** Method 1.2.0: shoreline-share partial flag, partial ice cover, small-lake quality. */
import { isGrowthEligible } from '@sachet/shared';
import { decide } from '../src/ee/s2/decide.js';
import type { ZoneMaskStats } from '../src/ee/s2/masking.js';
import { PARAMS } from '../src/ee/s2/params.js';
import { parseShoreline } from '../src/ee/s2/parse.js';
import { qualityDecision, shorelineTruncated } from '../src/ee/s2/quality.js';
import { MeasurementModel } from '../src/models/measurement.model.js';

const clear: ZoneMaskStats = { cloud: 0, cloudShadow: 0, snowIce: 0, terrainShadow: 0, noData: 0, anyMasked: 0, obscuring: 0 };
const otsu = { threshold: 0.2, separability: 0.9, lowerFraction: 0.7, upperFraction: 0.3, totalCount: 1000, separable: true };
const scene = { covered: true, referenceZone: clear, otsu, waterPixelCount: 10_000 };

describe('1. partial only when masked pixels cover more than a share of the shoreline', () => {
  test('threshold is 10% (provisional) and strictly "more than"', () => {
    expect(PARAMS.shorelineMaskedMaxShare).toBe(0.1);
    expect(shorelineTruncated(0.1)).toBe(false);
    expect(shorelineTruncated(0.1001)).toBe(true);
  });

  test('a few masked pixels on a long shoreline (the 1.1.1 case) stay ok', () => {
    expect(decide({ ...scene, touchesMask: shorelineTruncated(0.03) }).status).toBe('ok');
  });

  test('cloud over a quarter of the shoreline is partial', () => {
    expect(decide({ ...scene, touchesMask: shorelineTruncated(0.25) }).status).toBe('partial');
  });

  test('the ring means from Earth Engine become the stored share and per-type breakdown', () => {
    const s = parseShoreline({ blocking: 0.14, cloud: 0.02, cloudShadow: 0, terrainShadow: 0.09, noData: 0, snowIceInOutline: 0.05, snowIceOnLand: 0.3 });
    expect(s).toEqual({ maskedShare: 0.14, byType: { cloud: 0.02, cloudShadow: 0, terrainShadow: 0.09, noData: 0, snowIceInOutline: 0.05, snowIceOnLand: 0.3 } });
    expect(parseShoreline(null)).toBeNull();
  });
});

describe('2. partial ice cover', () => {
  test('interior ice above 5% (and below "most") is partial with reason partial_ice_cover, area kept', () => {
    expect(decide({ ...scene, interiorLakeIce: 0.06 })).toEqual({ status: 'partial', reason: 'partial_ice_cover', reasons: ['partial_ice_cover'], hasArea: true, stoppedAt: 'complete' });
    // Real case: Thulagi 24 Feb 2023, 38% of the clear interior bright
    expect(decide({ ...scene, interiorLakeIce: 0.38 })).toMatchObject({ status: 'partial', reason: 'partial_ice_cover' });
  });

  test('at or below 5% it is open water', () => {
    expect(decide({ ...scene, interiorLakeIce: 0.05 }).status).toBe('ok');
  });

  test('most of the interior is still lake ice with no area', () => {
    expect(decide({ ...scene, interiorLakeIce: 0.5 })).toMatchObject({ status: 'obscured', reason: 'lake_ice', hasArea: false });
  });

  test('partial ice cover is never used for growth flags, even when opting in to other exclusions', () => {
    const m = { status: 'partial' as const, reason: 'partial_ice_cover' as const, areaM2: 1e6, quality: null, uncertainty: null };
    expect(isGrowthEligible(m)).toBe(false);
    expect(isGrowthEligible(m, { includeDegraded: true, includeNearResolutionLimit: true })).toBe(false);
  });

  test('the model accepts partial + partial_ice_cover and rejects that reason on ok', async () => {
    const base = {
      meta: { lakeId: 'L', sensor: 'S2' }, acquiredAt: new Date(), sceneId: 's', areaM2: 1000,
      uncertainty: { pixelCount: 10, resolutionM: 10, areaUncertaintyM2: 100, nearResolutionLimit: false },
      threshold: { index: 'MNDWI', value: 0.2, method: 'otsu', bufferM: 150 },
      method: { name: 'x', version: '1', params: {} },
      maskedFractions: { cloud: 0, cloudShadow: 0, snowIce: 0, terrainShadow: 0, noData: 0, layover: null, radarShadow: null },
      flags: { touchesBufferEdge: false, touchesMask: false, indexDisagreement: false },
      waterGeometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
    };
    await expect(new MeasurementModel({ ...base, status: 'partial', reason: 'partial_ice_cover' }).validate()).resolves.toBeUndefined();
    await expect(new MeasurementModel({ ...base, status: 'ok', reason: 'partial_ice_cover' }).validate()).rejects.toThrow(/reason/);
    await expect(new MeasurementModel({ ...base, status: 'partial', reason: 'cloud' }).validate()).rejects.toThrow(/reason/);
  });
});

describe('3. small lakes: SWIR on interior pixels only; near the resolution limit instead of degraded', () => {
  const big = { areaM2: 1e6, interiorSwirPixels: 2000, nearLimitByUncertainty: false, degradedRuleOn: true };

  test('a lake under 0.028 km² is near the resolution limit and never degraded', () => {
    // Real case: the Karnali lake at 0.024–0.028 km² had SWIR 0.038–0.047 from shoreline mixing
    const q = qualityDecision({ ...big, areaM2: 24_000, interiorSwirPixels: 5, interiorSwirMedian: 0.045 });
    expect(q).toMatchObject({ nearResolutionLimit: true, degraded: false, swirBasis: 'not_evaluated_near_resolution_limit', swirMedian: null });
    expect(q.nearResolutionReasons).toContain('below_reliable_area');
  });

  test('interior pixels present but fewer than the minimum → SWIR not assessed, never degraded', () => {
    // Real case: Tsho Rolpa 30 Aug 2023 — 12 "interior" pixels (from an inverted shrunk polygon) gave SWIR 0.0925
    const q = qualityDecision({ ...big, interiorSwirPixels: PARAMS.swirMinInteriorPixels - 1, interiorSwirMedian: 0.0925 });
    expect(q).toMatchObject({ degraded: false, swirBasis: 'not_assessed_too_few_interior_pixels', nearResolutionLimit: false });
    expect(qualityDecision({ ...big, interiorSwirPixels: PARAMS.swirMinInteriorPixels, interiorSwirMedian: 0.0925 }).degraded).toBe(true);
  });

  test('a lake with no interior pixels is near the resolution limit', () => {
    const q = qualityDecision({ ...big, areaM2: 40_000, interiorSwirPixels: 0, interiorSwirMedian: null });
    expect(q).toMatchObject({ nearResolutionLimit: true, degraded: false });
    expect(q.nearResolutionReasons).toContain('no_interior_pixels');
  });

  test('a larger lake is judged on interior SWIR: high → degraded, low → not', () => {
    expect(qualityDecision({ ...big, interiorSwirMedian: 0.037 })).toMatchObject({ degraded: true, swirBasis: 'interior_water', nearResolutionLimit: false });
    expect(qualityDecision({ ...big, interiorSwirMedian: 0.008 })).toMatchObject({ degraded: false, nearResolutionLimit: false });
  });

  test('exactly 0.028 km² is not below the reliable size', () => {
    expect(qualityDecision({ ...big, areaM2: 28_000, interiorSwirMedian: 0.01 }).nearResolutionReasons).not.toContain('below_reliable_area');
  });

  test('near-resolution-limit lakes are excluded from growth flags by default, with opt-in', () => {
    const m = { status: 'ok' as const, reason: null, areaM2: 24_000, quality: null, uncertainty: { pixelCount: 240, resolutionM: 10, areaUncertaintyM2: 1, nearResolutionLimit: true } };
    expect(isGrowthEligible(m)).toBe(false);
    expect(isGrowthEligible(m, { includeNearResolutionLimit: true })).toBe(true);
  });
});
