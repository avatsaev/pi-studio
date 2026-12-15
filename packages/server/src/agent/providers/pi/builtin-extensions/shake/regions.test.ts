import { SessionManager, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";

import {
  collectRegions,
  projectBranch,
  regionKey,
  scoreRegions,
  type Region,
  type RegionConfig,
} from "./regions.js";
import { compactedFooter, shakenPlaceholder } from "./text.js";

const estimate = (value: string): number => Math.ceil(value.length / 4);
const CONFIG: RegionConfig = { protectTokens: 400, fenceMinTokens: 100, toolCallArgMinTokens: 200 };

const lines = (n: number, tag = "line"): string =>
  Array.from({ length: n }, (_, i) => `${tag} ${i} of the body text`).join("\n");
const fenced = (n: number): string => `\`\`\`ts\n${lines(n, "code")}\n\`\`\``;

// Fixtures build raw session entries; Pi's full message types carry fields the planner never reads.
type Raw = Record<string, unknown>;
let counter = 0;
function entry(id: string, value: Raw): SessionEntry {
  return {
    id,
    parentId: counter > 0 ? `e${counter - 1}` : null,
    timestamp: "t",
    ...value,
  } as unknown as SessionEntry;
}
function user(id: string, content: unknown): SessionEntry {
  return entry(id, { type: "message", message: { role: "user", content, timestamp: 0 } });
}
function assistant(id: string, content: unknown[]): SessionEntry {
  return entry(id, { type: "message", message: { role: "assistant", content, timestamp: 0 } });
}
function call(id: string, name: string, args: Record<string, unknown>): Raw {
  return { type: "toolCall", id, name, arguments: args };
}
function result(
  id: string,
  toolCallId: string,
  toolName: string,
  content: unknown,
  isError = false,
): SessionEntry {
  return entry(id, {
    type: "message",
    message: { role: "toolResult", toolCallId, toolName, content, isError, timestamp: 0 },
  });
}
function text(value: string): Raw {
  return { type: "text", text: value };
}
function edit(id: string, targetId: string, replacement: unknown): SessionEntry {
  return entry(id, { type: "context_edit", targetId, replacement });
}
function compaction(id: string, firstKeptEntryId: string): SessionEntry {
  return entry(id, { type: "compaction", summary: "summary", firstKeptEntryId, tokensBefore: 1 });
}

function regionsOf(entries: SessionEntry[], config: RegionConfig = CONFIG): Region[] {
  const branch = projectBranch(entries, estimate);
  return collectRegions(branch, config, estimate);
}
const summary = (regions: Region[]): string[] =>
  regions.map((r) => `${r.kind}:${r.entryId}:${r.deadWeight ?? "-"}`);

/** A branch with every kind of candidate followed by a recent tail. */
function fixture(): SessionEntry[] {
  return [
    user("u1", `please review\n${fenced(40)}\nthanks`),
    assistant("a1", [text("running"), call("c1", "bash", { command: "npm test" })]),
    result("r1", "c1", "bash", [text(lines(120))]),
    assistant("a2", [call("c2", "read", { path: "/src/a.ts" })]),
    result("r2", "c2", "read", [text(lines(100, "old"))]),
    assistant("a3", [call("c3", "read", { path: "/src/a.ts" })]),
    result("r3", "c3", "read", [text(lines(100, "new"))]),
    assistant("a4", [text(`here is the plan\n${fenced(60)}\ndone`)]),
    assistant("a5", [call("c4", "write", { path: "/src/b.ts", content: lines(80, "w") })]),
    result("r4", "c4", "write", [text("Wrote /src/b.ts")]),
    user("u2", `latest\n${fenced(60)}`),
    assistant("a6", [call("c5", "bash", { command: "ls" })]),
    result("r5", "c5", "bash", [text(lines(60, "tail"))]),
    assistant("a7", [text(`final answer\n${fenced(50)}`)]),
  ];
}

describe("collectRegions", () => {
  it("finds old results, blocks and oversized exchanges and nothing in the tail or the newest turns", () => {
    // r3 (the later read) stays shakeable; r2 is superseded by it.
    expect(summary(regionsOf(fixture()))).toEqual([
      "block:u1:-",
      "toolResult:r1:-",
      "toolResult:r2:superseded",
      "toolResult:r3:-",
      "block:a4:-",
      "toolExchange:r4:-",
    ]);
  });

  it("reports ranges, labels and original text of block regions", () => {
    const [block] = regionsOf(fixture());
    expect(block).toMatchObject({
      kind: "block",
      entryId: "u1",
      label: "user",
      blockIndex: -1,
      deadWeight: null,
    });
    const source = `please review\n${fenced(40)}\nthanks`;
    if (block?.kind !== "block") throw new Error("expected a block region");
    expect(source.slice(block.start, block.end)).toBe(block.originalText);
    expect(block.originalText.startsWith("```ts")).toBe(true);
    expect(block.tokens).toBe(estimate(block.originalText));
  });

  it("describes a collapsible exchange with its call and result cost", () => {
    const exchange = regionsOf(fixture()).find((r) => r.kind === "toolExchange");
    expect(exchange).toMatchObject({
      kind: "toolExchange",
      toolName: "write",
      toolCallId: "c4",
      assistantEntryId: "a5",
      toolArgsSummary: "/src/b.ts",
    });
    if (exchange?.kind !== "toolExchange") throw new Error("expected an exchange");
    expect(exchange.tokens).toBe(exchange.callTokens + exchange.resultTokens);
    expect(exchange.originalText.startsWith("write(")).toBe(true);
  });

  it("protects the newest user message and the latest assistant reply even with no protected tail", () => {
    const regions = regionsOf(fixture(), { ...CONFIG, protectTokens: 0 });
    const ids = regions.map((r) => r.entryId);
    expect(ids).not.toContain("u2");
    expect(ids).not.toContain("a7");
    // With no tail the recent bash result is a region.
    expect(ids).toContain("r5");
  });

  it("never touches a result inside the protected tail", () => {
    const ids = regionsOf(fixture()).map((r) => r.entryId);
    expect(ids).not.toContain("r5");
    // A bigger tail swallows the write exchange's result and the plan block too.
    const wide = regionsOf(fixture(), { ...CONFIG, protectTokens: 1600 }).map((r) => r.entryId);
    expect(wide).not.toContain("r4");
    expect(wide).not.toContain("a4");
    expect(wide).toContain("r1");
  });

  it("skips user text outside fenced blocks, however large", () => {
    const entries = [user("u1", lines(500)), assistant("a1", [text("ok")]), user("u2", "next")];
    expect(regionsOf(entries)).toEqual([]);
  });

  it("skips a result already replaced by a shake placeholder", () => {
    const entries = fixture();
    const placeholder = shakenPlaceholder(300, "/home/x/shake/a/s1.log", 1);
    const before = regionsOf(entries).map((r) => r.entryId);
    expect(before).toContain("r1");
    entries.splice(14, 0, edit("x1", "r1", { content: [text(placeholder)] }));
    const after = regionsOf(entries).map((r) => r.entryId);
    expect(after).not.toContain("r1");
    expect(after).toContain("r3");
  });

  it("skips a placeholder given as a plain string replacement", () => {
    const entries = fixture();
    entries.splice(14, 0, edit("x1", "r1", { content: shakenPlaceholder(300, "/p/s.log", 2) }));
    expect(regionsOf(entries).map((r) => r.entryId)).not.toContain("r1");
  });

  it("scans the latest replacement, not the original", () => {
    const entries = fixture();
    // Small replacement: under the placeholder floor, so no region remains.
    entries.splice(14, 0, edit("x1", "r1", { content: [text("tiny")] }));
    expect(regionsOf(entries).map((r) => r.entryId)).not.toContain("r1");
    // A later edit of the same target wins over the earlier one.
    entries.splice(15, 0, edit("x2", "r1", { content: [text(lines(80, "edited"))] }));
    const region = regionsOf(entries).find((r) => r.entryId === "r1");
    expect(region?.originalText.startsWith("edited 0")).toBe(true);
  });

  it("skips an entry whose edit omits it", () => {
    const entries = fixture();
    entries.splice(14, 0, edit("x1", "r1", null));
    expect(regionsOf(entries).map((r) => r.entryId)).not.toContain("r1");
  });

  it("does not skip a block in a message that an earlier edit shortened elsewhere", () => {
    const entries = fixture();
    entries.splice(14, 0, edit("x1", "a4", { content: [text(`kept\n${fenced(60)}`)] }));
    const block = regionsOf(entries).find((r) => r.entryId === "a4");
    expect(block?.kind).toBe("block");
    expect(block?.originalText.startsWith("```ts")).toBe(true);
  });

  it("produces no region for entries before the latest compaction's kept range", () => {
    const entries = [...fixture().slice(0, 7), compaction("k1", "a3"), ...fixture().slice(7)];
    const ids = regionsOf(entries).map((r) => r.entryId);
    for (const dropped of ["u1", "r1", "r2", "a2"]) expect(ids).not.toContain(dropped);
    expect(ids).toContain("r3");
    expect(ids).toContain("a4");
  });

  it("projects no entries before the compaction when its kept entry is unknown", () => {
    const entries = [...fixture().slice(0, 7), compaction("k1", "missing"), ...fixture().slice(7)];
    const branch = projectBranch(entries, estimate);
    const ids = branch.entries.map((p) => p.entry.id);
    expect(ids[0]).toBe("k1");
    expect(ids).not.toContain("r3");
    expect(ids).toContain("a4");
  });

  it("marks an earlier read superseded by a later identical read or a later edit/write", () => {
    const regions = regionsOf(fixture());
    expect(regions.find((r) => r.entryId === "r2")?.deadWeight).toBe("superseded");
    expect(regions.find((r) => r.entryId === "r3")?.deadWeight).toBeNull();

    const edited = [
      user("u1", "go"),
      assistant("a1", [call("c1", "read", { path: "/f.ts" })]),
      result("r1", "c1", "read", [text(lines(100))]),
      assistant("a2", [call("c2", "edit", { path: "/f.ts", edits: [] })]),
      result("r2", "c2", "edit", [text("Edited")]),
      assistant("a3", [call("c3", "read", { path: "/g.ts" })]),
      result("r3", "c3", "read", [text(lines(100))]),
      user("u2", "next"),
      assistant("a4", [text("ok")]),
    ];
    const byId = new Map(
      regionsOf(edited, { ...CONFIG, protectTokens: 0 }).map((r) => [r.entryId, r]),
    );
    expect(byId.get("r1")?.deadWeight).toBe("superseded");
    expect(byId.get("r3")?.deadWeight).toBeNull();
  });

  it("does not treat reads of a different range or after a failed edit as superseding", () => {
    const entries = [
      user("u1", "go"),
      assistant("a1", [call("c1", "read", { path: "/f.ts", offset: 1, limit: 50 })]),
      result("r1", "c1", "read", [text(lines(100))]),
      assistant("a2", [call("c2", "read", { path: "/f.ts", offset: 60, limit: 50 })]),
      result("r2", "c2", "read", [text(lines(100))]),
      assistant("a3", [call("c3", "edit", { path: "/f.ts", edits: [] })]),
      result("r3", "c3", "edit", [text("old text not found")], true),
      user("u2", "next"),
      assistant("a4", [text("ok")]),
    ];
    const regions = regionsOf(entries, { ...CONFIG, protectTokens: 0 });
    expect(regions.find((r) => r.entryId === "r1")?.deadWeight).toBeNull();
    expect(regions.find((r) => r.entryId === "r2")?.deadWeight).toBeNull();
  });

  it("marks an error-only result as dead weight", () => {
    const entries = [
      user("u1", "go"),
      assistant("a1", [call("c1", "bash", { command: "make" })]),
      result("r1", "c1", "bash", [text(`error: ${lines(60, "boom")}`)], true),
      user("u2", "next"),
      assistant("a2", [text("ok")]),
    ];
    expect(summary(regionsOf(entries, { ...CONFIG, protectTokens: 0 }))).toEqual([
      "toolResult:r1:useless",
    ]);
  });

  it("marks an empty result of an oversized call as useless dead weight", () => {
    const entries = [
      user("u1", "go"),
      assistant("a1", [call("c1", "write", { path: "/x", content: lines(80) })]),
      result("r1", "c1", "write", [text("  ")]),
      user("u2", "next"),
      assistant("a2", [text("ok")]),
    ];
    expect(summary(regionsOf(entries, { ...CONFIG, protectTokens: 0 }))).toEqual([
      "toolExchange:r1:useless",
    ]);
  });

  it("skips an expanded /skill: block in a user message", () => {
    const skill = `<skill name="x" location="/home/u/.pi/skills/x/SKILL.md">\nReferences are relative to /home/u/.pi/skills/x.\n\n${lines(200)}\n</skill>\n\ndo it`;
    const entries = [
      user("u1", skill),
      assistant("a1", [text("ok")]),
      user("u2", `again\n<notes>\n${lines(200, "n")}\n</notes>`),
      assistant("a2", [text("ok")]),
      user("u3", "next"),
      assistant("a3", [text("done")]),
    ];
    // The control: a non-skill XML block of the same size is a region.
    expect(regionsOf(entries, { ...CONFIG, protectTokens: 0 }).map((r) => r.entryId)).toEqual([
      "u2",
    ]);
  });

  it("skips a block a shake already compacted (its footer follows the closing fence)", () => {
    const block = `\`\`\`ts\n${lines(30, "kept code line with some width")}\n\`\`\``;
    const footer = compactedFooter(400, 5_000, "/home/x/shake/a/s1.log", 1);
    const withFooter = (body: string): SessionEntry[] => [
      user("u1", "go"),
      assistant("a1", [text(body)]),
      user("u2", "next"),
      assistant("a2", [text("done")]),
    ];
    const config = { ...CONFIG, protectTokens: 0 };
    expect(regionsOf(withFooter(`plan\n${block}\nafter`), config)).toHaveLength(1);
    expect(regionsOf(withFooter(`plan\n${block}\n${footer}\nafter`), config)).toEqual([]);
    expect(regionsOf(withFooter(`plan\n${block}\n${footer}`), config)).toEqual([]);
  });

  it("skips skill results and reads of skill files", () => {
    const entries = [
      user("u1", "go"),
      assistant("a1", [
        call("c1", "skill", { name: "x" }),
        call("c2", "read", { path: "/home/u/.pi/skills/x/SKILL.md" }),
      ]),
      result("r1", "c1", "skill", [text(lines(100))]),
      result("r2", "c2", "read", [text(lines(100))]),
      assistant("a2", [call("c3", "read", { path: "skill://x" })]),
      result("r3", "c3", "read", [text(lines(100))]),
      assistant("a3", [call("c4", "read", { path: "/src/SKILL.mdx" })]),
      result("r4", "c4", "read", [text(lines(100))]),
      user("u2", "next"),
      assistant("a4", [text("ok")]),
    ];
    expect(regionsOf(entries, { ...CONFIG, protectTokens: 0 }).map((r) => r.entryId)).toEqual([
      "r4",
    ]);
  });

  it("counts only text in a result that also carries an image", () => {
    const entries = [
      user("u1", "go"),
      assistant("a1", [call("c1", "read", { path: "/shot.png" })]),
      result("r1", "c1", "read", [
        text(lines(100)),
        { type: "image", data: "x", mimeType: "image/png" },
      ]),
      user("u2", "next"),
      assistant("a2", [text("ok")]),
    ];
    const [region] = regionsOf(entries, { ...CONFIG, protectTokens: 0 });
    expect(region?.tokens).toBe(estimate(lines(100)));
    expect(region?.originalText).toBe(lines(100));
  });

  it("does not collapse an exchange whose result carries an image, or whose call is small", () => {
    const entries = [
      user("u1", "go"),
      assistant("a1", [call("c1", "write", { path: "/x", content: lines(80) })]),
      result("r1", "c1", "write", [
        text("ok"),
        { type: "image", data: "x", mimeType: "image/png" },
      ]),
      assistant("a2", [call("c2", "write", { path: "/y", content: "short" })]),
      result("r2", "c2", "write", [text("ok")]),
      user("u2", "next"),
      assistant("a3", [text("ok")]),
    ];
    expect(regionsOf(entries, { ...CONFIG, protectTokens: 0 })).toEqual([]);
  });

  it("scans displayed custom messages only", () => {
    const custom = (id: string, display: boolean): SessionEntry =>
      entry(id, { type: "custom_message", customType: "note", content: fenced(60), display });
    const entries = [
      custom("m1", true),
      custom("m2", false),
      user("u1", "go"),
      assistant("a1", [text("ok")]),
    ];
    const regions = regionsOf(entries, { ...CONFIG, protectTokens: 0 });
    expect(summary(regions)).toEqual(["block:m1:-"]);
    expect(regions[0]?.label).toBe("note");
  });

  it("reports blocks per content block with their block index", () => {
    const entries = [
      user("u1", "go"),
      assistant("a1", [
        text("short"),
        text(`x\n${fenced(60)}`),
        call("c1", "bash", { command: "ls" }),
      ]),
      result("r1", "c1", "bash", [text("ok")]),
      user("u2", "next"),
      assistant("a2", [text("ok")]),
    ];
    const [region] = regionsOf(entries, { ...CONFIG, protectTokens: 0 });
    expect(region).toMatchObject({
      kind: "block",
      entryId: "a1",
      blockIndex: 1,
      label: "assistant",
    });
  });

  it("returns nothing for an empty branch", () => {
    expect(regionsOf([])).toEqual([]);
  });
});

describe("projectBranch", () => {
  it("sums tokens of the projected content, with the latest edit replacing the original", () => {
    const entries = [user("u1", "x".repeat(400)), assistant("a1", [text("y".repeat(400))])];
    expect(projectBranch(entries, estimate).totalTokens).toBe(200);
    const edited = [...entries, edit("x1", "u1", { content: "z".repeat(40) })];
    expect(projectBranch(edited, estimate).totalTokens).toBe(10 + 100);
    const omitted = [...entries, edit("x1", "u1", null)];
    const branch = projectBranch(omitted, estimate);
    expect(branch.entries[0]).toMatchObject({ omitted: true, tokens: 0 });
    expect(branch.totalTokens).toBe(100);
  });
});

describe("projectBranch against Pi", () => {
  it("keeps the same entries and content as Pi's session projection", () => {
    const manager = SessionManager.inMemory("/tmp/shake-regions");
    const stamp = { timestamp: 0 };
    manager.appendMessage({ role: "user", content: "start", ...stamp });
    const toolCall = { type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } };
    const assistantMessage = {
      role: "assistant",
      content: [toolCall],
      api: "openai-completions",
      provider: "test",
      model: "m",
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "toolUse",
      ...stamp,
    };
    const firstKept = manager.appendMessage(assistantMessage as never);
    const resultId = manager.appendMessage({
      role: "toolResult",
      toolCallId: "c1",
      toolName: "bash",
      content: [{ type: "text", text: lines(100) }],
      isError: false,
      ...stamp,
    });
    manager.appendCompaction("summary", firstKept, 100);
    manager.appendContextEdit(resultId, { content: [{ type: "text", text: "replaced" }] });
    const lastId = manager.appendMessage({ role: "user", content: "again", ...stamp });
    manager.appendContextEdit(lastId, null);

    const branch = projectBranch(manager.getBranch(), estimate);
    const pi = manager.buildSessionProjection();
    expect(branch.entries.map((p) => p.entry.id)).toEqual(pi.entries.map((p) => p.sourceEntry.id));
    const results = branch.entries.find((p) => p.entry.id === resultId);
    expect(results?.content).toEqual([{ type: "text", text: "replaced" }]);
    expect(branch.entries.find((p) => p.entry.id === lastId)?.omitted).toBe(true);
    expect(pi.entries.find((p) => p.sourceEntry.id === lastId)?.messages).toEqual([]);
  });
});

