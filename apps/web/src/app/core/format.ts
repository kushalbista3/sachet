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

export function pct(f: number | null | undefined): string {
  return f == null ? 'n/a' : `${(f * 100).toFixed(1)}%`;
}

export const ORIGIN_LABEL: Record<LakeOrigin, string> = {
  INVENTORY: 'Inventory',
  DISCOVERED: 'Discovered (reviewed)',
  DERIVED: 'Derived (merge/split)',
};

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
