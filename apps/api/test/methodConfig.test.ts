import { readFileSync } from 'node:fs';
import { isGrowthEligible } from '@sachet/shared';
import { METHOD_CONFIG, METHOD_NAME, METHOD_VERSION, PARAMS, parseMethodConfig } from '../src/ee/s2/params.js';

const raw = JSON.parse(readFileSync(new URL('../config/s2-method.json', import.meta.url), 'utf8'));

describe('method config (config/s2-method.json)', () => {
  test('is for the method version the code implements', () => {
    expect(METHOD_CONFIG.method).toMatchObject({ name: METHOD_NAME, version: METHOD_VERSION });
    expect(METHOD_VERSION).toBe('1.2.0');
  });

  test('every threshold is marked provisional and states its basis', () => {
    for (const [name, t] of Object.entries(METHOD_CONFIG.thresholds)) {
      expect({ name, status: t.status }).toEqual({ name, status: 'provisional' });
      expect(t.basis.length).toBeGreaterThan(20);
    }
  });

  test('thresholds flow into the method parameters', () => {
    expect(PARAMS.otsu.minSeparability).toBe(0.8);
    expect(PARAMS.snowIceNirMin).toBe(METHOD_CONFIG.thresholds.snowIceNirMin.value);
    expect(PARAMS.degradedSwirMedianMin).toBe(METHOD_CONFIG.thresholds.degradedSwirMedianMin.value);
    expect(PARAMS.primaryIndex).toBe('MNDWI');
    expect(PARAMS.edgeResolutionM).toBe(20);
    expect(PARAMS.lakeIceInteriorInsetM).toBe(METHOD_CONFIG.thresholds.lakeIceInteriorInsetM.value);
    expect(PARAMS.lakeIceMinInteriorFraction).toBe(0.5);
    expect(PARAMS.obscuringMaxFraction).toBe(METHOD_CONFIG.thresholds.obscuringMaxFraction.value);
  });

  test('a config for another method version is refused (thresholds cannot change silently)', () => {
    expect(() => parseMethodConfig({ ...raw, method: { ...raw.method, version: '1.1.1' } })).toThrow(/bump both together/);
  });

  test('a threshold not marked provisional is refused', () => {
    const bad = structuredClone(raw);
    bad.thresholds.snowIceNirMin.status = 'final';
    expect(() => parseMethodConfig(bad)).toThrow();
  });
});

describe('growth eligibility', () => {
  const measured = { status: 'ok' as const, reason: null, uncertainty: null, areaM2: 1_000_000, quality: { degraded: false, swirMedian: 0.006, swirThreshold: 0.03 } };
  test('a clear measured area is eligible', () => expect(isGrowthEligible(measured)).toBe(true));
  test('degraded observations are excluded by default', () => {
    const degraded = { ...measured, quality: { ...measured.quality, degraded: true, swirMedian: 0.08 } };
    expect(isGrowthEligible(degraded)).toBe(false);
    expect(isGrowthEligible(degraded, { includeDegraded: true })).toBe(true);
  });
  test('records without an area are never eligible', () => {
    expect(isGrowthEligible({ status: 'obscured', areaM2: null, quality: null, reason: 'cloud', uncertainty: null })).toBe(false);
    expect(isGrowthEligible({ status: 'failed', areaM2: null, quality: null, reason: 'no_water_detected', uncertainty: null })).toBe(false);
  });
  test('1.0.0 records (no quality field) are eligible when measured', () => {
    expect(isGrowthEligible({ status: 'partial', areaM2: 5, quality: undefined, reason: null, uncertainty: null })).toBe(true);
  });
});

describe('experimental source options', () => {
  test('default source is the method’s own: Level-2A with SCL', async () => {
    const { DEFAULT_SOURCE, collectionFor } = await import('../src/ee/s2/params.js');
    expect(DEFAULT_SOURCE).toEqual({ collection: 'L2A', cloudMask: 'SCL' });
    expect(collectionFor(DEFAULT_SOURCE)).toBe('COPERNICUS/S2_SR_HARMONIZED');
    expect(collectionFor({ collection: 'L1C', cloudMask: 'CS_PLUS' })).toBe('COPERNICUS/S2_HARMONIZED');
  });
  test('Level-1C with SCL is refused (L1C has no SCL layer)', async () => {
    const { collectionFor } = await import('../src/ee/s2/params.js');
    expect(() => collectionFor({ collection: 'L1C', cloudMask: 'SCL' })).toThrow(/no SCL/);
  });
});