describe("scoreRegions", () => {
  it("orders dead weight first, then older before newer for equal kinds", () => {
    const regions = regionsOf(fixture(), { ...CONFIG, protectTokens: 0 });
    const branch = projectBranch(fixture(), estimate);
    const scores = scoreRegions(regions, branch.entries.length);
    const score = (r: Region): number => scores.get(regionKey(r))!;
    for (const region of regions) {
      expect(score(region)).toBeGreaterThanOrEqual(0);
      expect(score(region)).toBeLessThanOrEqual(1);
    }
    const superseded = regions.find((r) => r.deadWeight === "superseded")!;
    const others = regions.filter((r) => r.deadWeight === null);
    for (const other of others) expect(score(superseded)).toBeLessThan(score(other));

    const results = regions.filter((r) => r.kind === "toolResult" && r.deadWeight === null);
    const ordered = results.toSorted((a, b) => score(a) - score(b));
    expect(ordered.map((r) => r.entryIndex)).toEqual(
      results.toSorted((a, b) => a.entryIndex - b.entryIndex).map((r) => r.entryIndex),
    );
    expect(results.length).toBeGreaterThan(1);
  });

  it("puts a useless result below a superseded read", () => {
    const entries = [
      user("u1", "go"),
      assistant("a1", [call("c1", "read", { path: "/f" })]),
      result("r1", "c1", "read", [text(lines(100))]),
      assistant("a2", [call("c2", "read", { path: "/f" })]),
      result("r2", "c2", "read", [text(lines(100))]),
      assistant("a3", [call("c3", "bash", { command: "false" })]),
      result("r3", "c3", "bash", [text(lines(100))], true),
      user("u2", "next"),
      assistant("a4", [text("ok")]),
    ];
    const branch = projectBranch(entries, estimate);
    const regions = collectRegions(branch, { ...CONFIG, protectTokens: 0 }, estimate);
    const scores = scoreRegions(regions, branch.entries.length);
    const byId = (id: string): number =>
      scores.get(regionKey(regions.find((r) => r.entryId === id)!))!;
    expect(byId("r3")).toBe(0);
    expect(byId("r3")).toBeLessThan(byId("r1"));
    expect(byId("r1")).toBeLessThan(byId("r2"));
  });

  it("ranks edits and writes above other results of the same age, and user blocks above assistant blocks", () => {
    const entries = [
      user("u1", `go\n${fenced(60)}`),
      assistant("a1", [text(`plan\n${fenced(60)}`)]),
      assistant("a2", [call("c1", "bash", { command: "ls" })]),
      result("r1", "c1", "bash", [text(lines(100))]),
      assistant("a3", [call("c2", "edit", { path: "/p", edits: [] })]),
      result("r2", "c2", "edit", [text(lines(100))]),
      user("u2", "next"),
      assistant("a4", [text("ok")]),
    ];
    const branch = projectBranch(entries, estimate);
    const regions = collectRegions(branch, { ...CONFIG, protectTokens: 0 }, estimate);
    const scores = scoreRegions(regions, 1_000_000);
    const find = (id: string): Region => regions.find((r) => r.entryId === id)!;
    // Equal recency (a huge entry count flattens it): the kind bonus decides.
    expect(scores.get(regionKey(find("r2")))!).toBeGreaterThan(scores.get(regionKey(find("r1")))!);
    expect(scores.get(regionKey(find("u1")))!).toBeGreaterThan(scores.get(regionKey(find("a1")))!);
  });
});
