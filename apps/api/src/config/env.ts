import { z } from 'zod';

const optionalString = z
  .string()
  .trim()
  .transform((v) => (v === '' ? undefined : v))
  .optional();

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  MONGODB_URI: optionalString,
  /** Database name; set explicitly so it never depends on the URI path. */
  MONGODB_DB: z.string().trim().min(1).default('sachet'),
  EE_PROJECT_ID: optionalString,
  EE_SERVICE_ACCOUNT_KEY_PATH: optionalString,
  /** Dismissal suppression: relative area change above which a dismissed water body resurfaces. */
  DISMISSAL_AREA_CHANGE: z.coerce.number().positive().default(0.5),
  /** Dismissal suppression: overlap (IoU) below which a dismissed water body resurfaces. */
  DISMISSAL_MIN_IOU: z.coerce.number().min(0).max(1).default(0.5),
  /** Folder for discovery lake-zone histogram files (default: <repo>/runs/discovery/histograms). */
  DISCOVERY_HISTOGRAM_DIR: optionalString,
  /**
   * Password for every action that is not a read (review actions, measuring a date). Unset or
   * empty: the API is view-only and refuses them all. Checked by http/reviewGuard.ts; never sent
   * to the viewer. Plain ASCII only: it travels in a request header.
   */
  REVIEW_PASSWORD: optionalString.refine((v) => v === undefined || (v.length >= 8 && /^[\x20-\x7e]+$/.test(v)), {
    message: 'REVIEW_PASSWORD must be at least 8 characters, using plain letters, digits and punctuation only (or unset: the API is then view-only)',
  }),
});

export type Env = z.infer<typeof EnvSchema>;

/**
 * Missing MongoDB / Earth Engine settings are allowed so the API can still boot
 * and report "not configured" from /api/health instead of crashing.
 */
export const env: Env = EnvSchema.parse(process.env);
