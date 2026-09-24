/**
 * Lake names from a sourced data file (config/lake-names.json), applied when the API serves a
 * lake. Nothing is written to the database. A name already on the lake record wins; otherwise
 * the file's name is used and its source is stated (nameSource).
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';

const NamesSchema = z.object({
  source: z.string().min(1),
  citation: z.string().min(1),
  note: z.string(),
  names: z.record(z.string().regex(/^GL\d{6}E\d{5}N$/), z.string().min(1)),
});
export type LakeNamesFile = z.infer<typeof NamesSchema>;

export function parseLakeNames(raw: unknown): LakeNamesFile {
  return NamesSchema.parse(raw);
}

const LAKE_NAMES = parseLakeNames(JSON.parse(readFileSync(new URL('../../config/lake-names.json', import.meta.url), 'utf8')));

type Named = { lakeId: string; name?: string | null };

/** The lake with a name and, when the name came from the file, its source. */
export function withLakeName<T extends Named>(lake: T, file: LakeNamesFile = LAKE_NAMES): T & { nameSource: string | null } {
  if (lake.name) return { ...lake, nameSource: 'lake record' };
  const name = file.names[lake.lakeId];
  return name ? { ...lake, name, nameSource: file.source } : { ...lake, name: lake.name ?? null, nameSource: null };
}
