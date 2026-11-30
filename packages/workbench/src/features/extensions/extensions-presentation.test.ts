import { describe, expect, it } from "vitest";
import type { ExtensionPackInfo, ExtensionPacksSetResponse } from "@av-pi-studio/protocol";
import {
  autoSyncNote,
  lastSyncLine,
  packState,
  reportLines,
  statusView,
} from "./extensions-presentation.js";

const LABELS: Record<string, string> = {
  installed: "Installed",
  pending: "Not installed yet",
  failed: "Failed",
  user_removed: "Removed by you",
  user_modified: "Changed by you",
  deprecated: "Deprecated",
  not_selected: "Off",
  left_installed: "Still installed",
};

function pack(statuses: string[], lastReason?: string): ExtensionPackInfo {
  return {
    id: "science",
    title: "Science",
    description: "",
    packages: statuses.map((status, i) => ({
      source: `git:x/${i}`,
      identity: `x/${i}`,
      addedIn: "0.0.130",
      status,
      ...(status === "failed"
        ? { lastError: { at: "t", attempts: 1, reason: lastReason ?? "network", message: "m" } }
        : {}),
    })),
  };
}

function response(over: Partial<ExtensionPacksSetResponse> = {}): ExtensionPacksSetResponse {
  return {
    type: "extension_packs_set_response",
    requestId: "r",
    autoSync: true,
    selected: ["core", "science"],
    packs: [pack(["installed"])],
    ok: true,
    ...over,
  };
}

describe("statusView", () => {
  it("maps every status to its label", () => {
    for (const [status, label] of Object.entries(LABELS)) {
      expect(statusView(status).label).toBe(label);
    }
  });
  it("passes unknown strings through with the neutral tone", () => {
    expect(statusView("quarantined")).toEqual({ label: "quarantined", tone: "neutral" });
  });
});

describe("reportLines", () => {
  it("renders installed, removed, kept and failure lines", () => {
    const lines = reportLines({
      at: "t",
      outcome: "partial",
      installed: ["a", "b"],
      removed: ["c"],
      kept: [{ identity: "d", source: "git:d", pack: "core" }],
      failures: [
        {
          identity: "e",
          source: "git:e",
          pack: "science",
          reason: "network",
          action: "remove",
          message: "boom\nstack",
        },
      ],
    });
    expect(lines).toEqual([
      "Installed: a, b",
      "Removed: c",
      "Kept git:d: still used by pack core",
      "Failed to remove git:e (science): network — boom",
    ]);
  });
  it("is empty for an empty report", () => {
    expect(reportLines({ at: "t", outcome: "noop", installed: [], failures: [] })).toEqual([]);
  });
});

describe("packState", () => {
  it("in flight", () =>
    expect(packState("science", undefined, true)).toEqual({ kind: "installing" }));
  it("all installed", () =>
    expect(packState("science", response(), false)).toEqual({ kind: "installed" }));
  it("autoSync off with pending entries", () =>
    expect(
      packState("science", response({ autoSync: false, packs: [pack(["pending"])] }), false),
    ).toEqual({ kind: "not_installed_auto_off" }));
  it("ok:false", () =>
    expect(
      packState("science", response({ ok: false, error: "unknown pack: science" }), false),
    ).toEqual({ kind: "failed", reason: "unknown pack: science" }));
  it("report failure for the pack", () =>
    expect(
      packState(
        "science",
        response({
          report: {
            at: "t",
            outcome: "partial",
            installed: [],
            failures: [
              { identity: "x", source: "s", pack: "science", reason: "git", message: "m" },
            ],
          },
        }),
        false,
      ),
    ).toEqual({ kind: "failed", reason: "git" }));
  it("rpc error", () =>
    expect(packState("science", new Error("timed out"), false)).toEqual({
      kind: "failed",
      reason: "timed out",
    }));
  it("off when not selected", () =>
    expect(packState("science", response({ selected: ["core"] }), false)).toEqual({ kind: "off" }));
});

describe("autoSyncNote / lastSyncLine", () => {
  it("notes only when off", () => {
    expect(autoSyncNote(true)).toBeUndefined();
    expect(autoSyncNote(false)).toContain("Automatic installs are off on this daemon");
  });
  it("formats last sync", () => {
    const now = new Date("2026-11-30T12:00:00Z");
    expect(lastSyncLine(undefined, now)).toBeUndefined();
    expect(lastSyncLine({ at: "2026-11-30T11:55:00Z", outcome: "ok" }, now)).toBe(
      "Last sync: 5 min ago, ok",
    );
    expect(lastSyncLine({ at: "garbage", outcome: "failed" }, now)).toBe(
      "Last sync: garbage, failed",
    );
  });
});
