/**
 * The fork flows against a client: what a click on a row's fork button, the session menu's "Fork
 * from…" item and a picker row each do (`swe/features/conversation-fork.md` § Workbench). Plain
 * functions over the stores and a structural client, so each runs in a unit test with a fake client
 * (this project does not render components under test); `use-fork-action.ts` binds them to hooks.
 *
 * Every flow holds the source agent's single `fork-store` slot (`begin`) from the click to the
 * answer, so a second click is refused and the session's other fork controls stay disabled. A
 * failure of `forkMessages()` or `fork()` toasts (`fork-result.ts`) and frees the slot.
 */

import { clearWhenIdle, speak } from "@av-pi-studio/ui-library";
import { useForkStore } from "../../stores/fork-store.js";
import { correlateForkTarget, messagesOfWindow, type ForkTarget } from "./fork-correlation.js";
import {
  applyForkError,
  applyForkSuccess,
  type FocusComposer,
  type ForkResult,
} from "./fork-result.js";

/** The two fork RPCs of one agent, as `PiStudioClient.agent(id)` offers them. */
export interface ForkAgentRpc {
  fork(entryId: string): Promise<ForkResult>;
  forkMessages(): Promise<{ messages: ForkTarget[] }>;
}

/** What these flows need of the client. */
export interface ForkClient {
  agent(agentId: string): ForkAgentRpc;
}

/** `fork(entryId)` and its outcome; the caller holds the agent's pending slot, released here. */
async function forkEntry(
  client: ForkClient,
  agentId: string,
  entryId: string,
  focusComposer: FocusComposer,
): Promise<void> {
  try {
    applyForkSuccess(agentId, await client.agent(agentId).fork(entryId), focusComposer);
  } catch (error) {
    applyForkError(error);
  } finally {
    useForkStore.getState().end(agentId);
  }
}

/** The clicked row of a session, and the window it was clicked in. */
export interface ForkRowClick {
  agentId: string;
  /** The row's ordinal among the session's confirmed user rows. */
  ordinal: number;
  /** Texts of the session's confirmed user rows at the click, in transcript order. */
  confirmedTexts: readonly string[];
  /** The timeline window has older rows above it, so it holds the tail of the conversation. */
  hasOlder: boolean;
  /** The control to return focus to when the picker closes. */
  triggerElement: HTMLElement | null;
}

/**
 * A fork button was clicked: list the entries fresh (never cached; the list is only valid against
 * the CURRENT branch), match the row, and fork at once. A row that cannot be matched safely opens
 * the picker instead.
 */
export async function forkFromRow(
  client: ForkClient,
  click: ForkRowClick,
  focusComposer: FocusComposer,
): Promise<void> {
  const { agentId, ordinal, confirmedTexts, hasOlder, triggerElement } = click;
  if (!useForkStore.getState().begin(agentId, ordinal)) return;
  speak("Forking…");
  let messages: ForkTarget[];
  try {
    ({ messages } = await client.agent(agentId).forkMessages());
  } catch (error) {
    useForkStore.getState().end(agentId);
    applyForkError(error);
    return;
  }
  const result = correlateForkTarget(
    confirmedTexts,
    ordinal,
    messagesOfWindow(messages, confirmedTexts.length, hasOlder),
  );
  if (result.outcome === "matched") {
    await forkEntry(client, agentId, result.target.entryId, focusComposer);
    return;
  }
  useForkStore.getState().end(agentId);
  clearWhenIdle();
  useForkStore.getState().openPicker(agentId, messages, triggerElement);
}

/** The session menu's "Fork from…": open the picker over the fresh message list. */
export async function openForkPicker(
  client: ForkClient,
  agentId: string,
  triggerElement: HTMLElement | null,
): Promise<void> {
  if (!useForkStore.getState().begin(agentId, null)) return;
  try {
    const { messages } = await client.agent(agentId).forkMessages();
    useForkStore.getState().openPicker(agentId, messages, triggerElement);
  } catch (error) {
    applyForkError(error);
  } finally {
    useForkStore.getState().end(agentId);
  }
}

/** A picker row was chosen: close the picker and fork that message at once. */
export async function forkFromPicker(
  client: ForkClient,
  agentId: string,
  entryId: string,
  focusComposer: FocusComposer,
): Promise<void> {
  useForkStore.getState().close();
  if (!useForkStore.getState().begin(agentId, null)) return;
  speak("Forking…");
  await forkEntry(client, agentId, entryId, focusComposer);
}
