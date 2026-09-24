import type { LakeGeometry, PointGeometry } from './geojson.js';

/**
 * How a lake entered the registry. The inventory is a seed, not the universe:
 * code must never assume every lake is an INVENTORY lake.
 *   INVENTORY   loaded from a supplied glacial lake inventory
 *   DISCOVERED  a detected candidate confirmed by a human reviewer
 *   DERIVED     created by a reviewed merge or split of registry lakes
 */
export const LAKE_ORIGINS = ['INVENTORY', 'DISCOVERED', 'DERIVED'] as const;
export type LakeOrigin = (typeof LAKE_ORIGINS)[number];

/** RETIRED lakes were merged or split into other lakes; their history stays under their own ID. */
export const LAKE_STATUSES = ['ACTIVE', 'RETIRED'] as const;
export type LakeStatus = (typeof LAKE_STATUSES)[number];

/** Reserved lakeId prefixes for generated IDs; inventory IDs may not use them. */
export const DISCOVERED_ID_PREFIX = 'SD-';
export const DERIVED_ID_PREFIX = 'SX-';

/** Where the reference geometry came from. `ref` identifies the exact source record. */
export interface ReferenceGeometrySource {
  kind: 'inventory' | 'candidate' | 'measurement';
  /** Inventory feature ID, candidate ID, or measurement ID. */
  ref: string;
  /** Date the geometry represents (inventory reference date or scene acquisition). */
  date: string;
}

export interface InventoryProvenance {
  /** Inventory name and version, as cited by its publisher. */
  source: string;
  /** Feature ID exactly as it appears in the source file. */
  sourceFeatureId: string;
  /** Reference date of the inventory (ISO 8601). */
  sourceDate: string;
  loadedAt: string;
  loadRunId: string;
}

export interface DiscoveryProvenance {
  candidateId: string;
  /** Acquisition time of the candidate's first observation. */
  firstDetectedAt: string;
  reviewer: string;
  reviewedAt: string;
  reason: string;
}

export interface LakeLineage {
  mergedFrom: string[];
  splitFrom: string | null;
  mergedInto: string | null;
  splitInto: string[];
  /** Lineage events this lake took part in, oldest first. */
  eventIds: string[];
}

export interface Lake {
  lakeId: string;
  origin: LakeOrigin;
  status: LakeStatus;
  name: string | null;
  /** The outline the measurement engine searches around. Any origin, same engine. */
  referenceGeometry: LakeGeometry;
  referenceGeometrySource: ReferenceGeometrySource;
  /** Reference geometry buffered by the engine's search distance: where this lake's water is monitored. */
  monitoredRegion: LakeGeometry;
  /** Geometric centroid of the reference geometry (may fall outside a concave outline). */
  centroid: PointGeometry;
  basin: string | null;
  country: string | null;
  /** Elevation in metres; for INVENTORY lakes as given by the inventory. Null if unknown. */
  elevationM: number | null;
  /** Present only when origin is INVENTORY. */
  inventory: InventoryProvenance | null;
  /** Present only when origin is DISCOVERED. */
  discovery: DiscoveryProvenance | null;
  lineage: LakeLineage;
  retiredAt: string | null;
  retiredByEventId: string | null;
}
