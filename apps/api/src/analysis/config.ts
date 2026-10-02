/**
 * Time-series and growth-rule configuration (all values PROVISIONAL). Read from
 * apps/api/config/*.json; the growth rule-set id is stored on every flag.
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';

const Value = z.object({ value: z.number().finite(), status: z.literal('provisional'), basis: z.string().min(1) });
const read = (name: string) => JSON.parse(readFileSync(new URL(`../../config/${name}`, import.meta.url), 'utf8'));

const TimeSeriesSchema = z.object({
  status: z.literal('provisional'), note: z.string(), tileCloudSkipMin: Value, batchScenes: Value, concurrency: Value,
  seasonMonths: z.object({ value: z.array(z.number().int().min(1).max(12)).min(1), status: z.literal('provisional'), basis: z.string().min(1) }),
});
export const TIMESERIES_CONFIG = TimeSeriesSchema.parse(read('timeseries.json'));

const GrowthSchema = z.object({
  ruleSet: z.string().min(1),
  changes: z.record(z.string(), z.string()).optional(),
  status: z.literal('provisional'),
  note: z.string(),
  seasonWindowDays: Value,
  minSeasonalBaseline: Value,
  minScenesPerSeasonYear: Value,
  minExactShare: Value,
  jumpMinRelative: Value,
  lossMinRelative: Value,
  confirmObservations: Value,
  confirmWithinDays: Value,
  sustainedYears: Value,
  sustainedMinYearsWithData: Value,
  sustainedMinRelRatePerYear: Value,
  sustainedMinAbsRateKm2: Value,
  bootstrapResamples: Value,
  bootstrapSeed: Value,
  newWaterMinAreaM2: Value,
  sustainedWindows: z.object({ status: z.literal('provisional'), basis: z.string(), value: z.record(z.string(), z.array(z.number().int().min(1).max(12)).min(1)) }),
});
export type GrowthConfig = z.infer<typeof GrowthSchema>;
export const GROWTH_CONFIG: GrowthConfig = GrowthSchema.parse(read('growth.json'));

/** Plain numbers for the rule functions (tests can pass their own). */
export interface GrowthParams {
  seasonWindowDays: number;
  minSeasonalBaseline: number;
  minScenesPerSeasonYear: number;
  minExactShare: number;
  jumpMinRelative: number;
  lossMinRelative: number;
  confirmObservations: number;
  confirmWithinDays: number;
  sustainedYears: number;
  sustainedMinYearsWithData: number;
  sustainedMinRelRatePerYear: number;
  sustainedMinAbsRateKm2: number;
  bootstrapResamples: number;
  bootstrapSeed: number;
  newWaterMinAreaM2: number;
  /** Named month sets for sustained growth; one yearly median per window. */
  sustainedWindows: Record<string, number[]>;
}
const ReviewTiersSchema = z.object({
  version: z.string().min(1),
  status: z.literal('provisional'),
  note: z.string(),
  confidence: z.object({ minYearsWithExact: Value, minExactPerYear: Value, maxLowerBoundShare: Value, minSeparableShare: Value }),
  priority: z.object({ largeMinAreaKm2: Value }),
  ndwiDiagnostic: z.object({ openWaterMin: Value }),
});
/** Review-card tier rules (config/review-tiers.json); the version is shown on every card. */
export const REVIEW_TIERS_CONFIG = ReviewTiersSchema.parse(read('review-tiers.json'));

const g = GROWTH_CONFIG;
export const GROWTH_PARAMS: Readonly<GrowthParams> = Object.freeze({
  seasonWindowDays: g.seasonWindowDays.value,
  minSeasonalBaseline: g.minSeasonalBaseline.value,
  minScenesPerSeasonYear: g.minScenesPerSeasonYear.value,
  minExactShare: g.minExactShare.value,
  jumpMinRelative: g.jumpMinRelative.value,
  lossMinRelative: g.lossMinRelative.value,
  confirmObservations: g.confirmObservations.value,
  confirmWithinDays: g.confirmWithinDays.value,
  sustainedYears: g.sustainedYears.value,
  sustainedMinYearsWithData: g.sustainedMinYearsWithData.value,
  sustainedMinRelRatePerYear: g.sustainedMinRelRatePerYear.value,
  sustainedMinAbsRateKm2: g.sustainedMinAbsRateKm2.value,
  bootstrapResamples: g.bootstrapResamples.value,
  bootstrapSeed: g.bootstrapSeed.value,
  newWaterMinAreaM2: g.newWaterMinAreaM2.value,
  sustainedWindows: g.sustainedWindows.value,
});

const rt = REVIEW_TIERS_CONFIG;
/** Plain numbers for the tier functions (tests can pass their own). */
export const REVIEW_TIER_PARAMS = Object.freeze({
  version: rt.version,
  minYearsWithExact: rt.confidence.minYearsWithExact.value,
  minExactPerYear: rt.confidence.minExactPerYear.value,
  maxLowerBoundShare: rt.confidence.maxLowerBoundShare.value,
  minSeparableShare: rt.confidence.minSeparableShare.value,
  largeMinAreaKm2: rt.priority.largeMinAreaKm2.value,
  ndwiOpenWaterMin: rt.ndwiDiagnostic.openWaterMin.value,
});
