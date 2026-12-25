import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SessionManager } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";

import { hydrateTimelineFromSessionFile } from "./session-hydration.js";

function makeSessionManager(): SessionManager {
  const dir = mkdtempSync(join(tmpdir(), "pi-session-hydration-"));
  return SessionManager.create("/work", dir);
}

const USAGE = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

describe("hydrateTimelineFromSessionFile", () => {
  it("returns [] for a missing file (never throws)", () => {
    expect(hydrateTimelineFromSessionFile("/no/such/file.jsonl")).toEqual([]);
  });

  it("replays a simple user → assistant exchange as one turn", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "hello", timestamp: 1000 });
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "hi there" }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "stop",
      timestamp: 2000,
    });

    const rows = hydrateTimelineFromSessionFile(sm.getSessionFile() as string);
    expect(rows.map((r) => r.event.kind)).toEqual([
      "user_message",
      "turn_started",
      "assistant_message",
      "turn_completed",
    ]);
    const userRow = rows[0];
    expect(userRow?.event.kind === "user_message" ? userRow.event.text : null).toBe("hello");
    const assistantRow = rows[2];
    expect(assistantRow?.event.kind === "assistant_message" ? assistantRow.event.text : null).toBe(
      "hi there",
    );
    // Real per-entry timestamps carried through, not a single "now" stamp.
    expect(rows[0]?.timestamp).toBe(new Date(1000).toISOString());
    expect(rows[2]?.timestamp).toBe(new Date(2000).toISOString());
  });

  it("carries a user message's attached images through rehydration (restart/resume regression)", () => {
    const sm = makeSessionManager();
    sm.appendMessage({
      role: "user",
      content: [
        { type: "text", text: "what is this?" },
        { type: "image", data: "Zm9v", mimeType: "image/png" },
      ],
      timestamp: 1000,
    });
    // The session file is only flushed once an assistant reply lands (SessionManager's
    // lazy-write optimization) — a bare user message never hits disk on its own.
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "a foo image" }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "stop",
      timestamp: 2000,
    });

    const rows = hydrateTimelineFromSessionFile(sm.getSessionFile() as string);
    const userRow = rows[0];
    expect(userRow?.event.kind).toBe("user_message");
    expect(userRow?.event.kind === "user_message" ? userRow.event.text : null).toBe(
      "what is this?",
    );
    expect(userRow?.event.kind === "user_message" ? userRow.event.images : null).toEqual([
      { mimeType: "image/png", data: "Zm9v" },
    ]);
  });

  it("omits `images` (not `[]`) for a user message with no image blocks", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "hello", timestamp: 1000 });
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "hi" }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "stop",
      timestamp: 2000,
    });

    const rows = hydrateTimelineFromSessionFile(sm.getSessionFile() as string);
    const userRow = rows[0];
    expect(
      userRow?.event.kind === "user_message" ? userRow.event.images : "missing",
    ).toBeUndefined();
  });

  it("replays tool calls with the edit diff and result output merged from the toolResult entry", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "edit the file", timestamp: 1000 });
    sm.appendMessage({
      role: "assistant",
      content: [
        { type: "text", text: "sure" },
        { type: "toolCall", id: "call_1", name: "edit", arguments: { path: "/a.txt" } },
      ],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "toolUse",
      timestamp: 2000,
    });
    sm.appendMessage({
      role: "toolResult",
      toolCallId: "call_1",
      toolName: "edit",
      content: [{ type: "text", text: "ok" }],
      details: { patch: "+added line" },
      isError: false,
      timestamp: 3000,
    });
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "done" }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "stop",
      timestamp: 4000,
    });

    const rows = hydrateTimelineFromSessionFile(sm.getSessionFile() as string);
    const toolRows = rows.filter((r) => r.event.kind === "tool_call");
    expect(toolRows).toHaveLength(2); // start (from toolCall block) + end (from toolResult)
    const start = toolRows[0];
    const end = toolRows[1];
    expect(start?.event.kind === "tool_call" ? start.event.status : null).toBe("running");
    expect(start?.event.kind === "tool_call" ? start.event.tool : null).toEqual({
      kind: "edit",
      path: "/a.txt",
      diff: undefined,
    });
    expect(end?.event.kind === "tool_call" ? end.event.status : null).toBe("completed");
    expect(end?.event.kind === "tool_call" ? end.event.tool : null).toEqual({
      kind: "edit",
      path: undefined,
      diff: "+added line",
      output: "ok",
    });
  });

  it("replays a bashExecution entry with command and output", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "run ls", timestamp: 1000 });
    sm.appendMessage({
      role: "bashExecution",
      command: "ls -la",
      output: "total 0\ndrwxr-xr-x",
      exitCode: 0,
      timestamp: 2000,
    } as never);
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "done" }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "stop",
      timestamp: 3000,
    });

    const rows = hydrateTimelineFromSessionFile(sm.getSessionFile() as string);
    const toolRow = rows.find((r) => r.event.kind === "tool_call");
    expect(toolRow?.event.kind === "tool_call" ? toolRow.event.status : null).toBe("completed");
    expect(toolRow?.event.kind === "tool_call" ? toolRow.event.tool : null).toEqual({
      kind: "shell",
      command: "ls -la",
      output: "total 0\ndrwxr-xr-x",
    });
  });

  it("marks a turn turn_failed when the assistant message's stopReason is error", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "do something", timestamp: 1000 });
    sm.appendMessage({
      role: "assistant",
      content: [],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "error",
      errorMessage: "rate limited",
      timestamp: 2000,
    });

    const rows = hydrateTimelineFromSessionFile(sm.getSessionFile() as string);
    const last = rows.at(-1);
    expect(last?.event.kind).toBe("turn_failed");
    expect(last?.event.kind === "turn_failed" ? last.event.error : null).toBe("rate limited");
  });

  it("gives each turn its own epoch and monotonically increasing seq across turns", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "one", timestamp: 1000 });
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "a" }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "stop",
      timestamp: 2000,
    });
    sm.appendMessage({ role: "user", content: "two", timestamp: 3000 });
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "b" }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "stop",
      timestamp: 4000,
    });

    const rows = hydrateTimelineFromSessionFile(sm.getSessionFile() as string);
    const epochs = rows.map((r) => r.epoch);
    expect(new Set(epochs).size).toBe(2);
    expect(epochs).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
    expect(rows.map((r) => r.seq)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});

