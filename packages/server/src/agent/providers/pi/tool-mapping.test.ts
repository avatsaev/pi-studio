import { describe, expect, it } from "vitest";

import { mapPiEvent, mapToolCall } from "./event-mapper.js";
import { STRING_CAP } from "./tool-arguments.js";

/** Name mapping (features/extension-tool-calls.md § Name mapping): Pi's own tool names keep their built-in kinds, every other name is a `tool`. */

describe("Pi built-in tool names", () => {
  it("map to their built-in kinds, with the fields Pi's arguments carry", () => {
    expect(mapToolCall({ toolName: "bash", args: { command: "ls" } })).toMatchObject({
      kind: "shell",
      command: "ls",
    });
    expect(mapToolCall({ toolName: "powershell", args: { command: "dir" } })).toMatchObject({
      kind: "shell",
      command: "dir",
    });
    expect(mapToolCall({ toolName: "read", args: { path: "/a" } })).toMatchObject({
      kind: "read",
      path: "/a",
    });
    expect(mapToolCall({ toolName: "write", args: { path: "/b" } })).toMatchObject({
      kind: "write",
      path: "/b",
    });
    expect(mapToolCall({ toolName: "edit", args: { path: "/c" } })).toMatchObject({
      kind: "edit",
      path: "/c",
    });
    expect(mapToolCall({ toolName: "grep", args: { pattern: "needle" } })).toMatchObject({
      kind: "search",
      query: "needle",
    });
    expect(mapToolCall({ toolName: "find", args: { pattern: "*.ts" } })).toMatchObject({
      kind: "search",
      query: "*.ts",
    });
  });

  it("take the edit diff from the result's details", () => {
    expect(
      mapToolCall({ toolName: "edit", result: { content: [], details: { diff: "-a\n+b" } } }),
    ).toMatchObject({ kind: "edit", diff: "-a\n+b" });
  });
});

describe("every other tool name", () => {
  it.each([
    "ls",
    "Bash",
    "subagent",
    "fetch",
    "task",
    "search",
    "agent",
    "run",
    "cat",
    "glob",
    "shell",
  ])("%s maps to the generic tool kind with its arguments", (name) => {
    expect(mapToolCall({ toolName: name, args: { q: 1 } })).toEqual({
      kind: "tool",
      name,
      arguments: { q: 1 },
    });
  });

  it("carries the name verbatim, whichever key the payload uses", () => {
    expect(mapToolCall({ name: "My_Tool" })).toEqual({ kind: "tool", name: "My_Tool" });
    expect(mapToolCall({ tool: "x" })).toEqual({ kind: "tool", name: "x" });
  });

  it("carries a result's details on the end event only, trimmed with a cut report", () => {
    const answers = { a: "ok" };
    expect(
      mapToolCall({ toolName: "probe", result: { details: { answers, cancelled: false } } }),
    ).toEqual({ kind: "tool", name: "probe", details: { answers, cancelled: false } });
    expect(mapToolCall({ toolName: "probe", args: { q: 1 } })).not.toHaveProperty("details");
    const cut = mapToolCall({
      toolName: "probe",
      result: { details: { note: "n".repeat(100 * 1024) } },
    });
    expect(cut).toMatchObject({
      details: { note: "n".repeat(STRING_CAP) },
      detailsCut: [{ path: "/note", omittedBytes: 100 * 1024 - STRING_CAP }],
    });
  });

  it("trims a long argument string and reports the cut", () => {
    const detail = mapToolCall({ toolName: "probe", args: { note: "n".repeat(100 * 1024) } });
    expect(detail).toMatchObject({
      kind: "tool",
      argumentsCut: [{ path: "/note", omittedBytes: 100 * 1024 - STRING_CAP }],
    });
    expect(detail.kind === "tool" && JSON.stringify(detail.arguments).length).toBeLessThan(10_000);
  });

  it("takes the arguments from args, arguments or input", () => {
    for (const key of ["args", "arguments", "input"]) {
      expect(mapToolCall({ toolName: "probe", [key]: { city: "Paris" } })).toMatchObject({
        arguments: { city: "Paris" },
      });
    }
  });

  it("removes ANSI escape sequences from the output", () => {
    const detail = mapToolCall({
      toolName: "probe",
      result: { content: [{ type: "text", text: "\u001b[32mgreen\u001b[0m text" }] },
    });
    expect(detail).toMatchObject({ kind: "tool", output: "green text" });
  });
});

