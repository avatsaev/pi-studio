/**
 * What state the questionnaire form is in, as one decision from the call's submit state, the dialogs
 * the extension has raised and the connection (`swe/features/questionnaire-form.md` § The form,
 * § Submit, § Error handling). Pure: the card only draws what this says.
 */

import type { SubmitState } from "./draft-store.js";
import type { Question } from "./rpiv-walker.js";
import { stopMessage } from "./submit.js";

export interface FormStatusInput {
  readonly submit: SubmitState;
  /** Questions the extension already has an answer for (`QuestionnaireView.sentBefore`). */
  readonly sentBefore: number;
  /** `sentBefore` when this window first saw the form. */
  readonly seenSent: number;
  readonly total: number;
  /** The extension has raised at least one owned dialog that is still pending. */
  readonly hasPending: boolean;
  /** Every owned pending dialog can be answered now (false while disconnected). */
  readonly answerable: boolean;
}

export type FormStatusKind =
  /** Inputs editable, Submit and Decline available. */
  | "ready"
  /** Read-only until the extension raises its first dialog. */
  | "waiting"
  /** Inputs editable, Submit disabled until the connection is back. */
  | "reconnecting"
  /** This window is sending, or has sent: locked, with a progress line. */
  | "busy"
  /** Locked for good in this window: answered elsewhere, or the sequence stopped. */
  | "locked";

export interface FormStatus {
  readonly kind: FormStatusKind;
  /** The line shown in place of the footer's buttons, or `null` while the form is `ready`. */
  readonly text: string | null;
}

/** Another window answered while this one was idle: its dialogs resolved without this window sending. */
export function answeredElsewhere(input: FormStatusInput): boolean {
  return input.submit.kind === "idle" && input.sentBefore > input.seenSent;
}

export function formStatus(input: FormStatusInput): FormStatus {
  const { submit } = input;
  if (submit.kind === "stopped") return { kind: "locked", text: stopMessage(submit.reason) };
  if (submit.kind === "submitting") {
    return { kind: "busy", text: `Sending answers… (${submit.question} of ${input.total})` };
  }
  if (submit.kind === "declining") return { kind: "busy", text: "Declining…" };
  if (submit.kind === "sent") return { kind: "busy", text: "Answers sent" };
  if (answeredElsewhere(input)) return { kind: "locked", text: "Being answered in another window" };
  if (input.sentBefore >= input.total) return { kind: "busy", text: "Answers sent" };
  if (!input.hasPending) return { kind: "waiting", text: "Waiting for the extension…" };
  if (!input.answerable) {
    return {
      kind: "reconnecting",
      text: "Reconnecting — you can send your answers again in a moment",
    };
  }
  return { kind: "ready", text: null };
}

/** Inputs are read-only unless the form is `ready` or `reconnecting`. */
export function isEditable(status: FormStatus): boolean {
  return status.kind === "ready" || status.kind === "reconnecting";
}

/** A single-select question with a preview on any option shows the preview pane. */
export function hasPreviews(question: Question): boolean {
  return !question.multiSelect && question.options.some((o) => o.preview !== undefined);
}

/** The option whose preview the pane shows: the focused one, else the chosen one, else the first with a preview. */
export function previewIndex(
  question: Question,
  chosen: number | null,
  focused: number | null,
): number | null {
  if (!hasPreviews(question)) return null;
  if (focused !== null && focused < question.options.length) return focused;
  if (chosen !== null && chosen < question.options.length) return chosen;
  const first = question.options.findIndex((o) => o.preview !== undefined);
  return first === -1 ? null : first;
}
