// Matches, in order: OSC (ESC ] … terminated by BEL or ESC \), CSI (ESC [ params intermediates final),
// and any other two-character escape (ESC + one character).
const ESC = "\u001b";
const BEL = "\u0007";
const ANSI_PATTERN = new RegExp(
  `${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|${ESC}\\[[0-?]*[ -/]*[@-~]|${ESC}[@-Z\\\\-_]`,
  "g",
);

/** Removes ANSI escape sequences (colours, styles, cursor moves, OSC hyperlinks), keeping their text. */
export function stripAnsi(text: string): string {
  return text.includes("\u001b") ? text.replace(ANSI_PATTERN, "") : text;
}
