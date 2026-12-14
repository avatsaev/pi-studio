/**
 * Put a cancelled prompt back in the composer (swe/features/cancel-prompt-restore.md): the pure
 * decision half. Three window-local, in-memory pieces, no React:
 *
 * - the **own-sends record**: what this window sent per session, as the user typed it (empty text
 *   for an image-only send), the last {@link MAX_OWN_SENDS} per session;
 * - {@link currentTurnPrompt}: which user row started the running turn;
 * - the **restore intent** per session: armed by Stop, applied once by the turn's `turn_canceled`,
 *   cleared by a completed or failed turn, by a failed interrupt, or by the 60 s expiry.
 *
 * Turn ends in the timeline rows: `turn_canceled` leaves a system row "(canceled)" and
 * `turn_failed` an error row, but `turn_completed` leaves no row, and neither carries a `turnId`
 * (the stream event has an optional one, the reducer drops it). So the rows alone cannot bound a
 * completed turn; `currentTurnPrompt` therefore takes the last non-steer user row after the last
 * cancel/error row, where own steers are known from the record.
 */

import type { UserRow, TimelineRow } from "../../timeline/row-model.js";
import type { PulledMessage } from "./queue-actions.js";

export const MAX_OWN_SENDS = 20;
export const INTENT_TTL_MS = 60_000;

export interface OwnSend extends PulledMessage {
  text: string;
  /** True for a message sent as a steer: it never starts a turn, so it is never restored. */
  steer?: boolean;
}

interface Intent {
  clientMessageId: string;
  armedAt: number;
}

/** Insertion-ordered per session: the oldest entry is evicted first. */
const ownSends = new Map<string, Map<string, OwnSend>>();
const intents = new Map<string, Intent>();

/** Remember what this window sent; keeps only the newest {@link MAX_OWN_SENDS} per session. */
export function recordOwnSend(sessionId: string, clientMessageId: string, send: OwnSend): void {
  let sends = ownSends.get(sessionId);
  if (!sends) {
    sends = new Map();
    ownSends.set(sessionId, sends);
  }
  sends.delete(clientMessageId);
  sends.set(clientMessageId, send);
  while (sends.size > MAX_OWN_SENDS) {
    const oldest = sends.keys().next();
    if (oldest.done) break;
    sends.delete(oldest.value);
  }
}

export function ownSendOf(sessionId: string, clientMessageId: string): OwnSend | undefined {
  return ownSends.get(sessionId)?.get(clientMessageId);
}

/** The session is gone: drop its record and any armed intent. */
export function forgetSession(sessionId: string): void {
  ownSends.delete(sessionId);
  intents.delete(sessionId);
}

function endsTurn(row: TimelineRow): boolean {
  return row.kind === "error" || (row.kind === "system" && row.text === "(canceled)");
}

/**
 * The user row that started the running turn: the last row of the loaded window that is a user
 * message with an id, is not one of this window's own steers, and comes after the last
 * cancel/error row. `null` when there is none.
 */
export function currentTurnPrompt(
  rows: readonly TimelineRow[],
  sessionId: string,
): { clientMessageId: string } | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (!row || endsTurn(row)) return null;
    if (row.kind !== "user") continue;
    const { clientMessageId } = row as UserRow;
    if (clientMessageId === undefined) continue;
    if (ownSendOf(sessionId, clientMessageId)?.steer) continue;
    return { clientMessageId };
  }
  return null;
}

/** Stop pressed: arm the restore when this window sent the prompt. Returns whether it armed. */
export function arm(sessionId: string, clientMessageId: string, now: number): boolean {
  const send = ownSendOf(sessionId, clientMessageId);
  if (!send || send.steer) return false;
  if (intents.has(sessionId)) return true; // a second Stop while the first is in flight
  intents.set(sessionId, { clientMessageId, armedAt: now });
  return true;
}

/** `turn_canceled`: the text and images to put back, once; `null` when nothing is armed or it expired. */
export function onTurnCanceled(sessionId: string, now: number): OwnSend | null {
  const intent = intents.get(sessionId);
  intents.delete(sessionId);
  if (!intent || now - intent.armedAt > INTENT_TTL_MS) return null;
  return ownSendOf(sessionId, intent.clientMessageId) ?? null;
}

/** `turn_completed` / `turn_failed`: the abort lost the race, nothing to restore. */
export function onTurnEnded(sessionId: string): void {
  intents.delete(sessionId);
}

/** The interrupt failed: nothing will be cancelled. */
export function disarm(sessionId: string): void {
  intents.delete(sessionId);
}
