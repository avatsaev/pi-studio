/**
 * The bridge between the global keymap (`hooks/use-shortcuts.ts`) and a chat's timeline: each mounted
 * `Timeline` registers a function that steps its view to the previous or next prompt, and the key
 * handler calls the one of the active chat. A tab nobody registered for answers `false`, so the key
 * keeps its own meaning there.
 */

import type { PromptStep } from "../../timeline/prompt-step.js";

type Navigator = (step: PromptStep) => void;

const navigators = new Map<string, Navigator>();

/** Register `navigate` for chat `sessionId`; the returned function removes it (only if still ours). */
export function registerPromptNavigator(sessionId: string, navigate: Navigator): () => void {
  navigators.set(sessionId, navigate);
  return () => {
    if (navigators.get(sessionId) === navigate) navigators.delete(sessionId);
  };
}

/** Step chat `sessionId` to its previous or next prompt; `false` when it has no timeline mounted. */
export function stepToPrompt(sessionId: string, step: PromptStep): boolean {
  const navigate = navigators.get(sessionId);
  if (!navigate) return false;
  navigate(step);
  return true;
}
