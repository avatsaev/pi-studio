import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  blockRanges,
  collapsedNote,
  compactedFooter,
  compactStructurally,
  isShakePlaceholder,
  shakenPlaceholder,
} from "./text.js";

const estimate = (text: string): number => Math.ceil(text.length / 4);
const body = (n: number): string =>
  Array.from({ length: n }, (_, i) => `line ${i} of body text`).join("\n");

describe("blockRanges", () => {
  it("finds fenced blocks at or above the token floor", () => {
    const text = `intro\n\`\`\`ts\n${body(30)}\n\`\`\`\noutro`;
    const ranges = blockRanges(text, 50, estimate);
    expect(ranges).toHaveLength(1);
    expect(ranges[0].kind).toBe("fence");
    expect(text.slice(ranges[0].start, ranges[0].end).startsWith("```ts")).toBe(true);
    expect(text.slice(ranges[0].start, ranges[0].end).endsWith("```")).toBe(true);
    expect(blockRanges(text, 100_000, estimate)).toEqual([]);
  });

  it("finds tilde fences and column-zero XML blocks", () => {
    const text = `~~~\n${body(20)}\n~~~\n<doc>\n${body(20)}\n</doc>`;
    expect(blockRanges(text, 10, estimate).map((r) => r.kind)).toEqual(["fence", "xml"]);
  });

  it("keeps only the outer span of nested XML and of a fence inside XML", () => {
    const text = `<a>\n<b>\n${body(20)}\n</b>\n\`\`\`\nx\n\`\`\`\n</a>`;
    const ranges = blockRanges(text, 1, estimate);
    expect(ranges).toHaveLength(1);
    expect(ranges[0].kind).toBe("xml");
    expect(text.slice(ranges[0].start, ranges[0].end)).toBe(text);
  });

  it("ignores unterminated fences and unterminated XML", () => {
    expect(blockRanges(`\`\`\`\n${body(20)}`, 1, estimate)).toEqual([]);
    expect(blockRanges(`<doc>\n${body(20)}`, 1, estimate)).toEqual([]);
  });

  it("ignores indented XML", () => {
    expect(blockRanges(`  <doc>\n${body(20)}\n  </doc>`, 1, estimate)).toEqual([]);
  });

  it("does not treat tags inside a fence as XML", () => {
    const text = `\`\`\`\n<doc>\n${body(20)}\n\`\`\`\n</doc>`;
    const ranges = blockRanges(text, 1, estimate);
    expect(ranges.map((r) => r.kind)).toEqual(["fence"]);
  });
});

describe("compactStructurally", () => {
  it("keeps head, tail and anchor lines with a footer", () => {
    const lines = Array.from(
      { length: 400 },
      (_, i) => `plain output line number ${i} with padding text`,
    );
    lines[200] = "Error: something exploded";
    lines[250] = "export function important() {";
    const result = compactStructurally(lines.join("\n"), estimate);
    expect(result).not.toBeNull();
    const out = result!.text;
    expect(out).toContain("plain output line number 0 ");
    expect(out).toContain("plain output line number 399 ");
    expect(out).toContain("Error: something exploded");
    expect(out).toContain("export function important() {");
    expect(out).not.toContain("number 100 ");
    expect(out.split("\n").at(-1)).toMatch(/^\[… \d+ lines compacted \(~\d+ tokens\)\]$/);
    expect(result!.savedTokens).toBe(estimate(lines.join("\n")) - estimate(out));
  });

  it("uses the supplied footer", () => {
    const text = body(400);
    const result = compactStructurally(text, estimate, {
      footer: (n, t) => compactedFooter(n, t, "/s/1.log", 4),
    });
    expect(result!.text.endsWith(`(region 4)]`)).toBe(true);
  });

  it("returns null below 48 saved tokens", () => {
    expect(compactStructurally(body(15), estimate)).toBeNull();
  });

  it("returns null below 35 % savings even when 48 tokens are saved", () => {
    // 20 lines of anchors: nothing to drop except a few, so savings stay under 35 %.
    const text = Array.from({ length: 26 }, (_, i) => `## heading ${i} ${"x".repeat(150)}`).join(
      "\n",
    );
    expect(compactStructurally(text, estimate)).toBeNull();
  });

  it("clamps one massive line when there are few lines", () => {
    const result = compactStructurally("y".repeat(20_000), estimate);
    expect(result).not.toBeNull();
    expect(result!.text.length).toBeLessThan(400);
  });
});

describe("formatters", () => {
  it("renders the exact omp wording", () => {
    expect(shakenPlaceholder(1234, "/p/s.log", 3)).toBe(
      "[shaken ~1234 tokens — recover: /p/s.log (region 3)]",
    );
    expect(compactedFooter(412, 5120, "/p/s.log", 4)).toBe(
      "[… 412 lines compacted (~5120 tokens) — recover: /p/s.log (region 4)]",
    );
    expect(compactedFooter(1, 90, "/p/s.log", 4)).toBe(
      "[… 1 line compacted (~90 tokens) — recover: /p/s.log (region 4)]",
    );
    expect(collapsedNote(1, "write", "/p/s.log", 5)).toBe(
      "[collapsed 1 tool call (write) — recover: /p/s.log (region 5)]",
    );
  });
});

describe("isShakePlaceholder", () => {
  it("recognises all three forms", () => {
    expect(isShakePlaceholder(shakenPlaceholder(10, "/a b/s.log", 1))).toBe(true);
    expect(isShakePlaceholder(`head\n${compactedFooter(5, 80, "/p/s.log", 2)}`)).toBe(true);
    expect(isShakePlaceholder(collapsedNote(1, "edit", "/p/s.log", 9))).toBe(true);
    expect(isShakePlaceholder("[shaken ~10 tokens]")).toBe(true);
  });

  it("rejects ordinary transcript text", () => {
    const transcript = [
      "I ran the tests; [shaken] is not a marker.",
      "[collapsed] sections in the UI",
      "[shaken ~ tokens — recover: /x (region 1)]",
      "The array [1, 2, 3] has ~3 tokens",
      "[… ellipsis in a list]",
      "```\n[collapsed 1 tool call]\n```",
    ].join("\n");
    expect(isShakePlaceholder(transcript)).toBe(false);
  });
});

describe("module imports", () => {
  it("imports only node: built-ins and relative files", () => {
    const source = readFileSync(new URL("./text.ts", import.meta.url), "utf8");
    const specifiers = [
      ...source.matchAll(/^\s*(?:import|export)\b[^;]*?from\s+["']([^"']+)["']/gm),
    ].map((m) => m[1]);
    for (const spec of specifiers)
      expect(spec.startsWith("node:") || spec.startsWith(".")).toBe(true);
  });
});
