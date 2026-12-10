import { describe, expect, it } from "vitest";
import { applyFolds } from "../../timeline/row-folding.js";
import type { ToolRow } from "../../timeline/row-model.js";
import { toolFoldInput } from "./figure-folding.js";

const FIGURE = {
  version: 1,
  snapshot: "/f/" + "a".repeat(64) + ".png",
  sha256: "a".repeat(64),
  mimeType: "image/png",
  bytes: 1,
  title: "T",
  source: "/w/t.png",
};

function tool(
  id: string,
  name: string,
  details?: unknown,
  status: ToolRow["status"] = "completed",
): ToolRow {
  return { kind: "tool", id, callId: id, status, tool: { kind: "tool", name, details } };
}

describe("toolFoldInput", () => {
  it("leaves a figure row out of the fold map", () => {
    expect(toolFoldInput(tool("f", "show_figure", { figure: FIGURE }), false)).toBeNull();
  });

  it("keeps ordinary tool calls, and a show_figure that does not parse", () => {
    expect(toolFoldInput(tool("t", "other"), false)).toEqual({
      id: "t",
      kind: "tool",
      status: "completed",
      isNewest: false,
    });
    expect(
      toolFoldInput(tool("b", "show_figure", { figure: { ...FIGURE, version: 2 } }), false),
    ).not.toBeNull();
    expect(toolFoldInput(tool("r", "show_figure", undefined, "running"), true)).not.toBeNull();
  });

  it("a figure among tool calls leaves its neighbours folding by the ordinary rule", () => {
    const rows = [
      tool("a", "other"),
      tool("f", "show_figure", { figure: FIGURE }),
      tool("c", "other"),
    ];
    const inputs = rows.flatMap((r, i) => toolFoldInput(r, i === rows.length - 1) ?? []);
    const folds = applyFolds(new Map(), inputs, true);
    expect([...folds]).toEqual([
      ["a", false],
      ["c", true],
    ]);
  });
});
