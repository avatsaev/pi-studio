import { describe, expect, it } from "vitest";
import type { ExtensionPacksSetResponse } from "@av-pi-studio/protocol";
import {
  asListResponse,
  controlsDisabled,
  describeOutcome,
  nextSelection,
  operationLabel,
  switchChecked,
  syncRunningElsewhere,
  turnOffConfirmText,
  type PackOperation,
} from "./use-extension-packs.js";

const SET_SCIENCE: PackOperation = { kind: "set", pack: "science", action: "on" };
const REMOVE_SCIENCE: PackOperation = { kind: "set", pack: "science", action: "off" };
const SYNC: PackOperation = { kind: "sync" };

function answer(over: Partial<ExtensionPacksSetResponse> = {}): ExtensionPacksSetResponse {
  return {
    type: "extension_packs_set_response",
    requestId: "r1",
    autoSync: true,
    selected: ["science"],
    packs: [{ id: "science", title: "Science", description: "", packages: [] }],
    ok: true,
    ...over,
  };
}

describe("nextSelection", () => {
  it("appends the pack when switched on, once", () => {
    expect(nextSelection(["core"], "science", true)).toEqual(["core", "science"]);
    expect(nextSelection(["science"], "science", true)).toEqual(["science"]);
  });

  it("removes only the pack when switched off", () => {
    expect(nextSelection(["core", "science", "other"], "science", false)).toEqual([
      "core",
      "other",
    ]);
  });

  it("does not mutate its input", () => {
    const selected = ["science"];
    nextSelection(selected, "science", false);
    expect(selected).toEqual(["science"]);
  });
});

describe("turnOffConfirmText", () => {
  it("names the pack and says what is removed and when agents lose it", () => {
    expect(turnOffConfirmText("Science")).toBe(
      "Turn off Science? Its packages that Pi Studio installed are removed from this daemon. Agents already running keep them until they restart.",
    );
  });
});

describe("asListResponse", () => {
  it("keeps the daemon data and drops the request outcome", () => {
    const list = asListResponse(
      answer({
        lastSync: { at: "t", outcome: "ok" },
        syncInProgress: false,
        error: "x",
        report: { at: "t", outcome: "ok", installed: [], failures: [] },
      }),
    );
    expect(list).toEqual({
      type: "extension_packs_list_response",
      requestId: "r1",
      autoSync: true,
      selected: ["science"],
      packs: answer().packs,
      lastSync: { at: "t", outcome: "ok" },
      syncInProgress: false,
    });
  });

  it("omits fields the answer did not carry", () => {
    const list = asListResponse(answer());
    expect("lastSync" in list).toBe(false);
    expect("syncInProgress" in list).toBe(false);
  });
});

describe("sync in progress", () => {
  it("is shown only while no request of this panel is in flight", () => {
    expect(syncRunningElsewhere({ syncInProgress: true }, null)).toBe(true);
    expect(syncRunningElsewhere({ syncInProgress: true }, SET_SCIENCE)).toBe(false);
    expect(syncRunningElsewhere({ syncInProgress: true }, SYNC)).toBe(false);
    expect(syncRunningElsewhere({ syncInProgress: false }, null)).toBe(false);
    expect(syncRunningElsewhere({}, null)).toBe(false);
  });

  it("disables the controls for either reason, and only for those", () => {
    expect(controlsDisabled({ syncInProgress: true }, null)).toBe(true);
    expect(controlsDisabled({ syncInProgress: false }, SET_SCIENCE)).toBe(true);
    expect(controlsDisabled({ syncInProgress: false }, SYNC)).toBe(true);
    expect(controlsDisabled({ syncInProgress: false }, null)).toBe(false);
    expect(controlsDisabled({}, null)).toBe(false);
  });
});

describe("switchChecked / operationLabel", () => {
  it("follows the selection when nothing is in flight", () => {
    expect(switchChecked(["science"], "science", null)).toBe(true);
    expect(switchChecked([], "science", null)).toBe(false);
  });

  it("shows the target position of the pack's own request", () => {
    expect(switchChecked([], "science", SET_SCIENCE)).toBe(true);
    expect(switchChecked(["science"], "science", REMOVE_SCIENCE)).toBe(false);
  });

  it("leaves other packs and a sync alone", () => {
    expect(switchChecked(["other"], "other", SET_SCIENCE)).toBe(true);
    expect(switchChecked([], "science", SYNC)).toBe(false);
  });

  it("labels only the pack whose request runs", () => {
    expect(operationLabel("science", SET_SCIENCE)).toBe("Installing…");
    expect(operationLabel("science", REMOVE_SCIENCE)).toBe("Removing…");
    expect(operationLabel("other", SET_SCIENCE)).toBeUndefined();
    expect(operationLabel("science", SYNC)).toBeUndefined();
    expect(operationLabel("science", null)).toBeUndefined();
  });
});

describe("describeOutcome", () => {
  it("reports a transport error as a failure with its message", () => {
    expect(describeOutcome(new Error("request timed out"))).toEqual({
      lines: ["request timed out"],
      failed: true,
    });
  });

  it("reports a refused request with its error and any report lines", () => {
    const outcome = describeOutcome(answer({ ok: false, error: "unknown pack: nope" }));
    expect(outcome).toEqual({ lines: ["unknown pack: nope"], failed: true });
  });

  it("falls back to a generic line when a refusal carries no error", () => {
    expect(describeOutcome(answer({ ok: false })).lines).toEqual(["The request failed."]);
  });

  it("lists installed and removed lines without calling a clean run failed", () => {
    const outcome = describeOutcome(
      answer({
        report: {
          at: "t",
          outcome: "ok",
          installed: ["git:x/a"],
          removed: ["git:x/b"],
          failures: [],
        },
      }),
    );
    expect(outcome).toEqual({
      lines: ["Installed: git:x/a", "Removed: git:x/b"],
      failed: false,
    });
  });

  it("marks a run with failures failed, naming the action", () => {
    const outcome = describeOutcome(
      answer({
        report: {
          at: "t",
          outcome: "partial",
          installed: [],
          failures: [
            {
              identity: "x/a",
              source: "git:x/a",
              pack: "science",
              reason: "remove_failed",
              action: "remove",
              message: "boom",
            },
          ],
        },
      }),
    );
    expect(outcome.failed).toBe(true);
    expect(outcome.lines).toEqual(["Failed to remove git:x/a (science): remove_failed — boom"]);
  });

  it("has no lines for an answer without a report", () => {
    expect(describeOutcome(answer())).toEqual({ lines: [], failed: false });
  });
});
