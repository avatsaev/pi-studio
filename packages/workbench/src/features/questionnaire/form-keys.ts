/**
 * Keyboard decisions of the questionnaire form (`swe/features/questionnaire-form.md` § The form):
 * Enter goes Next, or submits on Review; Esc arms Decline and a second Esc declines, the same
 * two-step pattern as an ask card (`agent-ui/keyboard.ts`). Pure; `QuestionnaireCard.tsx` wires them.
 */

import type { Hint } from "../agent-ui/keyboard.js";

/** Shown in place of the key hint once the first Esc armed Decline. */
export const DECLINE_WARNING = "Esc again to decline all questions";

export function formHint(armed: boolean, review: boolean): Hint {
  if (armed) return { kind: "warning", text: DECLINE_WARNING };
  return {
    kind: "keys",
    segments: [
      { key: "↵", label: review ? "submit" : "next" },
      { key: "Esc", label: "twice declines all" },
    ],
  };
}

export interface EnterKeyInput {
  readonly key: string;
  readonly modified: boolean;
  /** An IME composition is open: that Enter confirms the composition. */
  readonly composing: boolean;
  /** Focus is on a button or link, whose own Enter activates it. */
  readonly onControl: boolean;
  readonly editable: boolean;
  readonly review: boolean;
  readonly canSubmit: boolean;
}

/** What Enter does: `next` on a question, `submit` on Review when allowed, `null` to leave the key alone. */
export function enterKeyAction(input: EnterKeyInput): "next" | "submit" | null {
  if (input.key !== "Enter" || input.modified || input.composing || input.onControl) return null;
  if (!input.editable) return null;
  if (!input.review) return "next";
  return input.canSubmit ? "submit" : null;
}
