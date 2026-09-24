/** Method 1.2.0 (second round): snow/ice = NIR AND snow index; shoreline counts only masks that hide water; lower bounds. */
import { compareAreas, isGrowthEligible } from '@sachet/shared';
import { isSnowIcePixel } from '../src/ee/s2/masking.js';
import { PARAMS } from '../src/ee/s2/params.js';
import { parseShoreline } from '../src/ee/s2/parse.js';
import { shorelineTruncated } from '../src/ee/s2/quality.js';

describe('snow/ice needs bright NIR AND a high snow index', () => {
  test('provisional thresholds come from config', () => {
    expect(PARAMS.snowIceNirMin).toBe(0.25);
    expect(PARAMS.snowIceNdsiMin).toBe(0.4);
  });
  // Values measured in the Imja Tsho check (medians): 17 Jan 2024 frozen lake B8 0.467, NDSI 0.801;
  // 16 Jul 2023 silty water labelled snow by SCL: B8 0.201, NDSI 0.572.
  test('snow-covered lake ice is snow/ice', () => expect(isSnowIcePixel(0.467, 0.801, PARAMS)).toBe(true));
  test('silty summer water is not (dark in NIR)', () => expect(isSnowIcePixel(0.201, 0.572, PARAMS)).toBe(false));
  test('vegetation is not (bright NIR, negative snow index)', () => expect(isSnowIcePixel(0.35, -0.3, PARAMS)).toBe(false));
  test('bright dry moraine is not (bright NIR, snow index near 0)', () => expect(isSnowIcePixel(0.3, 0.05, PARAMS)).toBe(false));
});

describe('shoreline: only masks that can hide water count', () => {
  test('bright snow/ice on the land around the lake is recorded but does not make the lake partial', () => {
    // The 1.2.0 draft counted this and marked every clear autumn big lake partial.
    const s = parseShoreline({ blocking: 0.03, cloud: 0, cloudShadow: 0, terrainShadow: 0.03, noData: 0, snowIceInOutline: 0, snowIceOnLand: 0.4 })!;
    expect(s.byType.snowIceOnLand).toBe(0.4);
    expect(shorelineTruncated(s.maskedShare)).toBe(false);
  });
  test('terrain shadow over more than 10% of the shoreline is a legitimate partial', () => {
    const s = parseShoreline({ blocking: 0.11, cloud: 0, cloudShadow: 0, terrainShadow: 0.11, noData: 0, snowIceInOutline: 0, snowIceOnLand: 0.2 })!;
    expect(shorelineTruncated(s.maskedShare)).toBe(true);
  });
});

describe('partial areas are lower bounds', () => {
  const exact = (a: number, u = 10_000) => ({ areaM2: a, uncertaintyM2: u, bound: 'exact' as const });
  const lower = (a: number, u = 10_000) => ({ areaM2: a, uncertaintyM2: u, bound: 'lower_bound' as const });

  test('partial measurements stay eligible for growth analysis', () => {
    expect(isGrowthEligible({ status: 'partial', reason: null, areaM2: 1e6, quality: null, uncertainty: null })).toBe(true);
  });
  test('a lower bound above an exact earlier area shows an increase', () => {
    expect(compareAreas(exact(1_000_000), lower(1_100_000))).toBe('increase');
  });
  test('a lower bound below an earlier area can never show a decrease (water may be hidden)', () => {
    expect(compareAreas(exact(1_000_000), lower(800_000))).toBe('inconclusive');
  });
  test('an increase cannot be claimed over an earlier lower bound', () => {
    expect(compareAreas(lower(1_000_000), exact(1_100_000))).toBe('inconclusive');
  });
  test('an exact later area below an earlier lower bound is a decrease', () => {
    expect(compareAreas(lower(1_000_000), exact(900_000))).toBe('decrease');
  });
  test('two exact areas within their uncertainty: no detectable change', () => {
    expect(compareAreas(exact(1_000_000), exact(1_015_000))).toBe('no_detectable_change');
  });
  test('two exact areas apart beyond their uncertainty: increase / decrease', () => {
    expect(compareAreas(exact(1_000_000), exact(1_030_000))).toBe('increase');
    expect(compareAreas(exact(1_000_000), exact(970_000))).toBe('decrease');
  });
});
