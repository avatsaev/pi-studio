/**
 * Put a cancelled prompt back in the composer (swe/features/cancel-prompt-restore.md): the effect
 * half. `cancel-restore.ts` decides; this merges the restored prompt into the session's draft as it
 * is at that moment (the steer-Edit rule) and focuses the session's composer when one is mounted.
 */

import { useToastStore } from "@av-pi-studio/ui-library";
import { NO_IMAGES, useDraftStore } from "../../stores/draft-store.js";
import { useSessionStore } from "../../stores/session-store.js";
import { forgetSession, onTurnCanceled, onTurnEnded, type OwnSend } from "./cancel-restore.js";
import { mergeIntoDraft } from "./queue-actions.js";

export const STOP_FAILED_TOAST = "Couldn't stop the agent";

/** Focuses a mounted composer with the caret at `caret` (an offset into its draft). */
type FocusComposer = (caret: number) => void;

const composers = new Map<string, FocusComposer>();

/** A composer for `sessionId` is mounted; returns the function that unregisters it. */
export function registerComposer(sessionId: string, focus: FocusComposer): () => void {
  composers.set(sessionId, focus);
  return () => {
    if (composers.get(sessionId) === focus) composers.delete(sessionId);
  };
}

/** The user stopped the agent and the stop did not take: a toast, nothing restored. */
export function showStopFailed(): void {
  useToastStore.getState().error(STOP_FAILED_TOAST);
}

function restore(sessionId: string, send: OwnSend): void {
  const drafts = useDraftStore.getState();
  const merged = mergeIntoDraft(
    drafts.drafts[sessionId] ?? "",
    drafts.images[sessionId] ?? NO_IMAGES,
    send,
  );
  drafts.setDraft(sessionId, merged.text);
  drafts.setImages(sessionId, merged.images);
  composers.get(sessionId)?.(send.text.length);
}

/** A stream event of `sessionId`'s agent: a cancelled turn restores, a completed/failed one disarms. */
export function applyTurnEnd(sessionId: string, kind: string): void {
  if (kind === "turn_canceled") {
    const send = onTurnCanceled(sessionId, Date.now());
    if (send) restore(sessionId, send);
  } else if (kind === "turn_completed" || kind === "turn_failed") {
    onTurnEnded(sessionId);
  }
}

// A removed session drops its sends and any armed intent.
useSessionStore.subscribe((state, prev) => {
  if (state.order === prev.order) return;
  for (const id of prev.order) if (!state.sessions[id]) forgetSession(id);
});
