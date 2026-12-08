/**
 * `bindQuestionnaires` — which `ask_user_question` rows are shown as a questionnaire form, which
 * extension dialogs belong to which row, and what state each row is in
 * (`swe/features/questionnaire-form.md` § Recognition and binding). Pure over the timeline rows and an
 * agent's pending and resolved dialogs.
 *
 * Every rule fails closed to today's rendering (`ToolCard` plus one ask card per dialog): a dialog is
 * owned only if it matches the mirror exactly; a running call is a form only while it is the sole
 * running questionnaire and its owned pending dialogs arrive in question order; a finished call is an
 * answered group only if its result `details` parse. A dialog that is not owned stays an ordinary ask
 * card, so the caller drops exactly `owned` from the ask layout.
 */

import type { AgentUiPendingEntry, AgentUiResolvedEntry } from "@av-pi-studio/client";
import type { ArgumentsCut } from "@av-pi-studio/protocol";
import type { TimelineRow } from "../../timeline/row-model.js";
import { isRecovered, mergeAskEntries } from "../agent-ui/ask-list.js";
import type { Answer, DialogPosition, Question } from "./rpiv-walker.js";
import { answersFromDetails, dialogOrder, matchDialog, parseQuestionnaire } from "./rpiv-walker.js";

/** An owned dialog that is still pending, with the question and step it answers. */
export interface OwnedPending extends DialogPosition {
  readonly entry: AgentUiPendingEntry;
}

export type QuestionnaireView =
  | {
      /** A running, recognised call: the form. */
      readonly kind: "open";
      readonly questions: readonly Question[];
      /** The question the extension is on: the first with an owned pending dialog (clamped to the last). */
      readonly current: number;
      /**
       * How many leading questions the extension already has an answer for (dialogs resolved before this
       * window drafted anything: a reload mid-submit, another window). They show a locked "Sent" chip with no
       * value. `questions.length` means all sent and the call is about to finish.
       */
      readonly sentBefore: number;
      /** Owned pending dialogs, oldest first, strictly in question and step order. Empty: waiting for the extension. */
      readonly pending: readonly OwnedPending[];
      /** The first owned pending dialog came from a snapshot (reload), not live. */
      readonly recovered: boolean;
    }
  | {
      /** A finished call with parsed answers. `null` entries are questions left unanswered. */
      readonly kind: "answered";
      readonly questions: readonly Question[];
      readonly answers: readonly (Answer | null)[];
    }
  | { readonly kind: "declined"; readonly questions: readonly Question[] }
  /** Recognised arguments, but today's rendering: two running calls, out-of-order dialogs. */
  | { readonly kind: "unrecognised" }
  /** A finished call whose `details` are absent or do not parse: the generic tool card. */
  | { readonly kind: "generic" };

export interface QuestionnaireBinding {
  /** One view per `ask_user_question` row whose arguments parse; rows absent here are ordinary tool rows. */
  readonly byCallId: ReadonlyMap<string, QuestionnaireView>;
  /** Request ids of the dialogs (pending or resolved) the form owns: the ask layout drops these. */
  readonly owned: ReadonlySet<string>;
}

const EMPTY_BINDING: QuestionnaireBinding = { byCallId: new Map(), owned: new Set() };
const NO_CALLS: ReadonlySet<string> = new Set();

interface Call {
  readonly callId: string;
  readonly questions: readonly Question[];
  readonly running: boolean;
  readonly startedAt: number | null;
  readonly details: unknown;
  readonly detailsCut: readonly ArgumentsCut[] | undefined;
  readonly order: number;
}

interface OwnedResolved extends DialogPosition {
  readonly entry: AgentUiResolvedEntry;
}

/** The dialogs one call owns, each list oldest first. */
interface Owned {
  readonly pending: OwnedPending[];
  readonly resolved: OwnedResolved[];
}

