/**
 * Read-only comparisons behind `npm run queue-check` (pure: no database, no Earth Engine).
 *  - before a scan: do the bodies a locate-only run returned have the same geometry keys as the
 *    bodies an earlier scan stored rows for? (If not, the per-date step recomputes them.)
 *  - after a scan: does the scan's classification equal a reclassification report, body by body,
 *    and which review-queue entry did each body get?
 * Differences are listed, never adjusted.
 */

export interface KeyedBody {
  bodyId: string;
  bodyKey: string;
}

export interface BodyKeyComparison {
  located: number;
  stored: number;
  matched: number;
  /** Located now, no stored rows under that geometry key: every date would be computed for them. */
  newBodies: KeyedBody[];
  /** Stored by the earlier scan, not located now. */
  goneBodies: KeyedBody[];
  /** Same geometry, another scan-local id. */
  renumbered: { bodyKey: string; storedId: string; locatedId: string }[];
}

export function compareBodyKeys(located: KeyedBody[], stored: KeyedBody[]): BodyKeyComparison {
  const storedByKey = new Map(stored.map((b) => [b.bodyKey, b.bodyId]));
  const locatedByKey = new Map(located.map((b) => [b.bodyKey, b.bodyId]));
  return {
    located: locatedByKey.size,
    stored: storedByKey.size,
    matched: [...locatedByKey.keys()].filter((k) => storedByKey.has(k)).length,
    newBodies: located.filter((b) => !storedByKey.has(b.bodyKey)),
    goneBodies: stored.filter((b) => !locatedByKey.has(b.bodyKey)),
    renumbered: located.filter((b) => storedByKey.has(b.bodyKey) && storedByKey.get(b.bodyKey) !== b.bodyId).map((b) => ({ bodyKey: b.bodyKey, storedId: storedByKey.get(b.bodyKey)!, locatedId: b.bodyId })),
  };
}

/** The go rule agreed at STOP 1 of Phase 3: every body key matches, and few dates need recomputing. */
export function reuseVerdict(keys: BodyKeyComparison, datesToRecompute: number, maxDates: number): { go: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (keys.newBodies.length) reasons.push(`${keys.newBodies.length} located bodies have no stored rows (new geometry keys): every date would be computed for them`);
  if (keys.goneBodies.length) reasons.push(`${keys.goneBodies.length} stored bodies were not located again`);
  if (datesToRecompute > maxDates) reasons.push(`${datesToRecompute} dates need recomputing (limit ${maxDates})`);
  return { go: reasons.length === 0, reasons };
}

type Summary = Record<string, unknown> & { run?: Record<string, unknown> };

export interface ReportCandidate {
  id: string;
  bodyKey: string;
  type: string | null;
  inventory: string;
  summary: Summary;
  evidenceDates: string[];
}

export interface ScanCandidate {
  bodyId: string;
  type: string | null;
  inventory: string;
  candidateId: string | null;
  outcomes: string[];
  /** Detections sent to the queue (evidence dates with an outline). */
  observations: number;
  summary: Summary;
  evidenceDates: string[];
}

/** Summary fields compared one by one (everything classifyBody returns). */
export const SUMMARY_FIELDS = [
  'waterScenes', 'seasonWaterScenes', 'exactSeasonWaterScenes', 'iceCoveredScenes', 'frozenScenes', 'partlyFrozenScenes',
  'obscuredScenes', 'notSeparableScenes', 'noResultScenes', 'yearsWithWater', 'firstWater', 'lastWater', 'nearGlacier',
] as const;
export const RUN_FIELDS = ['length', 'from', 'to', 'firstAreaM2', 'lastAreaM2', 'growthM2', 'combinedSigmaM2', 'growing'] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export interface BodyComparison {
  bodyKey: string;
  reportId: string;
  scanId: string | null;
  report: { type: string | null; inventory: string };
  scan: { type: string | null; inventory: string } | null;
  /** Field by field: what the report says and what the scan says. Empty = identical. */
  differences: { field: string; report: unknown; scan: unknown }[];
  queue: { candidateId: string | null; outcomes: string[]; detections: number; evidenceDates: number } | null;
}

export interface ScanReportComparison {
  bodies: BodyComparison[];
  /** Scan candidates the report does not have. */
  onlyInScan: { bodyId: string; bodyKey: string | null; type: string | null; inventory: string }[];
  /** Report candidates the scan does not have (bodyKey not followed, or followed and not a candidate). */
  onlyInReport: { id: string; bodyKey: string; type: string | null; inventory: string; followed: boolean }[];
  counts: {
    report: { candidates: number; byType: Record<string, number>; byInventory: Record<string, number> };
    scan: { candidates: number; byType: Record<string, number>; byInventory: Record<string, number> };
    identical: number;
    withDifferences: number;
  };
}

const countBy = <T>(xs: T[], key: (x: T) => string) => xs.reduce<Record<string, number>>((a, x) => { const k = key(x); a[k] = (a[k] ?? 0) + 1; return a; }, {});

