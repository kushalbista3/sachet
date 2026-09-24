/**
 * Parsing of Earth Engine delineation results (pure). EE returns ee.Boolean as true/false
 * but ee.Number comparisons as 1/0; every flag must accept both.
 */
import type { LakeGeometry } from '@sachet/shared';

export interface Delineation {
  pixelCount: number;
  /** Water pixels that carried the SCL snow/ice label (overrides). */
  overridePixels: number;
  /** Median B11 surface reflectance over the water. */
  swirMedian: number | null;
  perimeterM: number;
  touchesBufferEdge: boolean;
  touchesMask: boolean;
  polygonCount: number;
  geometry: LakeGeometry | null;
}

/** EE booleans arrive as true/false; ee.Number comparisons as 1/0. */
export function eeFlag(v: unknown): boolean {
  return v === true || v === 1;
}

export function parseDelineation(raw: Record<string, unknown>): Delineation {
  const g = raw['geometry'] as { type?: string; coordinates?: unknown; geometries?: unknown[] } | null;
  let geometry: LakeGeometry | null = null;
  if (g && (g.type === 'Polygon' || g.type === 'MultiPolygon')) {
    geometry = { type: g.type, coordinates: g.coordinates } as LakeGeometry;
  } else if (g && g.type === 'GeometryCollection') {
    // Keep only polygonal parts, as a MultiPolygon.
    const polys = (g.geometries ?? []).flatMap((x) => {
      const p = x as { type: string; coordinates: unknown };
      return p.type === 'Polygon' ? [p.coordinates] : p.type === 'MultiPolygon' ? (p.coordinates as unknown[]) : [];
    });
    if (polys.length) geometry = { type: 'MultiPolygon', coordinates: polys } as LakeGeometry;
  }
  return {
    pixelCount: Number(raw['pixelCount'] ?? 0),
    overridePixels: Number(raw['overridePixels'] ?? 0),
    swirMedian: typeof raw['swirMedian'] === 'number' ? raw['swirMedian'] : null,
    perimeterM: Number(raw['perimeterM'] ?? 0),
    touchesBufferEdge: eeFlag(raw['touchesBufferEdge']),
    touchesMask: eeFlag(raw['touchesMask']),
    polygonCount: Number(raw['polygonCount'] ?? 0),
    geometry,
  };
}
