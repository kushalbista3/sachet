import type { MeasurementReason, MeasurementStatus } from '@sachet/shared';

export const STATUS_LABEL: Record<MeasurementStatus, string> = {
  ok: 'Clear observation',
  partial: 'Clear observation, extent possibly truncated',
  obscured: 'No clear observation',
  below_resolution: 'Below sensor resolution',
  failed: 'No usable result',
};

export const REASON_LABEL: Record<MeasurementReason, string> = {
  cloud: 'cloud over the lake',
  cloud_shadow: 'cloud shadow over the lake',
  snow_ice: 'snow or ice over the lake',
  terrain_shadow: 'terrain shadow over the lake',
  no_data: 'no data / defective pixels',
  not_covered: 'scene does not cover the whole search region',
  threshold_not_separable: 'water and land not separable in the index histogram',
  no_water_detected: 'no water detected connected to the seed outline (needs review)',
  below_resolution: 'too few water pixels to resolve',
};

export function km2(m2: number | null | undefined, digits = 4): string {
  return m2 == null ? '—' : (m2 / 1e6).toFixed(digits);
}

export function pct(f: number | null | undefined): string {
  return f == null ? 'n/a' : `${(f * 100).toFixed(1)}%`;
}
