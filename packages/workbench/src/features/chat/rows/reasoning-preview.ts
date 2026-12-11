/**
 * The plain-text preview a folded thinking row shows under its header: the start of the thought
 * with markdown syntax removed and line breaks folded into spaces, so the row's three-line clamp
 * fills with words rather than `**`, `#` or a code fence. Pure so it is tested without a DOM.
 *
 * Only the first `PREVIEW_SOURCE_CHARS` of the text are read: the clamp shows far less, and a
 * folded row costs one slice, not a markdown render. `previewOmitsText` says when that left some of
 * the thought out, whatever the clamp shows.
 */

/** How much of the thought's start the preview is made from; more than three lines usually show. */
export const PREVIEW_SOURCE_CHARS = 600;

/** Whether `reasoningPreview(text)` was made from only a part of `text`: in a pane wide enough to
 * show all of the preview there is still more of the thought to open. */
export function previewOmitsText(text: string): boolean {
  return text.length > PREVIEW_SOURCE_CHARS;
}

export function reasoningPreview(text: string): string {
  return text
    .slice(0, PREVIEW_SOURCE_CHARS)
    .split(/\r?\n/)
    .filter((line) => !/^\s*(```|~~~)/.test(line))
    .map((line) => line.replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, ""))
    .join(" ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`~]+/g, "")
    .replace(/(^|\s)_+|_+(?=\s|$)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
