/**
 * The store-bound half of Submit and Decline (`swe/features/questionnaire-form.md` § Submit): feeds
 * `runSubmit` the live dialogs of the call, `respondToUi` and a change signal, and writes the outcome
 * to the draft store, where the form and the timeline's binding read it. A stop is spoken in the
 * live region, like the "Answers sent" at the end.
 */

import { speak } from "@av-pi-studio/ui-library";
import { useSessionStore } from "../../stores/session-store.js";
import {
  respondToUi,
  selectAgentUiPending,
  selectAgentUiResolved,
  useAgentUiStore,
} from "../agent-ui/agent-ui-store.js";
import { bindQuestionnaires, type OwnedPending } from "./binding.js";
import type { CallInit, SubmitState } from "./draft-store.js";
import { fitDraft, useQuestionnaireStore } from "./draft-store.js";
import type { Question } from "./rpiv-walker.js";
import { runSubmit, stopMessage, type SubmitEnv } from "./submit.js";

function setSubmit(agentId: string, callId: string, init: CallInit, submit: SubmitState): void {
  useQuestionnaireStore.getState().update(agentId, callId, init, (state) => ({ ...state, submit }));
}

/** The owned pending dialogs of `callId` as the timeline would bind them now; `null` once the call is not an open form. */
function openPending(agentId: string, callId: string): readonly OwnedPending[] | null {
  const session = Object.values(useSessionStore.getState().sessions).find(
    (s) => s.agentId === agentId,
  );
  if (session === undefined) return null;
  const ui = useAgentUiStore.getState();
  const binding = bindQuestionnaires(
    session.timeline.rows,
    selectAgentUiPending(ui, agentId),
    selectAgentUiResolved(ui, agentId),
  );
  const view = binding.byCallId.get(callId);
  return view?.kind === "open" ? view.pending : null;
}

/** Resolves on the next change of the dialogs or of the timeline, or after `ms`. */
function changed(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const unsubscribers: (() => void)[] = [];
    const timer = setTimeout(done, Math.max(ms, 0));
    function done(): void {
      clearTimeout(timer);
      for (const unsubscribe of unsubscribers) unsubscribe();
      resolve();
    }
    unsubscribers.push(useAgentUiStore.subscribe(done), useSessionStore.subscribe(done));
  });
}

/**
 * Answers the extension's dialogs from the draft, in order, starting at question `from` (the first not
 * yet sent). Does nothing unless the form is idle. The outcome lands in the draft store: `sent`, or
 * `stopped` with the reason, after which the call renders as ordinary cards in this window.
 */
export async function submitQuestionnaire(
  agentId: string,
  callId: string,
  questions: readonly Question[],
  from: number,
): Promise<void> {
  const init: CallInit = { questions, seenSent: from };
  const current = useQuestionnaireStore.getState().byAgent[agentId]?.[callId];
  if (current !== undefined && current.submit.kind !== "idle") return;
  const draft = fitDraft(questions, current?.draft);
  setSubmit(agentId, callId, init, { kind: "submitting", question: from + 1 });
  const env: SubmitEnv = {
    pending: () => openPending(agentId, callId),
    respond: async (requestId, response) => (await respondToUi(requestId, response)).ok,
    changed,
    now: () => Date.now(),
    onCursor: (cursor) => {
      const question = cursor.questionIndex + 1;
      const state = useQuestionnaireStore.getState().byAgent[agentId]?.[callId]?.submit;
      if (state?.kind === "submitting" && state.question === question) return;
      setSubmit(agentId, callId, init, { kind: "submitting", question });
    },
  };
  const outcome = await runSubmit(env, questions, draft, from);
  if (outcome.kind === "sent") {
    setSubmit(agentId, callId, init, { kind: "sent" });
    speak("Answers sent", "polite");
    return;
  }
  setSubmit(agentId, callId, init, { kind: "stopped", reason: outcome.reason });
  speak(stopMessage(outcome.reason), "polite");
}

/**
 * Declines the questionnaire: cancels the dialog the extension is waiting on, which ends the whole
 * call (rpiv treats a dismissed dialog as a decline). A refused answer leaves the call to ordinary cards.
 */
export async function declineQuestionnaire(
  agentId: string,
  callId: string,
  questions: readonly Question[],
  seenSent: number,
  requestId: string,
): Promise<void> {
  const init: CallInit = { questions, seenSent };
  setSubmit(agentId, callId, init, { kind: "declining" });
  if ((await respondToUi(requestId, { cancelled: true })).ok) return;
  setSubmit(agentId, callId, init, { kind: "stopped", reason: "respond_failed" });
  speak(stopMessage("respond_failed"), "polite");
}
