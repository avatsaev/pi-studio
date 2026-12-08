import { describe, expect, it } from "vitest";
import type { AgentUiResponse } from "@av-pi-studio/protocol";
import type { DialogFixture } from "./ask-fixtures.js";
import {
  at,
  MOOD_DIALOG,
  MOOD_OWN_DIALOG,
  MULTI_DIALOG,
  OWNER_ARGUMENTS,
  PREVIEW_DIALOG,
  pendingDialog,
} from "./ask-fixtures.js";
import type { OwnedPending } from "./binding.js";
import type { Draft } from "./draft.js";
import type { DialogPosition, Question } from "./rpiv-walker.js";
import { parseQuestionnaire } from "./rpiv-walker.js";
import type { SubmitCursor, SubmitEnv } from "./submit.js";
import { DIALOG_WAIT_MS, nextCursor, nextSubmitAction, runSubmit, stopMessage } from "./submit.js";

const questions: readonly Question[] = parseQuestionnaire({
  kind: "tool",
  name: "ask_user_question",
  arguments: OWNER_ARGUMENTS,
})!;

/** Multi 1,2; Go; own text "bored". */
const draft: Draft = [
  { multi: true, checked: [1, 0], own: "" },
  { multi: false, option: 1, own: "" },
  { multi: false, option: null, own: "bored" },
];

function owned(
  id: string,
  dialog: DialogFixture,
  position: DialogPosition,
  answerable = true,
): OwnedPending {
  return { ...position, entry: pendingDialog(id, dialog, at(0), { answerable }) };
}

const Q1 = { questionIndex: 0, step: "choose" } as const;
const Q2 = { questionIndex: 1, step: "choose" } as const;
const Q3 = { questionIndex: 2, step: "choose" } as const;
const Q3_OWN = { questionIndex: 2, step: "own" } as const;

describe("nextCursor", () => {
  it("walks question by question, through the follow-up input of an own text", () => {
    expect(nextCursor(questions, draft, Q1)).toEqual(Q2);
    expect(nextCursor(questions, draft, Q2)).toEqual(Q3);
    expect(nextCursor(questions, draft, Q3)).toEqual(Q3_OWN);
    expect(nextCursor(questions, draft, Q3_OWN)).toBeNull();
  });

  it("ends after a last question answered with an option", () => {
    const optionDraft: Draft = [draft[0]!, draft[1]!, { multi: false, option: 0, own: "" }];
    expect(nextCursor(questions, optionDraft, Q3)).toBeNull();
  });
});

describe("nextSubmitAction", () => {
  const base = { questions, draft, waitedMs: 0 };

  it("sends the walker's answer for the dialog at the cursor", () => {
    expect(
      nextSubmitAction({ ...base, cursor: Q1, pending: [owned("r1", MULTI_DIALOG, Q1)] }),
    ).toEqual({
      kind: "send",
      requestId: "r1",
      response: { value: "1,2" },
    });
  });

  it("waits while the dialog has not arrived, until the limit", () => {
    const input = { ...base, cursor: Q2, pending: [] };
    expect(nextSubmitAction({ ...input, waitedMs: DIALOG_WAIT_MS - 1 })).toEqual({ kind: "wait" });
    expect(nextSubmitAction({ ...input, waitedMs: DIALOG_WAIT_MS })).toEqual({
      kind: "stop",
      reason: "stopped_asking",
    });
    expect(nextSubmitAction({ ...input, waitedMs: 50, waitLimitMs: 50 })).toEqual({
      kind: "stop",
      reason: "stopped_asking",
    });
  });

  it("waits, then stops, on a dialog that cannot be answered now", () => {
    const pending = [owned("r2", PREVIEW_DIALOG, Q2, false)];
    expect(nextSubmitAction({ ...base, cursor: Q2, pending })).toEqual({ kind: "wait" });
    expect(nextSubmitAction({ ...base, cursor: Q2, pending, waitedMs: DIALOG_WAIT_MS })).toEqual({
      kind: "stop",
      reason: "stopped_asking",
    });
  });

  it("stops as answered elsewhere when the extension is already past the cursor", () => {
    expect(
      nextSubmitAction({ ...base, cursor: Q2, pending: [owned("r3", MOOD_DIALOG, Q3)] }),
    ).toEqual({
      kind: "stop",
      reason: "answered_elsewhere",
    });
    expect(
      nextSubmitAction({ ...base, cursor: Q3, pending: [owned("r4", MOOD_OWN_DIALOG, Q3_OWN)] }),
    ).toEqual({
      kind: "stop",
      reason: "answered_elsewhere",
    });
  });

  it("does not take an earlier pending dialog for another window", () => {
    expect(
      nextSubmitAction({ ...base, cursor: Q3, pending: [owned("r2", PREVIEW_DIALOG, Q2)] }),
    ).toEqual({
      kind: "wait",
    });
  });

  it("stops when the dialog does not fit the draft", () => {
    expect(
      nextSubmitAction({ ...base, cursor: Q2, pending: [owned("r2", MOOD_OWN_DIALOG, Q2)] }),
    ).toEqual({
      kind: "stop",
      reason: "stopped_asking",
    });
  });

  it("has words for every stop", () => {
    expect(stopMessage("stopped_asking")).toBe("The extension stopped asking.");
    expect(stopMessage("answered_elsewhere")).toBe("Answered in another window.");
    expect(stopMessage("respond_failed")).not.toBe("");
  });
});

