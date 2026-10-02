/**
 * Review cards: what a reviewer sees first about a lake or a candidate. Two tiers, each
 * High / Medium / Low with its reasons, never a percentage and never a number that blends them:
 *   measurement confidence  how far the stored area record can be relied on;
 *   review priority         how soon a person should look. It orders a reviewer's attention and
 *                           says nothing about whether or when a lake might drain.
 * Plus the last clear observation and the gap since. The API computes the card from stored
 * data (rules: apps/api/config/review-tiers.json); the viewer only draws it.
 */
import type { Candidate } from './candidate.js';
import type { Review } from './review.js';

export const TIERS = ['High', 'Medium', 'Low'] as const;
export type Tier = (typeof TIERS)[number];

/**
 * How one line came out. Confidence checks are 'met' or 'not_met'; priority inputs are 'yes',
 * 'no' or 'not_assessed' (not assessed never counts as a no); 'shown' is a diagnostic that is
 * displayed and decides nothing.
 */
export type ReasonMark = 'met' | 'not_met' | 'yes' | 'no' | 'not_assessed' | 'shown';

export interface TierReason {
  key: string;
  /** Short name of the check or input, e.g. "Observations". */
  label: string;
  mark: ReasonMark;
  /** The finding with its numbers, in words. */
  text: string;
}

export interface TierResult {
  tier: Tier;
  /** One line: why the tier is what it is. */
  summary: string;
  reasons: TierReason[];
}

export interface LastClearObservation {
  /** UTC date, YYYY-MM-DD; null when there has been no clear observation at all. */
  date: string | null;
  daysAgo: number | null;
  /** Null when the clear observation showed no water (candidates only). */
  areaM2: number | null;
  sigmaM2: number | null;
  bound: 'exact' | 'lower_bound' | null;
  nearResolutionLimit: boolean;
  /** What the observation showed, when that is not an area. */
  note: string | null;
  sceneIds: string[];
  method: { name: string; version: string } | null;
  /** Candidates: the last date of the scan's imagery; nothing later has been looked at. */
  imageryEnds: string | null;
}

export interface ReviewCard {
  /** Rule set of the tiers, e.g. "review-tiers@0.1.0" (provisional). */
  tiersVersion: string;
  confidence: TierResult;
  priority: TierResult;
  lastClear: LastClearObservation;
  /** What the card was computed from. */
  basis: {
    /** The measurement method (lakes) or the scan rules (candidates). */
    method: string;
    growthRuleSet: string;
    /** The growth rules' window, e.g. "2021–2025". */
    window: string;
    scanId?: string;
    rowsVersion?: string;
  };
  generatedAt: string;
}

export interface CandidateCardItem {
  candidate: Omit<Candidate, 'observations'>;
  /** The scan body the candidate was queued from (scan-local id), when it came from a scan. */
  bodyId: string | null;
  tileId: string | null;
  card: ReviewCard;
  /** Every review of this candidate, oldest first. */
  reviews: Review[];
}

export interface CandidateCardsResponse {
  generatedAt: string;
  tiersVersion: string;
  items: CandidateCardItem[];
}

export interface LakeCardResponse {
  lakeId: string;
  card: ReviewCard;
  /** Reviews of this lake's flags, oldest first. */
  reviews: Review[];
}
