/**
 * The story pages' image chips (apps/web/public/story): every chip the pages show has its date,
 * scene and area in docs/pitch-numbers.md section 12, and each saved file is the one the manifest
 * describes. Reads repository files only: no database, no Earth Engine.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { StoryManifest } from '@sachet/shared';

const STORY = new URL('../../web/public/story/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', STORY), 'utf8')) as StoryManifest;
const spec = JSON.parse(readFileSync(new URL('../config/story-chips.json', import.meta.url), 'utf8')) as { chips: { id: string }[]; frames: Record<string, { halfWidthM: number; halfHeightM: number; vis: { max: number; gamma: number } }>; style: { pixelM: number } };
const sheet = readFileSync(new URL('../../../docs/pitch-numbers.md', import.meta.url), 'utf8');
/** The rows of section 12 (from its heading to the end of the file). */
const section12 = sheet.slice(sheet.indexOf('## 12. Story-page image chips')).split('\n').filter((l) => l.startsWith('|'));

const thousands = (n: number) => Math.round(n).toLocaleString('en-US');
const km2 = (m2: number, digits: number) => (Math.round(m2 / 10 ** (6 - digits)) / 10 ** digits).toFixed(digits);

describe('story chips', () => {
  test('the manifest holds exactly the chips of config/story-chips.json', () => {
    expect(manifest.chips.map((c) => c.id).sort()).toEqual(spec.chips.map((c) => c.id).sort());
  });

  test.each(manifest.chips.map((c) => [c.id, c] as const))('%s: the saved file is the one the manifest describes', (_id, chip) => {
    const file = new URL(chip.file, STORY);
    expect(existsSync(file)).toBe(true);
    const png = readFileSync(file);
    expect(png.length).toBe(chip.bytes);
    expect(createHash('sha256').update(png).digest('hex')).toBe(chip.sha256);
    expect({ widthPx: png.readUInt32BE(16), heightPx: png.readUInt32BE(20) }).toEqual({ widthPx: chip.widthPx, heightPx: chip.heightPx });
    const frame = spec.frames[chip.frame]!;
    expect({ widthPx: chip.widthPx, heightPx: chip.heightPx }).toEqual({ widthPx: (2 * frame.halfWidthM) / spec.style.pixelM, heightPx: (2 * frame.halfHeightM) / spec.style.pixelM });
  });

  test.each(manifest.chips.map((c) => [c.id, c] as const))('%s: date, scene and area are in docs/pitch-numbers.md section 12', (_id, chip) => {
    const row = section12.find((l) => l.includes(chip.date) && chip.sceneIds.every((s) => l.includes(s)));
    expect(row).toBeDefined();
    if (chip.kind === 'image-only') {
      expect(row).toContain('image only');
      return;
    }
    // m² as stored, km² as the page prints it (2 decimals for Imja Tsho, 3 for the Purepu bodies), and whole pitches
    const digits = chip.kind === 'measurement' ? 2 : 3;
    expect(row).toContain(`${thousands(chip.areaM2)} ± ${thousands(chip.sigmaM2)}`);
    expect(row).toContain(`${km2(chip.areaM2, digits)} ± ${km2(chip.sigmaM2, digits)}`);
    expect(row).toContain(`| ${Math.round(chip.areaM2 / 7140)} |`);
    expect(row).toContain(chip.kind === 'measurement' ? chip.measurementId : chip.bodyId);
    if (chip.kind === 'discovery') expect(row!.includes('near resolution limit')).toBe(chip.nearResolutionLimit);
  });

  test('the two Purepu scans stay apart: look-ahead chips end on 1 June 2023, full-record chips start after it', () => {
    const d = manifest.chips.filter((c) => c.kind === 'discovery');
    const lookAhead = d.filter((c) => c.record === 'look-ahead'), full = d.filter((c) => c.record === 'full');
    expect(new Set(lookAhead.map((c) => c.scanId)).size).toBe(1);
    expect(new Set(full.map((c) => c.scanId)).size).toBe(1);
    expect(lookAhead[0]!.scanId).not.toBe(full[0]!.scanId);
    expect(lookAhead.every((c) => c.date <= '2023-06-01')).toBe(true);
    expect(full.every((c) => c.date > '2023-06-01')).toBe(true);
    // the full scan's own flag date is never one of the chips
    expect(manifest.chips.some((c) => c.date === '2022-05-05')).toBe(false);
  });

  test('every outline was drawn from the products the stored record was computed from', () => {
    for (const c of manifest.chips) if (c.kind !== 'image-only') expect(c.productIdsMatchRecord).toBe(true);
  });

  // docs/pitch-numbers.md 7.1: the 16 July 2023 area may include a wet bed after drainage and is not shown.
  test('the 16 July 2023 area is on neither story page and is not a chip', () => {
    expect(manifest.chips.some((c) => c.date === '2023-07-16')).toBe(false);
    for (const page of ['purepu/purepu.html', 'landing/landing.html']) {
      const html = readFileSync(new URL(`../../web/src/app/${page}`, import.meta.url), 'utf8');
      expect(html).not.toMatch(/0\.339|339,273/);
    }
  });
});