/** Joins a scan's candidates to a reclassification report by body geometry key and lists every difference. */
export function compareScanToReport(report: ReportCandidate[], scan: ScanCandidate[], followed: KeyedBody[]): ScanReportComparison {
  const keyOfId = new Map(followed.map((f) => [f.bodyId, f.bodyKey]));
  const scanByKey = new Map<string, ScanCandidate>();
  for (const c of scan) { const k = keyOfId.get(c.bodyId); if (k) scanByKey.set(k, c); }
  const followedKeys = new Set(followed.map((f) => f.bodyKey));
  const reportKeys = new Set(report.map((r) => r.bodyKey));

  const bodies: BodyComparison[] = report.filter((r) => scanByKey.has(r.bodyKey)).map((r) => {
    const s = scanByKey.get(r.bodyKey)!;
    const differences: BodyComparison['differences'] = [];
    const cmp = (field: string, a: unknown, b: unknown) => { if (!same(a, b)) differences.push({ field, report: a ?? null, scan: b ?? null }); };
    cmp('type', r.type, s.type);
    cmp('inventory', r.inventory, s.inventory);
    for (const f of SUMMARY_FIELDS) cmp(`summary.${f}`, r.summary[f], s.summary[f]);
    for (const f of RUN_FIELDS) cmp(`summary.run.${f}`, r.summary.run?.[f], s.summary.run?.[f]);
    cmp('evidenceDates', r.evidenceDates, s.evidenceDates);
    return {
      bodyKey: r.bodyKey, reportId: r.id, scanId: s.bodyId,
      report: { type: r.type, inventory: r.inventory }, scan: { type: s.type, inventory: s.inventory },
      differences,
      queue: { candidateId: s.candidateId, outcomes: s.outcomes, detections: s.observations, evidenceDates: s.evidenceDates.length },
    };
  });
  return {
    bodies,
    onlyInScan: scan.filter((c) => !reportKeys.has(keyOfId.get(c.bodyId) ?? '')).map((c) => ({ bodyId: c.bodyId, bodyKey: keyOfId.get(c.bodyId) ?? null, type: c.type, inventory: c.inventory })),
    onlyInReport: report.filter((r) => !scanByKey.has(r.bodyKey)).map((r) => ({ id: r.id, bodyKey: r.bodyKey, type: r.type, inventory: r.inventory, followed: followedKeys.has(r.bodyKey) })),
    counts: {
      report: { candidates: report.length, byType: countBy(report, (r) => String(r.type)), byInventory: countBy(report, (r) => r.inventory) },
      scan: { candidates: scan.length, byType: countBy(scan, (c) => String(c.type)), byInventory: countBy(scan, (c) => c.inventory) },
      identical: bodies.filter((b) => b.differences.length === 0).length,
      withDifferences: bodies.filter((b) => b.differences.length > 0).length,
    },
  };
}

export interface QueueEntry {
  candidateId: string;
  status: string;
  type: string;
  inventory: string | null;
  observations: number;
  /** Scan bodies whose observations this entry holds (from each observation's method.params). */
  bodies: string[];
}

export interface QueueCheck {
  entries: number;
  /** Scan candidates with no queue entry, and the outcomes the scan recorded for them. */
  notQueued: { bodyId: string; outcomes: string[] }[];
  /** Queue entries that hold observations of more than one scan body. */
  joined: { candidateId: string; bodies: string[] }[];
  /** Scan candidates sharing one queue entry. */
  shared: { candidateId: string; bodyIds: string[] }[];
  /** Bodies whose entry holds fewer observations than the scan sent (or an outcome other than created/appended). */
  incomplete: { bodyId: string; candidateId: string; sent: number; stored: number; outcomes: string[] }[];
  /** Entry labels that differ from the scan record's. */
  labelMismatch: { bodyId: string; candidateId: string; scan: { type: string | null; inventory: string }; entry: { type: string; inventory: string | null } }[];
}

/** Checks the review-queue entries a scan produced against the scan record's candidates. */
export function checkQueue(scan: ScanCandidate[], entries: QueueEntry[]): QueueCheck {
  const byId = new Map(entries.map((e) => [e.candidateId, e]));
  const idsToBodies = new Map<string, string[]>();
  for (const c of scan) if (c.candidateId) idsToBodies.set(c.candidateId, [...(idsToBodies.get(c.candidateId) ?? []), c.bodyId]);
  const queued = scan.filter((c) => c.candidateId && byId.has(c.candidateId));
  return {
    entries: entries.length,
    notQueued: scan.filter((c) => !c.candidateId || !byId.has(c.candidateId)).map((c) => ({ bodyId: c.bodyId, outcomes: c.outcomes })),
    joined: entries.filter((e) => e.bodies.length > 1).map((e) => ({ candidateId: e.candidateId, bodies: e.bodies })),
    shared: [...idsToBodies].filter(([, b]) => b.length > 1).map(([candidateId, bodyIds]) => ({ candidateId, bodyIds })),
    incomplete: queued
      .filter((c) => byId.get(c.candidateId!)!.observations !== c.observations || c.outcomes.some((o) => o !== 'created' && o !== 'appended'))
      .map((c) => ({ bodyId: c.bodyId, candidateId: c.candidateId!, sent: c.observations, stored: byId.get(c.candidateId!)!.observations, outcomes: c.outcomes })),
    labelMismatch: queued
      .filter((c) => byId.get(c.candidateId!)!.type !== c.type || byId.get(c.candidateId!)!.inventory !== c.inventory)
      .map((c) => ({ bodyId: c.bodyId, candidateId: c.candidateId!, scan: { type: c.type, inventory: c.inventory }, entry: { type: byId.get(c.candidateId!)!.type, inventory: byId.get(c.candidateId!)!.inventory } })),
  };
}
