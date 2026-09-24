/**
 * Pure 1.2.0 decisions about how far a measured area can be trusted.
 */
import { PARAMS, type MethodParams } from './params.js';

/** Partial when masked pixels cover MORE than the set share of the shoreline. */
export function shorelineTruncated(maskedShare: number, p: MethodParams = PARAMS): boolean {
  return maskedShare > p.shorelineMaskedMaxShare;
}

export interface QualityInput {
  areaM2: number;
  /** 20 m water pixels at least swirInteriorInsetM inside the water outline; 0 or null if none. */
  interiorSwirPixels: number | null;
  /** Median B11 over those pixels; null if none. */
  interiorSwirMedian: number | null;
  /** The existing pixel-count / relative-uncertainty test (areaUncertainty). */
  nearLimitByUncertainty: boolean;
  /** Diagnostic rule switch (see MethodRules.degradedSwir). */
  degradedRuleOn: boolean;
}

export interface QualityDecision {
  nearResolutionLimit: boolean;
  /** Why it is near the limit (empty when it is not). */
  nearResolutionReasons: ('below_reliable_area' | 'no_interior_pixels' | 'pixel_count_or_uncertainty')[];
  degraded: boolean;
  swirBasis: 'interior_water' | 'not_evaluated_near_resolution_limit' | 'not_assessed_too_few_interior_pixels';
  swirMedian: number | null;
}

/**
 * A lake under the reliable size, or with no interior water pixels, is NEAR THE
 * RESOLUTION LIMIT and is not assessed as degraded (its SWIR is dominated by shoreline
 * mixing). With interior pixels but fewer than swirMinInteriorPixels, SWIR is NOT
 * ASSESSED (never degraded). Otherwise the check runs on interior water pixels only.
 */
export function qualityDecision(q: QualityInput, p: MethodParams = PARAMS): QualityDecision {
  const reasons: QualityDecision['nearResolutionReasons'] = [];
  if (q.areaM2 < p.reliableMinAreaM2) reasons.push('below_reliable_area');
  const hasInterior = (q.interiorSwirPixels ?? 0) > 0 && q.interiorSwirMedian !== null;
  if (!hasInterior) reasons.push('no_interior_pixels');
  if (q.nearLimitByUncertainty) reasons.push('pixel_count_or_uncertainty');

  const tooSmall = reasons.includes('below_reliable_area') || reasons.includes('no_interior_pixels');
  if (tooSmall) {
    return { nearResolutionLimit: true, nearResolutionReasons: reasons, degraded: false, swirBasis: 'not_evaluated_near_resolution_limit', swirMedian: null };
  }
  // Too few interior pixels for a stable median: not assessed, never degraded.
  if ((q.interiorSwirPixels ?? 0) < p.swirMinInteriorPixels) {
    return { nearResolutionLimit: reasons.length > 0, nearResolutionReasons: reasons, degraded: false, swirBasis: 'not_assessed_too_few_interior_pixels', swirMedian: q.interiorSwirMedian };
  }
  const degraded = q.degradedRuleOn && q.interiorSwirMedian! > p.degradedSwirMedianMin;
  return { nearResolutionLimit: reasons.length > 0, nearResolutionReasons: reasons, degraded, swirBasis: 'interior_water', swirMedian: q.interiorSwirMedian };
}
