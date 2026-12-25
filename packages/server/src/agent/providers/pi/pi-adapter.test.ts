import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { AgentStreamEvent } from "@av-pi-studio/protocol";
import { describe, expect, it, vi } from "vitest";

import type { ProviderUiRequest, ProviderUiResponse } from "../../provider-contract.js";

import { PI_CAPABILITIES, PiAgentClient, REFRESH_MODELS_COMMAND, RELOAD_COMMAND } from "./agent.js";
import { createPiEventMapper, mapPiEvent, mapToolCall } from "./event-mapper.js";
import type { PiRpcTransport, PiTransportSpawnArgs } from "./rpc-transport.js";

/**
 * A fake transport: records commands and scripts real Pi RPC events on `prompt`.
 *
 * `sessionFile` models Pi's real rebinding behaviour (verified against a live `pi --mode rpc`):
 * `switch_session` moves the process onto the requested file, `new_session`/`fork`/`clone` onto a
 * freshly created one, and `get_state` reports whichever file the process is writing to NOW.
 */
class FakeTransport implements PiRpcTransport {
  readonly requests: string[] = [];
  readonly notifies: string[] = [];
  sessionFile = "/tmp/fake-pi-session.jsonl";
  /** Mirrors a live Pi process's current thinking level; `set_thinking_level` clamps any
   * non-`"off"` request down to `"off"` (the fake's model is non-reasoning) so tests can assert
   * the silent-clamping write-back (sprint-070/task-001). */
  thinkingLevel = "medium";
  private readonly eventCbs = new Set<(e: unknown) => void>();

  constructor(public readonly spawnArgs: PiTransportSpawnArgs) {}

  request(command: string, params?: Record<string, unknown>): Promise<unknown> {
    this.requests.push(command);
    this.rebind(command, params);
    switch (command) {
      case "steer":
        this.fire({ type: "queue_update", steering: ["steered"], followUp: [] });
        return Promise.resolve({
          disposition: String(params?.message).startsWith("#handled") ? "handled" : "queued",
        });
      case "follow_up":
        this.fire({ type: "queue_update", steering: [], followUp: ["later"] });
        return Promise.resolve({ disposition: "queued" });
      case "clear_queue":
        return Promise.resolve({ steering: ["a"], followUp: ["b", "c"] });
      case "get_state":
        return Promise.resolve({
          sessionFile: this.sessionFile,
          model: { id: "claude-opus-4", name: "Opus 4" },
          thinkingLevel: this.thinkingLevel,
        });
      case "get_available_models":
        return Promise.resolve({
          models: [
            { id: "pi-sonnet", name: "Sonnet", reasoning: true },
            {
              id: "pi-limited",
              name: "Limited",
              reasoning: true,
              thinkingLevelMap: { high: null, xhigh: "supported" },
            },
            { id: "pi-plain", name: "Plain", reasoning: false },
          ],
        });
      case "get_session_stats":
        return Promise.resolve({ sessionId: "s1", totalMessages: 4, tokens: { total: 100 } });
      case "compact":
        return Promise.resolve({
          summary: "compacted",
          firstKeptEntryId: "e1",
          tokensBefore: 1000,
          customInstructions: params?.customInstructions,
        });
      case "new_session":
        return Promise.resolve({ cancelled: false });
      case "switch_session":
        return Promise.resolve({ cancelled: false, sessionPath: params?.sessionPath });
      case "clone":
        return Promise.resolve({ cancelled: false });
      case "set_session_name":
        return Promise.resolve({});
      case "export_html":
        return Promise.resolve({ path: params?.outputPath ?? "/tmp/session.html" });
      case "set_model":
        // Real Pi clamps the thinking level on a model switch; the fake's models are
        // non-reasoning, so every switch settles at `off` (sprint-070/task-001).
        this.thinkingLevel = "off";
        return Promise.resolve({ id: params?.modelId, provider: params?.provider });
      case "set_thinking_level":
        // Silent clamp: the fake model supports only `off`.
        this.thinkingLevel = "off";
        return Promise.resolve({});
      case "get_available_thinking_levels":
        return Promise.resolve({ levels: ["off"] });
      case "cycle_model":
        return Promise.resolve({ model: { id: "next-model" }, thinkingLevel: "medium" });
      case "get_last_assistant_text":
        return Promise.resolve({ text: "last reply" });
      case "get_commands":
        return Promise.resolve({
          commands: [
            {
              name: "session-name",
              description: "Set or clear session name",
              source: "extension",
              sourceInfo: { path: "/home/user/.pi/agent/extensions/session.ts" },
            },
            {
              name: "fix-tests",
              description: "Fix failing tests",
              source: "prompt",
              sourceInfo: {
                scope: "project",
                path: "/home/user/myproject/.pi/agent/prompts/fix-tests.md",
              },
            },
            {
              name: "skill:brave-search",
              description: "Web search via Brave API",
              source: "skill",
              sourceInfo: {
                scope: "user",
                path: "/home/user/.pi/agent/skills/brave-search/SKILL.md",
              },
            },
          ],
        });
      default:
        return Promise.resolve({});
    }
  }

  /** Move the "process" onto whichever session file the command rebinds it to. */
  private rebind(command: string, params?: Record<string, unknown>): void {
    if (command === "switch_session" && typeof params?.sessionPath === "string") {
      this.sessionFile = params.sessionPath;
    } else if (command === "new_session" || command === "clone") {
      this.sessionFile = `/tmp/rebound-${command}.jsonl`;
    }
  }

  notify(command: string): void {
    this.notifies.push(command);
    if (command === "prompt") {
      // Real Pi RPC event sequence (docs/rpc.md).
      this.fire({ type: "agent_start" });
      this.fire({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "hi from pi" },
      });
      this.fire({
        type: "tool_execution_start",
        toolCallId: "c1",
        toolName: "bash",
        args: { command: "ls" },
      });
      this.fire({
        type: "tool_execution_end",
        toolCallId: "c1",
        toolName: "bash",
        args: { command: "ls" },
        isError: false,
      });
      this.fire({ type: "agent_end" });
      this.fire({ type: "agent_settled" });
    }
    if (command === "abort") {
      this.fire({
        type: "agent_end",
        messages: [{ role: "assistant", content: [], stopReason: "aborted" }],
      });
      this.fire({ type: "agent_settled" });
    }
  }

  protected fire(event: unknown): void {
    for (const cb of this.eventCbs) cb(event);
  }

  onEvent(cb: (e: unknown) => void): () => void {
    this.eventCbs.add(cb);
    return () => this.eventCbs.delete(cb);
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}

/**
 * Regression fixture for sprint-041 (agent-turn-settlement): scripts Pi's real retry sequence —
 * an `agent_end{willRetry:true}` for a transient failure, then a SECOND low-level run (fired on a
 * later macrotask, mirroring the real subprocess's `agent.continue()` running after the current
 * script finishes) that succeeds, followed by the true terminal `agent_settled`
 * (docs/rpc.md § agent_end / § agent_settled).
 */
class RetryFakeTransport extends FakeTransport {
  override notify(command: string): void {
    this.notifies.push(command);
    if (command === "prompt") {
      this.fire({ type: "agent_start" });
      this.fire({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "attempt 1" },
      });
      // Retryable failure — Pi auto-retries instead of ending the turn.
      this.fire({
        type: "agent_end",
        willRetry: true,
        messages: [
          { role: "assistant", content: [], stopReason: "error", errorMessage: "transient 500" },
        ],
      });
      setTimeout(() => {
        this.fire({ type: "agent_start" });
        this.fire({
          type: "message_update",
          assistantMessageEvent: { type: "text_delta", delta: "attempt 2 ok" },
        });
        this.fire({
          type: "agent_end",
          willRetry: false,
          messages: [
            { role: "assistant", content: [{ type: "text", text: "done" }], stopReason: "stop" },
          ],
        });
        this.fire({ type: "agent_settled" });
      }, 0);
    }
  }
}

function clientWithFake(extra?: Record<string, unknown>): {
  client: PiAgentClient;
  spawns: FakeTransport[];
} {
  const spawns: FakeTransport[] = [];
  const client = new PiAgentClient({
    command: ["pi", "--mode", "rpc"], // pin so assertions don't depend on bundled-CLI resolution
    transportFactory: (args) => {
      const t = new FakeTransport(args);
      spawns.push(t);
      return t;
    },
    binaryResolver: () => true,
    ...extra,
  });
  return { client, spawns };
}

/** Exposes `fire` publicly (protected on `FakeTransport`) so extension-UI tests can inject a raw
 *  `extension_ui_request` event without scripting a full turn, and captures full `(command, params)`
 *  pairs — the base `notifies: string[]` only records command names, dropping `params`, which is
 *  exactly what the envelope-stamping assertions need to inspect. */
class UiFakeTransport extends FakeTransport {
  readonly notifyCalls: { command: string; params?: Record<string, unknown> }[] = [];

  override notify(command: string, params?: Record<string, unknown>): void {
    this.notifyCalls.push({ command, params });
    super.notify(command);
  }

  fireRaw(event: unknown): void {
    this.fire(event);
  }
}

function clientWithUiFake(): { client: PiAgentClient; spawns: UiFakeTransport[] } {
  const spawns: UiFakeTransport[] = [];
  const client = new PiAgentClient({
    command: ["pi", "--mode", "rpc"],
    transportFactory: (args) => {
      const t = new UiFakeTransport(args);
      spawns.push(t);
      return t;
    },
    binaryResolver: () => true,
  });
  return { client, spawns };
}

