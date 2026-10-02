/** The read-only comparisons behind `npm run queue-check` (pure functions; made-up bodies). */
import { checkQueue, compareBodyKeys, compareScanToReport, reuseVerdict, type QueueEntry, type ReportCandidate, type ScanCandidate } from '../src/services/queueCheck.js';

const summary = (over: Record<string, unknown> = {}) => ({
  waterScenes: 8, seasonWaterScenes: 9, exactSeasonWaterScenes: 8, iceCoveredScenes: 1, frozenScenes: 100, partlyFrozenScenes: 50, obscuredScenes: 200, notSeparableScenes: 3, noResultScenes: 0,
  yearsWithWater: [2019, 2021, 2023], firstWater: '2019-05-08', lastWater: '2023-09-14', nearGlacier: true,
  run: { length: 2, from: '2023-08-15', to: '2023-09-14', firstAreaM2: 18254, lastAreaM2: 26536, growthM2: 8282, combinedSigmaM2: 11253.6, growing: false },
  ...over,
});
const inReport = (id: string, bodyKey: string, over: Partial<ReportCandidate> = {}): ReportCandidate => ({ id, bodyKey, type: 'STABLE_NEW', inventory: 'in_glo_not_registry', summary: summary(), evidenceDates: ['2019-07-17', '2021-05-22', '2023-09-14'], ...over });
const inScan = (bodyId: string, candidateId: string | null, over: Partial<ScanCandidate> = {}): ScanCandidate => ({ bodyId, type: 'STABLE_NEW', inventory: 'in_glo_not_registry', candidateId, outcomes: candidateId ? ['created', 'appended'] : [], observations: 3, summary: summary(), evidenceDates: ['2019-07-17', '2021-05-22', '2023-09-14'], ...over });

describe('before the scan: would the stored rows be reused?', () => {
  const stored = [{ bodyId: 'B1', bodyKey: 'k1' }, { bodyId: 'B2', bodyKey: 'k2' }, { bodyId: 'B3', bodyKey: 'k3' }];

  test('the same geometry keys: go, whatever the scan-local ids', () => {
    const keys = compareBodyKeys([{ bodyId: 'B1', bodyKey: 'k1' }, { bodyId: 'B3', bodyKey: 'k2' }, { bodyId: 'B2', bodyKey: 'k3' }], stored);
    expect(keys).toMatchObject({ located: 3, stored: 3, matched: 3, newBodies: [], goneBodies: [] });
    expect(keys.renumbered).toEqual([{ bodyKey: 'k2', storedId: 'B2', locatedId: 'B3' }, { bodyKey: 'k3', storedId: 'B3', locatedId: 'B2' }]);
    expect(reuseVerdict(keys, 0, 10)).toEqual({ go: true, reasons: [] });
    expect(reuseVerdict(keys, 10, 10).go).toBe(true);
  });

  test('one new body shape, one body not located again, or too many changed dates: stop', () => {
    const keys = compareBodyKeys([{ bodyId: 'B1', bodyKey: 'k1' }, { bodyId: 'B2', bodyKey: 'k2' }, { bodyId: 'B3', bodyKey: 'k9' }], stored);
    expect(keys.newBodies).toEqual([{ bodyId: 'B3', bodyKey: 'k9' }]);
    expect(keys.goneBodies).toEqual([{ bodyId: 'B3', bodyKey: 'k3' }]);
    const v = reuseVerdict(keys, 0, 10);
    expect(v.go).toBe(false);
    expect(v.reasons).toHaveLength(2);
    const same = compareBodyKeys(stored, stored);
    expect(reuseVerdict(same, 11, 10)).toEqual({ go: false, reasons: ['11 dates need recomputing (limit 10)'] });
  });
});

