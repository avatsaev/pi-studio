/**
 * Pure wording for batch move / copy / delete results and the delete confirmation. No IO:
 * `explorer-actions.ts` feeds in a `BatchResult` and shows the text.
 */

import type { BatchFailure, BatchKind, BatchResult } from "./batch-ops.js";
import { withClosedDiffs } from "./move-status.js";

/** How many names a failure alert or delete confirmation lists before "and N more". */
const LISTED_NAMES = 5;

const PAST: Record<BatchKind, string> = { move: "Moved", copy: "Copied", delete: "Deleted" };
const VERB: Record<BatchKind, string> = { move: "move", copy: "copy", delete: "delete" };

function basename(path: string): string {
  return path.split("/").pop() || path;
}

function items(count: number): string {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

/** At most `LISTED_NAMES` lines, then "and N more". */
function listWithMore(lines: readonly string[]): string[] {
  const shown = lines.slice(0, LISTED_NAMES);
  return lines.length > LISTED_NAMES
    ? [...shown, `and ${lines.length - LISTED_NAMES} more`]
    : shown;
}

export interface BatchSummaryInput {
  kind: BatchKind;
  result: Pick<BatchResult, "done" | "failures" | "closedDiffs">;
  /** Name of the destination folder (move / copy); unused for delete. */
  targetName: string;
}

/** The one status line a finished batch leaves behind. */
export function summarizeBatch(input: BatchSummaryInput): { text: string; error: boolean } {
  const { kind, result, targetName } = input;
  const { done, failures } = result;
  const where = kind === "delete" ? "" : ` to ${targetName}`;
  let text: string;
  if (done.length === 0) {
    text = failures.length > 0 ? `Failed to ${VERB[kind]} ${items(failures.length)}` : "";
  } else {
    const first = done[0];
    let what: string;
    if (failures.length > 0) what = `${done.length} of ${items(done.length + failures.length)}`;
    else if (first && done.length === 1) what = basename(first.source);
    else what = items(done.length);
    text = withClosedDiffs(`${PAST[kind]} ${what}${where}`, result.closedDiffs);
    if (failures.length > 0) text += ` — ${failures.length} failed`;
  }
  return { text, error: failures.length > 0 };
}

/** The alert body listing what a batch could not do: up to five names with their messages. */
export function formatFailures(kind: BatchKind, failures: readonly BatchFailure[]): string {
  const lines = failures.map((f) => `${basename(f.source)}: ${f.message}`);
  return [`Failed to ${VERB[kind]} ${items(failures.length)}:`, ...listWithMore(lines)].join("\n");
}

/** The confirm text for deleting `entries`: today's single-item wording, or a count and names. */
export function deleteConfirmText(
  entries: readonly { name: string; isDirectory: boolean }[],
): string {
  const [only] = entries;
  if (entries.length === 1 && only) {
    const kind = only.isDirectory ? "folder (and everything inside it)" : "file";
    return `Permanently delete this ${kind}? "${only.name}" — this cannot be undone.`;
  }
  const names = listWithMore(entries.map((e) => e.name));
  return `Permanently delete ${items(entries.length)}? This cannot be undone.\n\n${names.join("\n")}`;
}
