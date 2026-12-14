import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { SessionManager } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";

import { ForkError } from "../../provider-contract.js";
import { PiAgentClient } from "./agent.js";
import { forkMessagesFromSessionFile, forkSessionFile } from "./session-fork.js";
import { hydrateTimelineFromSessionFile } from "./session-hydration.js";

const USAGE = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

const OPTS = { cwd: "/work/fork", title: "Topic (Fork 1)" };

function userMessage(
  sm: SessionManager,
  content:
    | string
    | ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[],
): string {
  return sm.appendMessage({ role: "user", content, timestamp: 1000 });
}

function assistantMessage(sm: SessionManager, text: string): string {
  return sm.appendMessage({
    role: "assistant",
    content: [{ type: "text", text }],
    api: "x",
    provider: "p",
    model: "m",
    usage: USAGE,
    stopReason: "stop",
    timestamp: 2000,
  });
}

/** A saved session of `turns` user→assistant exchanges ("question N" / "answer N"). */
function conversation(turns: number): { sm: SessionManager; userIds: string[]; file: string } {
  const dir = mkdtempSync(join(tmpdir(), "pi-session-fork-"));
  const sm = SessionManager.create("/work/source", dir);
  const userIds: string[] = [];
  for (let n = 1; n <= turns; n++) {
    userIds.push(userMessage(sm, `question ${n}`));
    assistantMessage(sm, `answer ${n}`);
  }
  return { sm, userIds, file: sm.getSessionFile() as string };
}

function userTexts(file: string): string[] {
  return hydrateTimelineFromSessionFile(file).flatMap((row) =>
    row.event.kind === "user_message" ? [row.event.text ?? ""] : [],
  );
}

describe("forkSessionFile", () => {
  it("branches before the 3rd user message: replies kept, source untouched, parent and name set", () => {
    const { userIds, file } = conversation(5);
    const before = readFileSync(file);

    const forked = forkSessionFile(file, userIds[2] as string, OPTS);

    expect(forked.text).toBe("question 3");
    expect(forked.images).toEqual([]);
    expect(forked.file).not.toBeNull();
    const branchFile = forked.file as string;
    expect(branchFile).not.toBe(file);
    expect(dirname(branchFile)).toBe(dirname(file));

    const branch = SessionManager.open(branchFile);
    expect(branch.getHeader()).toMatchObject({ parentSession: file, cwd: "/work/fork" });
    expect(branch.getSessionName()).toBe("Topic (Fork 1)");
    expect(userTexts(branchFile)).toEqual(["question 1", "question 2"]);
    const kinds = hydrateTimelineFromSessionFile(branchFile).map((row) => row.event.kind);
    expect(kinds.filter((kind) => kind === "assistant_message")).toHaveLength(2);
    // The name is the last entry of the NEW file, and the source file gained nothing.
    expect(branch.getLeafEntry()).toMatchObject({ type: "session_info", name: "Topic (Fork 1)" });
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(readdirSync(dirname(file))).toHaveLength(2);
  });

  it("returns no file for the first user message, with its text", () => {
    const { userIds, file } = conversation(2);
    const dir = dirname(file);

    const forked = forkSessionFile(file, userIds[0] as string, OPTS);

    expect(forked).toEqual({ file: null, text: "question 1", images: [] });
    expect(readdirSync(dir)).toHaveLength(1);
  });

  it("returns no file when only setup entries come before the message", () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-session-fork-"));
    const sm = SessionManager.create("/work/source", dir);
    sm.appendThinkingLevelChange("high");
    sm.appendModelChange("p", "m");
    const first = userMessage(sm, "hello");
    assistantMessage(sm, "hi");

    const forked = forkSessionFile(sm.getSessionFile() as string, first, OPTS);

    expect(forked.file).toBeNull();
    expect(forked.text).toBe("hello");
    expect(readdirSync(dir)).toHaveLength(1);
  });

  it("returns the message's images, and its text parts joined", () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-session-fork-"));
    const sm = SessionManager.create("/work/source", dir);
    userMessage(sm, "first");
    assistantMessage(sm, "reply");
    const withImages = userMessage(sm, [
      { type: "text", text: "what is " },
      { type: "image", data: "Zm9v", mimeType: "image/png" },
      { type: "text", text: "this?" },
      { type: "image", data: "YmFy", mimeType: "image/jpeg" },
    ]);
    assistantMessage(sm, "a picture");

    const forked = forkSessionFile(sm.getSessionFile() as string, withImages, OPTS);

    expect(forked.text).toBe("what is this?");
    expect(forked.images).toEqual([
      { mimeType: "image/png", data: "Zm9v" },
      { mimeType: "image/jpeg", data: "YmFy" },
    ]);
    expect(userTexts(forked.file as string)).toEqual(["first"]);
  });

  it("refuses an entry that is not a user message of the file", () => {
    const { sm, file } = conversation(2);
    const assistantId = sm
      .getBranch()
      .find((entry) => entry.type === "message" && entry.message.role === "assistant")!.id;
    const before = readFileSync(file);

    for (const entryId of [assistantId, "no-such-entry"]) {
      expect(() => forkSessionFile(file, entryId, OPTS)).toThrow(ForkError);
      expect(() => forkSessionFile(file, entryId, OPTS)).toThrow(/^invalid_entry: /);
      try {
        forkSessionFile(file, entryId, OPTS);
      } catch (err) {
        expect((err as ForkError).code).toBe("invalid_entry");
      }
    }
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(readdirSync(dirname(file))).toHaveLength(1);
  });

  it("refuses a user message that is on an abandoned branch", () => {
    const { sm, userIds, file } = conversation(2);
    // Go back to the first exchange and continue differently: question 2 is no longer on the branch.
    const firstAnswer = sm.getBranch()[1]!.id;
    sm.branch(firstAnswer);
    const replacement = userMessage(sm, "another question");
    assistantMessage(sm, "another answer");

    expect(() => forkSessionFile(file, userIds[1] as string, OPTS)).toThrow(/^invalid_entry: /);
    const forked = forkSessionFile(file, replacement, OPTS);
    expect(userTexts(forked.file as string)).toEqual(["question 1"]);
  });
});

