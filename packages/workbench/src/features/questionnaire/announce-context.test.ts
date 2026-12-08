import { describe, expect, it } from "vitest";
import type { AgentUiPendingEntry, AgentUiResolvedEntry, AgentUiState } from "@av-pi-studio/client";
import { computeAnnouncements } from "../agent-ui/announce.js";
import {
  at,
  MOOD_DIALOG,
  MULTI_DIALOG,
  PREVIEW_DIALOG,
  pendingDialog,
  resolvedDialog,
  toolRow,
} from "./ask-fixtures.js";
import { questionnaireAnnounceContext, type QuestionnaireAnnounceEnv } from "./announce-context.js";

function state(
  pending: AgentUiPendingEntry[] = [],
  resolved: AgentUiResolvedEntry[] = [],
): AgentUiState {
  return {
    pending: Object.fromEntries(pending.map((e) => [e.requestId, e])),
    resolved: Object.fromEntries(resolved.map((e) => [e.requestId, e])),
    surfaces: {},
  };
}

function env(submitting = false): QuestionnaireAnnounceEnv {
  return {
    rows: (agentId) => (agentId === "agent-1" ? [toolRow("c1")] : []),
    isSubmitting: (_agentId, callId) => submitting && callId === "c1",
  };
}

const speak = (prev: AgentUiState, next: AgentUiState, submitting: boolean) =>
  computeAnnouncements(prev, next, {
    activeAgentId: "agent-1",
    sessionTitle: () => "Chat one",
    ...questionnaireAnnounceContext(prev, next, env(submitting)),
  }).map((a) => a.text);

describe("questionnaireAnnounceContext", () => {
  it("counts the questions on the first owned dialog", () => {
    const first = pendingDialog("r1", MULTI_DIALOG, at(5));
    const context = questionnaireAnnounceContext(state(), state([first]), env());
    expect([...context.questionnaireCounts]).toEqual([["r1", 3]]);
    expect(context.skipRequestIds.size).toBe(0);
    expect(speak(state(), state([first]), false)).toEqual(["3 questions waiting in Chat one"]);
  });

  it("does not count a dialog that is not the first of the form", () => {
    const first = pendingDialog("r1", MULTI_DIALOG, at(5));
    const second = pendingDialog("r2", PREVIEW_DIALOG, at(10));
    const answered = resolvedDialog("r1", MULTI_DIALOG, at(5));
    const context = questionnaireAnnounceContext(
      state([first]),
      state([second], [answered]),
      env(),
    );
    expect(context.questionnaireCounts.size).toBe(0);
  });

  it("leaves a dialog that no form owns to its ordinary announcement", () => {
    const other = { method: "confirm" as const, payload: { title: "Allow?" } };
    const entry = pendingDialog("x1", other as never, at(5));
    expect(speak(state(), state([entry]), false)).toEqual(["A question needs input: Allow?"]);
  });

  it("skips every owned dialog, arrival and resolution, while the call is submitting", () => {
    const answered = resolvedDialog("r1", MULTI_DIALOG, at(5));
    const next = pendingDialog("r2", PREVIEW_DIALOG, at(10));
    const prev = state([pendingDialog("r1", MULTI_DIALOG, at(5))]);
    const after = state([next], [answered]);
    const context = questionnaireAnnounceContext(prev, after, env(true));
    expect([...context.skipRequestIds].toSorted()).toEqual(["r1", "r2"]);
    expect(speak(prev, after, true)).toEqual([]);
    // Not submitting (another window answered): the usual announcements stand.
    expect(speak(prev, after, false)).toContain("Answered in Chat one");
  });

  it("only looks at agents whose dialogs changed", () => {
    const entry = pendingDialog("r3", MOOD_DIALOG, at(30));
    const same = state([entry]);
    const context = questionnaireAnnounceContext(same, same, {
      rows: () => {
        throw new Error("must not be read");
      },
      isSubmitting: () => true,
    });
    expect(context.skipRequestIds.size).toBe(0);
  });
});
