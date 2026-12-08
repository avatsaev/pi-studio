import { existsSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { SessionManager } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";

import { hydrateTimelineFromSessionFile } from "./session-hydration.js";
import type { SessionFileReader } from "./session-file-reader.js";

/**
 * The real worker thread, from the built `dist/`: a worker cannot load TypeScript sources, so this
 * is the one place the thread itself runs (the reader's logic is tested with injected workers in
 * `session-file-reader.test.ts`). Skipped until `npm run build:server` has run.
 */
const DIST_READER = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../dist/agent/providers/pi/session-file-reader.js",
);

const USAGE = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/** A session file of at least `bytes`: user, assistant with a tool call, tool result, repeated. */
function bigSessionFile(bytes: number): string {
  const sm = SessionManager.create("/work", mkdtempSync(join(tmpdir(), "session-file-worker-")));
  const file = sm.getSessionFile() as string;
  const filler = "lorem ipsum dolor sit amet ".repeat(200);
  for (let i = 0; !existsSync(file) || statSync(file).size < bytes; i++) {
    sm.appendMessage({ role: "user", content: `question ${i}`, timestamp: 1000 + i });
    sm.appendMessage({
      role: "assistant",
      content: [
        { type: "text", text: filler },
        { type: "toolCall", id: `t${i}`, name: "bash", arguments: { command: "ls" } },
      ],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "toolUse",
      timestamp: 2000 + i,
    });
    sm.appendMessage({
      role: "toolResult",
      toolCallId: `t${i}`,
      toolName: "bash",
      content: [{ type: "text", text: "out ".repeat(300) }],
      isError: false,
      timestamp: 3000 + i,
    });
  }
  return file;
}

describe.skipIf(!existsSync(DIST_READER))("the built session file worker", () => {
  it("reads a 10 MB session file to the rows the in-thread function gives, then ends", async () => {
    const { SessionFileReader: Reader } = (await import(pathToFileURL(DIST_READER).href)) as {
      SessionFileReader: new () => SessionFileReader;
    };
    const reader = new Reader();
    const file = bigSessionFile(10 * 1024 * 1024);
    expect(statSync(file).size).toBeGreaterThanOrEqual(10 * 1024 * 1024);

    const [first, second] = await Promise.all([reader.readRows(file), reader.readRows(file)]);

    expect(first).toBe(second);
    expect(first.length).toBeGreaterThan(1000);
    expect(first).toEqual(hydrateTimelineFromSessionFile(file));
    expect(reader.hasWorker).toBe(true);

    // A read that throws in the thread rejects with its message and does not end the worker.
    const damaged = join(mkdtempSync(join(tmpdir(), "session-file-worker-")), "damaged.jsonl");
    writeFileSync(damaged, "{ not json\n");
    await expect(reader.readTodos(damaged)).rejects.toThrow();
    expect(await reader.readRows(damaged)).toEqual([]);
    expect(reader.hasWorker).toBe(true);

    await reader.close();
    expect(reader.hasWorker).toBe(false);
  }, 60_000);
});
