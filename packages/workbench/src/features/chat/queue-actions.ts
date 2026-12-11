/**
 * Queued-message controls (`steeringControls`): **Edit** takes a queued message back into the
 * composer, **Send now** cancels the running turn and sends one queued message as a prompt, and
 * **Send all now** (the bar above the composer) does that for the oldest queued message, the rest
 * staying queued. The daemon answers with a closed `reason` instead of an `rpc_error`; each one
 * maps to a toast or a merge into the composer here, so the flow runs against the stores and a
 * fake client in a unit test (this project does not render components under test).
 *
 * What the stream already does is not repeated here: a taken-back or forced message's row
 * disappears through `user_message_retracted`, the forced prompt's new row and the queued chips
 * follow the stream.
 */

import type { PiStudioClient } from "@av-pi-studio/client";
import { useToastStore } from "@av-pi-studio/ui-library";
import { NO_IMAGES, useDraftStore } from "../../stores/draft-store.js";
import { useQueueActionStore } from "../../stores/queue-action-store.js";
import type { TimelineRow, UserRow } from "../../timeline/row-model.js";
import { pendingImageOf, type PendingImage } from "./Attachments.js";

export const NOT_QUEUED_TOAST = "This message was already sent.";
export const ALL_NOT_QUEUED_TOAST = "The queued messages were already sent.";
export const COMPACTING_TOAST = "Wait for the compaction to finish.";
export const CANCEL_TIMEOUT_TOAST = "Couldn't stop the turn. Try again.";
export const BUSY_TOAST = "Another message started a turn first. Yours is back in the composer.";
export const EDIT_FAILED_TOAST = "Couldn't edit the message. Try again.";
export const SEND_NOW_FAILED_TOAST = "Couldn't send the message now. Try again.";
export const SEND_ALL_FAILED_TOAST = "Couldn't send the messages now. Try again.";

/** A queued message handed back by the daemon (`steer_retract_response` ok, or a `busy` force). */
export interface PulledMessage {
  text: string;
  images?: ReadonlyArray<{ mimeType?: string; data?: string }>;
}

/**
 * The composer after a pulled-back message joins it: the pulled text first, then a blank line, then
 * whatever the composer held (a blank draft gets the pulled text alone); the pulled images go after
 * the images already attached. Images without a payload are dropped.
 */
export function mergeIntoDraft(
  draft: string,
  images: readonly PendingImage[],
  pulled: PulledMessage,
): { text: string; images: PendingImage[] } {
  const pulledImages = (pulled.images ?? []).flatMap((image) =>
    image.data === undefined || image.mimeType === undefined
      ? []
      : [pendingImageOf({ mimeType: image.mimeType, data: image.data })],
  );
  return {
    text: draft.trim() === "" ? pulled.text : `${pulled.text}\n\n${draft}`,
    images: [...images, ...pulledImages],
  };
}

/** Number of confirmed (not pending, not failed) queued user rows: what the bar shows as "N queued". */
export function countQueuedRows(rows: readonly TimelineRow[]): number {
  let count = 0;
  for (const row of rows) if (isActionableQueuedRow(row)) count++;
  return count;
}

/** A queued row the daemon knows by id: the only kind Edit / Send now can address. */
export function isActionableQueuedRow(
  row: TimelineRow,
): row is UserRow & { clientMessageId: string } {
  return (
    row.kind === "user" &&
    row.queued === true &&
    row.pending !== true &&
    row.failed !== true &&
    row.clientMessageId !== undefined
  );
}

/** Whether the bar shows: the daemon offers the controls and two or more messages are queued. */
export function showQueueBar(enabled: boolean, queuedCount: number): boolean {
  return enabled && queuedCount >= 2;
}

export interface QueueRowActionsState {
  /** `server_info.features.steeringControls`, and the session has an agent. */
  enabled: boolean;
  /** A Send now / Send all now runs for the session's agent. */
  forcing: boolean;
  /** `clientMessageId`s with their own request in flight. */
  rowsInFlight: Readonly<Record<string, true>>;
}

/** Whether `row` shows Edit and Send now: queued and confirmed, nothing in flight that hides them. */
export function canShowRowActions(row: TimelineRow, state: QueueRowActionsState): boolean {
  return (
    state.enabled &&
    !state.forcing &&
    isActionableQueuedRow(row) &&
    state.rowsInFlight[row.clientMessageId] !== true
  );
}

function toast(text: string): void {
  useToastStore.getState().show(text);
}

function toastError(text: string): void {
  useToastStore.getState().error(text);
}

/** Merges `pulled` into the session's composer as it is NOW (text typed while the request ran stays). */
function mergePulled(sessionId: string, pulled: PulledMessage): void {
  const drafts = useDraftStore.getState();
  const merged = mergeIntoDraft(
    drafts.drafts[sessionId] ?? "",
    drafts.images[sessionId] ?? NO_IMAGES,
    pulled,
  );
  drafts.setDraft(sessionId, merged.text);
  drafts.setImages(sessionId, merged.images);
}

/**
 * Edit: take the queued message back and merge it into the composer. Never rejects: every outcome
 * is a toast or a merge. A request already running for this message is not repeated.
 */
export async function editQueuedMessage(
  client: PiStudioClient,
  sessionId: string,
  agentId: string,
  messageId: string,
): Promise<void> {
  const store = useQueueActionStore.getState();
  if (store.rows[messageId]) return;
  store.startRow(messageId);
  try {
    const answer = await client.agent(agentId).retractSteer(messageId);
    if (answer.ok) mergePulled(sessionId, { text: answer.text ?? "", images: answer.images });
    else toast(NOT_QUEUED_TOAST); // `not_queued`, and a `reason` this client does not know
  } catch {
    toastError(EDIT_FAILED_TOAST);
  } finally {
    useQueueActionStore.getState().endRow(messageId);
  }
}

/**
 * Send now (`messageId`) or Send all now (none: the oldest queued message): cancel the running turn
 * and send the message as a prompt. Never rejects. A force already running for this agent is not
 * repeated, and one that finds the agent taken by another prompt (`busy`) hands the message back
 * into the composer.
 */
export async function forceQueuedMessage(
  client: PiStudioClient,
  sessionId: string,
  agentId: string,
  messageId?: string,
): Promise<void> {
  const all = messageId === undefined;
  const store = useQueueActionStore.getState();
  if ((store.forcing[agentId] ?? 0) > 0) return;
  store.startForce(agentId);
  try {
    const answer = await client.agent(agentId).forceSteer(messageId);
    if (answer.ok) return; // the rows follow the stream
    switch (answer.reason) {
      case "compacting":
        toast(COMPACTING_TOAST);
        break;
      case "cancel_timeout":
        toastError(CANCEL_TIMEOUT_TOAST);
        break;
      case "busy":
        mergePulled(sessionId, { text: answer.text ?? "", images: answer.images });
        toast(BUSY_TOAST);
        break;
      default: // `not_queued`, and a `reason` this client does not know
        toast(all ? ALL_NOT_QUEUED_TOAST : NOT_QUEUED_TOAST);
    }
  } catch {
    toastError(all ? SEND_ALL_FAILED_TOAST : SEND_NOW_FAILED_TOAST);
  } finally {
    useQueueActionStore.getState().endForce(agentId);
  }
}