describe("images of a generic tool's result", () => {
  const png = { type: "image", data: "UE5H", mimeType: "image/png" };

  it("ride the end event only: not the start, not an update's partial result", () => {
    const start = mapPiEvent({
      type: "tool_execution_start",
      toolCallId: "c",
      toolName: "probe_lookup",
      args: { city: "Paris", days: 3 },
    });
    expect(start).toMatchObject({
      status: "running",
      tool: { kind: "tool", name: "probe_lookup", arguments: { city: "Paris", days: 3 } },
    });
    expect(start?.kind === "tool_call" && start.tool).not.toHaveProperty("images");

    const update = mapPiEvent({
      type: "tool_execution_update",
      toolCallId: "c",
      toolName: "probe_lookup",
      args: { city: "Paris", days: 3 },
      partialResult: { content: [{ type: "text", text: "so far" }, png] },
    });
    expect(update).toMatchObject({ partial: true, tool: { output: "so far" } });
    expect(update?.kind === "tool_call" && update.tool).not.toHaveProperty("images");

    const end = mapPiEvent({
      type: "tool_execution_end",
      toolCallId: "c",
      toolName: "probe_lookup",
      result: {
        content: [{ type: "text", text: "forecast for Paris" }, png],
        details: { rows: 3 },
      },
      isError: false,
    });
    expect(end).toMatchObject({
      status: "completed",
      tool: {
        kind: "tool",
        name: "probe_lookup",
        output: "forecast for Paris",
        images: [{ mimeType: "image/png", data: "UE5H" }],
      },
    });
    expect(end?.kind === "tool_call" && end.tool).not.toHaveProperty("arguments");
    expect(end?.kind === "tool_call" && end.tool).toMatchObject({ details: { rows: 3 } });
  });

  it("are counted when left out", () => {
    const content = Array.from({ length: 6 }, () => png);
    const detail = mapToolCall({ toolName: "shots", result: { content } });
    expect(detail).toMatchObject({ kind: "tool", imagesOmitted: 2 });
    expect(detail.kind === "tool" && detail.images).toHaveLength(4);
  });

  it("are not carried for a built-in tool", () => {
    const detail = mapToolCall({ toolName: "read", result: { content: [png] } });
    expect(detail).not.toHaveProperty("images");
  });
});

describe("show_figure keeps its look off the wire (timeline-figures P10)", () => {
  const png = { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" };
  const result = {
    content: [{ type: "text", text: "Showed a figure." }, png],
    details: { figure: { version: 1 } },
  };

  it("carries no images for the live end event, but still the text and details", () => {
    const detail = mapToolCall({ toolName: "show_figure", result });
    expect(detail).toMatchObject({
      kind: "tool",
      name: "show_figure",
      output: "Showed a figure.",
      details: { figure: { version: 1 } },
    });
    expect(detail).not.toHaveProperty("images");
    expect(detail).not.toHaveProperty("imagesOmitted");
  });

  it("carries none for a result too large to carry either", () => {
    const big = { ...png, data: "A".repeat(10 * 1024 * 1024) };
    const detail = mapToolCall({ toolName: "show_figure", result: { content: [big] } });
    expect(detail).not.toHaveProperty("images");
    expect(detail).not.toHaveProperty("imagesOmitted");
  });

  it("still carries the images of any other tool", () => {
    expect(mapToolCall({ toolName: "shots", result })).toHaveProperty("images");
  });
});
