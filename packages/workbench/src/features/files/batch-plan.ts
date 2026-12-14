/**
 * Pure planning for batch move/copy/drop. No IO: callers supply cached listing names, and the
 * plan says which items to run, skip, or ask about.
 */

import { dirOf } from "../../lib/paths.js";
import { topmost } from "./explorer-selection.js";

export type PlanStatus = "ok" | "noop" | "illegal" | "conflict";

export interface PlanItem {
  source: string;
  name: string;
  /** `targetDir/name`. */
  destination: string;
  status: PlanStatus;
}

function basename(path: string): string {
  return path.split("/").pop() ?? path;
}

function intoSelfOrDescendant(source: string, targetDir: string): boolean {
  return targetDir === source || targetDir.startsWith(`${source}/`);
}

/**
 * Plan moving `sources` into `targetDir`. `listingNames` are the names already in `targetDir`;
 * a second source with the same basename also conflicts.
 */
export function planMove(
  sources: readonly string[],
  targetDir: string,
  listingNames: ReadonlySet<string>,
): PlanItem[] {
  const taken = new Set(listingNames);
  return topmost(sources).map((source) => {
    const name = basename(source);
    const destination = `${targetDir}/${name}`;
    let status: PlanStatus;
    if (intoSelfOrDescendant(source, targetDir)) status = "illegal";
    else if (dirOf(source) === targetDir) status = "noop";
    else if (taken.has(name)) status = "conflict";
    else status = "ok";
    if (status === "ok") taken.add(name);
    return { source, name, destination, status };
  });
}

/** Plan copying `sources` into `targetDir`; only copying into itself/below is illegal. */
export function planCopy(sources: readonly string[], targetDir: string): PlanItem[] {
  return topmost(sources).map((source) => {
    const name = basename(source);
    return {
      source,
      name,
      destination: `${targetDir}/${name}`,
      status: intoSelfOrDescendant(source, targetDir) ? "illegal" : "ok",
    };
  });
}

/**
 * Directory a multi-source drop on `row` lands in, or null when refused: a source is the target
 * or its ancestor, the target is outside `rootPath`, or no source would actually move.
 */
export function dropTarget(
  sources: readonly string[],
  row: { kind: string; path: string },
  rootPath: string,
): string | null {
  if (row.kind !== "file" && row.kind !== "directory") return null;
  const dir = row.kind === "directory" ? row.path : dirOf(row.path);
  if (dir !== rootPath && !dir.startsWith(`${rootPath}/`)) return null;
  const list = topmost(sources);
  if (list.length === 0) return null;
  if (list.some((s) => intoSelfOrDescendant(s, dir))) return null;
  return list.some((s) => dirOf(s) !== dir) ? dir : null;
}
