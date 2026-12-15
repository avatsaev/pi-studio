import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SessionManager } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";

import { ShakeError } from "../../provider-contract.js";
import { SessionFileReader, startInlineSessionFileWorker } from "./session-file-reader.js";
import { hydrateTimelineFromSessionFile } from "./session-hydration.js";
import { SHAKE_MARKER_TYPE, shakeSessionFile } from "./session-shake.js";

const USAGE = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

const bigOutput = (tag: string): string =>
  Array.from({ length: 400 }, (_, i) => `${tag} output line ${i} with some filler text`).join("\n");

function tempHome(): string {
  return mkdtempSync(join(tmpdir(), "pi-shake-home-"));
}

/** Pi's own SessionManager writes: `rounds` bash exchanges with big output, then a small final answer. */
function session(rounds: number): { file: string; resultIds: string[] } {
  const sm = SessionManager.create("/work", mkdtempSync(join(tmpdir(), "pi-session-shake-")));
  const resultIds: string[] = [];
  sm.appendMessage({ role: "user", content: "run the checks", timestamp: 1 });
  for (let n = 1; n <= rounds; n++) {
    sm.appendMessage({
      role: "assistant",
      content: [
        { type: "toolCall", id: `c${n}`, name: "bash", arguments: { command: `run ${n}` } },
      ],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "toolUse",
      timestamp: 2,
    });
    resultIds.push(
      sm.appendMessage({
        role: "toolResult",
        toolCallId: `c${n}`,
        toolName: "bash",
        content: [{ type: "text", text: bigOutput(`run${n}`) }],
        isError: false,
        timestamp: 3,
      }),
    );
  }
  sm.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "all done" }],
    api: "x",
    provider: "p",
    model: "m",
    usage: USAGE,
    stopReason: "stop",
    timestamp: 4,
  });
  return { file: sm.getSessionFile() as string, resultIds };
}

const contextText = (file: string): string =>
  JSON.stringify(SessionManager.open(file).buildSessionContext().messages);

describe("shakeSessionFile", () => {
  it("appends edits and one marker, keeps earlier lines, projects placeholders and saves the originals", async () => {
    const home = tempHome();
    const { file } = session(4);
    const before = readFileSync(file, "utf8");

    const result = await shakeSessionFile(file, { agentId: "agent-1", home });

    expect(result.outcome).toBe("shaken");
    if (result.outcome !== "shaken") return;
    expect(result.tokensAfter).toBeLessThan(result.tokensBefore);
    expect(result.regions).toBeGreaterThan(0);

    const after = readFileSync(file, "utf8");
    expect(after.startsWith(before)).toBe(true);
    const added = after
      .slice(before.length)
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as { type: string; customType?: string; data?: unknown });
    const edits = added.filter((entry) => entry.type === "context_edit");
    const markers = added.filter((entry) => entry.customType === SHAKE_MARKER_TYPE);
    expect(edits.length).toBeGreaterThan(0);
    expect(markers).toHaveLength(1);
    expect(added.at(-1)).toBe(markers[0]);
    const data = markers[0]?.data as { shakeId: string; auto: boolean; spill: string };
    expect(data).toMatchObject({ shakeId: result.shakeId, auto: false, regions: result.regions });
    expect(data.spill).toBe(join(home, "shake", "agent-1", `${result.shakeId}.log`));

    expect(contextText(file)).toContain(data.spill);
    const spill = readFileSync(data.spill, "utf8");
    expect(spill).toContain("run1 output line 399");
    expect(readdirSync(join(home, "shake", "agent-1"))).toEqual([`${result.shakeId}.log`]);

    const kinds = hydrateTimelineFromSessionFile(file).map((row) => row.event.kind);
    expect(kinds).toContain("compaction");
  });

  it("does not re-shake its own placeholders", async () => {
    const home = tempHome();
    const { file } = session(4);
    await shakeSessionFile(file, { agentId: "a", home });
    const once = readFileSync(file, "utf8");

    const second = await shakeSessionFile(file, { agentId: "a", home });

    expect(second.outcome).toBe("nothing_to_shake");
    expect(readFileSync(file, "utf8")).toBe(once);
    expect(readdirSync(join(home, "shake", "a"))).toHaveLength(1);
  });

  it("writes nothing when nothing is eligible", async () => {
    const home = tempHome();
    const sm = SessionManager.create("/work", mkdtempSync(join(tmpdir(), "pi-session-shake-")));
    sm.appendMessage({ role: "user", content: "hi", timestamp: 1 });
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "hello" }],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "stop",
      timestamp: 2,
    });
    const file = sm.getSessionFile() as string;
    const before = readFileSync(file);

    const result = await shakeSessionFile(file, { agentId: "a", home });

    expect(result.outcome).toBe("nothing_to_shake");
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(readdirSync(home)).toEqual([]);
  });

  it("refuses a missing session file as not_shakeable, through the file worker", async () => {
    const reader = new SessionFileReader({ spawn: startInlineSessionFileWorker });
    try {
      const error = await reader
        .shakeSession(join(tempHome(), "none.jsonl"), { agentId: "a", home: tempHome() })
        .catch((err: unknown) => err);
      expect(error).toBeInstanceOf(ShakeError);
      expect((error as ShakeError).code).toBe("not_shakeable");
    } finally {
      await reader.close();
    }
  });
});
