import { describe, expect, it } from "vitest";
import { compactAction, shakeAction } from "./compact-action.js";

const ok = { compacting: false, shaking: false, running: false, hasAgent: true, connected: true };

describe("compactAction priority", () => {
  it("compacting always wins (Cancel), even when other conditions would disable", () => {
    expect(compactAction({ ...ok, compacting: true, running: true, hasAgent: false })).toEqual({
      kind: "cancel",
    });
  });

  it("a shake in progress disables Compact now instead of offering Cancel", () => {
    expect(compactAction({ ...ok, compacting: true, shaking: true })).toEqual({
      kind: "disabled",
      note: "Shaking…",
    });
  });

  it("running disables with the wait note", () => {
    expect(compactAction({ ...ok, running: true })).toEqual({
      kind: "disabled",
      note: "Wait for the agent to finish",
    });
  });

  it("no agent disables with the nothing-to-compact note, ahead of running", () => {
    expect(compactAction({ ...ok, hasAgent: false, running: true })).toEqual({
      kind: "disabled",
      note: "Nothing to compact yet",
    });
  });

  it("disconnected disables, otherwise Compact now is available", () => {
    expect(compactAction({ ...ok, connected: false })).toMatchObject({ kind: "disabled" });
    expect(compactAction(ok)).toEqual({ kind: "compact" });
  });
});

describe("shakeAction", () => {
  it("is hidden without contextShake, whatever the state", () => {
    expect(shakeAction({ supported: false, compact: compactAction(ok) })).toEqual({
      kind: "hidden",
    });
    expect(
      shakeAction({ supported: false, compact: compactAction({ ...ok, running: true }) }),
    ).toEqual({ kind: "hidden" });
  });

  it("is available when Compact now is", () => {
    expect(shakeAction({ supported: true, compact: compactAction(ok) })).toEqual({ kind: "shake" });
  });

  it.each([
    ["running", { ...ok, running: true }],
    ["compacting", { ...ok, compacting: true }],
    ["shaking", { ...ok, compacting: true, shaking: true }],
    ["no agent", { ...ok, hasAgent: false }],
    ["disconnected", { ...ok, connected: false }],
  ])("is disabled while %s", (_name, input) => {
    expect(shakeAction({ supported: true, compact: compactAction(input) })).toEqual({
      kind: "disabled",
    });
  });
});
