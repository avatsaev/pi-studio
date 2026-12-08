/**
 * The questionnaire form's state, per agent and tool `callId`, for the life of the page
 * (`swe/features/questionnaire-form.md` § Data & persistence, Q5): the draft, the active tab and the
 * submit state. It lives outside the components because the timeline's virtualiser unmounts rows that
 * scroll away; nothing is persisted, a reload starts every form empty at question 1, and two windows
 * hold two drafts. A call's state goes when its agent's session is removed from the session store.
 *
 * Nothing here sends anything: the Submit runner (`submit-runner.ts`) reads the draft and writes the
 * submit state.
 */

import { create } from "zustand";
import { removedAgentIds } from "../../stores/notice-store.js";
import { useSessionStore } from "../../stores/session-store.js";
import type { Draft } from "./draft.js";
import { emptyDraft } from "./draft.js";
import type { Question } from "./rpiv-walker.js";
import type { SubmitStopReason } from "./submit.js";

export type SubmitState =
  | { readonly kind: "idle" }
  /** Answering the extension's dialogs; `question` is the 1-based question being sent. */
  | { readonly kind: "submitting"; readonly question: number }
  /** The current dialog was cancelled; the call is about to end as declined. */
  | { readonly kind: "declining" }
  /** Every answer was accepted; the call is about to complete. */
  | { readonly kind: "sent" }
  /** The sequence stopped: the call is unrecognised in this window from now on. */
  | { readonly kind: "stopped"; readonly reason: SubmitStopReason };

export interface CallState {
  readonly draft: Draft;
  /** The tab shown: a question index, or `questions.length` for Review; `null` = the first unsent question. */
  readonly active: number | null;
  /** How many leading questions were already sent when this window first saw the form. */
  readonly seenSent: number;
  readonly submit: SubmitState;
}

/** What a call's state starts from, when it has none yet. */
export interface CallInit {
  readonly questions: readonly Question[];
  readonly seenSent: number;
}

interface QuestionnaireStoreState {
  byAgent: Readonly<Record<string, Readonly<Record<string, CallState>>>>;
  /** Per agent, the calls whose Submit stopped: they own no dialogs any more (`bindQuestionnaires`' `released`). */
  stopped: Readonly<Record<string, ReadonlySet<string>>>;
  /** Changes one call's state, creating it first when there is none. */
  update(
    agentId: string,
    callId: string,
    init: CallInit,
    change: (state: CallState) => CallState,
  ): void;
  removeAgents(agentIds: readonly string[]): void;
}

const NO_CALLS: ReadonlySet<string> = new Set();

/** The draft for `questions`: `draft` itself when it has the right shape, else an empty one. */
export function fitDraft(questions: readonly Question[], draft: Draft | undefined): Draft {
  if (
    draft !== undefined &&
    draft.length === questions.length &&
    questions.every((q, i) => draft[i]?.multi === q.multiSelect)
  ) {
    return draft;
  }
  return emptyDraft(questions);
}

export function newCallState(init: CallInit): CallState {
  return {
    draft: emptyDraft(init.questions),
    active: null,
    seenSent: init.seenSent,
    submit: { kind: "idle" },
  };
}

function withStopped(
  stopped: Readonly<Record<string, ReadonlySet<string>>>,
  agentId: string,
  callId: string,
  isStopped: boolean,
): Readonly<Record<string, ReadonlySet<string>>> {
  const current = stopped[agentId] ?? NO_CALLS;
  if (current.has(callId) === isStopped) return stopped;
  const next = new Set(current);
  if (isStopped) next.add(callId);
  else next.delete(callId);
  return { ...stopped, [agentId]: next };
}

export const useQuestionnaireStore = create<QuestionnaireStoreState>()((set) => ({
  byAgent: {},
  stopped: {},

  update(agentId, callId, init, change) {
    set((s) => {
      const calls = s.byAgent[agentId] ?? {};
      const current = calls[callId] ?? newCallState(init);
      const next = change({ ...current, draft: fitDraft(init.questions, current.draft) });
      return {
        byAgent: { ...s.byAgent, [agentId]: { ...calls, [callId]: next } },
        stopped: withStopped(s.stopped, agentId, callId, next.submit.kind === "stopped"),
      };
    });
  },

  removeAgents(agentIds) {
    set((s) => {
      if (!agentIds.some((id) => id in s.byAgent || id in s.stopped)) return s;
      const byAgent = { ...s.byAgent };
      const stopped = { ...s.stopped };
      for (const id of agentIds) {
        delete byAgent[id];
        delete stopped[id];
      }
      return { byAgent, stopped };
    });
  },
}));

/** One call's state, or `undefined` while nothing was drafted or sent for it. */
export function useCallState(agentId: string, callId: string): CallState | undefined {
  return useQuestionnaireStore((s) => s.byAgent[agentId]?.[callId]);
}

/** The calls of `agentId` whose Submit stopped; the same empty set while there are none. */
export function useStoppedCalls(agentId: string | null): ReadonlySet<string> {
  return (
    useQuestionnaireStore((s) => (agentId === null ? undefined : s.stopped[agentId])) ?? NO_CALLS
  );
}

/** True while this window is answering the extension's dialogs for `callId`. */
export function isSubmitting(agentId: string, callId: string): boolean {
  return useQuestionnaireStore.getState().byAgent[agentId]?.[callId]?.submit.kind === "submitting";
}

useSessionStore.subscribe((state, prev) => {
  const removed = removedAgentIds(prev.sessions, state.sessions);
  if (removed.length > 0) useQuestionnaireStore.getState().removeAgents(removed);
});
