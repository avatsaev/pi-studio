import { basename } from "node:path";

import type { AgentRecord } from "../persistence/entity-schemas.js";

/** What a fork's title is built from: a user rename, else the stored title, else the folder name. */
export function displayTitle(record: Pick<AgentRecord, "cwd" | "labels" | "title">): string {
  return record.labels?.["title"] ?? record.title ?? basename(record.cwd);
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The title of the next fork of `base`: `base (Fork N)`, `N` one above the highest number any of
 * `existingTitles` already uses for exactly this base (1 when none). Nested: a fork of
 * `X (Fork 1)` is `X (Fork 1) (Fork 1)`. `base` matches literally, and only the whole title counts,
 * so `X (Fork 2) (Fork 5)` is not a fork of `X`. A user-chosen title that fits the pattern counts
 * as used; numbers of deleted forks are not reused while a higher one exists.
 */
export function nextForkTitle(base: string, existingTitles: Iterable<string | undefined>): string {
  const pattern = new RegExp(`^${escapeRegExp(base)} \\(Fork (\\d+)\\)$`);
  let max = 0;
  for (const title of existingTitles) {
    const n = title === undefined ? undefined : pattern.exec(title)?.[1];
    if (n !== undefined) max = Math.max(max, Number(n));
  }
  return `${base} (Fork ${max + 1})`;
}
