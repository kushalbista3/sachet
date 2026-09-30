import type { LakeGeometry } from './geojson.js';
import type { Measurement } from './measurement.js';

export const CANDIDATE_TYPES = ['STABLE_NEW', 'EMERGING'] as const;
export type CandidateType = (typeof CANDIDATE_TYPES)[number];

/**
 * Whether a discovery candidate is already mapped elsewhere: in neither Sachet's registry nor the
 * Glacial Lake Observatory (2017–2024), or in GLO only. Other inventories are not checked.
 */
export const CANDIDATE_INVENTORY = ['not_in_glo_or_registry', 'in_glo_not_registry'] as const;
export type CandidateInventory = (typeof CANDIDATE_INVENTORY)[number];
export const CANDIDATE_INVENTORY_LABEL: Record<CandidateInventory, string> = {
  not_in_glo_or_registry: "Not in GLO or Sachet's registry",
  in_glo_not_registry: "Known lake (in GLO), not yet in Sachet's registry",
};

export const CANDIDATE_STATUSES = ['PENDING', 'CONFIRMED', 'DISMISSED'] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];

/** One filter a detection was put through (e.g. slope, shadow, persistence). */
export interface FilterResult {
  name: string;
  passed: boolean;
  value: number | string | boolean | null;
  threshold: number | string | boolean | null;
}

/**
 * A detection of a water body not in the registry. Same provenance rules as a
 * Measurement (it becomes one on promotion), without a lake to key it to.
 */
export type CandidateObservation = Omit<Measurement, '_id' | 'meta' | 'carriedFrom'> & {
  sensor: Measurement['meta']['sensor'];
  /** Detection matched a dismissed candidate and was suppressed from review. */
  suppressed: boolean;
  /** Evidence for the suppression decision, when suppressed. */
  suppression: { areaChange: number; iou: number } | null;
};

export interface Candidate {
  _id: string;
  /** Latest detected outline. */
  geometry: LakeGeometry;
  firstDetectedAt: string;
  lastDetectedAt: string;
  type: CandidateType;
  filterResults: FilterResult[];
  observations: CandidateObservation[];
  status: CandidateStatus;
  reviewer: string | null;
  reviewedAt: string | null;
  reason: string | null;
  promotion: { lakeId: string; startedAt: string; completedAt: string | null } | null;
  /** Geometry at the time of dismissal; later detections are compared against it. */
  dismissedGeometry: LakeGeometry | null;
  /** Dismissed candidates this one overlaps but changed significantly from. */
  resurfacedFrom: string[];
  /** How a discovery scan found it (null for other sources). */
  discovery: CandidateDiscovery | null;
}

export interface CandidateDiscovery {
  scanId: string;
  tileId: string;
  scannedAt: string;
  configVersion: string;
  summary: {
    waterScenes: number;
    frozenScenes: number;
    partlyFrozenScenes: number;
    obscuredScenes: number;
    /** Clear dates whose lake-zone Otsu found no water/land split (water not counted). */
    notSeparableScenes: number;
    /** Dates with no result because Earth Engine failed after retries (a gap, not an observation). Absent on scans before this field existed. */
    noResultScenes?: number;
    /** 0.5.0+: May–November water dates (exact or lower bound); waterScenes then counts the exact ones only. */
    seasonWaterScenes?: number;
    exactSeasonWaterScenes?: number;
    /** 0.5.0+: December–April water-state dates (ice-covered extent, never a decision). */
    iceCoveredScenes?: number;
    yearsWithWater: number[];
    firstWater: string | null;
    lastWater: string | null;
    nearGlacier: boolean;
    run: { length: number; from: string | null; to: string | null; firstAreaM2: number | null; lastAreaM2: number | null; growthM2: number | null; combinedSigmaM2: number | null; growing: boolean };
  };
  /**
   * 0.5.0+: December–April water-state areas, labelled as ice-covered extent (clear lake ice can
   * pass as water): not open water, not used in any decision. Absent on earlier scans.
   */
  iceCoveredExtent?: { label: string; series: { date: string; areaM2: number; sigmaM2: number; lowerBound: boolean }[] };
  maxAreaM2: number;
  elevationM: number | null;
  /** Listed first in review when not in GLO or Sachet's registry; derived from `glo`. */
  inventory: CandidateInventory;
  /** Glacial Lake Observatory lake at the same place (centre inside the outline or within the match buffer), or null. */
  glo: { gloId: string; years: number[]; maxAreaKm2: number; distanceM: number } | null;
  /** The locating rule that found this body (where to look; it never measures water). */
  locating: {
    seedMndwiMin: number;
    nirMax: number;
    windowDays: number;
    windowStepDays: number;
    minSeedScenes: number;
    minSeedShare: number;
    minElevationM: number;
    scaleM: number;
  };
}

export const LINEAGE_EVENT_TYPES = ['MERGE', 'SPLIT'] as const;
export type LineageEventType = (typeof LINEAGE_EVENT_TYPES)[number];

/** Where a DERIVED lake's outline came from: an observed polygon, never drawn by hand. */
export type GeometrySourceRef = { measurementId: string } | { candidateId: string };

export interface LineageEvent {
  _id: string;
  type: LineageEventType;
  parents: string[];
  children: string[];
  childGeometrySources: GeometrySourceRef[];
  effectiveDate: string;
  reviewer: string;
  reason: string;
  createdAt: string;
}
