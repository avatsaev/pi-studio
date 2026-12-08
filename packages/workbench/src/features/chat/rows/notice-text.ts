/**
 * Pure helpers behind `NoticeRow` (swe/features/extension-surfaces.md): which of the three level
 * treatments a notification takes, and how its text is cut at `NOTICE_LINE_LIMIT` lines.
 */

/** Lines of a notice shown before the "Show all" toggle. */
export const NOTICE_LINE_LIMIT = 12;

export type NoticeLevel = "info" | "warning" | "error";

/** The extension's level word as a treatment; anything unrecognised is info, as for the toast. */
export function noticeLevel(level: string): NoticeLevel {
  return level === "warning" || level === "error" ? level : "info";
}

export interface NoticeCut {
  /** The text to render: all of it, or its first `limit` lines. */
  text: string;
  /** Whether lines are hidden, i.e. whether the toggle exists. */
  cut: boolean;
}

/** The notice text with its line breaks, cut to `limit` lines unless `expanded`. A trailing line
 *  break is not a line. */
export function cutNotice(
  message: string,
  expanded: boolean,
  limit = NOTICE_LINE_LIMIT,
): NoticeCut {
  const body = message.endsWith("\n") ? message.slice(0, -1) : message;
  const lines = body.split("\n");
  if (lines.length <= limit) return { text: body, cut: false };
  return { text: expanded ? body : lines.slice(0, limit).join("\n"), cut: true };
}
