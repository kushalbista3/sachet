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
  /** See SceneGateInput. Defaults: NIR rule on with no interior ice measured → null; SCL label does not obscure. */
  interiorLakeIce?: number | null;
  snowLabelObscures?: boolean;
  /** Otsu on the primary index; absent if not reached. */
  otsu?: OtsuResult;
  /** Water pixels connected to the reference geometry; absent if not reached. */
  waterPixelCount?: number;
  touchesBufferEdge?: boolean;
  /** Masked pixels cover more than the allowed share of the shoreline (1.2.0: see quality.shorelineTruncated). */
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

export interface SceneGateInput {
  covered: boolean;
  referenceZone: ZoneMaskStats;
  /** Fraction of the CLEAR lake interior (main part shrunk inward) bright in NIR; null when the NIR rule is off. */
  interiorLakeIce: number | null;
  /** True only when the SCL snow label masks on its own (override rule off, 1.0.0 behaviour). */
  snowLabelObscures: boolean;
}

/**
 * Gate 1: is the scene usable over the lake? Null = continue.
 *   coverage → obscuration (cloud / cloud shadow / terrain shadow / no data over the
 *   main part + 30 m) → lake ice (MOST of the clear interior bright in NIR).
 */
export function sceneGate(g: SceneGateInput, p: MethodParams = PARAMS): Decision | null {
  if (!g.covered) return { status: 'failed', reason: 'not_covered', hasArea: false, stoppedAt: 'coverage' };
  // Obscuration first (1.1.1 fix): cloud is bright in NIR, so a cloudy lake must never reach the ice test.
  if (g.referenceZone.obscuring > p.obscuringMaxFraction) {
    const z = g.snowLabelObscures ? g.referenceZone : { ...g.referenceZone, snowIce: 0 };
    return { status: 'obscured', reason: dominantMaskReason(z, 'snow_ice'), hasArea: false, stoppedAt: 'obscuration' };
  }
  if (g.interiorLakeIce !== null && g.interiorLakeIce >= p.lakeIceMinInteriorFraction) {
    return { status: 'obscured', reason: 'lake_ice', hasArea: false, stoppedAt: 'obscuration' };
  }
  return null;
}

/** Gate 2: does the primary index give a usable Otsu threshold? Null = continue. */
export function thresholdGate(otsu: OtsuResult): Decision | null {
  if (!otsu.separable) return { status: 'failed', reason: 'threshold_not_separable', hasArea: false, stoppedAt: 'threshold' };
  return null;
}

export function decide(input: DecisionInput, p: MethodParams = PARAMS): Decision {
  const scene = sceneGate(
    {
      covered: input.covered,
      referenceZone: input.referenceZone,
      interiorLakeIce: input.interiorLakeIce ?? null,
      snowLabelObscures: input.snowLabelObscures ?? false,
    },
    p,
  );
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

  // Partial ice cover (1.2.0): some of the clear interior is ice, but not most of it
  // (that case never gets here: it is lake_ice with no area). The area is not open water.
  if (input.interiorLakeIce != null && input.interiorLakeIce > p.partialIceMinInteriorFraction) {
    return { status: 'partial', reason: 'partial_ice_cover', hasArea: true, stoppedAt: 'complete' };
  }
  const truncated = Boolean(input.touchesBufferEdge || input.touchesMask);
  return { status: truncated ? 'partial' : 'ok', reason: null, hasArea: true, stoppedAt: 'complete' };
}
