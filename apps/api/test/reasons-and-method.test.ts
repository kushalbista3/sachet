/** Follow-ups to 1.2.0: every no-area reason is recorded (primary first); only the current method feeds analysis. */
import { CURRENT_METHOD, isCurrentMethod, isGrowthEligible } from '@sachet/shared';
import { sceneGate } from '../src/ee/s2/decide.js';
import type { ZoneMaskStats } from '../src/ee/s2/masking.js';
import { METHOD_NAME, METHOD_VERSION } from '../src/ee/s2/params.js';
import { MeasurementModel } from '../src/models/measurement.model.js';

const clear: ZoneMaskStats = { cloud: 0, cloudShadow: 0, snowIce: 0, terrainShadow: 0, noData: 0, anyMasked: 0, obscuring: 0 };

describe('all reasons are recorded, primary first', () => {
  test('Lower Barun 7 Jan 2023: terrain shadow primary, lake ice secondary (both stored)', () => {
    const referenceZone = { ...clear, terrainShadow: 0.16, anyMasked: 0.16, obscuring: 0.16 };
    expect(sceneGate({ covered: true, referenceZone, interiorLakeIce: 0.97 })).toMatchObject({
      status: 'obscured', reason: 'terrain_shadow', reasons: ['terrain_shadow', 'lake_ice'],
    });
  });

  test('several hiding masks over the limit are all listed, dominant first then largest', () => {
    const referenceZone = { ...clear, cloud: 0.6, terrainShadow: 0.2, noData: 0.15, anyMasked: 0.9, obscuring: 0.9 };
    expect(sceneGate({ covered: true, referenceZone, interiorLakeIce: null })?.reasons).toEqual(['cloud', 'terrain_shadow', 'no_data']);
  });

  test('a mask below the limit on its own is not listed', () => {
    const referenceZone = { ...clear, cloud: 0.3, terrainShadow: 0.05, anyMasked: 0.35, obscuring: 0.35 };
    expect(sceneGate({ covered: true, referenceZone, interiorLakeIce: null })?.reasons).toEqual(['cloud']);
  });

  test('not covered is primary and other conditions still follow', () => {
    const referenceZone = { ...clear, cloud: 0.5, anyMasked: 0.5, obscuring: 0.5 };
    expect(sceneGate({ covered: false, referenceZone, interiorLakeIce: 0.8 })).toMatchObject({
      status: 'failed', reason: 'not_covered', reasons: ['not_covered', 'cloud', 'lake_ice'],
    });
  });

  test('a clear, frozen lake has lake_ice alone', () => {
    expect(sceneGate({ covered: true, referenceZone: clear, interiorLakeIce: 0.9 })?.reasons).toEqual(['lake_ice']);
  });

  test('the model requires reasons[0] to be the primary reason', async () => {
    const base = {
      meta: { lakeId: 'L', sensor: 'S2' }, acquiredAt: new Date(), sceneId: 's', status: 'obscured', reason: 'terrain_shadow',
      method: { name: 'x', version: '1', params: {} },
      maskedFractions: { cloud: 0, cloudShadow: 0, snowIce: 0, terrainShadow: 0, noData: 0, layover: null, radarShadow: null },
      flags: { touchesBufferEdge: false, touchesMask: false, indexDisagreement: false },
    };
    await expect(new MeasurementModel({ ...base, reasons: ['terrain_shadow', 'lake_ice'] }).validate()).resolves.toBeUndefined();
    await expect(new MeasurementModel({ ...base, reasons: ['lake_ice', 'terrain_shadow'] }).validate()).rejects.toThrow(/primary/);
  });
});

describe('only the current method feeds time series and growth', () => {
  test('CURRENT_METHOD is the engine’s method', () => {
    expect(CURRENT_METHOD).toEqual({ name: METHOD_NAME, version: METHOD_VERSION });
  });
  const ok = { status: 'ok' as const, reason: null, areaM2: 1.7e6, quality: null, uncertainty: null };
  test('a 1.0.0 record is excluded, a 1.2.0 record is included', () => {
    expect(isCurrentMethod({ method: { name: 's2-ndwi-otsu', version: '1.0.0' } })).toBe(false);
    expect(isGrowthEligible({ ...ok, method: { name: 's2-ndwi-otsu', version: '1.0.0' } })).toBe(false);
    expect(isGrowthEligible({ ...ok, method: { name: 's2-mndwi-otsu', version: '1.2.0' } })).toBe(true);
  });
});

describe('reasons of records stored before the reasons list existed', () => {
  test('are read as [primary reason]; ok records stay empty', async () => {
    const { reasonsOf } = await import('@sachet/shared');
    expect(reasonsOf({ reason: 'terrain_shadow', reasons: [] })).toEqual(['terrain_shadow']);
    expect(reasonsOf({ reason: 'terrain_shadow' })).toEqual(['terrain_shadow']);
    expect(reasonsOf({ reason: null, reasons: [] })).toEqual([]);
    expect(reasonsOf({ reason: 'terrain_shadow', reasons: ['terrain_shadow', 'lake_ice'] })).toEqual(['terrain_shadow', 'lake_ice']);
  });
});
