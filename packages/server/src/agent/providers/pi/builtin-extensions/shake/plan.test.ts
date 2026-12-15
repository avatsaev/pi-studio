import { SessionManager, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";

import { planShake, type ContextEditDraft, type ShakePlan } from "./plan.js";
import { AUTO_PRESET, MANUAL_PRESET, type ShakePreset } from "./presets.js";
import { projectBranch } from "./regions.js";

const estimate = (value: string): number => Math.ceil(value.length / 4);
const TAIL = "t".repeat(2_000);
const SPILL = "/tmp/shake/a/s1.log";
const SMALL: ShakePreset = {
  ...MANUAL_PRESET,
  protectTokens: 400,
  fenceMinTokens: 100,
};

const lines = (n: number, tag = "line"): string =>
  Array.from({ length: n }, (_, i) => `${tag} ${i} of the body text`).join("\n");
const fenced = (n: number, tag = "code"): string => `\`\`\`ts\n${lines(n, tag)}\n\`\`\``;

type Raw = Record<string, unknown>;
function entry(id: string, value: Raw): SessionEntry {
  return { id, parentId: null, timestamp: "t", ...value } as unknown as SessionEntry;
}
function user(id: string, content: unknown): SessionEntry {
  return entry(id, { type: "message", message: { role: "user", content, timestamp: 0 } });
}
function assistant(id: string, content: unknown[]): SessionEntry {
  return entry(id, { type: "message", message: { role: "assistant", content, timestamp: 0 } });
}
const call = (id: string, name: string, args: Raw): Raw => ({
  type: "toolCall",
  id,
  name,
  arguments: args,
});
const text = (value: string): Raw => ({ type: "text", text: value });
function result(id: string, toolCallId: string, toolName: string, content: unknown): SessionEntry {
  return entry(id, {
    type: "message",
    message: { role: "toolResult", toolCallId, toolName, content, isError: false, timestamp: 0 },
  });
}
function applyDrafts(entries: SessionEntry[], drafts: ContextEditDraft[]): SessionEntry[] {
  return [
    ...entries,
    ...drafts.map((draft, i) =>
      entry(`x${entries.length}-${i}`, {
        type: "context_edit",
        targetId: draft.targetId,
        replacement: draft.replacement,
      }),
    ),
  ];
}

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

const plan = (
  entries: SessionEntry[],
  preset: ShakePreset = SMALL,
  targetTokens?: number,
): ShakePlan => planShake(entries, preset, estimate, { spillPath: SPILL, targetTokens });

describe("planShake", () => {
  it("manual preset sheds dead weight and the rest and numbers regions from 1", () => {
    const entries = fixture();
    const shaken = plan(entries);
    expect(shaken.tokensAfter).toBeLessThan(shaken.tokensBefore);
    expect(shaken.savedTokens).toBe(shaken.tokensBefore - shaken.tokensAfter);
    expect(shaken.items.map((item) => item.region)).toEqual(
      shaken.items.map((_, index) => index + 1),
    );
    const superseded = shaken.drafts.find((draft) => draft.targetId === "r2");
    expect(superseded?.replacement.content).toEqual([
      expect.objectContaining({ text: expect.stringContaining(`${SPILL} (region`) }),
    ]);
    const after = projectBranch(applyDrafts(entries, shaken.drafts), estimate).totalTokens;
    expect(Math.abs(after - shaken.tokensAfter)).toBeLessThan(40);
  });

  it("stops at the target and keeps the newest regions when a target is reachable early", () => {
    const entries = fixture();
    const full = plan(entries, SMALL);
    const target = full.tokensBefore - Math.floor(full.savedTokens / 3);
    const limited = plan(entries, SMALL, target);
    expect(limited.tokensAfter).toBeLessThanOrEqual(target);
    expect(limited.savedTokens).toBeLessThan(full.savedTokens);
    expect(limited.items.length).toBeGreaterThan(0);
  });

  it("puts two regions of one message in one draft and keeps an earlier edit's replacements", () => {
    const entries = [
      user("u1", `one\n${fenced(40, "aa")}\nmiddle\n${fenced(40, "bb")}\nend`),
      assistant("a1", [text("ok")]),
      user("u2", TAIL),
      assistant("a2", [text("done")]),
    ];
    const first = plan(entries);
    expect(first.drafts).toHaveLength(1);
    const content = first.drafts[0]!.replacement.content as string;
    expect(content.match(/\[(?:shaken|… \d+ lines compacted)/g)).toHaveLength(2);
    expect(content).toContain("middle");
    expect(content.startsWith("one\n")).toBe(true);
    expect(content.endsWith("\nend")).toBe(true);

    // A second shake of the already-shaken entry does not touch its placeholders.
    const second = plan(applyDrafts(entries, first.drafts));
    expect(second.drafts).toEqual([]);

    // A new region next to an earlier shake's edit keeps that edit.
    const grown = [
      user("u1", `one\n${fenced(40, "aa")}\nmiddle\n${fenced(40, "bb")}\nend`),
      assistant("a1", [text("ok")]),
      user("u2", TAIL),
      assistant("a2", [text("done")]),
    ];
    const onlyFirst = plan(grown, { ...SMALL, fenceMinTokens: 400 });
    expect(onlyFirst.drafts).toEqual([]);
    const edited = applyDrafts(grown, [
      {
        type: "context_edit",
        targetId: "u1",
        replacement: {
          content: `one\n[shaken ~170 tokens — recover: /x/old.log (region 1)]\nmiddle\n${fenced(40, "bb")}\nend`,
        },
      },
    ]);
    const next = plan(edited);
    const merged = next.drafts[0]!.replacement.content as string;
    expect(merged).toContain("/x/old.log (region 1)");
    expect(merged).toContain(`${SPILL} (region 1)`);
    expect(merged).not.toContain("bb 0 of the body text");
  });

  it("collapses an oversized exchange with two drafts that keep the call paired", () => {
    const entries = fixture();
    const shaken = plan(entries, SMALL, 0);
    const collapse = shaken.items.find((item) => item.text.startsWith("write("));
    expect(collapse?.action).toBe("collapse");
    const assistantDraft = shaken.drafts.find((draft) => draft.targetId === "a5")!;
    expect(assistantDraft.replacement.content).toEqual([
      { type: "toolCall", id: "c4", name: "write", arguments: {} },
    ]);
    const resultDraft = shaken.drafts.find((draft) => draft.targetId === "r4")!;
    expect(resultDraft.replacement.content).toEqual([
      {
        type: "text",
        text: expect.stringMatching(
          /^\[collapsed 1 tool call \(write\) — recover: .+ \(region \d+\)\]$/,
        ),
      },
    ]);
  });

  it("keeps image blocks in an edited tool result", () => {
    const image = { type: "image", data: "AAAA", mimeType: "image/png" };
    const entries = [
      user("u1", "go"),
      assistant("a1", [call("c1", "bash", { command: "x" })]),
      result("r1", "c1", "bash", [text(lines(100)), image]),
      user("u2", TAIL),
      assistant("a2", [text("done")]),
    ];
    const draft = plan(entries).drafts.find((d) => d.targetId === "r1")!;
    expect(draft.replacement.content).toEqual([expect.objectContaining({ type: "text" }), image]);
  });

  it("leaves results smaller than their placeholder alone and reports the real saving", () => {
    // ~20 tokens: a region, but smaller than a placeholder naming a real spill path (~40 tokens).
    const small =
      "src/a.ts src/b.ts src/c.ts src/d.ts src/e.ts src/f.ts src/g.ts src/h.ts src/i.ts";
    const spillPath =
      "/home/someone/.pi-studio/shake/0b9d4c1e-5f7a-4c2b-9e0d-3a1f6b7c8d9e/7e6d5c4b-3a2f-4e1d-8c0b-9a8f7e6d5c4b.log";
    const entries = [
      user("u1", "go"),
      assistant("a1", [call("c1", "bash", { command: "ls" })]),
      result("r1", "c1", "bash", [text(small)]),
      assistant("a2", [call("c2", "bash", { command: "ls -R" })]),
      result("r2", "c2", "bash", [text(small)]),
      assistant("a3", [call("c3", "bash", { command: "npm test" })]),
      result("r3", "c3", "bash", [text(lines(300))]),
      user("u2", TAIL),
      assistant("a4", [text("done")]),
    ];
    const shaken = planShake(entries, SMALL, estimate, { spillPath });
    expect(shaken.drafts.map((draft) => draft.targetId)).toEqual(["r3"]);
    const after = projectBranch(applyDrafts(entries, shaken.drafts), estimate).totalTokens;
    expect(shaken.tokensAfter).toBe(after);
  });

  it("does not shake a compacted block again on the next pass", () => {
    // Three regions: the manual shake keeps the top one compacted and elides the others.
    const entries = [
      user("u1", "go"),
      assistant("a1", [text(`one\n${fenced(400, "first code line with some width")}\nend`)]),
      assistant("a2", [text(`two\n${fenced(400, "second code line with some width")}\nend`)]),
      assistant("a3", [text(`three\n${fenced(400, "third code line with some width")}\nend`)]),
      user("u2", TAIL),
      assistant("a4", [text("done")]),
    ];
    const first = plan(entries);
    expect(first.items.map((item) => item.action)).toContain("compact");
    const second = plan(applyDrafts(entries, first.drafts));
    expect(second.drafts).toEqual([]);
  });

  it("returns an empty plan below the preset's minimum saving", () => {
    const entries = fixture();
    const shaken = plan(entries, { ...SMALL, minSavings: 1_000_000 });
    expect(shaken).toMatchObject({ items: [], drafts: [], savedTokens: 0 });
    expect(shaken.tokensAfter).toBe(shaken.tokensBefore);
  });

  it("returns an empty plan when everything sits in the protected tail", () => {
    expect(plan(fixture(), MANUAL_PRESET).drafts).toEqual([]);
    expect(plan(fixture(), AUTO_PRESET).drafts).toEqual([]);
  });
});

describe("planShake against Pi", () => {
  it("leaves tool calls paired with their results after the drafts are appended", () => {
    const manager = SessionManager.inMemory("/tmp/shake-plan");
    const stamp = { timestamp: 0 };
    const usage = {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    const append = (message: Raw): string => manager.appendMessage(message as never);
    const assistantOf = (content: unknown[]): string =>
      append({
        role: "assistant",
        content,
        api: "openai-completions",
        provider: "test",
        model: "m",
        usage,
        stopReason: "toolUse",
        ...stamp,
      });
    const resultOf = (toolCallId: string, toolName: string, body: string): string =>
      append({
        role: "toolResult",
        toolCallId,
        toolName,
        content: [text(body)],
        isError: false,
        ...stamp,
      });
    append({ role: "user", content: `go\n${fenced(60)}`, ...stamp });
    assistantOf([call("c1", "write", { path: "/b.ts", content: lines(80, "w") })]);
    resultOf("c1", "write", "Wrote /b.ts");
    assistantOf([call("c2", "read", { path: "/a.ts" })]);
    resultOf("c2", "read", lines(100, "old"));
    assistantOf([call("c3", "read", { path: "/a.ts" })]);
    resultOf("c3", "read", lines(100, "new"));
    append({ role: "user", content: TAIL, ...stamp });
    assistantOf([text("done")]);

    const shaken = plan(manager.getBranch());
    expect(shaken.drafts.length).toBeGreaterThan(2);
    for (const draft of shaken.drafts)
      manager.appendContextEdit(draft.targetId, draft.replacement as never);

    const messages = manager.buildSessionProjection().entries.flatMap((p) => p.messages);
    const callIds = messages.flatMap((m) =>
      m.role === "assistant"
        ? m.content.filter((b) => b.type === "toolCall").map((b) => (b as { id: string }).id)
        : [],
    );
    const resultIds = messages.flatMap((m) => (m.role === "toolResult" ? [m.toolCallId] : []));
    expect(callIds.toSorted()).toEqual(["c1", "c2", "c3"]);
    expect(resultIds.toSorted()).toEqual(callIds.toSorted());
    const collapsed = messages.find(
      (m) =>
        m.role === "assistant" && m.content.some((b) => b.type === "toolCall" && b.id === "c1"),
    );
    expect(JSON.stringify(collapsed)).toContain('"arguments":{}');
  });
});
