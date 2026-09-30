/**
 * The lake registry: every ACTIVE lake regardless of origin (INVENTORY, DISCOVERED, DERIVED).
 *
 * RULE FOR DISCOVERY (Phase 3 and later): "new water" means water where
 * findRegistryLakesAt() returns nothing. Never test against the inventory file or
 * filter by origin — the inventory is a seed, not the universe.
 */
import booleanIntersects from '@turf/boolean-intersects';
import type { LakeGeometry, LakeOrigin } from '@sachet/shared';
import { LakeModel } from '../models/lake.model.js';
import { centroidOf, monitoredRegionFor } from '../registry/geometry.js';

export interface RegistryHit {
  lakeId: string;
  origin: LakeOrigin;
}

/** ACTIVE registry lakes whose monitored region intersects the geometry. */
export async function findRegistryLakesAt(geometry: LakeGeometry): Promise<RegistryHit[]> {
  const hits = await LakeModel.find(
    { status: 'ACTIVE', monitoredRegion: { $geoIntersects: { $geometry: geometry } } },
    { _id: 0, lakeId: 1, origin: 1 },
  )
    .sort({ lakeId: 1 })
    .lean();
  return hits.map((h) => ({ lakeId: h.lakeId, origin: h.origin as LakeOrigin }));
}

/**
 * ACTIVE registry lakes whose reference OUTLINE touches the geometry (discovery-scan 0.4.0: a
 * discovered body is the registry lake only if one of its located outlines touches the lake's
 * outline; the monitored region, outline + >= 1 km, also swallowed separate lakes nearby).
 * A bounding-box query narrows the lakes; the exact test runs in Node.
 */
export async function findRegistryLakesTouchingOutline(geometry: LakeGeometry): Promise<RegistryHit[]> {
  const polys = (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) as unknown as number[][][][];
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const p of polys) for (const [x, y] of p[0]!) { w = Math.min(w, x!); s = Math.min(s, y!); e = Math.max(e, x!); n = Math.max(n, y!); }
  const m = 0.001; // ~100 m margin: the box query is only a prefilter
  const box = { type: 'Polygon', coordinates: [[[w - m, s - m], [e + m, s - m], [e + m, n + m], [w - m, n + m], [w - m, s - m]]] };
  const near = await LakeModel.find({ status: 'ACTIVE', referenceGeometry: { $geoIntersects: { $geometry: box } } }, { _id: 0, lakeId: 1, origin: 1, referenceGeometry: 1 }).sort({ lakeId: 1 }).lean();
  return near
    .filter((l) => booleanIntersects(geometry as never, l.referenceGeometry as never))
    .map((l) => ({ lakeId: l.lakeId, origin: l.origin as LakeOrigin }));
}

/** True when no registry lake monitors any part of this geometry. */
export async function isNewWater(geometry: LakeGeometry): Promise<boolean> {
  return (await findRegistryLakesAt(geometry)).length === 0;
}

/** Derived geometry fields every lake needs, from its reference outline alone. */
export function registryGeometryFields(referenceGeometry: LakeGeometry) {
  return {
    referenceGeometry,
    monitoredRegion: monitoredRegionFor(referenceGeometry),
    centroid: centroidOf(referenceGeometry),
  };
}
