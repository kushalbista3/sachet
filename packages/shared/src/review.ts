/**
 * Reviews: what a person recorded about a candidate or a lake flag. Append-only: a review is
 * added, never changed or deleted, and it never removes evidence.
 */

/** note: a finding with no decision. needs_more_data: looked at, cannot decide yet. */
export const REVIEW_ACTIONS = ['note', 'needs_more_data', 'confirm', 'dismiss'] as const;
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

/**
 * The request header that carries the review password. The API is read-only by default: every
 * request that is not a read needs it, and the API checks it (the viewer never holds the password
 * in its code or in browser storage).
 */
export const REVIEW_PASSWORD_HEADER = 'x-sachet-review-password';

export const REVIEW_SUBJECT_KINDS = ['candidate', 'growth_flag'] as const;
export type ReviewSubjectKind = (typeof REVIEW_SUBJECT_KINDS)[number];

export interface ReviewSubject {
  kind: ReviewSubjectKind;
  /** kind 'candidate'. */
  candidateId: string | null;
  /**
   * The discovery-scan body the candidate was queued from, when known. bodyId is scan-local;
   * bodyKey is the body's geometry key (discovery_bodies).
   */
  body: { scanId: string; bodyId: string; bodyKey: string } | null;
  /** kind 'growth_flag': the lake. */
  lakeId: string | null;
  /**
   * kind 'growth_flag': the flag's content. A growth run deletes and re-creates open flags, so a
   * flag is identified by what it says, not by its id.
   */
  flag: { type: string; ruleSet: string; periodStart: string; periodEnd: string } | null;
}

export interface Review {
  _id?: string;
  subject: ReviewSubject;
  action: ReviewAction;
  /** Free text: the reviewer's name. */
  reviewer: string;
  /** When the review took place (ISO 8601). A note can record an earlier review. */
  reviewedAt: string;
  /** When this record was written (ISO 8601). */
  recordedAt: string;
  /** The note, or the reason for the action. */
  text: string;
  /** What the review rests on: source files with their SHA-256, values, references. */
  evidence: Record<string, unknown> | null;
  /** kind 'growth_flag': the flag's evidence as it was when reviewed. */
  snapshot: Record<string, unknown> | null;
  recordedBy: 'api' | 'script';
}
