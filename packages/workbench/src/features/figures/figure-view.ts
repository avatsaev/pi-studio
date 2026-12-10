/**
 * What a figure row shows, decided without a DOM (`swe/features/timeline-figures.md` § The figure row).
 * The component only maps these values to markup.
 */

import type { Figure } from "@av-pi-studio/protocol";
import type { InlineImageState } from "../../hooks/use-inline-image.js";
import { CURRENT_FILES_TOOLTIP, figureLinks, type FigureLink } from "./figure-details.js";

/** The tallest the image may be, in CSS pixels. */
export const FIGURE_MAX_HEIGHT_PX = 480;

/** The ratio reserved for a figure whose header could not be read. */
const UNKNOWN_SIZE_ASPECT = "4 / 3";

/** The failed state's sentence; the snapshot path follows it. */
export const FIGURE_FAILED_TEXT = "This figure's image is no longer on the daemon.";

export type FigureImageView =
  /** Reserved space with a spinner: not asked yet, or the download is running. */
  | { kind: "loading" }
  | { kind: "ready"; objectUrl: string }
  | { kind: "failed"; message: string; path: string };

/** The image area's state from the cache's state. `idle` (no connection yet) reads as loading. */
export function figureImageView(state: InlineImageState, snapshot: string): FigureImageView {
  switch (state.status) {
    case "ready":
      return { kind: "ready", objectUrl: state.objectUrl };
    case "error":
      return { kind: "failed", message: FIGURE_FAILED_TEXT, path: snapshot };
    case "idle":
    case "loading":
      return { kind: "loading" };
  }
}

/** The longest title part of a saved file's name. */
const SAVE_NAME_MAX = 100;

/** The last segment of a path, and its extension with the dot (`""` when it has none). */
function nameAndExtension(path: string): { name: string; extension: string } {
  const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
  const dot = name.lastIndexOf(".");
  return { name, extension: dot > 0 ? name.slice(dot) : "" };
}

/**
 * The name a figure is saved under: `<title>.<ext>`, the extension taken from the snapshot. The title
 * is made safe as a file name: separators, control characters and `:*?"<>|` become `_`, leading dots
 * go, runs of space collapse, and at most 100 characters stay. A title with nothing left falls back
 * to the snapshot's own name.
 */
export function figureSaveName(figure: Pick<Figure, "title" | "snapshot">): string {
  const { name: snapshotName, extension } = nameAndExtension(figure.snapshot);
  const stem = Array.from(figure.title.replace(/[\p{Cc}/\\:*?"<>|]/gu, "_").replace(/\s+/g, " "))
    .slice(0, SAVE_NAME_MAX)
    .join("")
    .replace(/^[.\s]+/, "")
    .trimEnd();
  return stem === "" ? snapshotName : `${stem}${extension}`;
}

export interface FigureFrame {
  /** CSS `aspect-ratio` of the reserved box: from `width` and `height` before the image loads. */
  readonly aspectRatio: string;
  /** Widest the box may be: the natural width, and no wider than keeps it within the height limit. */
  readonly maxWidthPx: number | null;
}

/** The reserved box of a figure. Without a known size a fixed ratio stands in and the width is free. */
export function figureFrame(figure: Pick<Figure, "width" | "height">): FigureFrame {
  const { width, height } = figure;
  if (!width || !height || width <= 0 || height <= 0) {
    return { aspectRatio: UNKNOWN_SIZE_ASPECT, maxWidthPx: null };
  }
  return {
    aspectRatio: `${width} / ${height}`,
    maxWidthPx: Math.min(width, Math.floor((FIGURE_MAX_HEIGHT_PX * width) / height)),
  };
}

/** The image's alt text: the title, then the caption. */
export function figureAlt(figure: Pick<Figure, "title" | "caption">): string {
  return figure.caption ? `${figure.title}. ${figure.caption}` : figure.title;
}

export interface FigureLinkView extends FigureLink {
  /** The tab's label when it differs from the file's name. */
  readonly tabLabel?: string;
}

export interface FigureLinkGroup {
  readonly heading: string;
  readonly tooltip?: string;
  readonly links: readonly FigureLinkView[];
}

/** The two link groups in display order; a group without a link is left out (D10). */
export function figureLinkGroups(figure: Figure): FigureLinkGroup[] {
  const { saved, current } = figureLinks(figure);
  const groups: FigureLinkGroup[] = [];
  if (saved.length > 0) {
    groups.push({
      heading: "Saved with the figure",
      links: saved.map((l) => ({ ...l, tabLabel: `${l.name} (saved)` })),
    });
  }
  if (current.length > 0) {
    groups.push({ heading: "Current files", tooltip: CURRENT_FILES_TOOLTIP, links: current });
  }
  return groups;
}
