/**
 * Fold input of a tool row (`timeline/row-folding.ts`). A figure row has no folded state and is not
 * grouped with neighbouring tool calls (`swe/features/timeline-figures.md` P8): it is the content, like prose.
 */

import type { FoldInput } from "../../timeline/row-folding.js";
import type { ToolRow } from "../../timeline/row-model.js";
import { parseFigure } from "./figure-details.js";

export function toolFoldInput(
  row: ToolRow,
  isNewest: boolean,
): (FoldInput & { id: string }) | null {
  if (parseFigure(row) !== null) return null;
  return { id: row.id, kind: "tool", status: row.status, isNewest };
}
