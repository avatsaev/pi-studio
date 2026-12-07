import { join } from "node:path";

import { z } from "zod";

import type { Logger } from "../logging/logger.js";
import { atomicWriteJson, loadStore } from "../persistence/atomic-store.js";
import type { SavedFilters } from "./package-switch.js";

/**
 * `$PI_STUDIO_HOME/package-filters.json` — the resource filters a Pi package entry had when it was
 * switched off in Settings → Extensions, so switching it on puts them back (`package-switch.ts`).
 * Keyed by Pi home (`effectivePiHomeKey`), then by package identity. Only entries that had filters
 * are kept; switching on, or uninstalling, drops the row.
 *
 * A damaged file is set aside as `package-filters.json.corrupt-<timestamp>` and read as empty
 * (`loadStore`): the packages it named switch back on with no filters, which loads everything they
 * ship — the same as a package that was off before this file existed.
 */

const filterSchema = z.array(z.string());

const savedFiltersSchema = z
  .object({
    extensions: filterSchema.optional(),
    skills: filterSchema.optional(),
    prompts: filterSchema.optional(),
    themes: filterSchema.optional(),
  })
  .passthrough();

const packageFiltersSchema = z
  .object({
    version: z.literal(1),
    piHomes: z.record(z.record(savedFiltersSchema)),
  })
  .passthrough();

export type PackageFilters = z.infer<typeof packageFiltersSchema>;

export function packageFiltersPath(home: string): string {
  return join(home, "package-filters.json");
}

export async function loadPackageFilters(home: string, logger: Logger): Promise<PackageFilters> {
  return loadStore(
    packageFiltersPath(home),
    packageFiltersSchema,
    { version: 1, piHomes: {} },
    logger,
  );
}

/** The filters kept for `identity` under `piHome`, if any. */
export function savedFiltersFor(
  state: PackageFilters,
  piHome: string,
  identity: string,
): SavedFilters | undefined {
  return state.piHomes[piHome]?.[identity];
}

/** Writes the state with `identity`'s row set to `saved`, or dropped when `saved` is undefined.
 *  Writes nothing when there is nothing to change. */
export async function storeSavedFilters(
  home: string,
  state: PackageFilters,
  piHome: string,
  identity: string,
  saved: SavedFilters | undefined,
): Promise<void> {
  const rows = { ...state.piHomes[piHome] };
  if (saved === undefined) {
    if (!(identity in rows)) return;
    delete rows[identity];
  } else {
    rows[identity] = saved;
  }
  const piHomes = { ...state.piHomes };
  if (Object.keys(rows).length > 0) piHomes[piHome] = rows;
  else delete piHomes[piHome];
  await atomicWriteJson(packageFiltersPath(home), { ...state, piHomes }, packageFiltersSchema);
}