describe("hydrateTimelineFromSessionFile — compaction entries", () => {
  it("replays a compaction entry as one completed row at its branch position", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "one", timestamp: 1000 });
    const assistantId = sm.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "a" }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "stop",
      timestamp: 2000,
    });
    const compactionId = sm.appendCompaction("the summary", assistantId, 123_456);
    sm.appendMessage({ role: "user", content: "two", timestamp: 3000 });
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "b" }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "stop",
      timestamp: 4000,
    });

    const rows = hydrateTimelineFromSessionFile(sm.getSessionFile() as string);
    expect(rows.map((r) => r.event.kind)).toEqual([
      "user_message",
      "turn_started",
      "assistant_message",
      "compaction",
      "turn_completed",
      "user_message",
      "turn_started",
      "assistant_message",
      "turn_completed",
    ]);
    expect(rows[3]?.event).toEqual({
      kind: "compaction",
      phase: "completed",
      compactionId,
      tokensBefore: 123_456,
      summary: "the summary",
    });
  });
});

describe("hydrateTimelineFromSessionFile — shake markers", () => {
  it("keeps original messages and maps each marker to a shake divider", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "one", timestamp: 1000 });
    const a1 = sm.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "a" }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "stop",
      timestamp: 2000,
    });
    sm.appendCustomEntry("context_edit", { targetId: a1, replacement: { content: "elided" } });
    sm.appendCustomEntry("pi-studio-shake", {
      shakeId: "s1",
      tokensBefore: 9000,
      tokensAfter: 3000,
      regions: 2,
      spill: "/x/s1.log",
    });
    sm.appendMessage({ role: "user", content: "two", timestamp: 3000 });
    sm.appendCustomEntry("pi-studio-shake", { shakeId: "s2", auto: true, regions: 1 });

    const events = hydrateTimelineFromSessionFile(sm.getSessionFile() as string).map(
      (r) => r.event,
    );
    expect(events.map((e) => e.kind)).toEqual([
      "user_message",
      "turn_started",
      "assistant_message",
      "compaction",
      "turn_completed",
      "user_message",
      "turn_started",
      "compaction",
      "turn_completed",
    ]);
    expect(events[2]).toMatchObject({ kind: "assistant_message", text: "a" });
    expect(events[3]).toEqual({
      kind: "compaction",
      phase: "completed",
      compactionId: "s1",
      method: "shake",
      reason: "manual",
      tokensBefore: 9000,
      estimatedTokensAfter: 3000,
      regions: 2,
    });
    expect(events[7]).toMatchObject({
      compactionId: "s2",
      method: "shake",
      reason: "threshold",
      regions: 1,
    });
  });
});

