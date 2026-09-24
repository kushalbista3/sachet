/**
 * The lake registry: every ACTIVE lake regardless of origin (INVENTORY, DISCOVERED, DERIVED).
 *
 * RULE FOR DISCOVERY (Phase 3 and later): "new water" means water where
 * findRegistryLakesAt() returns nothing. Never test against the inventory file or
 * filter by origin — the inventory is a seed, not the universe.
 */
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