/** The `compactionId` of a mapped compaction event; fails the test for anything else. */
function compactionIdOf(event: AgentStreamEvent | null): string {
  if (event?.kind !== "compaction") {
    throw new Error(`expected a compaction event, got ${event?.kind}`);
  }
  return event.compactionId;
}

/** A Pi tool payload's `content` array holding one text block. */
function textContent(value: string): { content: { type: string; text: string }[] } {
  return { content: [{ type: "text", text: value }] };
}

describe("event mapper", () => {
  it("maps tool names to ToolCallDetail kinds", () => {
    expect(mapToolCall({ name: "bash", input: { command: "ls" } })).toEqual({
      kind: "shell",
      command: "ls",
    });
    expect(mapToolCall({ name: "read", input: { path: "/x" } })).toEqual({
      kind: "read",
      path: "/x",
    });
    expect(mapToolCall({ name: "totally_unknown" })).toEqual({
      kind: "tool",
      name: "totally_unknown",
    });
  });

  it("extracts the edit diff and output from a tool_execution_end result (real Pi shape: no args, patch in result.details)", () => {
    const endEvent = {
      type: "tool_execution_end",
      toolCallId: "c-edit",
      toolName: "edit",
      result: {
        content: [{ type: "text", text: "Successfully replaced 1 block(s) in demo.txt." }],
        details: {
          patch:
            "--- demo.txt\n+++ demo.txt\n@@ -1,3 +1,3 @@\n line1\n-CHANGED\n+CHANGED3\n line3\n",
        },
      },
      isError: false,
    };
    expect(mapPiEvent(endEvent)).toEqual({
      kind: "tool_call",
      callId: "c-edit",
      tool: {
        kind: "edit",
        path: undefined,
        diff: "--- demo.txt\n+++ demo.txt\n@@ -1,3 +1,3 @@\n line1\n-CHANGED\n+CHANGED3\n line3\n",
        output: "Successfully replaced 1 block(s) in demo.txt.",
      },
      status: "completed",
    });
  });

  it("extracts shell stdout from a tool_execution_end result", () => {
    const endEvent = {
      type: "tool_execution_end",
      toolCallId: "c-sh",
      toolName: "bash",
      result: { content: [{ type: "text", text: "total 48\ndrwxr-xr-x" }] },
      isError: false,
    };
    expect(mapPiEvent(endEvent)).toEqual({
      kind: "tool_call",
      callId: "c-sh",
      tool: { kind: "shell", command: undefined, output: "total 48\ndrwxr-xr-x" },
      status: "completed",
    });
  });

  it("leaves output undefined on tool_execution_start (no result yet)", () => {
    expect(
      mapPiEvent({ type: "tool_execution_start", toolCallId: "c1", toolName: "bash", args: {} }),
    ).toEqual({
      kind: "tool_call",
      callId: "c1",
      tool: { kind: "shell", command: undefined },
      status: "running",
    });
  });

  describe("tool_execution_update (sprint-058)", () => {
    it("maps to a running partial tool_call carrying the partialResult text", () => {
      const mapped = mapPiEvent({
        type: "tool_execution_update",
        toolCallId: "c1",
        toolName: "bash",
        args: { command: "make" },
        partialResult: textContent("building..."),
      });
      expect(mapped).toEqual({
        kind: "tool_call",
        callId: "c1",
        tool: { kind: "shell", command: "make", output: "building..." },
        status: "running",
        partial: true,
      });
    });

    it("reads output from partialResult when result is absent, and from result when present", () => {
      const fromPartial = mapPiEvent({
        type: "tool_execution_update",
        toolCallId: "c1",
        toolName: "bash",
        partialResult: textContent("partial"),
      });
      expect(fromPartial?.kind === "tool_call" && fromPartial.tool.output).toBe("partial");
      const fromResult = mapPiEvent({
        type: "tool_execution_update",
        toolCallId: "c1",
        toolName: "bash",
        result: textContent("result"),
      });
      expect(fromResult?.kind === "tool_call" && fromResult.tool.output).toBe("result");
      const both = mapPiEvent({
        type: "tool_execution_update",
        toolCallId: "c1",
        toolName: "bash",
        result: textContent("result"),
        partialResult: textContent("partial"),
      });
      expect(both?.kind === "tool_call" && both.tool.output).toBe("result");
      const end = mapPiEvent({
        type: "tool_execution_end",
        toolCallId: "c1",
        toolName: "bash",
        result: textContent("final"),
      });
      expect(end?.kind === "tool_call" && end.tool.output).toBe("final");
    });

    it("start and message_update/toolcall_end carry no partial and no output", () => {
      const start = mapPiEvent({
        type: "tool_execution_start",
        toolCallId: "c1",
        toolName: "bash",
        args: { command: "make" },
      });
      expect(start).toMatchObject({ kind: "tool_call", status: "running" });
      expect(start).not.toHaveProperty("partial");
      expect(start?.kind === "tool_call" && start.tool.output).toBeUndefined();

      const started = mapPiEvent({
        type: "message_update",
        assistantMessageEvent: {
          type: "toolcall_end",
          toolCall: { id: "c1", name: "bash", arguments: { command: "make" } },
        },
      });
      expect(started).toMatchObject({ kind: "tool_call", callId: "c1", status: "started" });
      expect(started).not.toHaveProperty("partial");
    });

    it("tool_execution_end keeps its status, no partial, and the edit patch", () => {
      const completed = mapPiEvent({
        type: "tool_execution_end",
        toolCallId: "c-edit",
        toolName: "edit",
        result: { content: [{ type: "text", text: "ok" }], details: { patch: "@@ patch" } },
        isError: false,
      });
      expect(completed).toMatchObject({
        kind: "tool_call",
        status: "completed",
        tool: { kind: "edit", diff: "@@ patch", output: "ok" },
      });
      expect(completed).not.toHaveProperty("partial");
      const failed = mapPiEvent({
        type: "tool_execution_end",
        toolCallId: "c1",
        toolName: "bash",
        result: textContent("boom"),
        isError: true,
      });
      expect(failed).toMatchObject({ status: "error" });
      expect(failed).not.toHaveProperty("partial");
    });

    it("maps command/path/query detail identically for update and start with the same args", () => {
      for (const [toolName, args] of [
        ["bash", { command: "ls" }],
        ["read", { path: "/a.txt" }],
        ["grep", { pattern: "needle" }],
      ] as const) {
        const start = mapPiEvent({ type: "tool_execution_start", toolCallId: "c", toolName, args });
        const update = mapPiEvent({
          type: "tool_execution_update",
          toolCallId: "c",
          toolName,
          args,
          partialResult: { content: [] },
        });
        expect(update).toMatchObject({ kind: "tool_call", partial: true });
        expect(update?.kind === "tool_call" && update.tool).toEqual(
          start?.kind === "tool_call" && start.tool,
        );
      }
    });

    it("never concatenates successive updates for one callId", () => {
      const mapper = createPiEventMapper();
      const outputs = ["a", "ab", "abc"].map((snapshot) => {
        const mapped = mapper.map({
          type: "tool_execution_update",
          toolCallId: "c1",
          toolName: "bash",
          partialResult: textContent(snapshot),
        });
        return mapped?.kind === "tool_call" ? mapped.tool.output : null;
      });
      expect(outputs).toEqual(["a", "ab", "abc"]);
    });

    it("yields no output field for empty or non-text partialResult content", () => {
      for (const partialResult of [
        { content: [] },
        { content: [{ type: "image", data: "xx" }] },
        { content: [{ type: "text", text: "" }] },
      ]) {
        const mapped = mapPiEvent({
          type: "tool_execution_update",
          toolCallId: "c1",
          toolName: "bash",
          partialResult,
        });
        expect(mapped).toMatchObject({ kind: "tool_call", partial: true });
        expect(mapped?.kind === "tool_call" && mapped.tool.output).toBeUndefined();
      }
    });

    it("passes a nested toolCallId through as the callId", () => {
      const mapped = mapPiEvent({
        type: "tool_execution_update",
        toolCallId: "parent/1",
        parentToolCallId: "parent",
        toolName: "bash",
        args: { command: "ls" },
        partialResult: textContent("x"),
      });
      expect(mapped).toMatchObject({
        kind: "tool_call",
        callId: "parent/1",
        status: "running",
        partial: true,
      });
    });
  });

  it("reads toolName + args from a tool_execution_start (real Pi shape)", () => {
    expect(
      mapPiEvent({
        type: "tool_execution_start",
        toolCallId: "c-sh",
        toolName: "bash",
        args: { command: "echo hi" },
      }),
    ).toEqual({
      kind: "tool_call",
      callId: "c-sh",
      tool: { kind: "shell", command: "echo hi" },
      status: "running",
    });
  });

  it("maps queue_update to a queue_update stream event with steering/followUp arrays", () => {
    expect(
      mapPiEvent({
        type: "queue_update",
        steering: ["Focus on error handling"],
        followUp: ["After that, summarize"],
      }),
    ).toEqual({
      kind: "queue_update",
      steering: ["Focus on error handling"],
      followUp: ["After that, summarize"],
    });
  });

  it("maps an empty queue_update to empty arrays", () => {
    expect(mapPiEvent({ type: "queue_update" })).toEqual({
      kind: "queue_update",
      steering: [],
      followUp: [],
    });
  });

  it("maps real Pi events and ignores unknown ones", () => {
    expect(mapPiEvent({ type: "agent_start" })).toEqual({ kind: "turn_started" });
    expect(mapPiEvent({ type: "agent_end" })).toBeNull(); // non-terminal; see agent_settled tests below
    expect(
      mapPiEvent({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "hello" },
      }),
    ).toEqual({ kind: "assistant_message", text: "hello" });
    expect(mapPiEvent({ type: "noise" })).toBeNull();
    expect(mapPiEvent({ type: "turn_end" })).toBeNull();
  });

  describe("compaction events", () => {
    const result = {
      summary: "s",
      firstKeptEntryId: "e1",
      tokensBefore: 168_000,
      estimatedTokensAfter: 14_000,
    };

    it("maps start → end(result) to started then completed under one compactionId", () => {
      const mapper = createPiEventMapper();
      const started = mapper.map({ type: "compaction_start", reason: "threshold" });
      expect(started).toMatchObject({ kind: "compaction", phase: "started", reason: "threshold" });
      const completed = mapper.map({
        type: "compaction_end",
        reason: "threshold",
        result,
        aborted: false,
        willRetry: false,
      });
      expect(completed).toEqual({
        kind: "compaction",
        compactionId: compactionIdOf(started),
        phase: "completed",
        reason: "threshold",
        tokensBefore: 168_000,
        estimatedTokensAfter: 14_000,
        summary: "s",
      });
    });

    it("carries willRetry on an overflow completion", () => {
      const mapper = createPiEventMapper();
      mapper.map({ type: "compaction_start", reason: "overflow" });
      expect(
        mapper.map({ type: "compaction_end", reason: "overflow", result, willRetry: true }),
      ).toMatchObject({ phase: "completed", willRetry: true });
    });

    it("maps an aborted end to canceled and a result-less end to failed", () => {
      const mapper = createPiEventMapper();
      const first = mapper.map({ type: "compaction_start", reason: "manual" });
      expect(mapper.map({ type: "compaction_end", reason: "manual", aborted: true })).toEqual({
        kind: "compaction",
        compactionId: compactionIdOf(first),
        phase: "canceled",
        reason: "manual",
      });
      mapper.map({ type: "compaction_start", reason: "manual" });
      // Pi's real manual-path text carries its own "Compaction failed: " prefix (observed live).
      const failed = mapper.map({
        type: "compaction_end",
        reason: "manual",
        aborted: false,
        errorMessage: "Compaction failed: Nothing to compact (session too small)",
      });
      expect(failed).toMatchObject({
        phase: "failed",
        error: "Nothing to compact (session too small)",
      });
      // A bare prefix leaves no cause: the row label alone says what happened.
      mapper.map({ type: "compaction_start", reason: "manual" });
      const bare = mapper.map({
        type: "compaction_end",
        reason: "manual",
        errorMessage: "Compaction failed",
      });
      expect(bare).toMatchObject({ phase: "failed" });
      expect(bare).not.toHaveProperty("error");
      mapper.map({ type: "compaction_start", reason: "threshold" });
      expect(
        mapper.map({
          type: "compaction_end",
          reason: "threshold",
          errorMessage: "Auto-compaction failed: summariser unavailable",
        }),
      ).toMatchObject({ phase: "failed", error: "summariser unavailable" });
    });

    it("gives each compaction its own id, and an end with no start still yields one terminal", () => {
      const mapper = createPiEventMapper();
      const a = mapper.map({ type: "compaction_start", reason: "manual" });
      mapper.map({ type: "compaction_end", reason: "manual", result });
      const b = mapper.map({ type: "compaction_start", reason: "manual" });
      expect(compactionIdOf(a)).not.toBe(compactionIdOf(b));
      mapper.map({ type: "compaction_end", reason: "manual", result });
      const orphan = mapper.map({ type: "compaction_end", reason: "manual", aborted: true });
      expect(orphan).toMatchObject({ kind: "compaction", phase: "canceled" });
      expect(compactionIdOf(orphan)).not.toBe(compactionIdOf(b));
    });
  });

  it("maps text_end/thinking_end to textless final block-close markers", () => {
    // These used to fall through to `null`, so the only signal a message was finished was
    // `agent_end` — an entire tool loop later. Clients render markdown off `final`.
    expect(
      mapPiEvent({
        type: "message_update",
        assistantMessageEvent: { type: "text_end", contentIndex: 0, content: "Hello world" },
      }),
    ).toEqual({ kind: "assistant_message", final: true });
    expect(
      mapPiEvent({
        type: "message_update",
        assistantMessageEvent: { type: "thinking_end", contentIndex: 0 },
      }),
    ).toEqual({ kind: "reasoning", final: true });
  });

  it("latches a failed final assistant message and emits turn_failed on settle (real repro: provider 429)", () => {
    // Regression: `agent_end` used to unconditionally report `turn_completed`, so a live turn
    // that failed with an immediate provider error (e.g. a 429 quota-exceeded rejection) was
    // silently reported as a success — no `turn_failed`/error ever reached the live stream, and
    // the daemon's own `newStatus` computation (which trusts this mapping) never learned the
    // turn failed either. Restore-from-JSONL (`session-hydration.ts`) already handled this
    // correctly by reading the same `stopReason`/`errorMessage` fields; this mirrors it live —
    // now latched at `agent_end` and reported at `agent_settled`, the true terminal.
    const mapper = createPiEventMapper();
    expect(
      mapper.map({
        type: "agent_end",
        messages: [
          { role: "user", content: [{ type: "text", text: "hi" }] },
          {
            role: "assistant",
            content: [],
            stopReason: "error",
            errorMessage: "OpenAI API error (429): 429 quota exceeded\n",
          },
        ],
      }),
    ).toBeNull();
    expect(mapper.map({ type: "agent_settled" })).toEqual({
      kind: "turn_failed",
      error: "OpenAI API error (429): 429 quota exceeded\n",
    });
  });

  it("maps the failed response of a refused prompt to turn_failed, and no other response", () => {
    // Pi refuses a prompt before any run starts (no model, no credential) with a failed response
    // and nothing else: no agent_start, no agent_settled. It is the whole outcome of that turn.
    expect(
      mapPiEvent({
        type: "response",
        command: "prompt",
        success: false,
        error: "No API key found for the selected model.",
      }),
    ).toEqual({ kind: "turn_failed", error: "No API key found for the selected model." });
    expect(mapPiEvent({ type: "response", command: "prompt", success: false })).toEqual({
      kind: "turn_failed",
      error: "prompt refused",
    });
    expect(
      mapPiEvent({ type: "response", command: "steer", success: false, error: "not streaming" }),
    ).toBeNull();
    expect(mapPiEvent({ type: "response", command: "prompt", success: true })).toBeNull();
  });

  it("latches an aborted final assistant message and emits turn_canceled on settle", () => {
    const mapper = createPiEventMapper();
    expect(
      mapper.map({
        type: "agent_end",
        messages: [{ role: "assistant", content: [], stopReason: "aborted" }],
      }),
    ).toBeNull();
    expect(mapper.map({ type: "agent_settled" })).toEqual({ kind: "turn_canceled" });
  });

  it("latches a clean final assistant message and emits turn_completed on settle", () => {
    const mapper = createPiEventMapper();
    expect(
      mapper.map({
        type: "agent_end",
        messages: [
          { role: "assistant", content: [{ type: "text", text: "hi" }], stopReason: "stop" },
        ],
      }),
    ).toBeNull();
    expect(mapper.map({ type: "agent_settled" })).toEqual({ kind: "turn_completed" });
  });

  it("a retry sequence (willRetry:true, then a clean retried run) yields exactly one turn_completed", () => {
    // Pi's real event sequence for an auto-retried run: agent_end{willRetry:true} → another
    // run's rows → agent_end{willRetry:false} → agent_settled (docs/rpc.md § agent_end /
    // § agent_settled). Only agent_settled is the true terminal.
    const mapper = createPiEventMapper();
    expect(mapper.map({ type: "agent_start" })).toEqual({ kind: "turn_started" });
    expect(
      mapper.map({
        type: "agent_end",
        willRetry: true,
        messages: [
          { role: "assistant", content: [], stopReason: "error", errorMessage: "transient 500" },
        ],
      }),
    ).toBeNull();
    expect(mapper.map({ type: "agent_start" })).toEqual({ kind: "turn_started" });
    expect(
      mapper.map({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "retried ok" },
      }),
    ).toEqual({ kind: "assistant_message", text: "retried ok" });
    expect(
      mapper.map({
        type: "agent_end",
        willRetry: false,
        messages: [
          { role: "assistant", content: [{ type: "text", text: "done" }], stopReason: "stop" },
        ],
      }),
    ).toBeNull();
    expect(mapper.map({ type: "agent_settled" })).toEqual({ kind: "turn_completed" });
  });

  it("an abort during auto-retry backoff settles as turn_canceled via agent_settled.aborted", () => {
    // Abort lands between runs (after agent_end{willRetry:true}, before the retry starts), so no
    // run produces a `stopReason: "aborted"` message to latch — only Pi's `aborted` flag on the
    // terminal `agent_settled` (Pi ≥ 1.1.0) says the turn was cancelled, not completed.
    const mapper = createPiEventMapper();
    expect(mapper.map({ type: "agent_start" })).toEqual({ kind: "turn_started" });
    expect(
      mapper.map({
        type: "agent_end",
        willRetry: true,
        messages: [
          { role: "assistant", content: [], stopReason: "error", errorMessage: "transient 500" },
        ],
      }),
    ).toBeNull();
    expect(mapper.map({ type: "agent_settled", aborted: true })).toEqual({
      kind: "turn_canceled",
    });
    // The latch resets: the next turn's clean settle is not contaminated by the abort.
    expect(mapper.map({ type: "agent_start" })).toEqual({ kind: "turn_started" });
    expect(mapper.map({ type: "agent_settled", aborted: false })).toEqual({
      kind: "turn_completed",
    });
  });
});

