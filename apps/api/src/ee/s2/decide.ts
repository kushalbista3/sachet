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
  /** See SceneGateInput. Null (default) when the snow/ice rule is off or not measured. */
  interiorLakeIce?: number | null;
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
  /** Primary reason (first of `reasons`), null for ok. */
  reason: MeasurementReason | null;
  /** Every condition that applies, primary first (1.2.0+). Empty for ok. */
  reasons: MeasurementReason[];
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
}

/**
 * Gate 1: is the scene usable over the lake? Null = continue.
 *   coverage → obscuration (cloud / cloud shadow / terrain shadow / no data over the
 *   main part + 30 m) → lake ice (MOST of the clear interior bright in NIR).
 */
export function sceneGate(g: SceneGateInput, p: MethodParams = PARAMS): Decision | null {
  // Collect every condition that independently prevents an area; the first is primary.
  const reasons: MeasurementReason[] = [];
  if (!g.covered) reasons.push('not_covered');
  // Obscuration before lake ice (1.1.1 fix): cloud is bright in NIR, so a cloudy lake must never be called frozen.
  const obscured = g.referenceZone.obscuring > p.obscuringMaxFraction;
  if (obscured) {
    // Snow/ice never obscures (not counted in `obscuring`): the dominant hiding mask first,
    // then any other hiding mask that on its own exceeds the limit, largest first.
    const z = { ...g.referenceZone, snowIce: 0 };
    const dominant = dominantMaskReason(z);
    reasons.push(dominant);
    const others: [MeasurementReason, number][] = [
      ['cloud', z.cloud],
      ['cloud_shadow', z.cloudShadow],
      ['terrain_shadow', z.terrainShadow],
      ['no_data', z.noData],
    ];
    others
      .filter(([r, f]) => r !== dominant && f > p.obscuringMaxFraction)
      .sort((a, b) => b[1] - a[1])
      .forEach(([r]) => reasons.push(r));
  }
  const frozen = g.interiorLakeIce !== null && g.interiorLakeIce >= p.lakeIceMinInteriorFraction;
  if (frozen) reasons.push('lake_ice');
  if (reasons.length === 0) return null;

  const primary = reasons[0]!;
  if (primary === 'not_covered') return { status: 'failed', reason: primary, reasons, hasArea: false, stoppedAt: 'coverage' };
  return { status: 'obscured', reason: primary, reasons, hasArea: false, stoppedAt: 'obscuration' };
}

/** Gate 2: does the primary index give a usable Otsu threshold? Null = continue. */
export function thresholdGate(otsu: OtsuResult): Decision | null {
  if (!otsu.separable) return { status: 'failed', reason: 'threshold_not_separable', reasons: ['threshold_not_separable'], hasArea: false, stoppedAt: 'threshold' };
  return null;
}

export function decide(input: DecisionInput, p: MethodParams = PARAMS): Decision {
  const scene = sceneGate(
    {
      covered: input.covered,
      referenceZone: input.referenceZone,
      interiorLakeIce: input.interiorLakeIce ?? null,
    },
    p,
  );
  if (scene) return scene;

  if (!input.otsu) throw new Error('decide: otsu result required once the scene is clear');
  const threshold = thresholdGate(input.otsu);
  if (threshold) return threshold;

  if (input.waterPixelCount === undefined) throw new Error('decide: waterPixelCount required once a threshold exists');
  if (input.waterPixelCount === 0) {
    return { status: 'failed', reason: 'no_water_detected', reasons: ['no_water_detected'], hasArea: false, stoppedAt: 'delineation' };
  }
  if (input.waterPixelCount < p.belowResolutionPixels) {
    return { status: 'below_resolution', reason: 'below_resolution', reasons: ['below_resolution'], hasArea: false, stoppedAt: 'resolution' };
  }

  // Partial ice cover (1.2.0): some of the clear interior is ice, but not most of it
  // (that case never gets here: it is lake_ice with no area). The area is not open water.
  if (input.interiorLakeIce != null && input.interiorLakeIce > p.partialIceMinInteriorFraction) {
    return { status: 'partial', reason: 'partial_ice_cover', reasons: ['partial_ice_cover'], hasArea: true, stoppedAt: 'complete' };
  }
  const truncated = Boolean(input.touchesBufferEdge || input.touchesMask);
  return { status: truncated ? 'partial' : 'ok', reason: null, reasons: [], hasArea: true, stoppedAt: 'complete' };
}
