/**
 * Recognition and links of a `show_figure` row (`swe/features/timeline-figures.md` § Recognition, § The
 * figure row, P6, D10). Pure. Recognition fails closed like the questionnaire's: anything that is not a
 * completed `show_figure` call whose `details.figure` parses as version 1 is `null`, and the row stays the
 * ordinary tool card.
 */

import type { Figure } from "@av-pi-studio/protocol";
import { figureDetailsSchema } from "@av-pi-studio/protocol";
import type { TimelineRow } from "../../timeline/row-model.js";

export const FIGURE_TOOL_NAME = "show_figure";

/** The one `details.figure` version this client reads. */
const FIGURE_VERSION = 1;

export type FigureLabel = "Script" | "Data" | "Source";

export interface FigureLink {
  readonly label: FigureLabel;
  /** The file's name as shown next to the label. */
  readonly name: string;
  /** Absolute path the link opens. */
  readonly path: string;
}

export interface FigureLinks {
  /** `Saved with the figure`: the script as it was when the figure was shown. Empty when no copy was kept. */
  readonly saved: readonly FigureLink[];
  /** `Current files`: Script, Data and Source as they are now, each only when its path is present. */
  readonly current: readonly FigureLink[];
}

/** The tooltip of the `Current files` group. */
export const CURRENT_FILES_TOOLTIP = "These files may have changed since the figure was shown.";

/** The figure of a completed `show_figure` row, or `null` when the row is anything else (P6). */
export function parseFigure(row: TimelineRow): Figure | null {
  if (row.kind !== "tool" || row.status !== "completed") return null;
  const { tool } = row;
  if (tool.kind !== "tool" || tool.name !== FIGURE_TOOL_NAME) return null;
  if (tool.detailsCut !== undefined) return null;
  const parsed = figureDetailsSchema.safeParse(tool.details);
  if (!parsed.success || parsed.data.figure.version !== FIGURE_VERSION) return null;
  return parsed.data.figure;
}

/** The last segment of a path in either separator style. */
function fileName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1) || path;
}

function link(label: FigureLabel, path: string | undefined, name?: string): FigureLink[] {
  if (path === undefined || path === "") return [];
  return [{ label, name: name ?? fileName(path), path }];
}

/**
 * The row's two link groups (D10). The saved copy is stored under a content hash, so its link carries the
 * script's own name; a group without a link is empty and left out by the renderer.
 */
export function figureLinks(figure: Figure): FigureLinks {
  const scriptName = figure.script ? fileName(figure.script) : undefined;
  return {
    saved: link("Script", figure.scriptSnapshot, scriptName),
    current: [
      ...link("Script", figure.script),
      ...link("Data", figure.data),
      ...link("Source", figure.source),
    ],
  };
}
