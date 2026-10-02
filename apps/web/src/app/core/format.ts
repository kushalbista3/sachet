import { CURRENT_METHOD, type Lake, type LakeOrigin, type MeasurementReason, type MeasurementStatus } from '@sachet/shared';

export const STATUS_LABEL: Record<MeasurementStatus, string> = {
  ok: 'Clear observation',
  partial: 'Clear observation, extent possibly truncated',
  obscured: 'No clear observation',
  not_attempted: 'Not attempted',
  below_resolution: 'Below sensor resolution',
  failed: 'No usable result',
};

export const REASON_LABEL: Record<MeasurementReason, string> = {
  cloud: 'cloud over the lake',
  cloud_shadow: 'cloud shadow over the lake',
  snow_ice: 'labelled snow/ice over the lake (method 1.0.0)',
  lake_ice: 'lake surface too bright in near-infrared to be open water (frozen)',
  terrain_shadow: 'terrain shadow over the lake',
  no_data: 'no data / defective pixels',
  not_covered: 'scene does not cover the whole search region',
  threshold_not_separable: 'water and land not separable in the index histogram',
  no_water_detected: 'no water detected connected to the reference outline (needs review)',
  below_resolution: 'too few water pixels to resolve',
  partial_ice_cover: 'part of the lake is ice, so this is not open-water extent (not used for growth)',
  not_attempted_outside_season: 'not attempted (outside May–November)',
  not_attempted_tile_cloud: 'not attempted: the scene was almost entirely cloudy (tile level)',
};

export function km2(m2: number | null | undefined, digits = 4): string {
  return m2 == null ? '—' : (m2 / 1e6).toFixed(digits);
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "18 Sep 2026" from a UTC date or date-time string. */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} ${SHORT_MONTHS[(m ?? 1) - 1]} ${y}`;
}

/** An area in km² as the review cards print it: two decimals from 1 km², three below. */
export function areaKm2(m2: number): string {
  return m2 >= 1e6 ? (m2 / 1e6).toFixed(2) : (m2 / 1e6).toFixed(3);
}

export function pct(f: number | null | undefined): string {
  return f == null ? 'n/a' : `${(f * 100).toFixed(1)}%`;
}

export const ORIGIN_LABEL: Record<LakeOrigin, string> = {
  INVENTORY: 'Inventory',
  DISCOVERED: 'Discovered (reviewed)',
  DERIVED: 'Derived (merge/split)',
};

/** Named month windows used by the growth rules, in words. */
const WINDOW_LABEL: Record<string, string> = { may_november: 'May–November' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A month window in words, from its id or its months (e.g. [5..11] → "May–November"). */
export function windowLabel(id: string | null | undefined, months?: number[] | null): string {
  if (id && WINDOW_LABEL[id]) return WINDOW_LABEL[id];
  if (months?.length) return `${MONTHS[months[0]! - 1]}–${MONTHS[months.at(-1)! - 1]}`;
  return id ? id.replace(/_/g, ' ') : '';
}

/** Replaces raw identifiers in stored rule text with words (e.g. "may_november" → "May–November"). */
export function humanizeRuleText(text: string): string {
  return text
    .replace(/\b(may_november)\b/g, (m) => WINDOW_LABEL[m] ?? m)
    .replace(/\bmostly_lower_bounds\b/g, 'mostly lower bounds')
    .replace(/\btoo_few_scenes\b/g, 'too few scenes')
    .replace(/^([a-z])/, (c) => c.toUpperCase());
}

/** "Imja Tsho (GL086925E27898N)", or the ID alone when the lake has no name. */
export function lakeLabel(name: string | null | undefined, lakeId: string): string {
  return name ? `${name} (${lakeId})` : lakeId;
}

/** One-line reference-outline source, e.g. "ICIMOD (2020) inventory, outline dated 2015". */
export function referenceSourceShort(l: Lake): string {
  const s = l.referenceGeometrySource;
  const year = s.date.slice(0, 4);
  switch (s.kind) {
    case 'inventory': {
      const full = l.inventory?.source ?? 'inventory';
      const short = /^[^.(]*\(\d{4}\)/.exec(full)?.[0]?.trim() ?? full.split('.')[0]!;
      return `${short} inventory, outline dated ${year}`;
    }
    case 'candidate':
      return `detected outline of a reviewed candidate, ${s.date.slice(0, 10)}`;
    case 'measurement':
      return `measured water polygon, ${s.date.slice(0, 10)}`;
  }
}

/** Where the lake's reference outline came from, in words. */
export function referenceSourceLabel(l: Lake): string {
  const s = l.referenceGeometrySource;
  const date = s.date.slice(0, 10);
  switch (s.kind) {
    case 'inventory':
      return `${l.inventory?.source ?? 'inventory'} (${date})`;
    case 'candidate':
      return `detected outline of candidate ${s.ref} (${date})`;
    case 'measurement':
      return `measured water polygon ${s.ref} (${date})`;
  }
}

export const FLAG_LABEL: Record<string, string> = {
  sustained_growth: 'Sustained growth',
  sudden_jump: 'Sudden increase in area',
  sudden_loss: 'Sudden area loss',
  new_water: 'New water outside the registry',
};

export const CURRENT_METHOD_LABEL = `${CURRENT_METHOD.name}@${CURRENT_METHOD.version}`;

/** What Sachet is not (CLAUDE.md). Shown word for word on Overview and Methods & sources. */
export const SCOPE_STATEMENT = [
  'Satellite screening of Himalayan glacial lakes for abnormal growth. Lakes are flagged for review by people; nothing is issued automatically.',
  'Sachet does not forecast outbursts or their timing, and it does not detect rock/ice avalanches, landslide dams or slope failures.',
  'The August 2026 Rasuwa flood was a rock-and-ice avalanche that dammed the Lhende Khola, not a glacial lake outburst. This system would not have caught it.',
  "Sachet complements DHM's in-situ early-warning sensors; it does not replace them.",
];
