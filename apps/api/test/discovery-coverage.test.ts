/**
 * The "Limits and coverage" page's fixed facts (apps/web/public/reference/discovery-coverage.json)
 * and docs/pitch-numbers.md section 13 stay in step with each other and with the rule files.
 * Reads repository files only: no database, no Earth Engine.
 */
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const sheet = read('docs/pitch-numbers.md');
const section13 = sheet.slice(sheet.indexOf('## 13. Review system and coverage page'));
const rows13 = section13.split('\n').filter((l) => l.startsWith('|'));
const config = JSON.parse(read('apps/api/config/discovery.json')) as Record<string, { value: unknown }>;
const tiers = JSON.parse(read('apps/api/config/review-tiers.json')) as { version: string; confidence: Record<string, { value: number }>; priority: Record<string, { value: number }>; ndwiDiagnostic: Record<string, { value: number }> };
const growth = JSON.parse(read('apps/api/config/growth.json')) as Record<string, { value: number }> & { ruleSet: string };

interface Body { id: string; distanceM: number; removedBy: string; yearsWithWater: number[]; dates: Record<string, number> }
interface Lake { gloId: string; maxAreaKm2: number; elevationM: number; reason: string; reasonText: string; reasonSource: string; bodies: Body[] }
interface Tile { name: string; tileId: string; scanId: string; sentToReview: boolean; widthKm: number; heightKm: number; datesUsed: number; glo: { minAreaKm2: number; inTile: number; located: number; refound?: number; of?: number; notRefound?: Lake[]; notLocated?: { gloId: string; maxAreaKm2: number; elevationM: number }[] } }
const file = JSON.parse(read('apps/web/public/reference/discovery-coverage.json')) as {
  rules: string; sources: { file: string; sha256?: string }[]; tiles: Tile[];
  limits: { tileSizeDeg: number; minElevationM: number; maxElevationM: number; minAreaKm2: number; decisionSeasonMonths: number[]; glacierAdjacencyM: number };
};
const imja = file.tiles.find((t) => t.tileId === 'T86.75E27.75N')!, purepu = file.tiles.find((t) => t.tileId === 'T85.50E28.25N')!;
const thousands = (n: number) => n.toLocaleString('en-US');

