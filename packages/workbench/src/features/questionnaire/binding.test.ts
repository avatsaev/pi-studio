import { describe, expect, it } from "vitest";
import type { AgentUiPendingEntry, AgentUiResolvedEntry } from "@av-pi-studio/client";
import type { TimelineRow } from "../../timeline/row-model.js";
import {
  at,
  HEADERLESS_ARGUMENTS,
  MOOD_DIALOG,
  MOOD_OWN_DIALOG,
  MULTI_DIALOG,
  OWNER_ARGUMENTS,
  PREVIEW_DIALOG,
  pendingDialog,
  resolvedDialog,
  toolRow,
} from "./ask-fixtures.js";
import { bindQuestionnaires } from "./binding.js";

const q = OWNER_ARGUMENTS.questions;
const ANSWERED_DETAILS = {
  answers: [
    { questionIndex: 0, question: q[0]!.question, kind: "multi", answer: null, selected: ["bash"] },
    { questionIndex: 1, question: q[1]!.question, kind: "option", answer: "Rust", preview: "p" },
    { questionIndex: 2, question: q[2]!.question, kind: "custom", answer: "calm-ish" },
  ],
  cancelled: false,
};

function view(
  rows: TimelineRow[],
  pending: AgentUiPendingEntry[] = [],
  resolved: AgentUiResolvedEntry[] = [],
  callId = "c1",
) {
  const binding = bindQuestionnaires(rows, pending, resolved);
  return { binding, view: binding.byCallId.get(callId) };
}

