import { describe, expect, it } from "vitest";

import {
  getToolScriptHelpText,
  parseToolScript,
  TOOL_SCRIPT_RECIPES,
  toolScriptEvents,
  toolScriptStepMs,
} from "./tool-script.js";

describe("parseToolScript", () => {
  it("returns null for an ordinary prompt or a later mention", () => {
    expect(parseToolScript("hello")).toBeNull();
    expect(parseToolScript("explain #tool please")).toBeNull();
    expect(parseToolScript("#toolbox")).toBeNull();
  });

  it("treats a bare #tool as shell and an unknown recipe as help", () => {
    expect(parseToolScript("#tool")).toBe("shell");
    expect(parseToolScript("#tool banana")).toBe("help");
  });

  it("parses every documented recipe, with a case-insensitive sentinel", () => {
    for (const recipe of TOOL_SCRIPT_RECIPES) {
      expect(parseToolScript(`#tool ${recipe}`)).toBe(recipe);
    }
    expect(parseToolScript("#TOOL empty")).toBe("empty");
  });

  it("help text names every recipe", () => {
    for (const recipe of TOOL_SCRIPT_RECIPES) {
      expect(getToolScriptHelpText()).toContain(`#tool ${recipe}`);
    }
  });
});

describe("toolScriptEvents", () => {
  it("shell: start, 3 accumulating partials, completed with the full output", () => {
    const events = toolScriptEvents("shell", "c1");
    expect(events).toHaveLength(5);
    expect(events.every((e) => e.kind === "tool_call" && e.callId === "c1")).toBe(true);
    const outputs = events.flatMap((e) =>
      e.kind === "tool_call" && e.partial
        ? [e.tool.kind === "shell" ? e.tool.output : undefined]
        : [],
    );
    expect(outputs).toHaveLength(3);
    expect(outputs[1]!.startsWith(outputs[0]!)).toBe(true);
    expect(outputs[2]!.startsWith(outputs[1]!)).toBe(true);
  });

  it("fail: the same lifecycle, ending in an error row with a failing output", () => {
    const events = toolScriptEvents("fail", "c1");
    expect(events).toHaveLength(5);
    const end = events.at(-1);
    expect(end).toMatchObject({ kind: "tool_call", status: "error", tool: { kind: "shell" } });
    expect(end?.kind === "tool_call" && end.tool.kind === "shell" ? end.tool.output : "").toContain(
      "1 failed",
    );
  });
});

describe("toolScriptEvents: burst", () => {
  it("is eight calls, each a running row then a completed one, with distinct call ids", () => {
    const events = toolScriptEvents("burst", "c1");
    expect(events).toHaveLength(16);
    const ids = events.map((e) => (e.kind === "tool_call" ? e.callId : null));
    expect(new Set(ids).size).toBe(8);
    expect(events.map((e) => (e.kind === "tool_call" ? e.status : null))).toEqual(
      Array.from({ length: 8 }, () => ["running", "completed"]).flat(),
    );
  });
});

describe("toolScriptStepMs", () => {
  it("spaces slow by the given step, burst by a short one, and nothing else", () => {
    expect(toolScriptStepMs("slow", 1500)).toBe(1500);
    const burst = toolScriptStepMs("burst", 1500);
    expect(burst).toBeGreaterThan(0);
    expect(burst).toBeLessThan(250);
    for (const recipe of ["shell", "empty", "fail", "ext", "help"] as const) {
      expect(toolScriptStepMs(recipe, 1500)).toBe(0);
    }
  });
});

describe("toolScriptEvents: ext", () => {
  const events = toolScriptEvents("ext", "c1");

  it("is a start row with nested arguments, then a completed row with text and one image", () => {
    expect(events.map((e) => (e.kind === "tool_call" ? e.status : null))).toEqual([
      "running",
      "completed",
    ]);
    const [start, end] = events.map((e) => (e.kind === "tool_call" ? e.tool : null));
    expect(start).toMatchObject({
      kind: "tool",
      name: "probe_lookup",
      arguments: { city: "Paris", days: 3, options: { hours: [6, 12, 18] } },
    });
    expect(end).toMatchObject({ kind: "tool", name: "probe_lookup", output: "forecast for Paris" });
    expect(end).toMatchObject({ details: { city: "Paris" } });
    expect(start).not.toHaveProperty("details");
    expect(end).not.toHaveProperty("arguments");
  });

  it("carries a decodable PNG as its image", () => {
    const end = events[1];
    const image =
      end?.kind === "tool_call" && end.tool.kind === "tool" ? end.tool.images?.[0] : null;
    expect(image?.mimeType).toBe("image/png");
    const bytes = Buffer.from(image?.data ?? "", "base64");
    expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(bytes.readUInt32BE(16)).toBe(96); // IHDR width
    expect(bytes.readUInt32BE(20)).toBe(64); // IHDR height
  });
});