describe("hydrateTimelineFromSessionFile — custom messages", () => {
  const assistant = (text: string, timestamp: number, stopReason = "stop") => ({
    role: "assistant" as const,
    content: [{ type: "text" as const, text }],
    api: "x",
    provider: "p",
    model: "m",
    usage: USAGE,
    stopReason: stopReason as "stop",
    timestamp,
  });

  it("replays a displayed custom message at its place in the branch, ANSI removed and images kept", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "look it up", timestamp: 1000 });
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "toolCall", id: "c1", name: "probe_lookup", arguments: { city: "Paris" } }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "toolUse",
      timestamp: 2000,
    });
    sm.appendMessage({
      role: "toolResult",
      toolCallId: "c1",
      toolName: "probe_lookup",
      content: [{ type: "text", text: "forecast" }],
      isError: false,
      timestamp: 3000,
    });
    sm.appendCustomMessageEntry(
      "probe-in-turn",
      [
        { type: "text", text: "\u001b[1mnote\u001b[22m raised" },
        { type: "image", data: "Zm9v", mimeType: "image/png" },
      ],
      true,
      { secret: 1 },
    );
    sm.appendMessage(assistant("answer", 4000));

    const rows = hydrateTimelineFromSessionFile(sm.getSessionFile() as string);
    expect(rows.map((r) => r.event.kind)).toEqual([
      "user_message",
      "turn_started",
      "tool_call",
      "tool_call",
      "custom_message",
      "assistant_message",
      "turn_completed",
    ]);
    expect(rows[4]?.event).toEqual({
      kind: "custom_message",
      customType: "probe-in-turn",
      text: "note raised",
      images: [{ mimeType: "image/png", data: "Zm9v" }],
      details: { secret: 1 },
    });
  });

  it("replays nothing for a custom message with display false", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "hi", timestamp: 1000 });
    sm.appendCustomMessageEntry("probe-hidden", "hidden context", false);
    sm.appendMessage(assistant("hello", 2000));

    const rows = hydrateTimelineFromSessionFile(sm.getSessionFile() as string);
    expect(rows.map((r) => r.event.kind)).toEqual([
      "user_message",
      "turn_started",
      "assistant_message",
      "turn_completed",
    ]);
  });

  it("replays an injected user message as an ordinary user row", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "first", timestamp: 1000 });
    sm.appendMessage(assistant("one", 2000));
    sm.appendMessage({ role: "user", content: "injected by an extension", timestamp: 3000 });
    sm.appendMessage(assistant("two", 4000));

    const users = hydrateTimelineFromSessionFile(sm.getSessionFile() as string).filter(
      (r) => r.event.kind === "user_message",
    );
    expect(users.map((r) => (r.event.kind === "user_message" ? r.event.text : null))).toEqual([
      "first",
      "injected by an extension",
    ]);
  });
});

