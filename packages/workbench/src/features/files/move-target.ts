/**
 * Pure drop-legality decision for OS-file drops (uploads) onto the explorer. The web-client test
 * setup has no jsdom environment, so any rule reachable only through a DOM drag event is
 * effectively untestable — the rule therefore lives here, unit-tested, rather than inside a drag
 * event handler. Internal row drags use `dropTarget` in `batch-plan.ts`.
 */

import { dirOf } from "../../lib/paths.js";

/**
 * Directory an OS-file drop on `row` uploads into — a directory row is the target itself, a file
 * row's parent is (files aren't drop containers). `loading`/`error`/`draft` rows have no listing
 * to upload into and are rejected, same as an out-of-workspace resolution.
 */
export function resolveUploadTarget(
  row: { kind: string; path: string },
  rootPath: string,
): string | null {
  if (row.kind !== "file" && row.kind !== "directory") return null;
  const dir = row.kind === "directory" ? row.path : dirOf(row.path);
  if (dir !== rootPath && !dir.startsWith(`${rootPath}/`)) return null;
  return dir;
}
