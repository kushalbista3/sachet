/**
 * Status/reason decision for one Sentinel-2 measurement (pure).
 * Order matters: coverage → obscuration → threshold → water found → resolution → truncation.
 */
import type { MeasurementReason, MeasurementStatus } from '@sachet/shared';
import { dominantMaskReason, type ZoneMaskStats } from './masking.js';
import type { OtsuResult } from './otsu.js';
import { PARAMS, type MethodParams } from './params.js';

export interface DecisionInput {
  /** Scene footprint contains the whole search region. */
  covered: boolean;
  referenceZone: ZoneMaskStats;
  /** Otsu on the primary index; absent if not reached. */
  otsu?: OtsuResult;
  /** Water pixels connected to the reference geometry; absent if not reached. */
  waterPixelCount?: number;
  touchesBufferEdge?: boolean;
  touchesMask?: boolean;
}

export interface Decision {
  status: MeasurementStatus;
  reason: MeasurementReason | null;
  /** True only when an area value may be stored. */
  hasArea: boolean;
  /** The step at which processing stopped, for provenance. */
  stoppedAt: 'coverage' | 'obscuration' | 'threshold' | 'delineation' | 'resolution' | 'complete';
}

/** Gate 1: is the scene usable at all over the lake? Null = continue. */
export function sceneGate(covered: boolean, referenceZone: ZoneMaskStats, p: MethodParams = PARAMS): Decision | null {
  if (!covered) return { status: 'failed', reason: 'not_covered', hasArea: false, stoppedAt: 'coverage' };
  if (referenceZone.anyMasked > p.maxReferenceZoneMaskedFraction) {
    return { status: 'obscured', reason: dominantMaskReason(referenceZone), hasArea: false, stoppedAt: 'obscuration' };
  }
  return null;
}

/** Gate 2: does the primary index give a usable Otsu threshold? Null = continue. */
export function thresholdGate(otsu: OtsuResult): Decision | null {
  if (!otsu.separable) return { status: 'failed', reason: 'threshold_not_separable', hasArea: false, stoppedAt: 'threshold' };
  return null;
}

export function decide(input: DecisionInput, p: MethodParams = PARAMS): Decision {
  const scene = sceneGate(input.covered, input.referenceZone, p);
  if (scene) return scene;

  if (!input.otsu) throw new Error('decide: otsu result required once the scene is clear');
  const threshold = thresholdGate(input.otsu);
  if (threshold) return threshold;

  if (input.waterPixelCount === undefined) throw new Error('decide: waterPixelCount required once a threshold exists');
  if (input.waterPixelCount === 0) {
    return { status: 'failed', reason: 'no_water_detected', hasArea: false, stoppedAt: 'delineation' };
  }
  if (input.waterPixelCount < p.belowResolutionPixels) {
    return { status: 'below_resolution', reason: 'below_resolution', hasArea: false, stoppedAt: 'resolution' };
  }

  const truncated = Boolean(input.touchesBufferEdge || input.touchesMask);
  return { status: truncated ? 'partial' : 'ok', reason: null, hasArea: true, stoppedAt: 'complete' };
}