describe("bindQuestionnaires: ownership", () => {
  it("shows a running call with its first dialog as an open form and owns the dialog", () => {
    const { binding, view: v } = view([toolRow("c1")], [pendingDialog("r1", MULTI_DIALOG, at(5))]);
    expect(v).toMatchObject({
      kind: "open",
      current: 0,
      sentBefore: 0,
      recovered: false,
      pending: [{ questionIndex: 0, step: "choose", entry: { requestId: "r1" } }],
    });
    expect([...binding.owned]).toEqual(["r1"]);
  });

  it("waits read-only before the first dialog arrives", () => {
    const { binding, view: v } = view([toolRow("c1")]);
    expect(v).toMatchObject({
      kind: "open",
      current: 0,
      sentBefore: 0,
      pending: [],
      recovered: false,
    });
    expect(binding.owned.size).toBe(0);
  });

  it("treats a running call on an idle agent with no pending dialog as generic (orphan)", () => {
    const orphan = bindQuestionnaires([toolRow("c1")], [], [], new Set(), false);
    expect(orphan.byCallId.get("c1")).toEqual({ kind: "generic" });
    expect(orphan.owned.size).toBe(0);
    const waiting = bindQuestionnaires([toolRow("c1")], [], [], new Set(), true);
    expect(waiting.byCallId.get("c1")).toMatchObject({ kind: "open" });
    const answerable = bindQuestionnaires(
      [toolRow("c1")],
      [pendingDialog("r1", MULTI_DIALOG, at(5))],
      [],
      new Set(),
      false,
    );
    expect(answerable.byCallId.get("c1")).toMatchObject({ kind: "open" });
  });

  it("an orphaned call does not make the next call unrecognised", () => {
    const rows = [
      toolRow("old"),
      toolRow("mid", { name: "read" }, { status: "completed" }),
      toolRow("c2"),
    ];
    const { binding } = view(rows, [pendingDialog("r1", MULTI_DIALOG, at(5_000))], [], "c2");
    expect(binding.byCallId.get("old")).toEqual({ kind: "generic" });
    expect(binding.byCallId.get("c2")).toMatchObject({ kind: "open" });
  });

  it("does not take a call for an orphan because a sibling call runs after it", () => {
    const { binding } = view([toolRow("c1"), toolRow("c2")], [], [], "c1");
    expect(binding.byCallId.get("c1")).toEqual({ kind: "unrecognised" });
    expect(binding.byCallId.get("c2")).toEqual({ kind: "unrecognised" });
  });

  it("owns the dialogs of one call in the order they were raised, pending and resolved", () => {
    const { binding, view: v } = view(
      [toolRow("c1")],
      [pendingDialog("r3", MOOD_DIALOG, at(30))],
      [resolvedDialog("r1", MULTI_DIALOG, at(10)), resolvedDialog("r2", PREVIEW_DIALOG, at(20))],
    );
    expect(v).toMatchObject({ kind: "open", current: 2, sentBefore: 2 });
    expect([...binding.owned].toSorted()).toEqual(["r1", "r2", "r3"]);
  });

  it("does not own a dialog that does not match, one older than the call, or one with a deadline", () => {
    const other = { method: "select", payload: { title: "Deploy where?", options: ["a", "b"] } };
    const { binding } = view(
      [toolRow("c1")],
      [
        pendingDialog("other", other as never, at(5)),
        pendingDialog("early", MULTI_DIALOG, at(-1000)),
        pendingDialog("timed", MULTI_DIALOG, at(6), { timeoutMs: 30_000 }),
        pendingDialog("ok", MULTI_DIALOG, at(7)),
      ],
    );
    expect([...binding.owned]).toEqual(["ok"]);
  });

  it("does not own a dialog of a call whose row has no usable timestamp", () => {
    const { binding, view: v } = view(
      [toolRow("c1", {}, { timestamp: undefined })],
      [pendingDialog("r1", MULTI_DIALOG, at(5))],
    );
    expect(v).toMatchObject({ kind: "open", pending: [] });
    expect(binding.owned.size).toBe(0);
  });

  it("gives a dialog to the newest call that started before it", () => {
    const rows = [
      toolRow("c1", {}, { status: "completed", timestamp: new Date(at(0)).toISOString() }),
      toolRow("c2", {}, { timestamp: new Date(at(10_000)).toISOString() }),
    ];
    const binding = bindQuestionnaires(
      rows,
      [pendingDialog("late", MULTI_DIALOG, at(10_150))],
      [resolvedDialog("old", MULTI_DIALOG, at(5_000))],
    );
    expect(binding.byCallId.get("c2")).toMatchObject({
      kind: "open",
      pending: [{ entry: { requestId: "late" } }],
    });
    expect(binding.byCallId.get("c1")).toMatchObject({ kind: "generic" });
    // c1 has no details, so it hands its dialog back; c2 keeps its own
    expect([...binding.owned]).toEqual(["late"]);
  });

  it("gives a dialog stamped a few ms before its call's own stamp to that call, not to an earlier identical one", () => {
    const rows = [
      toolRow("c1", { details: ANSWERED_DETAILS }, { status: "completed" }),
      toolRow("c2", {}, { timestamp: new Date(at(10_000)).toISOString() }),
    ];
    const binding = bindQuestionnaires(rows, [pendingDialog("r1", MULTI_DIALOG, at(9_998))], []);
    expect(binding.byCallId.get("c2")).toMatchObject({
      kind: "open",
      pending: [{ entry: { requestId: "r1" } }],
    });
  });

  it("leaves rows that are not parseable questionnaires out", () => {
    const rows: TimelineRow[] = [
      toolRow("shell", { name: "bash" }),
      toolRow("five", { arguments: { questions: [...q, ...q] } }),
      toolRow("cut", { argumentsCut: [{ path: "/questions/0/options/1", omittedItems: 1 }] }),
    ];
    const binding = bindQuestionnaires(rows, [pendingDialog("r1", MULTI_DIALOG, at(5))], []);
    expect(binding.byCallId.size).toBe(0);
    expect(binding.owned.size).toBe(0);
  });
});

