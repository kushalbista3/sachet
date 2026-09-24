/**
 * Registry geometry helpers (pure, turf-based, WGS84).
 * Used for registry lookups and dismissal suppression; not for measurement,
 * which happens in Earth Engine.
 */
import area from '@turf/area';
import buffer from '@turf/buffer';
import centroid from '@turf/centroid';
import { featureCollection, feature } from '@turf/helpers';
import intersect from '@turf/intersect';
import type { LakeGeometry, PointGeometry } from '@sachet/shared';
import { regionBuffers } from '../ee/s2/params.js';

type Poly = GeoJSON.Polygon | GeoJSON.MultiPolygon;
const asFeature = (g: LakeGeometry) => feature(g as Poly);

export function areaM2(g: LakeGeometry): number {
  return area(asFeature(g));
}

export function centroidOf(g: LakeGeometry): PointGeometry {
  const [lon, lat] = centroid(asFeature(g)).geometry.coordinates as [number, number];
  return { type: 'Point', coordinates: [lon, lat] };
}

/**
 * Reference geometry buffered by the measurement engine's search distance for a lake of
 * this size: the region in which water counts as this lake's (including growth).
 * Turf's buffer approximates Earth Engine's; it is used only for registry lookup.
 */
export function monitoredRegionFor(reference: LakeGeometry): LakeGeometry {
  const { searchBufferM } = regionBuffers(areaM2(reference));
  const buffered = buffer(asFeature(reference), searchBufferM, { units: 'meters', steps: 16 });
  if (!buffered) throw new Error('monitoredRegionFor: buffer produced no geometry');
  return buffered.geometry as LakeGeometry;
}

export function intersectionAreaM2(a: LakeGeometry, b: LakeGeometry): number {
  const i = intersect(featureCollection([asFeature(a), asFeature(b)]));
  return i ? area(i) : 0;
}

/** Intersection over union, 0–1. */
export function iou(a: LakeGeometry, b: LakeGeometry): number {
  const inter = intersectionAreaM2(a, b);
  const union = areaM2(a) + areaM2(b) - inter;
  return union > 0 ? inter / union : 0;
}

export interface SuppressionConfig {
  /** Relative area change above which a previously dismissed water body resurfaces. */
  maxAreaChange: number;
  /** Overlap (IoU) below which it counts as a different/moved water body and resurfaces. */
  minIou: number;
}

export interface SuppressionEvaluation {
  overlaps: boolean;
  areaChange: number;
  iou: number;
  suppress: boolean;
}

/**
 * Should a new detection be suppressed because it matches a dismissed geometry?
 * Suppressed only if it overlaps AND its area changed by ≤ maxAreaChange AND IoU ≥ minIou.
 * Anything that grew, shrank or moved beyond the thresholds goes back to review.
 */
export function evaluateSuppression(detected: LakeGeometry, dismissed: LakeGeometry, cfg: SuppressionConfig): SuppressionEvaluation {
  const inter = intersectionAreaM2(detected, dismissed);
  const aNew = areaM2(detected);
  const aOld = areaM2(dismissed);
  const overlaps = inter > 0;
  const areaChange = aOld > 0 ? Math.abs(aNew - aOld) / aOld : Infinity;
  const union = aNew + aOld - inter;
  const overlap = union > 0 ? inter / union : 0;
  return { overlaps, areaChange, iou: overlap, suppress: overlaps && areaChange <= cfg.maxAreaChange && overlap >= cfg.minIou };
}
