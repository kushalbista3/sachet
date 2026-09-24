import { MeasurementModel } from '../src/models/measurement.model.js';

const base = {
  meta: { lakeId: 'L1', sensor: 'S2' },
  acquiredAt: new Date('2024-01-01T05:00:00Z'),
  sceneId: 'scene',
  method: { name: 's2-ndwi-otsu', version: '1.0.0', params: {} },
  maskedFractions: { cloud: 0, cloudShadow: 0, snowIce: 0, terrainShadow: 0, noData: 0, layover: null, radarShadow: null },
  cloudFraction: 0,
  flags: { touchesBufferEdge: false, touchesMask: false, indexDisagreement: false },
};
const area = {
  areaM2: 20_000,
  uncertainty: { pixelCount: 200, resolutionM: 10, areaUncertaintyM2: 1_500, nearResolutionLimit: false },
  threshold: { index: 'NDWI', value: 0.05, method: 'otsu', bufferM: 150 },
  waterGeometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
};

const errorsOf = async (doc: Record<string, unknown>) => {
  try {
    await new MeasurementModel(doc).validate();
    return null;
  } catch (e) {
    return Object.keys((e as { errors: Record<string, unknown> }).errors);
  }
};

describe('Measurement validation', () => {
  test('ok record with area, uncertainty, threshold and polygon is valid', async () => {
    expect(await errorsOf({ ...base, ...area, status: 'ok', reason: null })).toBeNull();
  });

  test('ok record without uncertainty is rejected', async () => {
    expect(await errorsOf({ ...base, ...area, uncertainty: null, status: 'ok', reason: null })).toContain('areaM2');
  });

  test('ok record without a polygon is rejected', async () => {
    expect(await errorsOf({ ...base, ...area, waterGeometry: null, status: 'ok', reason: null })).toContain('areaM2');
  });

  test('obscured record with a reason and no area is valid', async () => {
    expect(await errorsOf({ ...base, status: 'obscured', reason: 'cloud' })).toBeNull();
  });

  test('obscured record carrying an area is rejected (never store an estimate)', async () => {
    expect(await errorsOf({ ...base, ...area, status: 'obscured', reason: 'cloud' })).toContain('areaM2');
  });

  test('a record without an area must say why', async () => {
    expect(await errorsOf({ ...base, status: 'failed', reason: null })).toContain('reason');
  });

  test('a record with an area must not carry a reason', async () => {
    expect(await errorsOf({ ...base, ...area, status: 'partial', reason: 'cloud' })).toContain('reason');
  });

  test('masked fractions outside 0–1 are rejected', async () => {
    const maskedFractions = { ...base.maskedFractions, cloud: 1.5 };
    expect(await errorsOf({ ...base, maskedFractions, status: 'obscured', reason: 'cloud' })).toContain('maskedFractions.cloud');
  });
});
