/**
 * Nested tool-call grouping (swe/features/mcp-servers.md § Timeline, D17, P6).
 *
 * A tool call made by another tool (a `codemode` script's `ctx.executeTool()` call) arrives with
 * `parentCallId` set to the calling call's id. Pure grouping moves every row whose parent row is
 * present into that parent's children, keeping the original order; a row whose parent is missing
 * (or part of a cycle) stays a flat top-level row.
 */

import type { TimelineRow, ToolRow } from "./row-model.js";

export interface ToolRowGroups {
  /** Top-level rows in their original order, with nested children removed. */
  rows: TimelineRow[];
  /** Children per parent tool `callId`, each list in the original row order. */
  childrenByParent: ReadonlyMap<string, readonly ToolRow[]>;
}

/** True when `row` has a parent tool row in `byCallId` and its parent chain is acyclic. */
function hasParentRow(row: ToolRow, byCallId: ReadonlyMap<string, ToolRow>): boolean {
  const seen = new Set<string>([row.callId]);
  let parentId = row.parentCallId;
  while (parentId !== undefined) {
    if (seen.has(parentId)) return false;
    const parent = byCallId.get(parentId);
    if (parent === undefined) return false;
    seen.add(parentId);
    parentId = parent.parentCallId;
  }
  return true;
}

export function groupToolRows(rows: readonly TimelineRow[]): ToolRowGroups {
  const byCallId = new Map<string, ToolRow>();
  for (const row of rows) {
    if (row.kind === "tool") byCallId.set(row.callId, row);
  }

  const topLevel: TimelineRow[] = [];
  const children = new Map<string, ToolRow[]>();
  for (const row of rows) {
    if (
      row.kind === "tool" &&
      row.parentCallId !== undefined &&
      byCallId.has(row.parentCallId) &&
      hasParentRow(row, byCallId)
    ) {
      const list = children.get(row.parentCallId);
      if (list) list.push(row);
      else children.set(row.parentCallId, [row]);
      continue;
    }
    topLevel.push(row);
  }
  return { rows: topLevel, childrenByParent: children };
}
