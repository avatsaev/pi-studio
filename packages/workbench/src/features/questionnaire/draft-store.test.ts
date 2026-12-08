import { beforeEach, describe, expect, it } from "vitest";
import { useSessionStore, type SessionEntry } from "../../stores/session-store.js";
import { toggleChecked, chooseOption } from "./draft.js";
import { fitDraft, isSubmitting, newCallState, useQuestionnaireStore } from "./draft-store.js";
import { parseQuestionnaire } from "./rpiv-walker.js";
import { toolRow } from "./ask-fixtures.js";

const questions = parseQuestionnaire(toolRow("c1").tool)!;
const init = { questions, seenSent: 0 };

beforeEach(() => {
  useQuestionnaireStore.setState({ byAgent: {}, stopped: {} });
});

function call(agentId: string, callId: string) {
  return useQuestionnaireStore.getState().byAgent[agentId]?.[callId];
}

describe("questionnaire draft store", () => {
  it("starts a call empty at the first unsent question and idle", () => {
    expect(newCallState(init)).toMatchObject({
      active: null,
      seenSent: 0,
      submit: { kind: "idle" },
    });
    expect(newCallState({ questions, seenSent: 2 }).seenSent).toBe(2);
  });

  it("keeps one draft per call and per agent", () => {
    const { update } = useQuestionnaireStore.getState();
    update("a1", "c1", init, (s) => ({
      ...s,
      draft: s.draft.map((d, i) => (i === 0 && d.multi ? toggleChecked(d, 1) : d)),
    }));
    update("a1", "c2", init, (s) => ({ ...s, active: 2 }));
    update("a2", "c1", init, (s) => ({ ...s, active: 1 }));
    expect(call("a1", "c1")?.draft[0]).toMatchObject({ multi: true, checked: [1] });
    expect(call("a1", "c2")?.draft[0]).toMatchObject({ multi: true, checked: [] });
    expect(call("a1", "c2")?.active).toBe(2);
    expect(call("a2", "c1")?.active).toBe(1);
    expect(call("a1", "c1")?.active).toBeNull();
  });

  it("keeps later edits on top of earlier ones", () => {
    const { update } = useQuestionnaireStore.getState();
    update("a1", "c1", init, (s) => ({
      ...s,
      draft: s.draft.map((d, i) => (i === 1 && !d.multi ? chooseOption(d, 2) : d)),
    }));
    update("a1", "c1", init, (s) => ({ ...s, active: 1 }));
    expect(call("a1", "c1")?.draft[1]).toMatchObject({ option: 2 });
    expect(call("a1", "c1")?.active).toBe(1);
  });

  it("replaces a draft whose shape no longer fits the questions", () => {
    const stale = [{ multi: false as const, option: 1, own: "" }];
    expect(fitDraft(questions, stale)).toHaveLength(questions.length);
    expect(fitDraft(questions, stale)[0]).toMatchObject({ multi: true, checked: [] });
    const fitting = newCallState(init).draft;
    expect(fitDraft(questions, fitting)).toBe(fitting);
  });

  it("tracks the calls that stopped, per agent, and releases them again", () => {
    const { update } = useQuestionnaireStore.getState();
    update("a1", "c1", init, (s) => ({
      ...s,
      submit: { kind: "stopped", reason: "stopped_asking" },
    }));
    expect([...(useQuestionnaireStore.getState().stopped["a1"] ?? [])]).toEqual(["c1"]);
    const same = useQuestionnaireStore.getState().stopped;
    update("a1", "c1", init, (s) => ({ ...s, active: 1 }));
    expect(useQuestionnaireStore.getState().stopped).toBe(same);
    update("a1", "c1", init, (s) => ({ ...s, submit: { kind: "idle" } }));
    expect([...(useQuestionnaireStore.getState().stopped["a1"] ?? [])]).toEqual([]);
  });

  it("says whether a call is submitting", () => {
    expect(isSubmitting("a1", "c1")).toBe(false);
    useQuestionnaireStore
      .getState()
      .update("a1", "c1", init, (s) => ({ ...s, submit: { kind: "submitting", question: 1 } }));
    expect(isSubmitting("a1", "c1")).toBe(true);
    expect(isSubmitting("a1", "c2")).toBe(false);
  });

  it("drops the calls of removed agents only", () => {
    const { update, removeAgents } = useQuestionnaireStore.getState();
    update("a1", "c1", init, (s) => ({
      ...s,
      submit: { kind: "stopped", reason: "respond_failed" },
    }));
    update("a2", "c1", init, (s) => s);
    removeAgents(["a1", "missing"]);
    const state = useQuestionnaireStore.getState();
    expect(Object.keys(state.byAgent)).toEqual(["a2"]);
    expect(state.stopped["a1"]).toBeUndefined();
    const before = useQuestionnaireStore.getState().byAgent;
    useQuestionnaireStore.getState().removeAgents(["nobody"]);
    expect(useQuestionnaireStore.getState().byAgent).toBe(before);
  });

  it("drops a call's state when its agent's session is removed from the session store", () => {
    const session = { id: "s1", agentId: "a1" } as SessionEntry;
    useSessionStore.setState({ sessions: { s1: session } });
    useQuestionnaireStore.getState().update("a1", "c1", init, (s) => s);
    expect(call("a1", "c1")).toBeDefined();
    useSessionStore.setState({ sessions: {} });
    expect(call("a1", "c1")).toBeUndefined();
  });
});