describe("bindQuestionnaires: fail closed", () => {
  it("makes two running calls unrecognised and releases their dialogs", () => {
    const rows = [toolRow("c1"), toolRow("c2")];
    const binding = bindQuestionnaires(rows, [pendingDialog("r1", MULTI_DIALOG, at(5))], []);
    expect(binding.byCallId.get("c1")).toEqual({ kind: "unrecognised" });
    expect(binding.byCallId.get("c2")).toEqual({ kind: "unrecognised" });
    expect(binding.owned.size).toBe(0);
  });

  it("keeps the view of a released call but gives its dialogs back to the ask list", () => {
    const pending = [pendingDialog("r1", MULTI_DIALOG, at(5))];
    const binding = bindQuestionnaires([toolRow("c1")], pending, [], new Set(["c1"]));
    expect(binding.byCallId.get("c1")).toMatchObject({ kind: "open" });
    expect(binding.owned.size).toBe(0);
    expect(bindQuestionnaires([toolRow("c1")], pending, []).owned.size).toBe(1);
  });

  it("recognises the call again once the other one has finished", () => {
    const rows = [
      toolRow("c1", { details: ANSWERED_DETAILS }, { status: "completed" }),
      toolRow("c2"),
    ];
    const binding = bindQuestionnaires(rows, [pendingDialog("r1", MULTI_DIALOG, at(5))], []);
    expect(binding.byCallId.get("c2")).toMatchObject({ kind: "open" });
  });

  it("makes a call with owned pending dialogs out of question order unrecognised", () => {
    const { binding, view: v } = view(
      [toolRow("c1")],
      [pendingDialog("r2", PREVIEW_DIALOG, at(10)), pendingDialog("r1", MULTI_DIALOG, at(20))],
    );
    expect(v).toEqual({ kind: "unrecognised" });
    expect(binding.owned.size).toBe(0);
  });

  it("makes the same dialog twice pending unrecognised", () => {
    const { binding, view: v } = view(
      [toolRow("c1")],
      [pendingDialog("r1", MULTI_DIALOG, at(10)), pendingDialog("r2", MULTI_DIALOG, at(20))],
    );
    expect(v).toEqual({ kind: "unrecognised" });
    expect(binding.owned.size).toBe(0);
  });

  it("accepts a select followed by its own-text input as in order", () => {
    const { view: v } = view(
      [toolRow("c1")],
      [pendingDialog("r1", MOOD_DIALOG, at(10)), pendingDialog("r2", MOOD_OWN_DIALOG, at(20))],
    );
    expect(v).toMatchObject({
      kind: "open",
      current: 2,
      pending: [{ step: "choose" }, { step: "own" }],
    });
  });

  it("does not own a dialog whose title drifted from the mirror, so it stays an ask card", () => {
    const drifted = {
      method: "select",
      payload: { ...MOOD_DIALOG.payload, options: ["1. Happy — Feeling good"] },
    };
    const { binding } = view([toolRow("c1")], [pendingDialog("r3", drifted as never, at(10))]);
    expect(binding.owned.size).toBe(0);
  });
});

describe("bindQuestionnaires: reload and other windows", () => {
  it("opens at the first question still pending after a reload mid-submit, marked recovered", () => {
    const recovered = pendingDialog("r2", PREVIEW_DIALOG, at(20), { receivedAt: undefined });
    const { view: v } = view([toolRow("c1")], [recovered]);
    expect(v).toMatchObject({ kind: "open", current: 1, sentBefore: 1, recovered: true });
  });

  it("counts questions answered in another window as sent", () => {
    const { view: v } = view(
      [toolRow("c1")],
      [pendingDialog("r2", PREVIEW_DIALOG, at(20))],
      [resolvedDialog("r1", MULTI_DIALOG, at(10))],
    );
    expect(v).toMatchObject({ kind: "open", current: 1, sentBefore: 1, recovered: false });
  });

  it("keeps the current question between a resolved multi-select and the next dialog", () => {
    const { view: v } = view([toolRow("c1")], [], [resolvedDialog("r1", MULTI_DIALOG, at(10))]);
    expect(v).toMatchObject({ kind: "open", current: 1, sentBefore: 1, pending: [] });
  });

  it("waits on the same question after a sentinel answer, and moves on after an option", () => {
    const sentinel = resolvedDialog("r1", PREVIEW_DIALOG, at(10), {
      answer: { value: "5. Type something." },
    });
    const option = resolvedDialog("r1", PREVIEW_DIALOG, at(10), {
      answer: { value: "1. Rust — Rust snippet" },
    });
    const unknown = resolvedDialog("r1", PREVIEW_DIALOG, at(10));
    const rows = [toolRow("c1")];
    expect(view(rows, [], [sentinel]).view).toMatchObject({ current: 1, sentBefore: 1 });
    expect(view(rows, [], [option]).view).toMatchObject({ current: 2, sentBefore: 2 });
    expect(view(rows, [], [unknown]).view).toMatchObject({ current: 1, sentBefore: 1 });
  });

  it("counts everything sent after the last own-text input, without running past the last question", () => {
    const { view: v } = view(
      [toolRow("c1")],
      [],
      [
        resolvedDialog("r1", MULTI_DIALOG, at(10)),
        resolvedDialog("r2", PREVIEW_DIALOG, at(20)),
        resolvedDialog("r3", MOOD_DIALOG, at(30)),
        resolvedDialog("r4", MOOD_OWN_DIALOG, at(40)),
      ],
    );
    expect(v).toMatchObject({ kind: "open", sentBefore: 3, current: 2 });
  });
});

