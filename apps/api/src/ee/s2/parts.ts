/**
 * Multipart reference outlines (pure). The outline is never changed; the method
 * reports the lake area for water connected to the LARGEST part (the main lake) and
 * reports water connected only to other parts separately.
 */
import area from '@turf/area';
import type { LakeGeometry, PolygonGeometry } from '@sachet/shared';

export interface ReferenceParts {
  /** Index of the main part within the MultiPolygon (0 for a Polygon). */
  mainIndex: number;
  main: PolygonGeometry;
  mainAreaM2: number;
  others: { partIndex: number; polygon: PolygonGeometry; areaM2: number }[];
}

/** Largest part by geodesic area; ties go to the lowest index (deterministic). */
export function splitReferenceParts(g: LakeGeometry): ReferenceParts {
  const polys: PolygonGeometry[] =
    g.type === 'Polygon' ? [g] : g.coordinates.map((c) => ({ type: 'Polygon', coordinates: c }) as PolygonGeometry);
  const areas = polys.map((p) => area({ type: 'Feature', properties: {}, geometry: p as GeoJSON.Polygon }));
  let mainIndex = 0;
  areas.forEach((a, i) => {
    if (a > areas[mainIndex]!) mainIndex = i;
  });
  return {
    mainIndex,
    main: polys[mainIndex]!,
    mainAreaM2: areas[mainIndex]!,
    others: polys.map((polygon, partIndex) => ({ partIndex, polygon, areaM2: areas[partIndex]! })).filter((p) => p.partIndex !== mainIndex),
  };
}
