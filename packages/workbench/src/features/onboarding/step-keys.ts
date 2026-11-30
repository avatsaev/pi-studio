/**
 * The keys of the onboarding's non-welcome steps (`swe/features/desktop-onboarding.md` § 5, P16): Enter
 * activates the primary button and Alt+Left goes back, neither of them in a text field. The welcome
 * screens bind their own keys (`welcomeKeyAction`) and do not use this.
 */

import { type WelcomeKeyInput, type WelcomeKeyTarget } from "./welcome-screens.js";

export type StepKeyAction = "primary" | "back";

/** The parts of a DOM element `stepKeyTarget` looks at. */
export interface StepKeyElement {
  tagName: string;
  type?: string;
  isContentEditable: boolean;
}

/** Inputs that do not take typed text: Enter is not theirs, so it reaches the primary button. */
const TEXTLESS_INPUT_TYPES: Readonly<Record<string, true>> = {
  radio: true,
  checkbox: true,
  range: true,
  color: true,
  file: true,
};

/**
 * What the key was pressed on: a text field (Enter and Alt+Left are the field's), a button or link
 * (Enter is theirs), or anything else, a radio card included.
 */
export function stepKeyTarget(element: StepKeyElement | null): WelcomeKeyTarget {
  if (element === null) return "other";
  const tag = element.tagName.toUpperCase();
  if (element.isContentEditable || tag === "TEXTAREA" || tag === "SELECT") return "field";
  if (tag === "INPUT") {
    return TEXTLESS_INPUT_TYPES[(element.type ?? "text").toLowerCase()] === true
      ? "other"
      : "field";
  }
  return tag === "BUTTON" || tag === "A" ? "control" : "other";
}

export function stepKeyAction(
  input: WelcomeKeyInput,
  target: WelcomeKeyTarget,
): StepKeyAction | null {
  if (target === "field" || input.ctrlKey || input.metaKey || input.shiftKey) return null;
  if (input.altKey) return input.key === "ArrowLeft" ? "back" : null;
  return input.key === "Enter" && target === "other" ? "primary" : null;
}
