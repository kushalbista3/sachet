/** Overview summary and latest-stored status (read-only endpoints). Synthetic data only. */
import mongoose from 'mongoose';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { MeasurementModel } from '../src/models/measurement.model.js';
import { MeasurementMarkModel } from '../src/models/measurementMark.model.js';
import { clearOverviewCache, latestMeasurementStored, overviewSummary } from '../src/services/overview.service.js';
import { clearDb, createInventoryLake, square, startDb, stopDb } from './helpers/db.js';

let rs: MongoMemoryReplSet;
beforeAll(async () => { rs = await startDb(); });
afterAll(async () => stopDb(rs));
beforeEach(async () => { await clearDb(); clearOverviewCache(); });

const rec = (lakeId: string, iso: string, km2: number | null, extra: Record<string, unknown> = {}) => ({
  meta: { lakeId, sensor: 'S2' }, acquiredAt: new Date(iso + 'T05:00:00Z'), sceneId: 's-' + lakeId + iso,
  areaM2: km2 == null ? null : km2 * 1e6,
  uncertainty: km2 == null ? null : { pixelCount: km2 * 1e4, resolutionM: 10, edgeResolutionM: 20, areaUncertaintyM2: 10000, nearResolutionLimit: false },
  threshold: km2 == null ? null : { index: 'MNDWI', value: 0.2, method: 'otsu', bufferM: 150 },
  method: { name: 's2-mndwi-otsu', version: '1.2.0', params: {} },
  maskedFractions: { cloud: km2 == null ? 1 : 0, cloudShadow: 0, snowIce: 0, terrainShadow: 0, noData: 0, layover: null, radarShadow: null },
  status: km2 == null ? 'obscured' : 'ok', reason: km2 == null ? 'cloud' : null, reasons: km2 == null ? ['cloud'] : [],
  flags: { touchesBufferEdge: false, touchesMask: false, indexDisagreement: false },
  waterGeometry: km2 == null ? null : square(0, 0, 0.001), areaBound: km2 == null ? null : 'exact',
  ...extra,
});

test('per lake: records, history built, last clear, latest area (invalid records excluded), open flags', async () => {
  await createInventoryLake('GL000001E00001N', square(0, 0, 0.002));
  await createInventoryLake('GL000002E00002N', square(0.1, 0.1, 0.002));
  await MeasurementModel.insertMany([
    rec('GL000001E00001N', '2016-06-01', 1.0),
    rec('GL000001E00001N', '2026-08-01', 1.2),
    rec('GL000001E00001N', '2026-09-01', null),
    rec('GL000001E00001N', '2026-09-10', 9.9), // marked invalid below: must not be "latest"
    rec('GL000002E00002N', '2023-10-01', 0.5), // test measurement only: history not built
  ]);
  const bad = await MeasurementModel.findOne({ sceneId: 's-GL000001E00001N2026-09-10' }).lean();
  await MeasurementMarkModel.create({ measurementId: bad!._id, lakeId: 'GL000001E00001N', kind: 'invalid', reason: 'test', markedAt: new Date(), markedBy: 'test' });
  await mongoose.connection.db!.collection('growth_flags').insertOne({ lakeId: 'GL000001E00001N', type: 'sustained_growth', status: 'flagged_for_review', reasons: ['x'], periodStart: new Date('2021-05-01'), periodEnd: new Date('2025-11-30'), evidence: {}, thresholds: {}, ruleSet: 'r', method: { name: 's2-mndwi-otsu', version: '1.2.0' } });

  const s = await overviewSummary(new Date('2026-09-25T00:00:00Z'));
  const a = s.lakes.find((l) => l.lakeId === 'GL000001E00001N')!;
  const b = s.lakes.find((l) => l.lakeId === 'GL000002E00002N')!;
  expect(a).toMatchObject({ records: 3, historyBuilt: true, lastClear: '2026-08-01', daysSinceLastClear: 54 });
  expect(a.latest).toMatchObject({ areaM2: 1.2e6, status: 'ok', bound: 'exact' });
  expect(a.flags).toHaveLength(1);
  expect(a.referenceGeometry).toBeTruthy();
  expect(b).toMatchObject({ records: 1, historyBuilt: false, flags: [] });
  expect(s).toMatchObject({ recentClearDays: 60, candidates: { total: 0 } });
});

test('latest measurement stored: newest record by creation time, null when none', async () => {
  expect(await latestMeasurementStored()).toBeNull();
  await MeasurementModel.insertMany([rec('GL000001E00001N', '2020-06-01', 1.0)]);
  await new Promise((r) => setTimeout(r, 1100));
  await MeasurementModel.insertMany([rec('GL000001E00001N', '2019-06-01', 1.0)]); // older acquisition, stored later
  const l = await latestMeasurementStored();
  expect(l).toMatchObject({ lakeId: 'GL000001E00001N', sceneId: 's-GL000001E00001N2019-06-01' });
  expect(Date.now() - Date.parse(l!.storedAt)).toBeLessThan(10_000);
});
