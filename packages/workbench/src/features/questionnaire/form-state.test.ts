import { describe, expect, it } from "vitest";
import type { SubmitState } from "./draft-store.js";
import { enterKeyAction, formHint, type EnterKeyInput } from "./form-keys.js";
import {
  answeredElsewhere,
  formStatus,
  hasPreviews,
  isEditable,
  previewIndex,
  type FormStatusInput,
} from "./form-state.js";
import { parseQuestionnaire } from "./rpiv-walker.js";
import { toolRow } from "./ask-fixtures.js";

const questions = parseQuestionnaire(toolRow("c1").tool)!;

function input(overrides: Partial<FormStatusInput> = {}): FormStatusInput {
  return {
    submit: { kind: "idle" },
    sentBefore: 0,
    seenSent: 0,
    total: 3,
    hasPending: true,
    answerable: true,
    ...overrides,
  };
}

describe("formStatus", () => {
  it("is ready with a pending, answerable dialog", () => {
    expect(formStatus(input())).toEqual({ kind: "ready", text: null });
  });

  it("waits read-only until the extension raises its first dialog", () => {
    const status = formStatus(input({ hasPending: false, answerable: false }));
    expect(status).toEqual({ kind: "waiting", text: "Waiting for the extension…" });
    expect(isEditable(status)).toBe(false);
  });

  it("keeps the inputs editable but not sendable while disconnected", () => {
    const status = formStatus(input({ answerable: false }));
    expect(status.kind).toBe("reconnecting");
    expect(isEditable(status)).toBe(true);
  });

  it("shows the progress of a submit, locked", () => {
    const status = formStatus(input({ submit: { kind: "submitting", question: 2 } }));
    expect(status).toEqual({ kind: "busy", text: "Sending answers… (2 of 3)" });
    expect(isEditable(status)).toBe(false);
  });

  it("locks with the stop reason after a stop", () => {
    const submit: SubmitState = { kind: "stopped", reason: "stopped_asking" };
    expect(formStatus(input({ submit }))).toEqual({
      kind: "locked",
      text: "The extension stopped asking.",
    });
  });

  it("locks when another window answered while this one was idle", () => {
    const elsewhere = input({ sentBefore: 1, seenSent: 0 });
    expect(answeredElsewhere(elsewhere)).toBe(true);
    expect(formStatus(elsewhere)).toEqual({
      kind: "locked",
      text: "Being answered in another window",
    });
  });

  it("does not lock a form opened mid-submit after a reload", () => {
    const reloaded = input({ sentBefore: 1, seenSent: 1 });
    expect(answeredElsewhere(reloaded)).toBe(false);
    expect(formStatus(reloaded).kind).toBe("ready");
  });

  it("does not call this window's own submit another window's", () => {
    const own = input({ submit: { kind: "submitting", question: 2 }, sentBefore: 1, seenSent: 0 });
    expect(answeredElsewhere(own)).toBe(false);
  });

  it("reports every question sent as busy, and a declining call", () => {
    expect(formStatus(input({ sentBefore: 3, seenSent: 3 })).kind).toBe("busy");
    expect(formStatus(input({ submit: { kind: "declining" } })).text).toBe("Declining…");
  });
});

describe("previews", () => {
  it("shows the pane only for a single-select with a preview", () => {
    expect(questions.map(hasPreviews)).toEqual([false, true, false]);
  });

  it("shows the focused option, else the chosen, else the first with a preview", () => {
    const code = questions[1]!;
    expect(previewIndex(code, 2, 1)).toBe(1);
    expect(previewIndex(code, 2, null)).toBe(2);
    expect(previewIndex(code, null, null)).toBe(0);
    expect(previewIndex(questions[0]!, null, null)).toBeNull();
  });
});

describe("keys", () => {
  const base: EnterKeyInput = {
    key: "Enter",
    modified: false,
    composing: false,
    onControl: false,
    editable: true,
    review: false,
    canSubmit: true,
  };

  it("goes Next on a question and submits on Review", () => {
    expect(enterKeyAction(base)).toBe("next");
    expect(enterKeyAction({ ...base, review: true })).toBe("submit");
  });

  it("leaves Enter alone on a button, with a modifier, while composing, locked, or when Submit is not allowed", () => {
    expect(enterKeyAction({ ...base, onControl: true })).toBeNull();
    expect(enterKeyAction({ ...base, modified: true })).toBeNull();
    expect(enterKeyAction({ ...base, composing: true })).toBeNull();
    expect(enterKeyAction({ ...base, editable: false })).toBeNull();
    expect(enterKeyAction({ ...base, review: true, canSubmit: false })).toBeNull();
    expect(enterKeyAction({ ...base, key: "a" })).toBeNull();
  });

  it("swaps the hint for the warning once armed", () => {
    expect(formHint(true, false)).toEqual({
      kind: "warning",
      text: "Esc again to decline all questions",
    });
    expect(formHint(false, true)).toMatchObject({ kind: "keys" });
  });
});