describe("PiAgentClient", () => {
  it("createSession spawns the process and streams a mapped turn", async () => {
    const { client, spawns } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const events: AgentStreamEvent[] = [];
    session.subscribe((e) => events.push(e));
    await session.run("do it");

    expect(spawns).toHaveLength(1);
    expect(spawns[0]?.spawnArgs.cwd).toBe("/work");
    expect(spawns[0]?.notifies).toContain("prompt");
    expect(events.map((e) => e.kind)).toEqual([
      "turn_started",
      "assistant_message",
      "tool_call",
      "tool_call",
      "turn_completed",
    ]);
    const tool = events.find((e) => e.kind === "tool_call");
    expect(tool && tool.kind === "tool_call" ? tool.tool : null).toEqual({
      kind: "shell",
      command: "ls",
    });
  });

  it("delivers partial tool output live and ends with the completed terminal", async () => {
    class PartialFakeTransport extends FakeTransport {
      override notify(command: string): void {
        this.notifies.push(command);
        if (command !== "prompt") return;
        this.fire({ type: "agent_start" });
        this.fire({
          type: "tool_execution_start",
          toolCallId: "c1",
          toolName: "bash",
          args: { command: "make" },
        });
        for (const text of ["one", "two", "three"]) {
          this.fire({
            type: "tool_execution_update",
            toolCallId: "c1",
            toolName: "bash",
            args: { command: "make" },
            partialResult: { content: [{ type: "text", text }] },
          });
        }
        this.fire({
          type: "tool_execution_end",
          toolCallId: "c1",
          toolName: "bash",
          result: { content: [{ type: "text", text: "three\ndone" }] },
          isError: false,
        });
        this.fire({ type: "agent_end" });
        this.fire({ type: "agent_settled" });
      }
    }
    const client = new PiAgentClient({
      command: ["pi", "--mode", "rpc"],
      transportFactory: (args) => new PartialFakeTransport(args),
      binaryResolver: () => true,
    });
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const live: AgentStreamEvent[] = [];
    session.subscribe((e) => live.push(e));
    await session.run("go");

    const livePartials = live.filter((e) => e.kind === "tool_call" && e.partial);
    expect(livePartials.length).toBeGreaterThanOrEqual(1);
    expect(livePartials[0]).toMatchObject({ callId: "c1", tool: { output: "one" } });

    // The terminal is the last tool_call delivered live: no trailing partial after it.
    const liveCalls = live.filter((e) => e.kind === "tool_call");
    expect(liveCalls[liveCalls.length - 1]).toMatchObject({ status: "completed" });
  });

  it("discovers sessionFile and model via get_state on createSession (sprint-042)", async () => {
    const { client, spawns } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    expect(spawns[0]?.requests).toContain("get_state");
    expect(session.getRuntimeInfo().model).toBe("claude-opus-4");
    expect(session.describePersistence()?.nativeHandle).toBe("/tmp/fake-pi-session.jsonl");
  });

  it("passes system prompts via --append-system-prompt (not replacing Pi's prompt)", async () => {
    const { client, spawns } = clientWithFake();
    await client.createSession({ provider: "pi", cwd: "/work", systemPrompt: "be terse" });
    const args = spawns[0]?.spawnArgs.args ?? [];
    expect(args).toEqual(["pi", "--mode", "rpc", "--append-system-prompt", "be terse"]);
    expect(args).not.toContain("--system-prompt");
  });

  describe("built-in extensions", () => {
    const present = fileURLToPath(import.meta.url);

    it("loads them with -e on create and on resume, before the system prompt", async () => {
      const { client, spawns } = clientWithFake({ builtinExtensions: [present] });
      await client.createSession({ provider: "pi", cwd: "/work", systemPrompt: "be terse" });
      await client.resumeSession(
        { provider: "pi", sessionId: "s1", nativeHandle: "/tmp/prior-conversation.jsonl" },
        { cwd: "/work", systemPrompt: "be terse" },
        { cwd: "/work" },
      );
      for (const spawn of spawns) {
        expect(spawn.spawnArgs.args).toEqual([
          "pi",
          "--mode",
          "rpc",
          "-e",
          present,
          "--append-system-prompt",
          "be terse",
        ]);
      }
      expect(spawns).toHaveLength(2);
    });

    it("never loads them into a sessionless process (the model list)", async () => {
      const { client, spawns } = clientWithFake({ builtinExtensions: [present] });
      await client.listModels();
      expect(spawns).toHaveLength(1);
      expect(spawns[0]?.spawnArgs.args).not.toContain("-e");
    });

    it("leaves a missing file out and logs it once, however many sessions start", async () => {
      const error = vi.fn();
      const missing = join(tmpdir(), "no-such-dir-xyz", "figures.js");
      const { client, spawns } = clientWithFake({
        builtinExtensions: [missing, present],
        logger: { info: vi.fn(), warn: vi.fn(), error },
      });
      await client.createSession({ provider: "pi", cwd: "/work" });
      await client.createSession({ provider: "pi", cwd: "/work" });
      for (const spawn of spawns) {
        expect(spawn.spawnArgs.args).toEqual(["pi", "--mode", "rpc", "-e", present]);
      }
      expect(error).toHaveBeenCalledTimes(1);
      expect(error.mock.calls[0]?.[0]).toContain(missing);
    });
  });

  it("isAvailable() is false when pi is not resolvable", () => {
    const offline = new PiAgentClient({ binaryResolver: () => false });
    expect(offline.isAvailable()).toBe(false);
    const fakePathClient = new PiAgentClient({ command: ["definitely-not-a-real-binary-xyz"] });
    expect(fakePathClient.isAvailable()).toBe(false);
  });

  it("discovers models via get_available_models, not a scratch prompt", async () => {
    const { client, spawns } = clientWithFake();
    const models = await client.listModels();
    expect(models.map((m) => m.id)).toEqual(["pi-sonnet", "pi-limited", "pi-plain"]);
    for (const t of spawns) {
      expect(t.notifies).not.toContain("prompt");
    }
    expect(spawns.flatMap((t) => t.requests)).toEqual(["get_available_models"]);
  });

  it("lists a live session's models from that session's own process, spawning nothing new", async () => {
    const { client, spawns } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const models = await client.listModels({ session });
    expect(models.map((m) => m.id)).toEqual(["pi-sonnet", "pi-limited", "pi-plain"]);
    expect(spawns).toHaveLength(1);
    expect(spawns[0]?.requests).toContain("get_available_models");
  });

  it("resolveDefaultModel spawns --no-session and asks get_state, not a scratch prompt", async () => {
    const { client, spawns } = clientWithFake();
    const resolved = await client.resolveDefaultModel();
    expect(resolved).toEqual({
      provider: undefined,
      model: "claude-opus-4",
      thinkingLevel: "medium",
    });
    expect(spawns).toHaveLength(1);
    expect(spawns[0]?.spawnArgs.args).toContain("--no-session");
    expect(spawns[0]?.requests).toEqual(["get_state"]);
    expect(spawns[0]?.notifies).not.toContain("prompt");
  });

  it("resolveDefaultModel's --no-session spawn never touches listModels' plain top-level spawn", async () => {
    const { client, spawns } = clientWithFake();
    await client.listModels();
    await client.resolveDefaultModel();
    expect(spawns[0]?.spawnArgs.args).not.toContain("--no-session");
    expect(spawns[1]?.spawnArgs.args).toContain("--no-session");
  });

  it("runs one sessionless Pi process at a time, across clients", async () => {
    const replies: PromiseWithResolvers<unknown>[] = [];
    let open = 0;
    let maxOpen = 0;
    const transportFactory = (): PiRpcTransport => {
      open += 1;
      maxOpen = Math.max(maxOpen, open);
      const reply = Promise.withResolvers<unknown>();
      replies.push(reply);
      return {
        request: () => reply.promise,
        notify: () => {},
        onEvent: () => () => {},
        close: () => {
          open -= 1;
          return Promise.resolve();
        },
      };
    };
    const deps = { command: ["pi", "--mode", "rpc"], transportFactory, binaryResolver: () => true };
    const models = new PiAgentClient(deps).listModels();
    const defaults = new PiAgentClient(deps).resolveDefaultModel();

    await vi.waitFor(() => expect(replies).toHaveLength(1));
    replies[0]?.resolve({ models: [] });
    await vi.waitFor(() => expect(replies).toHaveLength(2));
    replies[1]?.resolve({ model: { id: "m" } });

    expect(await models).toEqual([]);
    expect((await defaults)?.model).toBe("m");
    expect(maxOpen).toBe(1);
  });

  it("interrupt aborts the active turn", async () => {
    const { client } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const events: AgentStreamEvent[] = [];
    session.subscribe((e) => events.push(e));
    await session.interrupt();
    expect(events.map((e) => e.kind)).toEqual(["turn_canceled"]);
  });

  it("steer sends a `steer` request, returns the disposition and surfaces the mapped queue_update", async () => {
    const { client, spawns } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const events: AgentStreamEvent[] = [];
    session.subscribe((e) => events.push(e));
    expect(await session.steer!("focus on error handling")).toEqual({ disposition: "queued" });
    expect(await session.steer!("#handled x")).toEqual({ disposition: "handled" });
    expect(spawns[0]?.requests).toContain("steer");
    expect(spawns[0]?.notifies).not.toContain("steer");
    expect(events).toContainEqual({ kind: "queue_update", steering: ["steered"], followUp: [] });
  });

  it("followUp sends a `follow_up` request and surfaces the mapped queue_update", async () => {
    const { client, spawns } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const events: AgentStreamEvent[] = [];
    session.subscribe((e) => events.push(e));
    expect(await session.followUp!("then summarize")).toEqual({ disposition: "queued" });
    expect(spawns[0]?.requests).toContain("follow_up");
    expect(events).toContainEqual({ kind: "queue_update", steering: [], followUp: ["later"] });
  });
});

