/**
 * Where "previous prompt" and "next prompt" go, pure so it is tested without a DOM. A prompt is a
 * message the user sent; stepping between them is how a reader moves through a long conversation
 * turn by turn (`features/chat/prompt-navigator.ts` binds it to Alt+↑ / Alt+↓).
 */

/** A prompt whose top is within this many px of the view's top counts as the one the view is at. */
const AT_TOP_TOLERANCE_PX = 2;

export type PromptStep = "previous" | "next";

/**
 * The prompt a step lands on, as a position in `promptStarts` (the top offset of every prompt, in
 * order), or `"end"` when there is no later prompt (the conversation's tail), or `null` when there
 * is nowhere to go (no earlier prompt).
 */
export function stepPrompt(
  promptStarts: readonly number[],
  scrollOffset: number,
  step: PromptStep,
): number | "end" | null {
  if (step === "next") {
    const position = promptStarts.findIndex((start) => start > scrollOffset + AT_TOP_TOLERANCE_PX);
    return position === -1 ? "end" : position;
  }
  for (let position = promptStarts.length - 1; position >= 0; position--) {
    if ((promptStarts[position] ?? 0) < scrollOffset - AT_TOP_TOLERANCE_PX) return position;
  }
  return null;
}