describe("forkMessagesFromSessionFile", () => {
  it("lists the active branch's user messages in order, an image-only one with empty text", () => {
    const { sm, userIds, file } = conversation(2);
    const imageOnly = userMessage(sm, [{ type: "image", data: "Zm9v", mimeType: "image/png" }]);
    assistantMessage(sm, "nice picture");

    expect(forkMessagesFromSessionFile(file)).toEqual([
      { entryId: userIds[0], text: "question 1" },
      { entryId: userIds[1], text: "question 2" },
      { entryId: imageOnly, text: "" },
    ]);
  });

  it("leaves out user messages of an abandoned branch", () => {
    const { sm, file } = conversation(2);
    sm.branch(sm.getBranch()[1]!.id);
    const replacement = userMessage(sm, "another question");
    assistantMessage(sm, "another answer");

    expect(forkMessagesFromSessionFile(file).map((message) => message.text)).toEqual([
      "question 1",
      "another question",
    ]);
    expect(forkMessagesFromSessionFile(file).at(-1)?.entryId).toBe(replacement);
  });

  it("lists nothing for a session file that does not exist", () => {
    expect(forkMessagesFromSessionFile(join(tmpdir(), "pi-session-fork-none.jsonl"))).toEqual([]);
  });
});

describe("PiAgentClient fork", () => {
  it("forks and lists through the session file reader, and hands out a Pi resume handle", async () => {
    const { userIds, file } = conversation(3);
    const client = new PiAgentClient();
    const source = { provider: "pi", nativeHandle: file };

    expect(await client.forkMessages(source)).toHaveLength(3);
    const result = await client.forkSession(source, userIds[2] as string, OPTS);

    expect(result.text).toBe("question 3");
    expect(result.handle).toEqual({
      provider: "pi",
      nativeHandle: expect.stringMatching(/\.jsonl$/),
    });
    expect(userTexts(result.handle?.nativeHandle as string)).toEqual(["question 1", "question 2"]);
    // The new handle is itself a forkable, listable session.
    expect(await client.forkMessages(result.handle!)).toHaveLength(2);
  });

  it("gives no handle for the first message, and rejects an unknown entry with its code", async () => {
    const { userIds, file } = conversation(2);
    const client = new PiAgentClient();
    const source = { provider: "pi", nativeHandle: file };

    expect(await client.forkSession(source, userIds[0] as string, OPTS)).toEqual({
      handle: null,
      text: "question 1",
      images: [],
    });
    await expect(client.forkSession(source, "no-such-entry", OPTS)).rejects.toMatchObject({
      name: "ForkError",
      code: "invalid_entry",
    });
  });

  it("refuses a source without a session file, and lists no messages for it", async () => {
    const client = new PiAgentClient();
    const source = { provider: "pi" };

    await expect(client.forkSession(source, "e1", OPTS)).rejects.toThrow("no session file");
    expect(await client.forkMessages(source)).toEqual([]);
  });
});
