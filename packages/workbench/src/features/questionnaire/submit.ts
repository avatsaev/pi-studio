/**
 * The Submit sequence (`swe/features/questionnaire-form.md` § Submit): nothing reaches the extension
 * until Submit, then the workbench answers rpiv's dialogs one after another itself, in question order
 * ("choose" then "own" for an own text on a single-select). A pure state machine
 * (`nextSubmitAction`, `nextCursor`) plus a thin runner (`runSubmit`) over an injected environment, so
 * the store supplies the live dialogs, `respondToUi` and a change signal and the sequence is testable
 * without either.
 *
 * Every deviation stops the sequence rather than guessing: the dialogs that are left render as ordinary
 * ask cards (the caller treats the call as unrecognised from then on).
 */

import type { AgentUiResponse } from "@av-pi-studio/protocol";
import type { OwnedPending } from "./binding.js";
import type { Draft } from "./draft.js";
import { isDraftComplete } from "./draft.js";
import type { DialogPosition, Question } from "./rpiv-walker.js";
import { dialogOrder, responseFor } from "./rpiv-walker.js";

/** How long the next owned dialog may take to arrive before the extension is taken to have stopped asking. */
export const DIALOG_WAIT_MS = 10_000;

export type SubmitStopReason =
  /** The next dialog did not arrive in time, or is not what the mirror expects. */
  | "stopped_asking"
  /** `respondToUi` failed: it lost the first-answer-wins race, or the connection dropped. */
  | "respond_failed"
  /** The extension is already past the dialog this window is waiting for: another window answered it. */
  | "answered_elsewhere";

const STOP_MESSAGES: Readonly<Record<SubmitStopReason, string>> = {
  stopped_asking: "The extension stopped asking.",
  respond_failed: "Could not send the answer. It may have been answered in another window.",
  answered_elsewhere: "Answered in another window.",
};

/** The words for a stop, shown in place of the form's footer. */
export function stopMessage(reason: SubmitStopReason): string {
  return STOP_MESSAGES[reason];
}

/** The dialog the sequence waits for next. */
export type SubmitCursor = DialogPosition;

export type SubmitAction =
  | { readonly kind: "send"; readonly requestId: string; readonly response: AgentUiResponse }
  | { readonly kind: "wait" }
  | { readonly kind: "stop"; readonly reason: SubmitStopReason };

export interface SubmitInput {
  readonly questions: readonly Question[];
  /** Complete for every question from the cursor on. */
  readonly draft: Draft;
  readonly cursor: SubmitCursor;
  /** The call's owned pending dialogs now, oldest first (`QuestionnaireView.pending`). */
  readonly pending: readonly OwnedPending[];
  /** How long this window has been waiting for the dialog at the cursor. */
  readonly waitedMs: number;
  readonly waitLimitMs?: number;
}

/**
 * What to do about the dialog at the cursor: send its answer once it is pending and answerable; stop
 * when the extension has moved past it (another window answered), or when it took longer than the wait
 * limit; otherwise wait. A dialog that arrived but does not fit the draft stops the sequence.
 */
export function nextSubmitAction(input: SubmitInput): SubmitAction {
  const { questions, draft, cursor, pending } = input;
  const here = pending.find(
    (p) => p.questionIndex === cursor.questionIndex && p.step === cursor.step,
  );
  if (here?.entry.answerable) {
    const q = questions[cursor.questionIndex];
    const d = draft[cursor.questionIndex];
    const response =
      q !== undefined && d !== undefined ? responseFor(d, q, here.entry, cursor.step) : null;
    return response === null
      ? { kind: "stop", reason: "stopped_asking" }
      : { kind: "send", requestId: here.entry.requestId, response };
  }
  if (here === undefined && pending.some((p) => dialogOrder(p) > dialogOrder(cursor))) {
    return { kind: "stop", reason: "answered_elsewhere" };
  }
  return input.waitedMs >= (input.waitLimitMs ?? DIALOG_WAIT_MS)
    ? { kind: "stop", reason: "stopped_asking" }
    : { kind: "wait" };
}

/**
 * Where the sequence goes after the dialog at `cursor` was answered: the follow-up input for an own
 * text on a single-select, else the next question; `null` after the last one.
 */
export function nextCursor(
  questions: readonly Question[],
  draft: Draft,
  cursor: SubmitCursor,
): SubmitCursor | null {
  const q = questions[cursor.questionIndex];
  const d = draft[cursor.questionIndex];
  if (
    q !== undefined &&
    d !== undefined &&
    !q.multiSelect &&
    !d.multi &&
    d.option === null &&
    cursor.step === "choose"
  ) {
    return { questionIndex: cursor.questionIndex, step: "own" };
  }
  const next = cursor.questionIndex + 1;
  return next < questions.length ? { questionIndex: next, step: "choose" } : null;
}

export type SubmitOutcome =
  | { readonly kind: "sent" }
  | { readonly kind: "stopped"; readonly reason: SubmitStopReason };

/** What the runner needs from the store. */
export interface SubmitEnv {
  /** The call's owned pending dialogs now, or `null` when the call is no longer an open form. */
  pending(): readonly OwnedPending[] | null;
  /** `respondToUi`: resolves `true` when the answer was accepted. */
  respond(requestId: string, response: AgentUiResponse): Promise<boolean>;
  /** Resolves on the next change of the dialogs, or after `ms`, whichever comes first. */
  changed(ms: number): Promise<void>;
  now(): number;
  /** Called with the dialog the sequence is about to wait for or send (for "Sending answers… (k of n)"). */
  onCursor?(cursor: SubmitCursor): void;
}

/**
 * Runs the sequence from question `from` (the first not yet sent). Throws if a draft from there on is
 * incomplete: Submit is only offered for a complete draft.
 */
export async function runSubmit(
  env: SubmitEnv,
  questions: readonly Question[],
  draft: Draft,
  from = 0,
  waitLimitMs: number = DIALOG_WAIT_MS,
): Promise<SubmitOutcome> {
  if (!isDraftComplete(questions.slice(from), draft.slice(from))) {
    throw new Error("Cannot submit an incomplete questionnaire");
  }
  let cursor: SubmitCursor | null = { questionIndex: from, step: "choose" };
  let waitingSince = env.now();
  while (cursor !== null) {
    env.onCursor?.(cursor);
    const pending = env.pending();
    if (pending === null) return { kind: "stopped", reason: "stopped_asking" };
    const waitedMs = env.now() - waitingSince;
    const action = nextSubmitAction({ questions, draft, cursor, pending, waitedMs, waitLimitMs });
    if (action.kind === "stop") return { kind: "stopped", reason: action.reason };
    if (action.kind === "wait") {
      await env.changed(waitLimitMs - waitedMs);
      continue;
    }
    if (!(await env.respond(action.requestId, action.response))) {
      return { kind: "stopped", reason: "respond_failed" };
    }
    cursor = nextCursor(questions, draft, cursor);
    waitingSince = env.now();
  }
  return { kind: "sent" };
}