function toMs(value: number | string | undefined): number | null {
  if (value === undefined) return null;
  const ms = typeof value === "number" ? value : Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** True when the owned pending dialogs are in question order: strictly increasing question and step. */
function inOrder(pending: readonly OwnedPending[]): boolean {
  return pending.every((p, i) => i === 0 || dialogOrder(pending[i - 1]!) < dialogOrder(p));
}

function collectCalls(rows: readonly TimelineRow[]): Call[] {
  const calls: Call[] = [];
  for (const [order, row] of rows.entries()) {
    if (row.kind !== "tool" || row.tool.kind !== "tool") continue;
    const questions = parseQuestionnaire(row.tool);
    if (questions === null) continue;
    calls.push({
      callId: row.callId,
      questions,
      running: row.status === "running",
      startedAt: toMs(row.timestamp),
      details: row.tool.details,
      detailsCut: row.tool.detailsCut,
      order,
    });
  }
  return calls;
}

/**
 * How far before its call's timestamp a dialog may be stamped and still belong to it. The daemon stamps
 * a dialog when it arrives, but a tool row after the recorder's asynchronous hop (it can wait for the
 * timeline store), so the first dialog of a call can carry a stamp a few milliseconds earlier than the
 * call's own. Small enough that a dialog of an earlier call is not taken for the next call's.
 */
export const START_SKEW_MS = 250;

/** For each dialog, in time order: the newest call that started no later than it (give or take `START_SKEW_MS`) and matches it. */
function assignDialogs(
  calls: readonly Call[],
  pending: readonly AgentUiPendingEntry[],
  resolved: readonly AgentUiResolvedEntry[],
): Map<string, Owned> {
  const newestFirst = calls
    .filter((c) => c.startedAt !== null)
    .toSorted((a, b) => b.startedAt! - a.startedAt! || b.order - a.order);
  const byCall = new Map<string, Owned>();
  for (const item of mergeAskEntries(pending, resolved)) {
    const createdAt = toMs(item.entry.createdAt);
    if (createdAt === null) continue;
    // Rpiv's dialogs carry no deadline; one that has one is not rpiv's (fail closed).
    if (item.kind === "pending" && item.entry.timeoutMs !== undefined) continue;
    for (const call of newestFirst) {
      if (call.startedAt! - START_SKEW_MS > createdAt) continue;
      const position = matchDialog(call.questions, item.entry);
      if (position === null) continue;
      let owned = byCall.get(call.callId);
      if (owned === undefined) {
        owned = { pending: [], resolved: [] };
        byCall.set(call.callId, owned);
      }
      if (item.kind === "pending") owned.pending.push({ ...position, entry: item.entry });
      else owned.resolved.push({ ...position, entry: item.entry });
      break;
    }
  }
  return byCall;
}

/**
 * How many leading questions are answered once nothing is pending: the last resolved owned dialog's
 * question, plus one unless it is a single-select "choose" step, which may still be followed by its
 * own-text input. That step is known to have taken an option only when this client answered it with a
 * line that is not the sentinel (the last offered line); otherwise the question counts as still open.
 */
function sentWithoutPending(
  resolved: readonly OwnedResolved[],
  questions: readonly Question[],
): number {
  const last = resolved.at(-1);
  if (last === undefined) return 0;
  if (last.step === "own" || questions[last.questionIndex]?.multiSelect)
    return last.questionIndex + 1;
  const offered = last.entry.payload.options;
  const value = last.entry.answer?.value;
  const sentinel = Array.isArray(offered) ? offered.at(-1) : undefined;
  const tookOption = value !== undefined && sentinel !== undefined && value !== sentinel;
  return tookOption ? last.questionIndex + 1 : last.questionIndex;
}

function openView(call: Call, owned: Owned): QuestionnaireView {
  const total = call.questions.length;
  const first = owned.pending[0];
  const sentBefore =
    first !== undefined
      ? first.questionIndex
      : Math.min(total, sentWithoutPending(owned.resolved, call.questions));
  return {
    kind: "open",
    questions: call.questions,
    current: Math.min(sentBefore, total - 1),
    sentBefore,
    pending: owned.pending,
    recovered: first !== undefined && isRecovered(first.entry),
  };
}

function finishedView(call: Call): QuestionnaireView {
  const outcome = answersFromDetails(call.details, call.questions, call.detailsCut);
  if (outcome === null) return { kind: "generic" };
  return outcome.declined
    ? { kind: "declined", questions: call.questions }
    : { kind: "answered", questions: call.questions, answers: outcome.answers };
}

/**
 * Binds the questionnaires of one agent's timeline. A running call with owned dialogs in order is
 * `open`; with another running questionnaire, or owned pending dialogs out of question order, it is
 * `unrecognised` and gives its dialogs back to the ask list. A finished call is `answered` or
 * `declined` from its `details`, else `generic` (its dialogs are given back too).
 *
 * `released` names calls (by `callId`) whose Submit stopped in this window: they keep their view, but
 * own no dialogs any more, so what is left of them renders as ordinary ask cards.
 *
 * An orphan is a running call that no dialog belongs to (pending or resolved) while the agent is idle
 * (`agentActive` false) or a row that is not itself a running tool call follows it: its Pi process died
 * mid-questionnaire, so the session file holds a call that never got a result. It is `generic` and does
 * not count as a running questionnaire, so it neither shows a form nothing can answer nor turns the next
 * call into `unrecognised`. A call running in parallel never makes its sibling an orphan.
 */
export function bindQuestionnaires(
  rows: readonly TimelineRow[],
  pending: readonly AgentUiPendingEntry[],
  resolved: readonly AgentUiResolvedEntry[],
  released: ReadonlySet<string> = NO_CALLS,
  agentActive = true,
): QuestionnaireBinding {
  const calls = collectCalls(rows);
  if (calls.length === 0) return EMPTY_BINDING;
  const dialogsByCall = assignDialogs(calls, pending, resolved);
  const lastSettled = rows.findLastIndex((r) => r.kind !== "tool" || r.status !== "running");
  const orphans = new Set<string>();
  for (const call of calls) {
    const dialogs = dialogsByCall.get(call.callId);
    const hasDialogs =
      dialogs !== undefined && dialogs.pending.length + dialogs.resolved.length > 0;
    if (call.running && !hasDialogs && (!agentActive || call.order < lastSettled)) {
      orphans.add(call.callId);
    }
  }
  const runningCount = calls.filter((c) => c.running && !orphans.has(c.callId)).length;
  const byCallId = new Map<string, QuestionnaireView>();
  const owned = new Set<string>();
  for (const call of calls) {
    const dialogs = dialogsByCall.get(call.callId) ?? { pending: [], resolved: [] };
    let view: QuestionnaireView;
    if (orphans.has(call.callId)) {
      view = { kind: "generic" };
    } else if (call.running) {
      view =
        runningCount > 1 || !inOrder(dialogs.pending)
          ? { kind: "unrecognised" }
          : openView(call, dialogs);
    } else {
      view = finishedView(call);
    }
    byCallId.set(call.callId, view);
    if (view.kind === "unrecognised" || view.kind === "generic" || released.has(call.callId))
      continue;
    for (const d of [...dialogs.resolved, ...dialogs.pending]) owned.add(d.entry.requestId);
  }
  return { byCallId, owned };
}
