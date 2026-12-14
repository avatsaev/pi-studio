import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TimelineRow } from "../../timeline-store.js";
import type { SessionFileRequest, SessionFileResponse } from "./session-file-protocol.js";
import {
  SESSION_FILE_WORKER_IDLE_MS,
  SessionFileReader,
  startInlineSessionFileWorker,
  type SessionFileWorker,
} from "./session-file-reader.js";

/** A worker the test drives by hand: what it was asked is in `requests`, answers are sent by the test. */
class FakeWorker extends EventEmitter implements SessionFileWorker {
  readonly requests: SessionFileRequest[] = [];
  terminated = false;

  postMessage(request: SessionFileRequest, _transferList: readonly never[]): void {
    this.requests.push(request);
  }

  terminate(): Promise<number> {
    this.terminated = true;
    return Promise.resolve(1);
  }

  answerRows(index: number, rows: TimelineRow[]): void {
    const request = this.requests[index]!;
    this.emit("message", {
      id: request.id,
      ok: true,
      kind: "rows",
      rows,
    } satisfies SessionFileResponse);
  }
}

function fakeReader(): { reader: SessionFileReader; workers: FakeWorker[] } {
  const workers: FakeWorker[] = [];
  const reader = new SessionFileReader({
    spawn: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  return { reader, workers };
}

const ROW: TimelineRow = {
  epoch: 1,
  seq: 0,
  seqEnd: 0,
  timestamp: "2026-12-07T10:00:00.000Z",
  event: { kind: "turn_started" },
};

describe("SessionFileReader requests", () => {
  it("shares one read between requests for the same kind and file while it is in flight", async () => {
    const { reader, workers } = fakeReader();

    const first = reader.readRows("/s/a.jsonl");
    const second = reader.readRows("/s/a.jsonl");
    const other = reader.readRows("/s/b.jsonl");
    const todos = reader.readTodos("/s/a.jsonl");

    expect(workers).toHaveLength(1);
    expect(workers[0]!.requests.map((r) => [r.kind, r.file])).toEqual([
      ["rows", "/s/a.jsonl"],
      ["rows", "/s/b.jsonl"],
      ["todos", "/s/a.jsonl"],
    ]);
    workers[0]!.answerRows(0, [ROW]);
    workers[0]!.answerRows(1, []);
    workers[0]!.emit("message", {
      id: workers[0]!.requests[2]!.id,
      ok: true,
      kind: "todos",
      todos: { tasks: [], truncated: false },
    });
    expect(await first).toEqual([ROW]);
    expect(await second).toBe(await first);
    expect(await other).toEqual([]);
    expect(await todos).toEqual({ tasks: [], truncated: false });

    // Once settled, the next request reads the file again.
    void reader.readRows("/s/a.jsonl");
    expect(workers[0]!.requests).toHaveLength(4);
  });

  it("rejects a request when the worker's answer is an error, and forgets it", async () => {
    const { reader, workers } = fakeReader();
    const pending = reader.readTodos("/s/a.jsonl");
    workers[0]!.emit("message", {
      id: workers[0]!.requests[0]!.id,
      ok: false,
      error: "boom",
    } satisfies SessionFileResponse);
    await expect(pending).rejects.toThrow("boom");

    void reader.readTodos("/s/a.jsonl");
    expect(workers[0]!.requests).toHaveLength(2);
  });

  it("sends every fork on its own and rejects a refused one as a ForkError", async () => {
    const { reader, workers } = fakeReader();
    const opts = { cwd: "/work", title: "T (Fork 1)" };
    const first = reader.forkSession("/s/a.jsonl", "e1", opts);
    const second = reader.forkSession("/s/a.jsonl", "e1", opts);
    const listed = reader.readForkMessages("/s/a.jsonl");

    expect(workers[0]!.requests).toMatchObject([
      { kind: "fork", file: "/s/a.jsonl", entryId: "e1", cwd: "/work", title: "T (Fork 1)" },
      { kind: "fork", file: "/s/a.jsonl", entryId: "e1" },
      { kind: "fork_messages", file: "/s/a.jsonl" },
    ]);
    const [a, b, c] = workers[0]!.requests;
    const forked = { file: "/s/b.jsonl", text: "hi", images: [] };
    workers[0]!.emit("message", {
      id: a!.id,
      ok: true,
      kind: "fork",
      forked,
    } satisfies SessionFileResponse);
    workers[0]!.emit("message", {
      id: b!.id,
      ok: false,
      error: "invalid_entry: entry e1 is not a user message of this session",
      code: "invalid_entry",
    } satisfies SessionFileResponse);
    workers[0]!.emit("message", {
      id: c!.id,
      ok: true,
      kind: "fork_messages",
      messages: [{ entryId: "e1", text: "hi" }],
    } satisfies SessionFileResponse);

    expect(await first).toEqual(forked);
    await expect(second).rejects.toMatchObject({ name: "ForkError", code: "invalid_entry" });
    expect(await listed).toEqual([{ entryId: "e1", text: "hi" }]);
  });
});

describe("SessionFileReader with a worker that dies", () => {
  it("rejects what was in flight and starts a new worker for the next request", async () => {
    const { reader, workers } = fakeReader();
    const rows = reader.readRows("/s/a.jsonl");
    const todos = reader.readTodos("/s/a.jsonl");

    workers[0]!.emit("exit", 1);

    await expect(rows).rejects.toThrow("exited");
    await expect(todos).rejects.toThrow("exited");
    expect(reader.hasWorker).toBe(false);

    const next = reader.readRows("/s/a.jsonl");
    expect(workers).toHaveLength(2);
    workers[1]!.answerRows(0, [ROW]);
    expect(await next).toEqual([ROW]);
  });

  it("treats an error event like a death, and a later exit of the same worker changes nothing", async () => {
    const { reader, workers } = fakeReader();
    const rows = reader.readRows("/s/a.jsonl");

    workers[0]!.emit("error", new Error("out of memory"));
    await expect(rows).rejects.toThrow("out of memory");

    const next = reader.readRows("/s/a.jsonl");
    workers[0]!.emit("exit", 1); // the dead worker's exit arrives after the new one started
    workers[1]!.answerRows(0, [ROW]);
    expect(await next).toEqual([ROW]);
    expect(workers).toHaveLength(2);
  });

  it("rejects a request when the worker cannot be started", async () => {
    const reader = new SessionFileReader({
      spawn: () => {
        throw new Error("no threads");
      },
    });
    await expect(reader.readRows("/s/a.jsonl")).rejects.toThrow("no threads");
  });
});

describe("SessionFileReader idle end and close", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ends the worker after 30 s without work, and starts another for the next request", async () => {
    const { reader, workers } = fakeReader();
    const rows = reader.readRows("/s/a.jsonl");
    workers[0]!.answerRows(0, [ROW]);
    await rows;

    await vi.advanceTimersByTimeAsync(SESSION_FILE_WORKER_IDLE_MS - 1);
    expect(reader.hasWorker).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(reader.hasWorker).toBe(false);
    expect(workers[0]!.terminated).toBe(true);

    const next = reader.readRows("/s/a.jsonl");
    expect(workers).toHaveLength(2);
    workers[1]!.answerRows(0, []);
    expect(await next).toEqual([]);
  });

  it("does not end a worker that is still reading, however long it takes", async () => {
    const { reader, workers } = fakeReader();
    const rows = reader.readRows("/s/a.jsonl");

    await vi.advanceTimersByTimeAsync(5 * SESSION_FILE_WORKER_IDLE_MS);
    expect(reader.hasWorker).toBe(true);
    expect(workers[0]!.terminated).toBe(false);

    workers[0]!.answerRows(0, [ROW]);
    expect(await rows).toEqual([ROW]);
    await vi.advanceTimersByTimeAsync(SESSION_FILE_WORKER_IDLE_MS);
    expect(reader.hasWorker).toBe(false);
  });

  it("close ends the worker, rejects what is in flight and refuses later requests", async () => {
    const { reader, workers } = fakeReader();
    const rows = reader.readRows("/s/a.jsonl");

    await reader.close();

    await expect(rows).rejects.toThrow("closed");
    expect(workers[0]!.terminated).toBe(true);
    expect(reader.hasWorker).toBe(false);
    await expect(reader.readRows("/s/a.jsonl")).rejects.toThrow("closed");
    expect(workers).toHaveLength(1);
  });
});