describe("hydrateTimelineFromSessionFile — extension tool calls", () => {
  it("rebuilds the generic tool card: arguments from the call, output and images from the result", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "use tool please", timestamp: 1000 });
    sm.appendMessage({
      role: "assistant",
      content: [
        {
          type: "toolCall",
          id: "call_1",
          name: "probe_lookup",
          arguments: { city: "Paris", days: 3 },
        },
      ],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "toolUse",
      timestamp: 2000,
    });
    sm.appendMessage({
      role: "toolResult",
      toolCallId: "call_1",
      toolName: "probe_lookup",
      content: [
        { type: "text", text: "\u001b[32mforecast\u001b[0m for Paris" },
        { type: "image", data: "UE5H", mimeType: "image/png" },
      ],
      details: { rows: 3 },
      isError: false,
      timestamp: 3000,
    });

    const tools = hydrateTimelineFromSessionFile(sm.getSessionFile() as string)
      .map((r) => r.event)
      .filter((e) => e.kind === "tool_call");
    expect(tools.map((e) => e.status)).toEqual(["running", "completed"]);
    expect(tools[0]?.tool).toEqual({
      kind: "tool",
      name: "probe_lookup",
      arguments: { city: "Paris", days: 3 },
    });
    expect(tools[1]?.tool).toEqual({
      kind: "tool",
      name: "probe_lookup",
      output: "forecast for Paris",
      images: [{ mimeType: "image/png", data: "UE5H" }],
      details: { rows: 3 },
    });
  });

  it("replays a show_figure result without the model's look, keeping its text and details", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "plot it", timestamp: 1000 });
    sm.appendMessage({
      role: "assistant",
      content: [
        { type: "toolCall", id: "call_1", name: "show_figure", arguments: { path: "/a.png" } },
      ],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "toolUse",
      timestamp: 2000,
    });
    sm.appendMessage({
      role: "toolResult",
      toolCallId: "call_1",
      toolName: "show_figure",
      content: [
        { type: "text", text: "Showed a figure." },
        { type: "image", data: "UE5H", mimeType: "image/png" },
      ],
      details: { figure: { version: 1 } },
      isError: false,
      timestamp: 3000,
    });

    const tools = hydrateTimelineFromSessionFile(sm.getSessionFile() as string)
      .map((r) => r.event)
      .filter((e) => e.kind === "tool_call");
    expect(tools[1]?.tool).toEqual({
      kind: "tool",
      name: "show_figure",
      output: "Showed a figure.",
      details: { figure: { version: 1 } },
    });
  });
});

