import type { ToolCallDetail } from "@av-pi-studio/protocol";
import { describe, expect, it } from "vitest";

import type { TimelineRow } from "../../timeline/row-model";
import { deriveStatusLine, escStop, formatElapsed } from "./status-line";

const base = {
  status: "running" as const,
  compacting: false,
  pendingDialogs: 0,
  rows: [],
  now: 10_000,
};

function tool(
  id: string,
  detail: ToolCallDetail,
  status: "running" | "completed" = "running",
): TimelineRow {
  return { kind: "tool", id, callId: id, tool: detail, status };
}

function phrase(rows: TimelineRow[]): string | undefined {
  const l = deriveStatusLine({ ...base, rows });
  return l.kind === "working" ? l.phrase : undefined;
}

describe("deriveStatusLine phrases", () => {
  it("Thinking with no rows", () => expect(phrase([])).toBe("Thinking"));
  it("Thinking for a streaming reasoning row", () =>
    expect(phrase([{ kind: "reasoning", id: "r", text: "", streaming: true }])).toBe("Thinking"));
  it("Writing for streaming assistant text", () =>
    expect(phrase([{ kind: "assistant", id: "a", text: "x", streaming: true }])).toBe("Writing"));
  it("Running first line of a shell command", () =>
    expect(phrase([tool("t", { kind: "shell", command: "ls -la\necho hi" })])).toBe(
      "Running ls -la",
    ));
  it("Editing basename", () =>
    expect(phrase([tool("t", { kind: "edit", path: "/a/b/c.ts" } as ToolCallDetail)])).toBe(
      "Editing c.ts",
    ));
  it("Writing basename", () =>
    expect(phrase([tool("t", { kind: "write", path: "/a/b/d.md" } as ToolCallDetail)])).toBe(
      "Writing d.md",
    ));
  it("Reading basename", () =>
    expect(phrase([tool("t", { kind: "read", path: "/a/e.json" })])).toBe("Reading e.json"));
  it("Searching for search kind and grep-style tools", () => {
    expect(phrase([tool("t", { kind: "search", query: "x" } as ToolCallDetail)])).toBe("Searching");
    expect(phrase([tool("t", { kind: "tool", name: "grep" } as ToolCallDetail)])).toBe("Searching");
  });
  it("Using <name> for other tools", () =>
    expect(phrase([tool("t", { kind: "tool", name: "deploy" } as ToolCallDetail)])).toBe(
      "Using deploy",
    ));
  it("bare verb when the target is missing", () =>
    expect(phrase([tool("t", { kind: "read" })])).toBe("Reading"));
});

describe("deriveStatusLine selection", () => {
  it("newest running tool wins among parallel calls", () =>
    expect(
      phrase([
        tool("a", { kind: "read", path: "old.ts" }),
        tool("b", { kind: "shell", command: "make" }),
      ]),
    ).toBe("Running make"));
  it("a finished tool falls back to Thinking", () =>
    expect(phrase([tool("a", { kind: "shell", command: "make" }, "completed")])).toBe("Thinking"));
  it("ignores rows from earlier turns", () =>
    expect(
      phrase([
        tool("a", { kind: "shell", command: "make" }),
        { kind: "user", id: "u", text: "next" },
      ]),
    ).toBe("Thinking"));
  it("timer starts at turnStartedAt, else now", () => {
    expect(deriveStatusLine({ ...base, turnStartedAt: 4000 })).toMatchObject({ startedAt: 4000 });
    expect(deriveStatusLine(base)).toMatchObject({ startedAt: 10_000 });
  });
  it("stopArmed only while unexpired", () => {
    expect(deriveStatusLine({ ...base, stopArmedUntil: 10_001 })).toMatchObject({
      stopArmed: true,
    });
    expect(deriveStatusLine({ ...base, stopArmedUntil: 10_000 })).toMatchObject({
      stopArmed: false,
    });
  });
});

describe("deriveStatusLine precedence", () => {
  it("hidden when idle or error with nothing pending", () => {
    expect(deriveStatusLine({ ...base, status: "idle" })).toEqual({ kind: "hidden" });
    expect(deriveStatusLine({ ...base, status: "error", stopArmedUntil: 99_999 })).toEqual({
      kind: "hidden",
    });
  });
  it("compacting wins over working, even when idle", () => {
    expect(deriveStatusLine({ ...base, compacting: true }).kind).toBe("compacting");
    expect(deriveStatusLine({ ...base, status: "idle", compacting: true }).kind).toBe("compacting");
  });
  it("waiting wins over compacting and working", () => {
    expect(deriveStatusLine({ ...base, pendingDialogs: 2, compacting: true })).toEqual({
      kind: "waiting",
      dialogCount: 2,
    });
    expect(deriveStatusLine({ ...base, status: "idle", pendingDialogs: 1 }).kind).toBe("waiting");
  });
});

describe("formatElapsed", () => {
  it.each([
    [0, "0:00"],
    [999, "0:00"],
    [1000, "0:01"],
    [59_999, "0:59"],
    [60_000, "1:00"],
    [605_000, "10:05"],
    [-5, "0:00"],
  ])("%d ms → %s", (ms, out) => expect(formatElapsed(ms)).toBe(out));
});

describe("escStop", () => {
  it("arm → stop → re-arm after expiry", () => {
    const a = escStop({}, 1000);
    expect(a).toEqual({ action: "arm", armedUntil: 4000 });
    expect(escStop({ armedUntil: a.armedUntil }, 3999)).toEqual({ action: "stop" });
    expect(escStop({ armedUntil: a.armedUntil }, 4000)).toEqual({
      action: "arm",
      armedUntil: 7000,
    });
  });
  it("does nothing when not stoppable", () =>
    expect(escStop({ stoppable: false }, 1000)).toEqual({ action: "none" }));
});