const inline = (): SessionFileReader =>
  new SessionFileReader({ spawn: startInlineSessionFileWorker });
const tmp = (): string => mkdtempSync(join(tmpdir(), "session-file-reader-"));

describe("SessionFileReader over real session files", () => {
  it("reads the rows of a session file and its todos", async () => {
    const sm = SessionManager.create("/work", tmp());
    sm.appendMessage({ role: "user", content: "hello", timestamp: 1000 });
    sm.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "hi" }],
      api: "x",
      provider: "p",
      model: "m",
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: 2000,
    });
    const reader = inline();

    const rows = await reader.readRows(sm.getSessionFile() as string);

    expect(rows.map((r) => r.event.kind)).toEqual([
      "user_message",
      "turn_started",
      "assistant_message",
      "turn_completed",
    ]);
    expect(await reader.readTodos(sm.getSessionFile() as string)).toEqual({
      tasks: [],
      truncated: false,
    });
    await reader.close();
  });

  it("answers [] for a missing or damaged file, an empty todo list for a missing one, and rejects a todo read of a damaged one", async () => {
    const damaged = join(tmp(), "damaged.jsonl");
    writeFileSync(damaged, "{ not json\n\u0000\u0000");
    const reader = inline();

    expect(await reader.readRows("/no/such/file.jsonl")).toEqual([]);
    expect(await reader.readRows(damaged)).toEqual([]);
    expect((await reader.readTodos("/no/such/file.jsonl")).tasks).toEqual([]);
    await expect(reader.readTodos(damaged)).rejects.toThrow();
    await reader.close();
  });
});