describe("bindQuestionnaires: finished calls", () => {
  const done = { status: "completed" as const };

  it("shows the answers of a finished call from its details, and keeps its dialogs owned", () => {
    const rows = [toolRow("c1", { details: ANSWERED_DETAILS }, done)];
    const binding = bindQuestionnaires(rows, [], [resolvedDialog("r1", MULTI_DIALOG, at(10))]);
    expect(binding.byCallId.get("c1")).toMatchObject({
      kind: "answered",
      answers: [
        { kind: "multi", labels: ["bash"] },
        { kind: "option", label: "Rust" },
        { kind: "custom", text: "calm-ish" },
      ],
    });
    expect(binding.owned.has("r1")).toBe(true);
  });

  it("shows a declined call", () => {
    const rows = [toolRow("c1", { details: { answers: [], cancelled: true } }, done)];
    const binding = bindQuestionnaires(rows, [], [resolvedDialog("r1", MULTI_DIALOG, at(10))]);
    expect(binding.byCallId.get("c1")).toMatchObject({ kind: "declined" });
    expect(binding.owned.has("r1")).toBe(true);
  });

  it("gives the generic card, and the dialogs back, when there are no details", () => {
    const rows = [toolRow("c1", {}, done)];
    const binding = bindQuestionnaires(rows, [], [resolvedDialog("r1", MULTI_DIALOG, at(10))]);
    expect(binding.byCallId.get("c1")).toEqual({ kind: "generic" });
    expect(binding.owned.size).toBe(0);
  });

  it("gives the generic card for details that do not parse, an error, or a cut that removed answers", () => {
    const cases = [
      toolRow("c1", { details: { text: "x" } }, done),
      toolRow("c1", { details: ANSWERED_DETAILS }, { status: "error" }),
      toolRow(
        "c1",
        { details: ANSWERED_DETAILS, detailsCut: [{ path: "/answers", omittedItems: 2 }] },
        done,
      ),
    ];
    // an error row with details still reads them: the call finished with answers
    expect(view([cases[0]!]).view).toEqual({ kind: "generic" });
    expect(view([cases[1]!]).view).toMatchObject({ kind: "answered" });
    expect(view([cases[2]!]).view).toEqual({ kind: "generic" });
  });

  it("reads a header-less single question the same way", () => {
    const rows = [
      toolRow(
        "c1",
        {
          arguments: HEADERLESS_ARGUMENTS,
          details: {
            answers: [
              { questionIndex: 0, question: "Pick a color?", kind: "option", answer: "Red" },
            ],
            cancelled: false,
          },
        },
        done,
      ),
    ];
    expect(bindQuestionnaires(rows, [], []).byCallId.get("c1")).toMatchObject({
      kind: "answered",
      answers: [{ kind: "option", label: "Red" }],
    });
  });
});
