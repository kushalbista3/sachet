import type { LakeGeometry, PointGeometry } from './geojson.js';

/**
 * A lake seeded from a supplied glacial lake inventory.
 * Every attribute comes from the inventory file; nothing is generated or guessed.
 */
export interface Lake {
  /** The inventory's own stable feature ID. */
  lakeId: string;
  name: string | null;
  seedGeometry: LakeGeometry;
  /** Geometric centroid of the seed geometry (may fall outside a concave outline). */
  centroid: PointGeometry;
  basin: string | null;
  country: string | null;
  /** Elevation in metres as given by the inventory; null if the inventory has none. */
  elevationM: number | null;
  /** Inventory name and version, e.g. as cited by its publisher. */
  source: string;
  /** Feature ID exactly as it appears in the source file. */
  sourceFeatureId: string;
  /** Reference date of the inventory (ISO 8601). */
  sourceDate: string;
  loadedAt: string;
  loadRunId: string;
}
