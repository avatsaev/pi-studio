import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { figureDetailsSchema, type AgentStreamEvent } from "@av-pi-studio/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  figureScriptEvents,
  getFigureScriptHelpText,
  parseFigureScript,
  type FigureScriptRecipe,
} from "./figure-script.js";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "figure-script-test-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(recipe: Exclude<FigureScriptRecipe, "help">): AgentStreamEvent[] {
  let n = 0;
  return figureScriptEvents(recipe, dir, () => `call-${n++}`);
}

/** The `details` of each completed `show_figure` call. */
function completedDetails(events: AgentStreamEvent[]): unknown[] {
  const out: unknown[] = [];
  for (const e of events) {
    if (e.kind === "tool_call" && e.status === "completed" && e.tool.kind === "tool") {
      expect(e.tool.name).toBe("show_figure");
      out.push(e.tool.details);
    }
  }
  return out;
}

function figures(recipe: Exclude<FigureScriptRecipe, "help">): Record<string, unknown>[] {
  return completedDetails(run(recipe)).map((d) => figureDetailsSchema.parse(d).figure);
}

describe("parseFigureScript", () => {
  it("parses recipes, defaults a bare prompt, and falls back to help", () => {
    expect(parseFigureScript("hello")).toBeNull();
    expect(parseFigureScript("#figures")).toBeNull();
    expect(parseFigureScript("#figure")).toBe("default");
    expect(parseFigureScript(" #figure  wide ")).toBe("wide");
    expect(parseFigureScript("#figure banana")).toBe("help");
    expect(parseFigureScript("#figure help")).toBe("help");
    expect(getFigureScriptHelpText()).toContain("#figure missing");
  });
});

describe("figureScriptEvents", () => {
  it("emits a running then a completed call per figure, sharing a call id", () => {
    const events = run("default");
    expect(events).toHaveLength(2);
    expect(events.map((e) => (e.kind === "tool_call" ? e.status : null))).toEqual([
      "running",
      "completed",
    ]);
    expect(events.every((e) => e.kind === "tool_call" && e.callId === "call-0")).toBe(true);
  });

  it.each(["default", "live", "png", "many", "wide", "missing"] as const)(
    "%s: every details.figure parses",
    (recipe) => {
      for (const details of completedDetails(run(recipe))) {
        expect(figureDetailsSchema.safeParse(details).success).toBe(true);
      }
    },
  );

  it("bad: version is 2", () => {
    const [figure] = figures("bad");
    expect(figure?.version).toBe(2);
  });

  it("default: has caption, script with saved copy, and data", () => {
    const [figure] = figures("default");
    expect(figure?.mimeType).toBe("image/svg+xml");
    expect(figure?.caption).toEqual(expect.any(String));
    expect(figure?.script).toEqual(expect.any(String));
    expect(figure?.scriptSnapshot).toEqual(expect.any(String));
    expect(figure?.data).toEqual(expect.any(String));
  });

  it("live: has script and no scriptSnapshot", () => {
    const [figure] = figures("live");
    expect(figure?.script).toEqual(expect.any(String));
    expect(figure).not.toHaveProperty("scriptSnapshot");
  });

  it("png: a valid PNG without caption or script", () => {
    const [figure] = figures("png");
    expect(figure?.mimeType).toBe("image/png");
    expect(figure).not.toHaveProperty("caption");
    expect(figure).not.toHaveProperty("script");
    const bytes = readFileSync(figure?.snapshot as string);
    expect(bytes.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    expect(bytes.readUInt32BE(16)).toBe(figure?.width);
    expect(bytes.readUInt32BE(20)).toBe(figure?.height);
  });

  it("many: three calls", () => {
    const events = run("many");
    expect(events).toHaveLength(6);
    expect(new Set(events.map((e) => (e.kind === "tool_call" ? e.callId : ""))).size).toBe(3);
    expect(figures("many")).toHaveLength(3);
  });

  it("wide: a 4:1 and a 1:3 figure", () => {
    const [a, b] = figures("wide");
    expect((a?.width as number) / (a?.height as number)).toBe(4);
    expect((b?.width as number) / (b?.height as number)).toBeCloseTo(1 / 3);
  });

  it("missing: the snapshot does not exist", () => {
    const [figure] = figures("missing");
    expect(figure?.snapshot).toEqual(expect.any(String));
    expect(existsSync(figure?.snapshot as string)).toBe(false);
  });

  it.each(["default", "live", "png", "many", "wide", "bad"] as const)(
    "%s: claimed files exist with the claimed hash and size",
    (recipe) => {
      for (const figure of figures(recipe)) {
        const snapshot = figure.snapshot as string;
        const bytes = readFileSync(snapshot);
        expect(bytes.length).toBe(figure.bytes);
        const sha = createHash("sha256").update(bytes).digest("hex");
        expect(sha).toBe(figure.sha256);
        expect(snapshot.startsWith(dir)).toBe(true);
        expect(snapshot.endsWith(`${sha}.${figure.mimeType === "image/png" ? "png" : "svg"}`)).toBe(
          true,
        );
        if (typeof figure.scriptSnapshot === "string") {
          expect(existsSync(figure.scriptSnapshot)).toBe(true);
        }
      }
    },
  );
});
