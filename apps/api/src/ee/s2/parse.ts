/**
 * Parsing of Earth Engine delineation results (pure). EE returns ee.Boolean as true/false
 * but ee.Number comparisons as 1/0; every flag must accept both.
 */
import type { LakeGeometry } from '@sachet/shared';

export interface Delineation {
  pixelCount: number;
  /** Water pixels that carried the SCL snow/ice label (overrides). */
  overridePixels: number;
  /** Median B11 surface reflectance over the whole water body (kept for provenance). */
  swirMedian: number | null;
  /** Median B11 over interior water pixels (≥ swirInteriorInsetM inside the outline), and their count. */
  interiorSwirMedian: number | null;
  interiorSwirPixels: number;
  /** Shoreline ring shares by mask type, and the union share ('blocking'); null without water. */
  shoreline: {
    maskedShare: number;
    byType: { cloud: number; cloudShadow: number; terrainShadow: number; noData: number; snowIceInOutline: number; snowIceOnLand: number };
  } | null;
  perimeterM: number;
  touchesBufferEdge: boolean;
  /** 1.1.x: any masked pixel near the water. 1.2.0: derived from shoreline.maskedShare by the caller. */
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
    interiorSwirMedian: typeof raw['interiorSwirMedian'] === 'number' ? raw['interiorSwirMedian'] : null,
    interiorSwirPixels: Number(raw['interiorSwirPixels'] ?? 0),
    shoreline: parseShoreline(raw['shoreline']),
    perimeterM: Number(raw['perimeterM'] ?? 0),
    touchesBufferEdge: eeFlag(raw['touchesBufferEdge']),
    touchesMask: eeFlag(raw['touchesMask']),
    polygonCount: Number(raw['polygonCount'] ?? 0),
    geometry,
  };
}

const share = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** Shoreline ring means from EE (band means = shares of the ring). */
export function parseShoreline(raw: unknown): Delineation['shoreline'] {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  return {
    maskedShare: share(d['blocking']),
    byType: {
      cloud: share(d['cloud']),
      cloudShadow: share(d['cloudShadow']),
      terrainShadow: share(d['terrainShadow']),
      noData: share(d['noData']),
      snowIceInOutline: share(d['snowIceInOutline']),
      snowIceOnLand: share(d['snowIceOnLand']),
    },
  };
}