describe("hydrateTimelineFromSessionFile — nested calls (codemode, features/mcp-servers.md § Timeline)", () => {
  /** A codemode result like Pi records it: the nested calls, never their results. */
  function codemodeTurn(sm: ReturnType<typeof makeSessionManager>): string {
    sm.appendMessage({ role: "user", content: "call the demo tools", timestamp: 1000 });
    sm.appendMessage({
      role: "assistant",
      content: [
        {
          type: "toolCall",
          id: "call_1",
          name: "codemode",
          arguments: { code: "await tools.mcp__demo__echo({ text: 'hi' })" },
        },
      ],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "toolUse",
      timestamp: 2000,
    });
    sm.appendMessage({
      role: "toolResult",
      toolCallId: "call_1",
      toolName: "codemode",
      content: [{ type: "text", text: "Script completed" }],
      isError: false,
      timestamp: 3000,
      nestedCalls: {
        calls: [
          {
            id: "call_1/1",
            name: "mcp__demo__echo",
            arguments: { text: "hello nested" },
            status: "ok",
            durationMs: 3,
          },
          {
            id: "call_1/2",
            name: "mcp__demo__boom",
            arguments: {},
            status: "error",
            error: "boom failed on purpose",
            durationMs: 1,
          },
          // Over the per-call argument limit: Pi omits `arguments` and records its size.
          {
            id: "call_1/3",
            name: "mcp__demo__big",
            argumentsBytes: 9014,
            status: "ok",
            durationMs: 1,
          },
        ],
        complete: false,
      },
    });
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "done" }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "stop",
      timestamp: 4000,
    });
    return sm.getSessionFile() as string;
  }

  it("rebuilds one nested row per recorded call, right after its parent's row", () => {
    const rows = hydrateTimelineFromSessionFile(codemodeTurn(makeSessionManager()));
    const calls = rows.map((r) => r.event).filter((e) => e.kind === "tool_call");
    // The parent's start + result rows, then one row per recorded call, in record order.
    expect(calls.map((e) => e.callId)).toEqual([
      "call_1",
      "call_1",
      "call_1/1",
      "call_1/2",
      "call_1/3",
    ]);
    expect(calls.slice(2).map((e) => e.parentCallId)).toEqual(["call_1", "call_1", "call_1"]);
    expect(calls.slice(2).map((e) => e.status)).toEqual(["completed", "error", "completed"]);
    // Each nested row carries the parent entry's timestamp.
    const nestedRows = rows.filter(
      (r) =>
        r.event.kind === "tool_call" &&
        typeof r.event.callId === "string" &&
        r.event.callId.includes("/"),
    );
    expect(nestedRows.map((r) => r.timestamp)).toEqual([
      new Date(3000).toISOString(),
      new Date(3000).toISOString(),
      new Date(3000).toISOString(),
    ]);
  });

  it("shows name, arguments and status but NO output on a nested ok row", () => {
    const rows = hydrateTimelineFromSessionFile(codemodeTurn(makeSessionManager()));
    const nested = rows
      .map((r) => r.event)
      .filter(
        (e) => e.kind === "tool_call" && typeof e.callId === "string" && e.callId.includes("/"),
      );
    const [okRow, errorRow, omittedRow] = nested;
    expect(okRow?.tool).toEqual({
      kind: "tool",
      name: "mcp__demo__echo",
      arguments: { text: "hello nested" },
    });
    expect(errorRow?.tool).toEqual({
      kind: "tool",
      name: "mcp__demo__boom",
      arguments: {},
      output: "boom failed on purpose",
    });
    expect(omittedRow?.tool).toEqual({
      kind: "tool",
      name: "mcp__demo__big",
      argumentsCut: [{ path: "", omittedBytes: 9014 }],
    });
  });

  it("maps a nested call still running at its parent's end to an error row saying so", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "go", timestamp: 1000 });
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "toolCall", id: "call_1", name: "codemode", arguments: { code: "1" } }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "toolUse",
      timestamp: 2000,
    });
    sm.appendMessage({
      role: "toolResult",
      toolCallId: "call_1",
      toolName: "codemode",
      content: [{ type: "text", text: "Script failed" }],
      isError: true,
      timestamp: 3000,
      nestedCalls: {
        calls: [{ id: "call_1/1", name: "mcp__demo__hang", arguments: {}, status: "unfinished" }],
        complete: false,
      },
    });

    const nested = hydrateTimelineFromSessionFile(sm.getSessionFile() as string)
      .map((r) => r.event)
      .filter(
        (e) => e.kind === "tool_call" && typeof e.callId === "string" && e.callId.includes("/"),
      );
    expect(nested).toHaveLength(1);
    expect(nested[0]?.status).toBe("error");
    expect(nested[0]?.tool).toEqual({
      kind: "tool",
      name: "mcp__demo__hang",
      arguments: {},
      output: "did not finish",
    });
  });

  it("adds no rows for a toolResult without nestedCalls (plain model-issued result)", () => {
    const sm = makeSessionManager();
    sm.appendMessage({ role: "user", content: "read it", timestamp: 1000 });
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "toolCall", id: "call_1", name: "read", arguments: { path: "/a" } }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "toolUse",
      timestamp: 2000,
    });
    sm.appendMessage({
      role: "toolResult",
      toolCallId: "call_1",
      toolName: "read",
      content: [{ type: "text", text: "contents" }],
      isError: false,
      timestamp: 3000,
    });

    const calls = hydrateTimelineFromSessionFile(sm.getSessionFile() as string)
      .map((r) => r.event)
      .filter((e) => e.kind === "tool_call");
    expect(calls.map((e) => e.callId)).toEqual(["call_1", "call_1"]);
    expect(calls.every((e) => e.parentCallId === undefined)).toBe(true);
  });
});