describe('after the scan: classification against the reclassification report', () => {
  const followed = [{ bodyId: 'B11', bodyKey: 'k1' }, { bodyId: 'B12', bodyKey: 'k2' }, { bodyId: 'B13', bodyKey: 'k3' }, { bodyId: 'B14', bodyKey: 'k4' }];

  test('bodies are joined by geometry key, not by id; identical bodies have no differences', () => {
    const c = compareScanToReport([inReport('B1', 'k1'), inReport('B2', 'k2')], [inScan('B11', 'c1'), inScan('B12', 'c2')], followed);
    expect(c.bodies.map((b) => [b.reportId, b.scanId, b.differences.length])).toEqual([['B1', 'B11', 0], ['B2', 'B12', 0]]);
    expect(c.counts).toMatchObject({ identical: 2, withDifferences: 0, report: { candidates: 2, byType: { STABLE_NEW: 2 } }, scan: { candidates: 2, byInventory: { in_glo_not_registry: 2 } } });
    expect(c.onlyInScan).toEqual([]);
    expect(c.onlyInReport).toEqual([]);
  });

  test('every differing field is listed with both values', () => {
    const c = compareScanToReport(
      [inReport('B1', 'k1')],
      [inScan('B11', 'c1', { type: 'EMERGING', inventory: 'not_in_glo_or_registry', summary: summary({ yearsWithWater: [2019, 2021, 2023, 2026], run: { ...summary().run, growing: true } }), evidenceDates: ['2019-07-17'] })],
      followed,
    );
    expect(c.bodies[0]!.differences).toEqual([
      { field: 'type', report: 'STABLE_NEW', scan: 'EMERGING' },
      { field: 'inventory', report: 'in_glo_not_registry', scan: 'not_in_glo_or_registry' },
      { field: 'summary.yearsWithWater', report: [2019, 2021, 2023], scan: [2019, 2021, 2023, 2026] },
      { field: 'summary.run.growing', report: false, scan: true },
      { field: 'evidenceDates', report: ['2019-07-17', '2021-05-22', '2023-09-14'], scan: ['2019-07-17'] },
    ]);
    expect(c.counts).toMatchObject({ identical: 0, withDifferences: 1 });
  });

  test('candidates on one side only are named', () => {
    const c = compareScanToReport([inReport('B1', 'k1'), inReport('B3', 'k3'), inReport('B9', 'k9')], [inScan('B11', 'c1'), inScan('B14', 'c4')], followed);
    expect(c.onlyInScan).toEqual([{ bodyId: 'B14', bodyKey: 'k4', type: 'STABLE_NEW', inventory: 'in_glo_not_registry' }]);
    expect(c.onlyInReport).toEqual([
      { id: 'B3', bodyKey: 'k3', type: 'STABLE_NEW', inventory: 'in_glo_not_registry', followed: true },
      { id: 'B9', bodyKey: 'k9', type: 'STABLE_NEW', inventory: 'in_glo_not_registry', followed: false },
    ]);
  });
});

describe('after the scan: the review-queue entries', () => {
  const entry = (candidateId: string, over: Partial<QueueEntry> = {}): QueueEntry => ({ candidateId, status: 'PENDING', type: 'STABLE_NEW', inventory: 'in_glo_not_registry', observations: 3, bodies: ['B11'], ...over });

  test('one complete entry per body: nothing to report', () => {
    expect(checkQueue([inScan('B11', 'c1'), inScan('B12', 'c2')], [entry('c1'), entry('c2', { bodies: ['B12'] })])).toEqual({ entries: 2, notQueued: [], joined: [], shared: [], incomplete: [], labelMismatch: [] });
  });

  test('bodies without an entry, bodies sharing one, short entries and differing labels are all named', () => {
    const q = checkQueue(
      [inScan('B11', 'c1'), inScan('B12', 'c1'), inScan('B13', null, { outcomes: ['registry_lake'] }), inScan('B14', 'c4', { outcomes: ['created', 'rejected'] }), inScan('B15', 'c5', { inventory: 'not_in_glo_or_registry' })],
      [entry('c1', { observations: 6, bodies: ['B11', 'B12'] }), entry('c4', { observations: 2, bodies: ['B14'] }), entry('c5', { bodies: ['B15'] })],
    );
    expect(q.notQueued).toEqual([{ bodyId: 'B13', outcomes: ['registry_lake'] }]);
    expect(q.joined).toEqual([{ candidateId: 'c1', bodies: ['B11', 'B12'] }]);
    expect(q.shared).toEqual([{ candidateId: 'c1', bodyIds: ['B11', 'B12'] }]);
    expect(q.incomplete.map((i) => i.bodyId)).toEqual(['B11', 'B12', 'B14']);
    expect(q.incomplete[2]).toEqual({ bodyId: 'B14', candidateId: 'c4', sent: 3, stored: 2, outcomes: ['created', 'rejected'] });
    expect(q.labelMismatch).toEqual([{ bodyId: 'B15', candidateId: 'c5', scan: { type: 'STABLE_NEW', inventory: 'not_in_glo_or_registry' }, entry: { type: 'STABLE_NEW', inventory: 'in_glo_not_registry' } }]);
  });
});
