import type { MeasurementReason, MeasurementStatus } from '@sachet/shared';
import type { IconName } from './icon';

/** Every status the interface can show. Each has text and an icon, never colour alone. */
export type BadgeKind =
  | 'ok'
  | 'partial'
  | 'no_clear_observation'
  | 'not_attempted'
  | 'no_usable_result'
  | 'below_resolution'
  | 'degraded'
  | 'near_resolution_limit'
  | 'lake_ice'
  | 'partial_ice_cover'
  | 'flagged_for_review'
  | 'under_review'
  | 'confirmed'
  | 'dismissed';

export interface BadgeSpec {
  label: string;
  icon: IconName;
  /** CSS colour token. */
  tone: 'water' | 'gap' | 'slate' | 'review' | 'confirmed';
  /** Solid marker (clear observation) versus open marker (lower bound). */
  filled?: boolean;
}

export const BADGES: Record<BadgeKind, BadgeSpec> = {
  ok: { label: 'Clear observation', icon: 'circle', tone: 'water', filled: true },
  partial: { label: 'Lower bound', icon: 'circle', tone: 'water' },
  no_clear_observation: { label: 'No clear observation', icon: 'cloud-off', tone: 'gap' },
  not_attempted: { label: 'Not attempted', icon: 'circle-slash', tone: 'gap' },
  no_usable_result: { label: 'No usable result', icon: 'circle-slash', tone: 'slate' },
  below_resolution: { label: 'Below resolution', icon: 'scan', tone: 'gap' },
  degraded: { label: 'Degraded', icon: 'gauge', tone: 'slate' },
  near_resolution_limit: { label: 'Near resolution limit', icon: 'scan', tone: 'slate' },
  lake_ice: { label: 'Lake ice', icon: 'snowflake', tone: 'slate' },
  partial_ice_cover: { label: 'Partial ice cover', icon: 'snowflake', tone: 'slate' },
  flagged_for_review: { label: 'Flagged for review', icon: 'flag', tone: 'review' },
  under_review: { label: 'Under review', icon: 'circle-dot', tone: 'slate' },
  confirmed: { label: 'Confirmed', icon: 'badge-check', tone: 'confirmed' },
  dismissed: { label: 'Dismissed', icon: 'circle-x', tone: 'gap' },
};

interface MeasurementLike {
  status: MeasurementStatus;
  reason?: MeasurementReason | null;
  quality?: { degraded?: boolean | null } | null;
  uncertainty?: { nearResolutionLimit?: boolean | null } | null;
}

/** Primary badge for a stored measurement, from its status and reason. */
export function primaryBadge(m: MeasurementLike): BadgeKind {
  switch (m.status) {
    case 'ok':
      return 'ok';
    case 'partial':
      return 'partial';
    case 'not_attempted':
      return 'not_attempted';
    case 'below_resolution':
      return 'below_resolution';
    case 'failed':
      return 'no_usable_result';
    case 'obscured':
      if (m.reason === 'lake_ice') return 'lake_ice';
      if (m.reason === 'not_attempted_tile_cloud') return 'not_attempted';
      return 'no_clear_observation';
  }
}

/** Primary badge plus qualifiers (degraded, near resolution limit, partial ice cover). */
export function measurementBadges(m: MeasurementLike): BadgeKind[] {
  const out: BadgeKind[] = [primaryBadge(m)];
  if (m.reason === 'partial_ice_cover') out.push('partial_ice_cover');
  if (m.quality?.degraded) out.push('degraded');
  if (m.uncertainty?.nearResolutionLimit) out.push('near_resolution_limit');
  return out;
}
