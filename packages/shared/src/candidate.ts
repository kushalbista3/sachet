import type { LakeGeometry } from './geojson.js';
import type { Measurement } from './measurement.js';

export const CANDIDATE_TYPES = ['STABLE_NEW', 'EMERGING'] as const;
export type CandidateType = (typeof CANDIDATE_TYPES)[number];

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
