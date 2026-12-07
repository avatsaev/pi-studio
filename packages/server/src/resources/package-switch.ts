import type { PiPackageEntry, PiPackageSource } from "./toggle-patterns.js";

/**
 * Switching a whole Pi package off and on (Settings → Extensions → Your packages). Pi has no
 * "disabled package" flag: off is the object form with every resource type filtered to `[]` (Pi
 * loads nothing from it, the package stays installed); on drops those filters again and puts back
 * the ones the entry had when it was switched off, which `package-filters-state.ts` keeps. Pure:
 * no settings or file access.
 */

export const RESOURCE_TYPES = ["extensions", "skills", "prompts", "themes"] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

/** The resource filters an entry had before it was switched off. */
export type SavedFilters = Partial<Record<ResourceType, string[]>>;

export function packageEntrySource(entry: PiPackageSource): string {
  return typeof entry === "string" ? entry : entry.source;
}

/** Off = object form with every resource type an empty array. */
export function isPackageOff(entry: PiPackageSource): boolean {
  if (typeof entry === "string") return false;
  return RESOURCE_TYPES.every((type) => entry[type]?.length === 0);
}

/** The entry switched off, and the filters to keep for switching it on (none for a bare entry). */
export function turnPackageOff(entry: PiPackageSource): {
  entry: PiPackageEntry;
  saved: SavedFilters | undefined;
} {
  const off: PiPackageEntry = typeof entry === "string" ? { source: entry } : { ...entry };
  const saved: SavedFilters = {};
  for (const type of RESOURCE_TYPES) {
    const filter = off[type];
    if (filter !== undefined) saved[type] = [...filter];
    off[type] = [];
  }
  return { entry: off, saved: Object.keys(saved).length > 0 ? saved : undefined };
}

/** The entry switched on: the off filters dropped, `saved` put back; a bare string when nothing
 *  but the source is left, as `pi install` writes it. */
export function turnPackageOn(entry: PiPackageSource, saved?: SavedFilters): PiPackageSource {
  const on: PiPackageEntry = typeof entry === "string" ? { source: entry } : { ...entry };
  for (const type of RESOURCE_TYPES) {
    const filter = saved?.[type];
    if (filter === undefined) delete on[type];
    else on[type] = [...filter];
  }
  return Object.keys(on).length === 1 ? on.source : on;
}