describe("clearQueue", () => {
  it("returns Pi's steering and follow-up lists", async () => {
    const { client } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    expect(await session.clearQueue!()).toEqual({ steering: ["a"], followUp: ["b", "c"] });
  });
});

describe("sprint-041 regression: agent turn settlement (agent_settled / willRetry)", () => {
  it("a non-final agent_end (willRetry:true) must map to null, not a terminal event", () => {
    // Pi's real event sequence for an auto-retried run: agent_end{willRetry:true} → another run →
    // agent_end{willRetry:false} → agent_settled. Only agent_settled is the true terminal; the
    // mapper currently ignores `willRetry` entirely and reports every agent_end as terminal.
    expect(
      mapPiEvent({
        type: "agent_end",
        willRetry: true,
        messages: [
          { role: "assistant", content: [], stopReason: "error", errorMessage: "transient 500" },
        ],
      }),
    ).toBeNull();
  });

  it("PiAgentSession.run() must wait for agent_settled, not resolve on an interim retried agent_end", async () => {
    vi.useFakeTimers();
    try {
      const spawns: RetryFakeTransport[] = [];
      const client = new PiAgentClient({
        command: ["pi", "--mode", "rpc"],
        transportFactory: (args) => {
          const t = new RetryFakeTransport(args);
          spawns.push(t);
          return t;
        },
        binaryResolver: () => true,
      });
      const session = await client.createSession({ provider: "pi", cwd: "/work" });
      const events: AgentStreamEvent[] = [];
      session.subscribe((e) => events.push(e));

      let resolved = false;
      void session.run("do it").then(() => {
        resolved = true;
      });

      // Flush the microtasks from the synchronous first agent_end — the retry (scheduled via
      // `setTimeout` in the fake transport, mirroring the real subprocess's async continuation
      // after the current script finishes) has NOT fired yet.
      await Promise.resolve();
      await Promise.resolve();

      // Bug: `run()` resolves on the first agent_end (willRetry:true) before the retry ever
      // streams — a caller that unsubscribes right after `await run()` (agent-service.ts's
      // runTurn) would miss attempt 2 and `agent_settled` entirely, and record the turn failed
      // even though it ultimately succeeds.
      expect(resolved).toBe(false);

      await vi.runAllTimersAsync();

      // And even ignoring timing: the turn must yield exactly one terminal event, not one per
      // agent_end (which would wrongly report `turn_failed` for a turn that ultimately succeeded).
      expect(events.map((e) => e.kind)).toEqual([
        "turn_started",
        "assistant_message",
        "turn_started",
        "assistant_message",
        "turn_completed",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * `prompt` starts a run and then goes quiet, and `die` is what the real transport emits when the
 * process exits (`rpc-transport.ts` `failAll`: an `error` frame carrying the exit status and
 * stderr). Found by the binary's live check (2026-11-24, P16): Pi exits at start-up when an
 * extension fails to load, the frame went out while nobody listened and the `prompt` was written
 * to nothing, so the agent stayed `running` forever and the stderr that names the extension reached
 * only the daemon log.
 */
class DyingFakeTransport extends FakeTransport {
  override notify(command: string): void {
    this.notifies.push(command);
    if (command === "prompt") this.fire({ type: "agent_start" });
  }

  fireRaw(event: unknown): void {
    this.fire(event);
  }

  die(message: string): void {
    this.fire({ type: "error", error: message });
  }
}

describe("a dead Pi process ends the turn with its error (live check, P16)", () => {
  const message = 'pi process exited (code 1): Error: Failed to load extension "/x/index.ts": boom';

  function clientWithDying(): { client: PiAgentClient; spawns: DyingFakeTransport[] } {
    const spawns: DyingFakeTransport[] = [];
    const client = new PiAgentClient({
      command: ["pi", "--mode", "rpc"],
      transportFactory: (args) => {
        const t = new DyingFakeTransport(args);
        spawns.push(t);
        return t;
      },
      binaryResolver: () => true,
    });
    return { client, spawns };
  }

  it("a turn started after the process died ends at once with the error and writes no prompt", async () => {
    const { client, spawns } = clientWithDying();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    spawns[0]!.die(message); // start-up: nobody is subscribed yet

    const events: AgentStreamEvent[] = [];
    session.subscribe((e) => events.push(e));
    await session.run("hello");

    expect(events).toEqual([{ kind: "turn_failed", error: message }]);
    expect(spawns[0]!.notifies).not.toContain("prompt");
  });

  it("a turn in flight ends when the process dies, but not on an extension's own error", async () => {
    const { client, spawns } = clientWithDying();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const events: AgentStreamEvent[] = [];
    session.subscribe((e) => events.push(e));

    let ended = false;
    void session.run("hello").then(() => {
      ended = true;
    });
    spawns[0]!.fireRaw({ type: "extension_error", error: "an extension misbehaved" });
    await Promise.resolve();
    await Promise.resolve();
    expect(ended).toBe(false);

    spawns[0]!.die(message);
    await vi.waitFor(() => expect(ended).toBe(true));
    expect(events.at(-1)).toEqual({ kind: "turn_failed", error: message });
    expect(events.map((e) => e.kind)).toEqual(["turn_started", "error", "turn_failed"]);
  });

  it("reports the death once to onExit: after the turn's turn_failed during a turn", async () => {
    const { client, spawns } = clientWithDying();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const order: string[] = [];
    session.subscribe((e) => order.push(e.kind));
    session.onExit((reason) => order.push(`exit:${reason}`));

    const run = session.run("hello");
    spawns[0]!.die(message);
    spawns[0]!.die("a second report"); // only the first report counts
    await run;

    expect(order).toEqual(["turn_started", "turn_failed", `exit:${message}`]);
  });

  it("between turns reports the death to onExit and emits no turn_failed", async () => {
    const { client, spawns } = clientWithDying();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const events: AgentStreamEvent[] = [];
    session.subscribe((e) => events.push(e));
    const reasons: string[] = [];
    session.onExit((reason) => reasons.push(reason));

    const run = session.run("hello");
    spawns[0]!.fireRaw({ type: "agent_settled" });
    await run;
    events.length = 0;

    spawns[0]!.die(message);
    expect(reasons).toEqual([message]);
    expect(events).toEqual([]);
  });

  it("onExit on a session that is already dead reports at once", async () => {
    const { client, spawns } = clientWithDying();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    spawns[0]!.die(message);

    const reasons: string[] = [];
    session.onExit((reason) => reasons.push(reason));
    expect(reasons).toEqual([message]);
  });

  it("an exit after close() fails no turn and reports nothing", async () => {
    const { client, spawns } = clientWithDying();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const events: AgentStreamEvent[] = [];
    session.subscribe((e) => events.push(e));
    const reasons: string[] = [];
    session.onExit((reason) => reasons.push(reason));

    void session.run("hello");
    await session.close();
    spawns[0]!.die(message);

    expect(reasons).toEqual([]);
    // The close ends the running turn as canceled; the exit that follows adds nothing.
    expect(events).toEqual([{ kind: "turn_started" }, { kind: "turn_canceled" }]);
  });
});

describe("import & resume", () => {
  it("resumes an explicit session file as nativeHandle", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-sessions-"));
    const fileA = join(dir, "a.jsonl");
    writeFileSync(fileA, `${JSON.stringify({ cwd: "/work", title: "Session A", prompt: "hi" })}\n`);

    const { client, spawns } = clientWithFake();
    const result = await client.importSession({ providerHandleId: fileA, cwd: "/work" });
    expect(result.persistence.nativeHandle).toBe(fileA);
    expect(spawns.at(-1)?.spawnArgs.sessionFile).toBe(fileA);
    // The freshly spawned process must actually load that file's history — RPC mode has no CLI
    // flag to preload a session at spawn, only the `switch_session` command (docs/rpc.md).
    // Asserting just the sessionFile plumbing (above) previously let this regress silently: the
    // spawn args looked right while the live process never got a `switch_session` request at all.
    expect(spawns.at(-1)?.requests).toContain("switch_session");
  });

  it("resumeSession loads the persisted history into the freshly spawned process via switch_session", async () => {
    const { client, spawns } = clientWithFake();
    const session = await client.resumeSession(
      { provider: "pi", sessionId: "s1", nativeHandle: "/tmp/prior-conversation.jsonl" },
      { cwd: "/work" },
      { cwd: "/work" },
    );
    expect(spawns).toHaveLength(1);
    expect(spawns[0]?.requests).toContain("switch_session");
    expect(session.describePersistence()?.nativeHandle).toBe("/tmp/prior-conversation.jsonl");
    // discoverState (sprint-042) also runs for a resumed session — a fresh `pi --mode rpc`
    // process has no local model state until asked, resume included.
    expect(session.getRuntimeInfo().model).toBe("claude-opus-4");
  });

  it("resumeSession honors per-session systemPrompt from overrides (task-005)", async () => {
    const { client, spawns } = clientWithFake();
    await client.resumeSession(
      { provider: "pi", sessionId: "s1", nativeHandle: "/tmp/prior-conversation.jsonl" },
      { cwd: "/work", systemPrompt: "be concise" },
      { cwd: "/work" },
    );
    const args = spawns[0]?.spawnArgs.args ?? [];
    expect(args).toContain("--append-system-prompt");
    expect(args).toContain("be concise");
  });

  it("resumeSession passes no --append-system-prompt when overrides has no systemPrompt (task-005)", async () => {
    const { client, spawns } = clientWithFake();
    await client.resumeSession(
      { provider: "pi", sessionId: "s1", nativeHandle: "/tmp/prior-conversation.jsonl" },
      { cwd: "/work" },
      { cwd: "/work" },
    );
    const args = spawns[0]?.spawnArgs.args ?? [];
    // When it is falsy, buildPiArgs should not include --append-system-prompt at all
    const appendIdx = args.indexOf("--append-system-prompt");
    expect(appendIdx).toBe(-1);
  });

  it("createSession (a brand-new, non-resumed session) never sends switch_session", async () => {
    const { client, spawns } = clientWithFake();
    await client.createSession({ provider: "pi", cwd: "/work" });
    expect(spawns[0]?.requests).not.toContain("switch_session");
  });
});

describe("slash-command operations (sprint-037)", () => {
  it("getSessionStats issues get_session_stats and maps the response", async () => {
    const { client, spawns } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const stats = await session.getSessionStats?.();
    expect(stats).toEqual({ sessionId: "s1", totalMessages: 4, tokens: { total: 100 } });
    expect(spawns[0]?.requests).toContain("get_session_stats");
  });

  it("compact forwards customInstructions and maps the response", async () => {
    const { client } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const result = await session.compact?.("focus on code");
    expect(result?.summary).toBe("compacted");
    expect(result?.tokensBefore).toBe(1000);
  });

  it("newSession/clone/switchSession return {cancelled}", async () => {
    const { client } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    expect(await session.newSession?.()).toEqual({ cancelled: false });
    expect(await session.clone?.()).toEqual({ cancelled: false });
    expect(await session.switchSession?.("/tmp/other.jsonl")).toEqual({ cancelled: false });
  });

  /**
   * Pi's `new_session`/`switch_session`/`fork`/`clone` rebind the process to a DIFFERENT JSONL
   * session file (`agent-session-runtime.js` builds a fresh `SessionManager` for each). The handle
   * has to follow, or a restarted daemon rehydrates the timeline from — and resumes into — the
   * pre-operation conversation while the live agent is on the new one.
   */
  it.each([
    ["newSession", "/tmp/rebound-new_session.jsonl"],
    ["clone", "/tmp/rebound-clone.jsonl"],
  ] as const)(
    "%s re-reads the rebound session file into the persistence handle",
    async (op, file) => {
      const { client } = clientWithFake();
      const session = await client.createSession({ provider: "pi", cwd: "/work" });
      expect(session.describePersistence()?.nativeHandle).toBe("/tmp/fake-pi-session.jsonl");
      await session[op]?.();
      expect(session.describePersistence()?.nativeHandle).toBe(file);
    },
  );

  it("switchSession points the persistence handle at the loaded session file", async () => {
    const { client } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    await session.switchSession?.("/tmp/other.jsonl");
    expect(session.describePersistence()?.nativeHandle).toBe("/tmp/other.jsonl");
  });

  it("keeps the previous handle when a rebinding op is cancelled", async () => {
    const spawns: FakeTransport[] = [];
    class CancellingTransport extends FakeTransport {
      override request(command: string, params?: Record<string, unknown>): Promise<unknown> {
        // Cancelled ops never rebind, so `get_state` would still report the old file anyway; the
        // point is that no re-read happens at all.
        if (command === "new_session") return Promise.resolve({ cancelled: true });
        return super.request(command, params);
      }
    }
    const client = new PiAgentClient({
      command: ["pi", "--mode", "rpc"],
      transportFactory: (args) => {
        const t = new CancellingTransport(args);
        spawns.push(t);
        return t;
      },
      binaryResolver: () => true,
    });
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    expect(await session.newSession?.()).toEqual({ cancelled: true });
    expect(session.describePersistence()?.nativeHandle).toBe("/tmp/fake-pi-session.jsonl");
    // Only `createSession`'s own spawn-time probe — none for an op that changed nothing.
    expect(spawns[0]?.requests.filter((r) => r === "get_state")).toHaveLength(1);
  });

  it("setSessionName issues set_session_name; exportHtml maps path", async () => {
    const { client, spawns } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    await session.setSessionName?.("my-feature-work");
    expect(spawns[0]?.requests).toContain("set_session_name");
    const exported = await session.exportHtml?.();
    expect(exported).toEqual({ path: "/tmp/session.html" });
  });

  it("setProviderModel issues set_model with provider+modelId; cycleModel maps the response; both update getRuntimeInfo().model (sprint-042)", async () => {
    const { client, spawns } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    expect(session.getRuntimeInfo().model).toBe("claude-opus-4"); // from get_state on create
    await session.setProviderModel?.("anthropic", "claude-sonnet-4-20250514");
    expect(spawns[0]?.requests).toContain("set_model");
    expect(session.getRuntimeInfo().model).toBe("claude-sonnet-4-20250514");
    const cycled = await session.cycleModel?.();
    expect(cycled).toEqual({ model: { id: "next-model" }, thinkingLevel: "medium" });
    expect(session.getRuntimeInfo().model).toBe("next-model");
  });

  it("setThinkingOption issues set_thinking_level and reports the CLAMPED level from the get_state re-read (sprint-070)", async () => {
    const { client, spawns } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    // discoverState captured the fake's initial level on create.
    expect(session.getRuntimeInfo().thinkingLevel).toBe("medium");
    await session.setThinkingOption?.("high");
    expect(spawns[0]?.requests).toContain("set_thinking_level");
    // The fake clamps every request to `off`; the adapter must surface the clamped value, not
    // the requested `high`.
    expect(session.getRuntimeInfo().thinkingLevel).toBe("off");
  });

  it("setProviderModel re-reads get_state so the post-switch level wins over the stale pre-switch one (sprint-070)", async () => {
    const { client } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    expect(session.getRuntimeInfo().thinkingLevel).toBe("medium");
    await session.setProviderModel?.("anthropic", "claude-sonnet-4-20250514");
    expect(session.getRuntimeInfo().thinkingLevel).toBe("off");
  });

  it("cycleModel captures thinkingLevel from its own response (sprint-070)", async () => {
    const { client } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    await session.cycleModel?.();
    expect(session.getRuntimeInfo().thinkingLevel).toBe("medium");
  });

  it("listThinkingLevels returns get_available_thinking_levels' levels (sprint-070)", async () => {
    const { client } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    expect(await session.listThinkingLevels?.()).toEqual(["off"]);
  });

  it("listModels carries reasoning + derived thinkingLevels per model (sprint-070)", async () => {
    const { client } = clientWithFake();
    const models = await client.listModels();
    expect(models).toEqual([
      {
        id: "pi-sonnet",
        label: "Sonnet",
        reasoning: true,
        thinkingLevels: ["off", "minimal", "low", "medium", "high"],
      },
      {
        id: "pi-limited",
        label: "Limited",
        reasoning: true,
        thinkingLevels: ["off", "minimal", "low", "medium", "xhigh"],
      },
      { id: "pi-plain", label: "Plain", reasoning: false, thinkingLevels: ["off"] },
    ]);
  });

  it("getLastAssistantText returns the mapped text", async () => {
    const { client } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    expect(await session.getLastAssistantText?.()).toBe("last reply");
  });

  it("listCommands issues get_commands and maps name/id/description/source/scope/path", async () => {
    const { client } = clientWithFake();
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    expect(await session.listCommands?.()).toEqual([
      {
        id: "session-name",
        name: "session-name",
        description: "Set or clear session name",
        source: "extension",
        scope: undefined,
        path: "/home/user/.pi/agent/extensions/session.ts",
      },
      {
        id: "fix-tests",
        name: "fix-tests",
        description: "Fix failing tests",
        source: "prompt",
        scope: "project",
        path: "/home/user/myproject/.pi/agent/prompts/fix-tests.md",
      },
      {
        id: "skill:brave-search",
        name: "skill:brave-search",
        description: "Web search via Brave API",
        source: "skill",
        scope: "user",
        path: "/home/user/.pi/agent/skills/brave-search/SKILL.md",
      },
    ]);
  });

  it("listCommands returns [] when the response has no commands array", async () => {
    class NoCommandsTransport extends FakeTransport {
      override request(command: string, params?: Record<string, unknown>): Promise<unknown> {
        if (command === "get_commands") return Promise.resolve({});
        return super.request(command, params);
      }
    }
    const client = new PiAgentClient({
      command: ["pi", "--mode", "rpc"],
      transportFactory: (args) => new NoCommandsTransport(args),
      binaryResolver: () => true,
    });
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    expect(await session.listCommands?.()).toEqual([]);
  });

  describe("reloadModels", () => {
    /** Lists the refresh command (or not) and answers a `prompt` with Pi's handled ack. */
    class RefreshTransport extends FakeTransport {
      readonly prompts: unknown[] = [];
      constructor(
        args: PiTransportSpawnArgs,
        private readonly listed: boolean,
      ) {
        super(args);
      }
      override request(command: string, params?: Record<string, unknown>): Promise<unknown> {
        if (command === "get_commands") {
          this.requests.push(command);
          const names = this.listed ? [REFRESH_MODELS_COMMAND, "session-name"] : ["session-name"];
          return Promise.resolve({
            commands: names.map((name) => ({ name, source: "extension" })),
          });
        }
        if (command === "prompt") {
          this.requests.push(command);
          this.prompts.push(params?.message);
          return Promise.resolve({ disposition: "handled" });
        }
        return super.request(command, params);
      }
    }

    async function sessionWith(listed: boolean) {
      const spawns: RefreshTransport[] = [];
      const client = new PiAgentClient({
        command: ["pi", "--mode", "rpc"],
        transportFactory: (args) => {
          const t = new RefreshTransport(args, listed);
          spawns.push(t);
          return t;
        },
        binaryResolver: () => true,
      });
      const session = await client.createSession({ provider: "pi", cwd: "/work" });
      return { session, transport: spawns[0]! };
    }

    it("runs the built-in command, asking once whether the process has it, and hides it from the command list", async () => {
      const { session, transport } = await sessionWith(true);
      expect(await session.reloadModels?.()).toBe(true);
      expect(await session.reloadModels?.()).toBe(true);
      expect(transport.prompts).toEqual([
        `/${REFRESH_MODELS_COMMAND}`,
        `/${REFRESH_MODELS_COMMAND}`,
      ]);
      expect(transport.requests.filter((c) => c === "get_commands")).toHaveLength(1);
      expect((await session.listCommands?.())?.map((c) => c.name)).toEqual(["session-name"]);
    });

    it("never sends the command to a process without it (it would reach the model as a prompt)", async () => {
      const { session, transport } = await sessionWith(false);
      expect(await session.reloadModels?.()).toBe(false);
      expect(transport.prompts).toEqual([]);
    });
  });

  describe("reloadResources", () => {
    /** Lists the reload command (or not) and answers a `prompt` with Pi's handled ack. */
    class ReloadTransport extends FakeTransport {
      readonly prompts: unknown[] = [];
      constructor(
        args: PiTransportSpawnArgs,
        private readonly listed: boolean,
      ) {
        super(args);
      }
      override request(command: string, params?: Record<string, unknown>): Promise<unknown> {
        if (command === "get_commands") {
          this.requests.push(command);
          const names = this.listed
            ? [RELOAD_COMMAND, REFRESH_MODELS_COMMAND, "session-name"]
            : ["session-name"];
          return Promise.resolve({
            commands: names.map((name) => ({ name, source: "extension" })),
          });
        }
        if (command === "prompt") {
          this.requests.push(command);
          this.prompts.push(params?.message);
          return Promise.resolve({ disposition: "handled" });
        }
        return super.request(command, params);
      }
    }

    async function sessionWith(listed: boolean) {
      const spawns: ReloadTransport[] = [];
      const client = new PiAgentClient({
        command: ["pi", "--mode", "rpc"],
        transportFactory: (args) => {
          const t = new ReloadTransport(args, listed);
          spawns.push(t);
          return t;
        },
        binaryResolver: () => true,
      });
      const session = await client.createSession({ provider: "pi", cwd: "/work" });
      return { session, transport: spawns[0]! };
    }

    it("sends the hidden command once the process lists it and reads the handled ack as done", async () => {
      const { session, transport } = await sessionWith(true);
      expect(await session.reloadResources?.()).toBe(true);
      expect(await session.reloadResources?.()).toBe(true);
      expect(transport.prompts).toEqual([`/${RELOAD_COMMAND}`, `/${RELOAD_COMMAND}`]);
      // The command list is asked once, like `reloadModels`.
      expect(transport.requests.filter((c) => c === "get_commands")).toHaveLength(1);
      // Both hidden daemon commands stay out of the user's command list.
      expect((await session.listCommands?.())?.map((c) => c.name)).toEqual(["session-name"]);
    });

    it("never sends the command to a process without it (it would reach the model as a prompt)", async () => {
      const { session, transport } = await sessionWith(false);
      expect(await session.reloadResources?.()).toBe(false);
      expect(transport.prompts).toEqual([]);
      expect(transport.requests).not.toContain("prompt");
    });
  });
});

describe("slash-prompt turn completion (workbench slash commands, step 1)", () => {
  /**
   * Extends {@link FakeTransport} for the slash-prompt correlation path (`PiAgentSession.run`
   * routes a `/`-prefixed prompt through `transport.request("prompt", …)` instead of `notify`, and
   * reads the ack's `disposition` to know whether Pi ran an inline extension command or started a
   * real turn — see `agent.ts`'s `runSlashPrompt`). Overrides only `prompt` (moving it from
   * `notify` to `request` and answering with Pi's real ack shape); every other command still goes
   * through the base fake unchanged.
   */
  class SlashTransport extends FakeTransport {
    constructor(
      args: PiTransportSpawnArgs,
      private readonly disposition: "started" | "queued" | "handled",
      private readonly rejectPrompt = false,
    ) {
      super(args);
    }

    override request(command: string, params?: Record<string, unknown>): Promise<unknown> {
      if (command === "prompt") {
        this.requests.push(command);
        return this.rejectPrompt
          ? Promise.reject(new Error("ack rejected"))
          : Promise.resolve({ disposition: this.disposition });
      }
      return super.request(command, params);
    }

    /** Lets a test simulate the turn-terminal event `runSlashPrompt` awaits after a started ack. */
    fireEvent(event: unknown): void {
      this.fire(event);
    }
  }

  function clientWithSlashFake(
    disposition: "started" | "queued" | "handled",
    opts?: { rejectPrompt?: boolean },
  ): { client: PiAgentClient; spawns: SlashTransport[] } {
    const spawns: SlashTransport[] = [];
    const client = new PiAgentClient({
      command: ["pi", "--mode", "rpc"],
      transportFactory: (args) => {
        const t = new SlashTransport(args, disposition, opts?.rejectPrompt ?? false);
        spawns.push(t);
        return t;
      },
      binaryResolver: () => true,
    });
    return { client, spawns };
  }

  it("an inline extension command (disposition: handled) resolves run() with no turn-terminal event, via request not notify", async () => {
    const { client, spawns } = clientWithSlashFake("handled");
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const events: AgentStreamEvent[] = [];
    session.subscribe((e) => events.push(e));

    await session.run("/session-name x");

    expect(spawns[0]?.requests).toContain("prompt");
    expect(spawns[0]?.notifies).not.toContain("prompt");
    expect(events).toHaveLength(0);
  });

  it("a real turn (disposition: started) is awaited until turn_completed fires", async () => {
    const { client, spawns } = clientWithSlashFake("started");
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const events: AgentStreamEvent[] = [];
    session.subscribe((e) => events.push(e));

    let resolved = false;
    const running = session.run("/fix-tests").then(() => {
      resolved = true;
    });
    // Flush the ack's `await` deterministically (no wall-clock wait): it is an already-resolved
    // promise, so draining a few microtask ticks is enough to reach the pending `await terminal`
    // without racing a real timer.
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(resolved).toBe(false);

    spawns[0]?.fireEvent({ type: "agent_end" });
    spawns[0]?.fireEvent({ type: "agent_settled" });
    await running;
    expect(resolved).toBe(true);
    expect(events.map((e) => e.kind)).toContain("turn_completed");
  });

  it("a rejected prompt ack propagates as a rejected run() (previously silently swallowed by notify)", async () => {
    const { client } = clientWithSlashFake("handled", { rejectPrompt: true });
    const session = await client.createSession({ provider: "pi", cwd: "/work" });

    await expect(session.run("/bad")).rejects.toThrow("ack rejected");
  });

  it("a non-slash prompt still goes out via notify (untouched fast path)", async () => {
    const { client, spawns } = clientWithSlashFake("handled");
    const session = await client.createSession({ provider: "pi", cwd: "/work" });
    const events: AgentStreamEvent[] = [];
    session.subscribe((e) => events.push(e));

    await session.run("do it");

    expect(spawns[0]?.notifies).toContain("prompt");
    expect(events.map((e) => e.kind)).toContain("turn_completed");
  });
});

describe("extension UI (sprint-066, task-002)", () => {
  it("advertises supportsExtensionUi: true", () => {
    expect(PI_CAPABILITIES.supportsExtensionUi).toBe(true);
  });

  it("the auto-cancel POC is gone: a dialog request gets no automatic response", async () => {
    const { client, spawns } = clientWithUiFake();
    const session = await client.createSession({ provider: "pi", cwd: "/tmp" });
    session.onUiRequest!(() => {});
    spawns[0]!.fireRaw({ type: "extension_ui_request", id: "u1", method: "confirm", title: "t" });
    expect(spawns[0]!.notifyCalls.map((c) => c.command)).not.toContain("extension_ui_response");
  });

  it("translates all nine documented methods with the correct expectsResponse", async () => {
    const { client, spawns } = clientWithUiFake();
    const session = await client.createSession({ provider: "pi", cwd: "/tmp" });
    const received: ProviderUiRequest[] = [];
    session.onUiRequest!((req) => received.push(req));

    const fixtures: Record<string, boolean> = {
      select: true,
      confirm: true,
      input: true,
      editor: true,
      notify: false,
      setStatus: false,
      setWidget: false,
      setTitle: false,
      set_editor_text: false,
    };
    let i = 0;
    for (const method of Object.keys(fixtures)) {
      spawns[0]!.fireRaw({ type: "extension_ui_request", id: `id-${i++}`, method });
    }
    expect(received.map((r) => r.method)).toEqual(Object.keys(fixtures));
    for (const req of received) {
      expect(req.expectsResponse, req.method).toBe(fixtures[req.method]);
    }
  });

  it("namespaces setStatus/setWidget surface keys so the same extension key never collides", async () => {
    const { client, spawns } = clientWithUiFake();
    const session = await client.createSession({ provider: "pi", cwd: "/tmp" });
    const received: ProviderUiRequest[] = [];
    session.onUiRequest!((req) => received.push(req));

    spawns[0]!.fireRaw({
      type: "extension_ui_request",
      id: "s1",
      method: "setStatus",
      statusKey: "my-ext",
      statusText: "running",
    });
    spawns[0]!.fireRaw({
      type: "extension_ui_request",
      id: "w1",
      method: "setWidget",
      widgetKey: "my-ext",
      widgetLines: ["a"],
    });
    spawns[0]!.fireRaw({ type: "extension_ui_request", id: "t1", method: "setTitle", title: "pi" });

    expect(received[0]!.surfaceKey).toBe("status:my-ext");
    expect(received[1]!.surfaceKey).toBe("widget:my-ext");
    expect(received[0]!.surfaceKey).not.toBe(received[1]!.surfaceKey);
    expect(received[2]!.surfaceKey).toBe("title");
  });

  it("notify and set_editor_text produce no surfaceKey", async () => {
    const { client, spawns } = clientWithUiFake();
    const session = await client.createSession({ provider: "pi", cwd: "/tmp" });
    const received: ProviderUiRequest[] = [];
    session.onUiRequest!((req) => received.push(req));

    spawns[0]!.fireRaw({ type: "extension_ui_request", id: "n1", method: "notify", message: "hi" });
    spawns[0]!.fireRaw({
      type: "extension_ui_request",
      id: "e1",
      method: "set_editor_text",
      text: "prefill",
    });

    expect(received[0]!.surfaceKey).toBeUndefined();
    expect(received[1]!.surfaceKey).toBeUndefined();
  });

  it("setStatus without statusText and setWidget without widgetLines set removed: true; present ⇒ falsy", async () => {
    const { client, spawns } = clientWithUiFake();
    const session = await client.createSession({ provider: "pi", cwd: "/tmp" });
    const received: ProviderUiRequest[] = [];
    session.onUiRequest!((req) => received.push(req));

    spawns[0]!.fireRaw({
      type: "extension_ui_request",
      id: "s1",
      method: "setStatus",
      statusKey: "k",
    });
    spawns[0]!.fireRaw({
      type: "extension_ui_request",
      id: "s2",
      method: "setStatus",
      statusKey: "k",
      statusText: "running",
    });
    spawns[0]!.fireRaw({
      type: "extension_ui_request",
      id: "w1",
      method: "setWidget",
      widgetKey: "k",
    });
    spawns[0]!.fireRaw({
      type: "extension_ui_request",
      id: "w2",
      method: "setWidget",
      widgetKey: "k",
      widgetLines: ["a"],
    });

    expect(received[0]!.removed).toBe(true);
    expect(received[1]!.removed).toBeFalsy();
    expect(received[2]!.removed).toBe(true);
    expect(received[3]!.removed).toBeFalsy();
  });

  it("payload excludes type/id/method and retains every other field verbatim", async () => {
    const { client, spawns } = clientWithUiFake();
    const session = await client.createSession({ provider: "pi", cwd: "/tmp" });
    const received: ProviderUiRequest[] = [];
    session.onUiRequest!((req) => received.push(req));

    spawns[0]!.fireRaw({
      type: "extension_ui_request",
      id: "sel1",
      method: "select",
      options: ["Allow", "Block"],
      title: "Allow?",
    });
    spawns[0]!.fireRaw({
      type: "extension_ui_request",
      id: "n1",
      method: "notify",
      message: "blocked",
      notifyType: "warning",
    });
    spawns[0]!.fireRaw({
      type: "extension_ui_request",
      id: "w1",
      method: "setWidget",
      widgetKey: "k",
      widgetLines: ["a"],
      widgetPlacement: "belowEditor",
    });

    expect(received[0]!.payload).toEqual({ options: ["Allow", "Block"], title: "Allow?" });
    expect(received[0]!.payload).not.toHaveProperty("id");
    expect(received[0]!.payload).not.toHaveProperty("method");
    expect(received[0]!.payload).not.toHaveProperty("type");
    expect(received[1]!.payload).toEqual({ message: "blocked", notifyType: "warning" });
    expect(received[2]!.payload).toEqual({
      widgetKey: "k",
      widgetLines: ["a"],
      widgetPlacement: "belowEditor",
    });
  });

  it("timeoutMs is populated from Pi's timeout when present, absent otherwise", async () => {
    const { client, spawns } = clientWithUiFake();
    const session = await client.createSession({ provider: "pi", cwd: "/tmp" });
    const received: ProviderUiRequest[] = [];
    session.onUiRequest!((req) => received.push(req));

    spawns[0]!.fireRaw({
      type: "extension_ui_request",
      id: "c1",
      method: "confirm",
      timeout: 5000,
    });
    spawns[0]!.fireRaw({ type: "extension_ui_request", id: "c2", method: "confirm" });

    expect(received[0]!.timeoutMs).toBe(5000);
    expect(received[1]!.timeoutMs).toBeUndefined();
  });

  it("respondToUi writes extension_ui_response with the entry's own id; a response body carrying id/type cannot override it", async () => {
    const { client, spawns } = clientWithUiFake();
    const session = await client.createSession({ provider: "pi", cwd: "/tmp" });

    const malicious = {
      confirmed: true,
      id: "some-other-dialog",
      type: "not_extension_ui_response",
    } as unknown as ProviderUiResponse;
    session.respondToUi!("real-dialog-id", malicious);

    const call = spawns[0]!.notifyCalls.find((c) => c.command === "extension_ui_response");
    expect(call).toBeDefined();
    expect(call!.command).toBe("extension_ui_response");
    expect(call!.params?.id).toBe("real-dialog-id");
    expect(call!.params?.confirmed).toBe(true);
  });

  it("an unknown method still emits with expectsResponse: false and no surfaceKey, and does not throw", async () => {
    const { client, spawns } = clientWithUiFake();
    const session = await client.createSession({ provider: "pi", cwd: "/tmp" });
    const received: ProviderUiRequest[] = [];
    session.onUiRequest!((req) => received.push(req));

    expect(() =>
      spawns[0]!.fireRaw({
        type: "extension_ui_request",
        id: "u1",
        method: "someFutureThing",
        anything: "kept",
      }),
    ).not.toThrow();

    expect(received[0]).toMatchObject({
      requestId: "u1",
      method: "someFutureThing",
      expectsResponse: false,
    });
    expect(received[0]!.surfaceKey).toBeUndefined();
    expect(received[0]!.payload).toEqual({ anything: "kept" });
  });

  it("onUiRequest's returned Unsubscribe actually detaches the callback", async () => {
    const { client, spawns } = clientWithUiFake();
    const session = await client.createSession({ provider: "pi", cwd: "/tmp" });
    const received: ProviderUiRequest[] = [];
    const unsub = session.onUiRequest!((req) => received.push(req));

    spawns[0]!.fireRaw({ type: "extension_ui_request", id: "u1", method: "notify" });
    unsub();
    spawns[0]!.fireRaw({ type: "extension_ui_request", id: "u2", method: "notify" });

    expect(received.map((r) => r.requestId)).toEqual(["u1"]);
  });

  it("non-UI events still flow through the ordinary event mapper unaffected", async () => {
    const { client, spawns } = clientWithUiFake();
    const session = await client.createSession({ provider: "pi", cwd: "/tmp" });
    const events: AgentStreamEvent[] = [];
    session.subscribe((e) => events.push(e));
    session.onUiRequest!(() => {});

    spawns[0]!.fireRaw({ type: "extension_ui_request", id: "u1", method: "notify" });
    await session.run("hello");

    expect(events.map((e) => e.kind)).toContain("turn_completed");
  });
});