/** An extension raising the next dialog once the previous one is answered. */
function scriptedEnv(
  script: readonly [DialogFixture, DialogPosition][],
  options: { failAt?: number; hide?: (index: number, waitsSoFar: number) => boolean } = {},
) {
  const sent: { requestId: string; response: AgentUiResponse }[] = [];
  const cursors: SubmitCursor[] = [];
  let clock = 0;
  const waits: number[] = [];
  const env: SubmitEnv = {
    pending() {
      const next = script[sent.length];
      if (next === undefined || options.hide?.(sent.length, waits.length)) return [];
      return [owned(`r${sent.length + 1}`, next[0], next[1])];
    },
    async respond(requestId, response) {
      if (options.failAt === sent.length) return false;
      sent.push({ requestId, response });
      return true;
    },
    async changed(ms) {
      waits.push(ms);
      clock += ms;
    },
    now: () => clock,
    onCursor: (cursor) => cursors.push(cursor),
  };
  return { env, sent, cursors, waits };
}

const FULL_SCRIPT: readonly [DialogFixture, DialogPosition][] = [
  [MULTI_DIALOG, Q1],
  [PREVIEW_DIALOG, Q2],
  [MOOD_DIALOG, Q3],
  [MOOD_OWN_DIALOG, Q3_OWN],
];

describe("runSubmit", () => {
  it("answers the owner's three questions in order, the own text through the sentinel", async () => {
    const { env, sent, cursors } = scriptedEnv(FULL_SCRIPT);
    expect(await runSubmit(env, questions, draft)).toEqual({ kind: "sent" });
    expect(sent).toEqual([
      { requestId: "r1", response: { value: "1,2" } },
      { requestId: "r2", response: { value: "2. Go — Go snippet" } },
      { requestId: "r3", response: { value: "5. Type something." } },
      { requestId: "r4", response: { value: "bored" } },
    ]);
    expect(cursors.at(-1)).toEqual(Q3_OWN);
  });

  it("starts at the first question not yet sent", async () => {
    const { env, sent } = scriptedEnv(FULL_SCRIPT.slice(1));
    // the scripted dialogs are the remaining ones: r1 is question 2's select
    expect(await runSubmit(env, questions, draft, 1)).toEqual({ kind: "sent" });
    expect(sent.map((s) => s.response.value)).toEqual([
      "2. Go — Go snippet",
      "5. Type something.",
      "bored",
    ]);
  });

  it("waits for a late dialog and goes on when it arrives", async () => {
    const { env, sent, waits } = scriptedEnv(FULL_SCRIPT, {
      hide: (index, waitsSoFar) => index === 1 && waitsSoFar < 1,
    });
    expect(await runSubmit(env, questions, draft)).toEqual({ kind: "sent" });
    expect(sent).toHaveLength(4);
    expect(waits.length).toBeGreaterThan(0);
  });

  it("stops when the next dialog does not arrive within the wait", async () => {
    const { env, sent, waits } = scriptedEnv(FULL_SCRIPT, { hide: (index) => index === 1 });
    expect(await runSubmit(env, questions, draft)).toEqual({
      kind: "stopped",
      reason: "stopped_asking",
    });
    expect(sent).toHaveLength(1);
    expect(waits).toEqual([DIALOG_WAIT_MS]);
  });

  it("takes the wait as a parameter", async () => {
    const { env, waits } = scriptedEnv(FULL_SCRIPT, { hide: () => true });
    expect(await runSubmit(env, questions, draft, 0, 250)).toEqual({
      kind: "stopped",
      reason: "stopped_asking",
    });
    expect(waits).toEqual([250]);
  });

  it("stops when a respond fails and sends nothing further", async () => {
    const { env, sent } = scriptedEnv(FULL_SCRIPT, { failAt: 1 });
    expect(await runSubmit(env, questions, draft)).toEqual({
      kind: "stopped",
      reason: "respond_failed",
    });
    expect(sent).toHaveLength(1);
  });

  it("stops as answered elsewhere when another window got ahead", async () => {
    // after question 1, the extension raises question 3: question 2 was answered by someone else
    const { env, sent } = scriptedEnv([
      [MULTI_DIALOG, Q1],
      [MOOD_DIALOG, Q3],
    ]);
    expect(await runSubmit(env, questions, draft)).toEqual({
      kind: "stopped",
      reason: "answered_elsewhere",
    });
    expect(sent).toHaveLength(1);
  });

  it("stops when the call is no longer an open form", async () => {
    const { env, sent } = scriptedEnv(FULL_SCRIPT);
    const closed: SubmitEnv = { ...env, pending: () => null };
    expect(await runSubmit(closed, questions, draft)).toEqual({
      kind: "stopped",
      reason: "stopped_asking",
    });
    expect(sent).toHaveLength(0);
  });

  it("refuses an incomplete draft before sending anything", async () => {
    const { env, sent } = scriptedEnv(FULL_SCRIPT);
    const incomplete: Draft = [draft[0]!, { multi: false, option: null, own: "  " }, draft[2]!];
    await expect(runSubmit(env, questions, incomplete)).rejects.toThrow();
    expect(sent).toHaveLength(0);
  });

  it("sends an empty selection as an empty reply", async () => {
    const { env, sent } = scriptedEnv([[MULTI_DIALOG, Q1]]);
    const one = [questions[0]!];
    const out = await runSubmit(env, one, [{ multi: true, checked: [], own: "" }]);
    expect(out).toEqual({ kind: "sent" });
    expect(sent).toEqual([{ requestId: "r1", response: { value: "" } }]);
  });
});