describe('the coverage reference file', () => {
  test('names its sources, each run report with its SHA-256', () => {
    const reports = file.sources.filter((s) => s.file.startsWith('runs/'));
    expect(reports.map((s) => s.file).sort()).toEqual(['runs/discovery/imja-v050-queue.json', 'runs/discovery/purepu-v050.json', 'runs/discovery/reclass-v050.json', 'runs/discovery/report-v040.json']);
    for (const s of reports) expect(s.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(file.rules).toBe('discovery-scan@0.5.0');
  });

  test('its limits are the scan rule file’s values', () => {
    expect(file.limits).toEqual({
      tileSizeDeg: config['tileSizeDeg']!.value, minElevationM: config['minElevationM']!.value, maxElevationM: config['maxElevationM']!.value,
      minAreaKm2: (config['minAreaM2']!.value as number) / 1e6, decisionSeasonMonths: config['decisionSeasonMonths']!.value, glacierAdjacencyM: (config['glacier']!.value as { adjacencyM: number }).adjacencyM,
    });
  });

  test('Imja test area: 33 of 46 re-found, and the 13 others each carry a recorded reason and their body’s date counts', () => {
    expect(imja.glo).toMatchObject({ inTile: 46, located: 46, refound: 33, of: 46, minAreaKm2: 0.028 });
    const lakes = imja.glo.notRefound!;
    expect(lakes).toHaveLength(imja.glo.of! - imja.glo.refound!);
    const byReason = (r: string) => lakes.filter((l) => l.reason === r).length;
    expect([byReason('not_separable'), byReason('merged_body'), byReason('frozen'), byReason('no_water_under_current_rules'), byReason('winter_only')]).toEqual([5, 3, 1, 3, 1]);
    for (const l of lakes) {
      expect(l.reasonSource).toMatch(/^docs\/HANDOVER\.md:\d/);
      expect(l.bodies.some((b) => b.distanceM === 0)).toBe(true);
      for (const b of l.bodies) {
        expect(Object.values(b.dates).reduce((a, n) => a + n, 0)).toBe(imja.datesUsed); // every date used is in exactly one state
        expect(b.yearsWithWater.length).toBeLessThan((config['stable']!.value as { minYears: number }).minYears); // exact May–November water in too few years to be flagged
      }
    }
  });

  test('Purepu test area: 22 of 23 located; no recall figure is given for it', () => {
    expect(purepu.glo).toMatchObject({ inTile: 23, located: 22 });
    expect(purepu.glo.notLocated).toHaveLength(1);
    expect(purepu.glo.refound).toBeUndefined();
    expect(purepu.sentToReview).toBe(false);
    expect(imja.sentToReview).toBe(true);
  });
});

describe('docs/pitch-numbers.md section 13', () => {
  test('lists every lake not re-found, with its area as stored and as printed, its elevation, its body, its counts and its recorded reason', () => {
    const words: [string, string][] = [['exactSeasonWater', 'exact May–November water'], ['lowerBoundSeasonWater', 'lower-bound May–November water'], ['iceCoveredWinter', 'December–April water (ice-covered extent)'], ['notSeparable', 'not separable'], ['frozen', 'frozen'], ['partlyFrozen', 'partly frozen'], ['obscured', 'obscured']];
    for (const l of imja.glo.notRefound!) {
      const row = rows13.find((r) => r.includes(`\`${l.gloId}\``));
      expect([l.gloId, row !== undefined]).toEqual([l.gloId, true]);
      expect(row).toContain(`| ${l.maxAreaKm2} (${l.maxAreaKm2.toFixed(3)}) |`);
      expect(row).toContain(`| ${thousands(l.elevationM)} |`);
      expect(row).toContain(`${l.reasonText} \`${l.reasonSource}\``);
      for (const b of l.bodies.filter((x) => x.distanceM === 0)) {
        expect(row).toContain(`${b.id} (${b.removedBy.replace(/_/g, ' ')})`);
        for (const [key, text] of words) if (b.dates[key]! > 0) expect(row).toContain(`${b.dates[key]} ${text}`);
      }
    }
  });

  test('gives the scan limits, the tile sizes and both test areas’ counts as the file has them', () => {
    const l = file.limits;
    for (const text of [
      `${thousands(l.minElevationM)} m and ${thousands(l.maxElevationM)} m`, `**${l.minAreaKm2} km²**`, `\`tileSizeDeg\` ${l.tileSizeDeg}`,
      `${imja.widthKm} × ${imja.heightKm} km (Imja) and ${purepu.widthKm} × ${purepu.heightKm} km (Purepu)`,
      `**${imja.glo.refound} of ${imja.glo.of} re-found; ${imja.glo.of! - imja.glo.refound!} not; all ${imja.glo.located} located**`,
      `**${purepu.glo.located} of ${purepu.glo.inTile} located; ${purepu.glo.notLocated!.length} not**`,
      `\`${purepu.glo.notLocated![0]!.gloId}\` (${purepu.glo.notLocated![0]!.maxAreaKm2} km², ${thousands(purepu.glo.notLocated![0]!.elevationM)} m)`,
      `\`${imja.scanId}\``, `\`${purepu.scanId}\``, `within ${l.glacierAdjacencyM} m`,
    ]) expect(section13).toContain(text);
  });

  test('gives the tier thresholds as the rule files have them', () => {
    const c = tiers.confidence, g = growth;
    for (const text of [
      `\`${tiers.version}\``, `at least ${c['minYearsWithExact']!.value} different years, at least ${c['minExactPerYear']!.value} in each`,
      `\`confidence.maxLowerBoundShare\` ${c['maxLowerBoundShare']!.value}`, `\`confidence.minSeparableShare\` ${c['minSeparableShare']!.value}`,
      `\`priority.largeMinAreaKm2\` ${tiers.priority['largeMinAreaKm2']!.value}`, `**${tiers.ndwiDiagnostic['openWaterMin']!.value}**`,
      `\`sustainedMinYearsWithData\` ${g['sustainedMinYearsWithData']!.value}, \`sustainedYears\` ${g['sustainedYears']!.value}, \`sustainedMinAbsRateKm2\` ${g['sustainedMinAbsRateKm2']!.value}, \`sustainedMinRelRatePerYear\` ${g['sustainedMinRelRatePerYear']!.value}`,
      `\`jumpMinRelative\` ${g['jumpMinRelative']!.value}, \`seasonWindowDays\` ${g['seasonWindowDays']!.value}, \`minSeasonalBaseline\` ${g['minSeasonalBaseline']!.value}`,
      `\`${g.ruleSet}\``,
    ]) expect(section13).toContain(text);
  });

  test('keeps the two "no growth rate" figures apart, each with its window', () => {
    expect(section13).toContain('**24 of 47 lakes have no growth rate under the 2021–2025 rule**');
    expect(section13).toContain('**24 = 14 + 10**');
    const comparison = JSON.parse(read('apps/web/public/reference/glo-comparison.json')) as { years: string; counts: { cannotCompute: number }; rows: { lakeId: string; verdict: string }[] };
    expect([comparison.years, comparison.counts.cannotCompute]).toEqual(['2017–2024', 14]);
    // the 10 lakes named in 13.3b have a rate in the 2017–2024 comparison
    const named = [...section13.slice(section13.indexOf('The other 10:')).split('|')[0]!.matchAll(/`(GL\d{6}E\d{5}N)`/g)].map((m) => m[1]!);
    expect(named).toHaveLength(10);
    for (const id of named) expect(comparison.rows.find((r) => r.lakeId === id)?.verdict).not.toBe('insufficient Sachet years');
  });
});

describe('page text', () => {
  const page = (path: string) => read(`apps/web/src/app/${path}`);
  test('the coverage page takes its counts from Atlas or the reference file, never from a hard-coded figure', () => {
    const src = page('observation-coverage/coverage.ts');
    for (const figure of ['33 of 46', '13 of 46', '22 of 23', '3,500', '5,850', '0.01 km', '24 of 47', '37,00']) expect(src).not.toContain(figure);
  });

  test('no page calls review priority a risk, and none of the new pages uses an excluded word', () => {
    const excluded = /\brisk|danger|warning|\bpredict|forecast|imminent|will burst|will flood|continuous monitoring|\bAI\b/i;
    for (const path of ['candidates/candidates.ts', 'observation-coverage/coverage.ts', 'shared/review-card.ts', 'shared/review-actions.ts', 'core/review-access.ts', 'shared/review-lock.ts']) {
      const text = page(path).split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n'); // comments may name the rule
      expect([path, excluded.exec(text)?.[0] ?? null]).toEqual([path, null]);
    }
  });
});
