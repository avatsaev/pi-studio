import { describe, expect, it } from "vitest";

import { mapPiEvent } from "./event-mapper.js";

/**
 * Nested tool calls (features/mcp-servers.md § Timeline, D17): the `tool_execution_*` events a
 * call another tool made through `ctx.executeTool()` (e.g. a codemode script) carry Pi's
 * `parentToolCallId`; the calling tool's own, model-issued events do not. Mapped 1:1 onto
 * `tool_call.parentCallId` — live and on the ephemeral `partial` updates alike. Event shapes are
 * Pi 1.11.0's, verified against a live `pi --mode rpc` (T6,
 * `packages/server/docs/mcp-servers-live-results.md`): nested ids are `<calling id>/<n>`.
 */
describe("event mapper — nested tool calls (parentCallId)", () => {
  it("carries parentToolCallId on a nested call's start, updates and end", () => {
    const start = mapPiEvent({
      type: "tool_execution_start",
      toolCallId: "c1/1",
      toolName: "mcp__demo__echo",
      args: { text: "hello nested" },
      parentToolCallId: "c1",
    });
    expect(start).toMatchObject({
      kind: "tool_call",
      callId: "c1/1",
      parentCallId: "c1",
      status: "running",
    });

    const update = mapPiEvent({
      type: "tool_execution_update",
      toolCallId: "c1/1",
      toolName: "mcp__demo__echo",
      args: { text: "hello nested" },
      partialResult: { content: [{ type: "text", text: "so far" }] },
      parentToolCallId: "c1",
    });
    expect(update).toMatchObject({
      kind: "tool_call",
      callId: "c1/1",
      parentCallId: "c1",
      status: "running",
      partial: true,
    });

    const end = mapPiEvent({
      type: "tool_execution_end",
      toolCallId: "c1/1",
      toolName: "mcp__demo__echo",
      result: { content: [{ type: "text", text: "echo: hello nested" }] },
      isError: false,
      parentToolCallId: "c1",
    });
    expect(end).toMatchObject({
      kind: "tool_call",
      callId: "c1/1",
      parentCallId: "c1",
      status: "completed",
    });
  });

  it("carries no parentCallId on a model-issued call's events", () => {
    const start = mapPiEvent({
      type: "tool_execution_start",
      toolCallId: "c1",
      toolName: "codemode",
      args: { code: "text('hi')" },
    });
    expect(start).toEqual({
      kind: "tool_call",
      callId: "c1",
      tool: { kind: "tool", name: "codemode", arguments: { code: "text('hi')" } },
      status: "running",
    });
    const end = mapPiEvent({
      type: "tool_execution_end",
      toolCallId: "c1",
      toolName: "codemode",
      result: { content: [{ type: "text", text: "Script completed" }] },
      isError: false,
    });
    expect("parentCallId" in (end as object)).toBe(false);
  });
});
