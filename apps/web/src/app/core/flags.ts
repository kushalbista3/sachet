import type { Review } from '@sachet/shared';

/** A growth flag as served by GET /api/lakes/:id/flags (evidence depends on the flag type). */
export interface SustainedYear {
  year: number;
  n: number;
  nExact: number;
  medianKm2: number;
  qualifies: boolean;
  excludedBecause: 'too_few_scenes' | 'mostly_lower_bounds' | null;
}

export interface Flag {
  _id: string;
  lakeId: string | null;
  type: string;
  status: string;
  reasons: string[];
  periodStart: string;
  periodEnd: string;
  ruleSet: string;
  method: { name: string; version: string };
  evidence: {
    window?: string;
    months?: number[];
    years?: SustainedYear[];
    slopeKm2PerYear?: number | null;
    ci95?: [number, number] | null;
    relativeRatePerYear?: number | null;
    firstYearRuleFired?: number | null;
  } & Record<string, unknown>;
  thresholds: Record<string, unknown>;
  createdAt?: string;
  supersededAt?: string | null;
  supersededByRuleSet?: string | null;
  /** Review records of this flag, oldest first (a review names a flag by its content, so it survives a growth run). */
  reviews?: Review[];
}

export interface FlagsResponse {
  ruleSet: string;
  items: Flag[];
}
