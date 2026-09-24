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
});

export type Env = z.infer<typeof EnvSchema>;

/**
 * Missing MongoDB / Earth Engine settings are allowed so the API can still boot
 * and report "not configured" from /api/health instead of crashing.
 */
export const env: Env = EnvSchema.parse(process.env);
