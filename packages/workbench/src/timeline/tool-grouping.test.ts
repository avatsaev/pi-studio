import { describe, expect, it } from "vitest";
import type { ToolCallDetail } from "@av-pi-studio/protocol";
import type { TimelineRow, ToolRow } from "./row-model.js";
import { groupToolRows } from "./tool-grouping.js";

function tool(
  id: string,
  name: string,
  over: Partial<ToolRow> & { tool?: ToolCallDetail } = {},
): ToolRow {
  return {
    kind: "tool",
    id,
    callId: id,
    status: "completed",
    tool: { kind: "tool", name },
    ...over,
  };
}

function user(id: string): TimelineRow {
  return { kind: "user", id, text: id };
}

describe("groupToolRows", () => {
  it("moves a child whose parent row is present into the parent's children, order kept", () => {
    const rows: TimelineRow[] = [
      user("u"),
      tool("c1", "codemode"),
      tool("c1/2", "mcp__srv__b", { parentCallId: "c1" }),
      tool("c1/1", "mcp__srv__a", { parentCallId: "c1" }),
      user("u2"),
    ];
    const grouped = groupToolRows(rows);
    expect(grouped.rows.map((r) => r.id)).toEqual(["u", "c1", "u2"]);
    expect(grouped.childrenByParent.get("c1")?.map((r) => r.id)).toEqual(["c1/2", "c1/1"]);
  });

  it("keeps a row whose parent is unknown flat in its original place", () => {
    const rows: TimelineRow[] = [
      user("u"),
      tool("orphan", "mcp__srv__a", { parentCallId: "missing" }),
      user("u2"),
    ];
    const grouped = groupToolRows(rows);
    expect(grouped.rows.map((r) => r.id)).toEqual(["u", "orphan", "u2"]);
    expect(grouped.childrenByParent.size).toBe(0);
  });

  it("groups a child that arrives before its parent", () => {
    const rows: TimelineRow[] = [
      tool("c1/1", "mcp__srv__a", { parentCallId: "c1" }),
      tool("c1", "codemode"),
    ];
    const grouped = groupToolRows(rows);
    expect(grouped.rows.map((r) => r.id)).toEqual(["c1"]);
    expect(grouped.childrenByParent.get("c1")?.map((r) => r.id)).toEqual(["c1/1"]);
  });

  it("keeps hydrated children without output grouped under their completed parent", () => {
    const rows: TimelineRow[] = [
      tool("c1", "codemode", { tool: { kind: "tool", name: "codemode", output: "script ok" } }),
      tool("c1/1", "mcp__srv__a", {
        parentCallId: "c1",
        tool: { kind: "tool", name: "mcp__srv__a", arguments: { text: "one" } },
      }),
      tool("c1/2", "mcp__srv__b", {
        parentCallId: "c1",
        status: "error",
        tool: { kind: "tool", name: "mcp__srv__b", output: "failed" },
      }),
    ];
    const grouped = groupToolRows(rows);
    expect(grouped.rows.map((r) => r.id)).toEqual(["c1"]);
    const children = grouped.childrenByParent.get("c1") ?? [];
    expect(children.map((r) => r.id)).toEqual(["c1/1", "c1/2"]);
    expect(children[0]?.tool).not.toHaveProperty("output");
    expect(children[1]?.status).toBe("error");
  });

  it("groups a chain of nested calls under each parent", () => {
    const rows: TimelineRow[] = [
      tool("c1", "codemode"),
      tool("c1/1", "mcp__srv__a", { parentCallId: "c1" }),
      tool("c1/1/1", "mcp__srv__b", { parentCallId: "c1/1" }),
    ];
    const grouped = groupToolRows(rows);
    expect(grouped.rows.map((r) => r.id)).toEqual(["c1"]);
    expect(grouped.childrenByParent.get("c1")?.map((r) => r.id)).toEqual(["c1/1"]);
    expect(grouped.childrenByParent.get("c1/1")?.map((r) => r.id)).toEqual(["c1/1/1"]);
  });

  it("keeps a parent cycle flat rather than dropping rows", () => {
    const rows: TimelineRow[] = [
      tool("a", "x", { parentCallId: "b" }),
      tool("b", "y", { parentCallId: "a" }),
      tool("self", "z", { parentCallId: "self" }),
    ];
    const grouped = groupToolRows(rows);
    expect(grouped.rows.map((r) => r.id)).toEqual(["a", "b", "self"]);
    expect(grouped.childrenByParent.size).toBe(0);
  });
});
