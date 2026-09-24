import { decide, type DecisionInput } from '../src/ee/s2/decide.js';
import {
  SCL_MASK_CLASSES,
  dominantMaskReason,
  sanitizeFraction,
  sclMaskReason,
  toOpticalMaskedFractions,
  type ZoneMaskStats,
} from '../src/ee/s2/masking.js';
import type { OtsuResult } from '../src/ee/s2/otsu.js';
import { PARAMS } from '../src/ee/s2/params.js';

const clear: ZoneMaskStats = { cloud: 0, cloudShadow: 0, snowIce: 0, sclSnowLabel: 0, terrainShadow: 0, noData: 0, anyMasked: 0, obscuring: 0 };
const separable: OtsuResult = { threshold: 0.05, separability: 0.85, lowerFraction: 0.7, upperFraction: 0.3, totalCount: 5000, separable: true };
const clearScene: DecisionInput = { covered: true, referenceZone: clear, otsu: separable, waterPixelCount: 2000, touchesBufferEdge: false, touchesMask: false };

describe('SCL mask classes', () => {
  test.each([
    [0, 'noData'],
    [1, 'noData'],
    [3, 'cloudShadow'],
    [8, 'cloud'],
    [9, 'cloud'],
    [10, 'cloud'],
    [11, 'snowIce'],
  ])('class %i is masked as %s', (scl, reason) => {
    expect(sclMaskReason(scl)).toBe(reason);
  });

  test.each([2, 4, 5, 6, 7])('class %i is usable (dark area and water are never masked by SCL)', (scl) => {
    expect(sclMaskReason(scl)).toBeNull();
  });

  test('every masked class maps to exactly one reason', () => {
    const all = Object.values(SCL_MASK_CLASSES).flat();
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('masked fractions', () => {
  test('optical records mark SAR-only masks as not applicable (null), not zero', () => {
    const f = toOpticalMaskedFractions({ ...clear, cloud: 0.2 });
    expect(f.layover).toBeNull();
    expect(f.radarShadow).toBeNull();
    expect(f.cloud).toBe(0.2);
  });

  test('dominant reason picks the largest fraction', () => {
    expect(dominantMaskReason({ ...clear, cloud: 0.1, snowIce: 0.4, anyMasked: 0.45 })).toBe('snow_ice');
    expect(dominantMaskReason({ ...clear, terrainShadow: 0.3, anyMasked: 0.3 })).toBe('terrain_shadow');
  });

  test('dominant reason ties resolve in a fixed order', () => {
    expect(dominantMaskReason({ ...clear, cloud: 0.2, cloudShadow: 0.2, anyMasked: 0.4 })).toBe('cloud');
  });

  test('sanitizeFraction clamps and treats missing values as fully masked', () => {
    expect(sanitizeFraction(0.3)).toBe(0.3);
    expect(sanitizeFraction(1.0000001)).toBe(1);
    expect(sanitizeFraction(-0.1)).toBe(0);
    expect(sanitizeFraction(null)).toBe(1);
    expect(sanitizeFraction(undefined)).toBe(1);
    expect(sanitizeFraction(Number.NaN)).toBe(1);
  });
});

describe('decide', () => {
  test('clear scene with a resolved lake is ok with an area', () => {
    expect(decide(clearScene)).toEqual({ status: 'ok', reason: null, hasArea: true, stoppedAt: 'complete' });
  });

  test('footprint not covering the search region fails as not_covered', () => {
    expect(decide({ ...clearScene, covered: false })).toMatchObject({ status: 'failed', reason: 'not_covered', hasArea: false });
  });

  test('obscuring fraction above the limit is obscured with the dominant reason and no area', () => {
    const referenceZone = { ...clear, cloud: 0.35, cloudShadow: 0.05, anyMasked: 0.4, obscuring: 0.4 };
    expect(decide({ ...clearScene, referenceZone })).toMatchObject({ status: 'obscured', reason: 'cloud', hasArea: false });
  });

  test('obscuring fraction exactly at the limit is still a clear observation', () => {
    const f = PARAMS.obscuringMaxFraction;
    const referenceZone = { ...clear, cloud: f, anyMasked: f, obscuring: f };
    expect(decide({ ...clearScene, referenceZone }).status).toBe('ok');
  });

  test('terrain shadow over the lake is obscured by terrain_shadow', () => {
    const referenceZone = { ...clear, terrainShadow: 0.5, anyMasked: 0.5, obscuring: 0.5 };
    expect(decide({ ...clearScene, referenceZone })).toMatchObject({ status: 'obscured', reason: 'terrain_shadow' });
  });

  test('obscuration is decided before the threshold is needed', () => {
    const referenceZone = { ...clear, cloud: 1, anyMasked: 1, obscuring: 1 };
    expect(decide({ covered: true, referenceZone }).status).toBe('obscured');
  });
});

describe('lake ice (judged over the interior: outline part shrunk inward)', () => {
  test('most of the interior bright in NIR → lake_ice record with no area', () => {
    const d = decide({ ...clearScene, interiorLakeIce: PARAMS.lakeIceMinInteriorFraction });
    expect(d).toMatchObject({ status: 'obscured', reason: 'lake_ice', hasArea: false });
  });

  test('less than most of the interior bright → not frozen, measured (as partial ice cover since 1.2.0)', () => {
    expect(decide({ ...clearScene, interiorLakeIce: PARAMS.lakeIceMinInteriorFraction - 0.01 })).toMatchObject({ status: 'partial', reason: 'partial_ice_cover', hasArea: true });
  });

  test('bright shoreline pixels (outline + 30 m) never make an open lake frozen or obscured', () => {
    // 60% of the reference zone bright in NIR (snowIce masked), but the interior is open water
    const referenceZone = { ...clear, snowIce: 0.6, anyMasked: 0.6, obscuring: 0 };
    expect(decide({ ...clearScene, referenceZone, interiorLakeIce: 0.02 })).toMatchObject({ status: 'ok', hasArea: true });
  });

  test('icebergs: SCL snow label on the water does not obscure the lake (counted as overrides instead)', () => {
    const referenceZone = { ...clear, sclSnowLabel: 0.9, obscuring: 0 };
    expect(decide({ ...clearScene, referenceZone, interiorLakeIce: 0.02 })).toMatchObject({ status: 'ok', hasArea: true });
  });

  test('with the NIR rule off (null) there is no lake-ice test', () => {
    expect(decide({ ...clearScene, interiorLakeIce: null })).toMatchObject({ status: 'ok' });
  });

  test('legacy behaviour (override off): the SCL snow label obscures and is reported as snow_ice', () => {
    const referenceZone = { ...clear, snowIce: 0.9, sclSnowLabel: 0.9, anyMasked: 0.9, obscuring: 0.9 };
    expect(decide({ ...clearScene, referenceZone, snowLabelObscures: true })).toMatchObject({ status: 'obscured', reason: 'snow_ice' });
  });
});

describe('decide (continued)', () => {
  test('non-separable histogram fails without an area', () => {
    const otsu = { ...separable, separable: false, failure: 'low_separability' as const };
    expect(decide({ ...clearScene, otsu })).toMatchObject({ status: 'failed', reason: 'threshold_not_separable', hasArea: false });
  });

  test('no water connected to the reference geometry fails as no_water_detected, never an area of zero', () => {
    expect(decide({ ...clearScene, waterPixelCount: 0 })).toMatchObject({ status: 'failed', reason: 'no_water_detected', hasArea: false });
  });

  test('fewer pixels than the resolution floor is below_resolution without an area', () => {
    const d = decide({ ...clearScene, waterPixelCount: PARAMS.belowResolutionPixels - 1 });
    expect(d).toMatchObject({ status: 'below_resolution', reason: 'below_resolution', hasArea: false });
    expect(decide({ ...clearScene, waterPixelCount: PARAMS.belowResolutionPixels }).status).toBe('ok');
  });

  test.each([
    [{ touchesBufferEdge: true, touchesMask: false }],
    [{ touchesBufferEdge: false, touchesMask: true }],
    [{ touchesBufferEdge: true, touchesMask: true }],
  ])('water touching the buffer edge or a mask is partial with an area (%o)', (flags) => {
    expect(decide({ ...clearScene, ...flags })).toEqual({ status: 'partial', reason: null, hasArea: true, stoppedAt: 'complete' });
  });
});
