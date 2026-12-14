/**
 * Fork completion — how a settled fork RPC is applied (`swe/features/conversation-fork.md`
 * § Workbench). A fork creates a new session on the daemon; the response carries it
 * (`payload.agent`) with the selected message's text and images. Success registers that session,
 * opens it in a chat tab next to the source and puts the message in ITS composer; the source session
 * and its composer are never written. Failure of either RPC is a toast.
 *
 * Split out of `ForkDialog.tsx` and the click handlers so these decisions are testable without
 * mounting anything — each function reads/writes the relevant stores directly via `.getState()`,
 * the same imperative pattern `queue-actions.ts` uses.
 */

import { RpcError } from "@av-pi-studio/client";
import type { AgentListEntry } from "@av-pi-studio/protocol";
import { clearWhenIdle, useToastStore } from "@av-pi-studio/ui-library";
import { daemonHomeDir } from "../../lib/connection/connection-store.js";
import { useDraftStore } from "../../stores/draft-store.js";
import { useLayoutStore } from "../../stores/layout-store.js";
import { useSessionStore } from "../../stores/session-store.js";
import { tabIds } from "../../stores/tab-store.js";
import { restoredAgentOfEntry, sessionEntryOfAgent } from "../sessions/agent-session-entry.js";
import { openChatTab } from "../sessions/open-chat-tab.js";
import { normalizeCwd } from "../sessions/workspace-grouping.js";
import { pendingImageOf } from "./Attachments.js";

/** The source has no session file yet (a draft, or a provider without fork support). */
export const FORK_NOT_FORKABLE_TOAST = "This session has nothing to fork yet";
/** The source started a turn (or compacts) between the click and the daemon's answer. */
export const FORK_BUSY_TOAST = "Wait for the agent to finish before forking.";
/** The listed message is gone from the conversation (it changed since the list was read). */
export const FORK_INVALID_ENTRY_TOAST = "That message is no longer part of this conversation.";
/** The fallback when a caught error carries no readable message. */
export const FORK_GENERIC_ERROR_TOAST = "Couldn't fork. Try again.";

/** The daemon's refusals: an `rpc_error` code, or the same word leading the message (`busy: …`). */
const REFUSAL = /^(busy|not_forkable|invalid_entry)\b/;

/** What `fork()` resolves to, as far as this flow reads it. */
export interface ForkResult {
  /** The new session's agent (same entry shape as `list_agents_response.agents[]`). */
  agent: AgentListEntry;
  /** The selected message's text, `""` for an image-only message. */
  text: string;
  /** The selected message's images, base64. */
  images?: ReadonlyArray<{ mimeType: string; data: string }>;
}

/** Puts the caret in a session's composer once one is mounted. */
export type FocusComposer = (sessionId: string) => void;

/** The toast for a failed `forkMessages()` or `fork()`. */
export function forkFailureToast(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  const code = error instanceof RpcError ? (error.code ?? "") : "";
  const refusal = REFUSAL.exec(code)?.[1] ?? REFUSAL.exec(message)?.[1];
  switch (refusal) {
    case "not_forkable":
      return FORK_NOT_FORKABLE_TOAST;
    case "busy":
      return FORK_BUSY_TOAST;
    case "invalid_entry":
      return FORK_INVALID_ENTRY_TOAST;
    default:
      return message ? `Couldn't fork: ${message}` : FORK_GENERIC_ERROR_TOAST;
  }
}

/**
 * Applies a failed fork request: one toast with the mapped message. Its own `aria-live` region is
 * the announcement; `clearWhenIdle` only ends the "Forking…" one spoken when the request was fired.
 */
export function applyForkError(error: unknown): void {
  clearWhenIdle();
  useToastStore.getState().error(forkFailureToast(error));
}

/**
 * Applies a resolved `fork()`: registers the new session first in the sidebar order, opens its chat
 * tab in the pane of the source's tab (activated), and fills ITS draft with the message. The source
 * session, its tab and its draft are not touched. An `agent` without an id toasts the generic
 * failure. Returns the new session's id, or `null` when nothing was opened.
 */
export function applyForkSuccess(
  sourceAgentId: string,
  result: ForkResult,
  focusComposer: FocusComposer,
): string | null {
  const agent = restoredAgentOfEntry(result.agent);
  if (!agent) {
    applyForkError(null);
    return null;
  }
  clearWhenIdle();

  const sessions = useSessionStore.getState();
  const created = sessionEntryOfAgent(agent);
  sessions.hydrate(created, "first");
  const session = sessions.findByAgentId(agent.agentId) ?? created;

  const homeDir = daemonHomeDir();
  const source = sessions.findByAgentId(sourceAgentId);
  const sourcePane = source
    ? useLayoutStore
        .getState()
        .paneOfTab(normalizeCwd(source.cwd || "~", homeDir), tabIds.chat(source.id))
    : null;
  openChatTab(session, homeDir, sourcePane ?? undefined);

  const drafts = useDraftStore.getState();
  if (result.text !== "") drafts.setDraft(session.id, result.text);
  if (result.images && result.images.length > 0) {
    drafts.setImages(session.id, result.images.map(pendingImageOf));
  }
  focusComposer(session.id);
  return session.id;
}
