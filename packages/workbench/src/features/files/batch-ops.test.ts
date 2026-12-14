import type { PiStudioClient } from "@av-pi-studio/client";
import { describe, expect, it } from "vitest";
import type { Tab } from "../../stores/tab-store.js";
import { commonParent, reconcileDelete, runBatch, type BatchPort } from "./batch-ops.js";

type Req = { type: string; payload: Record<string, unknown> };

function fakeClient(fail: (r: Req) => string | null = () => null, gate?: Promise<void>) {
  const calls: Req[] = [];
  const client = {
    connection: {
      request: async (type: string, payload: Record<string, unknown>) => {
        calls.push({ type, payload });
        if (gate) await gate;
        const error = fail({ type, payload });
        if (error) return { ok: false, error };
        if (type === "file_copy_request") {
          return { ok: true, destination: `${payload.destinationDir}/copied` };
        }
        return { ok: true, destination: payload.destination };
      },
    },
  } as unknown as PiStudioClient;
  return { client, calls };
}

function fakePort(tabs: Tab[] = []) {
  const log = { invalidated: [] as string[], closed: [] as string[], forgotten: [] as unknown[] };
  const port: BatchPort = {
    invalidateDir: async (d) => void log.invalidated.push(d),
    getTabs: () => tabs,
    closeByPathPrefix: (p) => void log.closed.push(p),
    openFile: () => {},
    repathAfterMove: () => {},
    forgetDeleted: (paths, focus) => void log.forgotten.push([paths, focus]),
  };
  return { port, log };
}

const item = (source: string, dest: string) => ({ source, destination: dest });

describe("runBatch", () => {
  it("keeps going past a failing middle item and returns failures", async () => {
    const { client, calls } = fakeClient((r) => (r.payload.path === "/r/b" ? "exists" : null));
    const { port, log } = fakePort();
    const progress: string[] = [];
    const res = await runBatch(
      "move",
      [item("/r/a", "/r/d/a"), item("/r/b", "/r/d/b"), item("/r/c", "/r/d/c")],
      client,
      port,
      { onProgress: (t) => progress.push(t) },
    );
    expect(calls).toHaveLength(3);
    expect(res.done.map((d) => d.source)).toEqual(["/r/a", "/r/c"]);
    expect(res.failures).toEqual([
      {
        source: "/r/b",
        message: "An item with that name already exists in the destination folder.",
      },
    ]);
    expect(progress).toEqual(["Moving 1 of 3…", "Moving 2 of 3…", "Moving 3 of 3…"]);
    expect(log.invalidated.toSorted()).toEqual(["/r", "/r/d"]);
  });

  it("refuses a second concurrent batch", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { client } = fakeClient(() => null, gate);
    const { port } = fakePort();
    const first = runBatch("delete", [item("/r/a", "/r/a")], client, port);
    const second = await runBatch("delete", [item("/r/b", "/r/b")], client, port);
    expect(second.refused).toBe(true);
    release();
    expect((await first).refused).toBe(false);
    expect((await runBatch("delete", [item("/r/c", "/r/c")], client, port)).refused).toBe(false);
  });

  it("skips noop/illegal and runs conflicts only with overwrite", async () => {
    const { client, calls } = fakeClient();
    const { port } = fakePort();
    const items = [
      { ...item("/r/a", "/r/a"), status: "noop" as const },
      { ...item("/r/b", "/r/d/b"), status: "conflict" as const },
    ];
    await runBatch("move", items, client, port);
    expect(calls).toHaveLength(0);
    await runBatch("move", items, client, port, { overwrite: true });
    expect(calls).toEqual([
      {
        type: "file_move_request",
        payload: { path: "/r/b", destination: "/r/d/b", overwrite: true },
      },
    ]);
  });

  it("copies and records the daemon's chosen path", async () => {
    const { client } = fakeClient();
    const { port, log } = fakePort();
    const res = await runBatch("copy", [item("/r/a", "/r/d/a")], client, port);
    expect(res.done).toEqual([{ source: "/r/a", destination: "/r/d/copied" }]);
    expect(log.invalidated).toEqual(["/r/d"]);
  });

  it("cleans up only successfully deleted paths", async () => {
    const { client } = fakeClient((r) => (r.payload.path === "/r/x/b" ? "not_found" : null));
    const { port, log } = fakePort();
    const res = await runBatch(
      "delete",
      [item("/r/x/a", "/r/x/a"), item("/r/x/b", "/r/x/b")],
      client,
      port,
    );
    expect(res.failures).toHaveLength(1);
    expect(log.closed).toEqual(["/r/x/a"]);
    expect(log.forgotten).toEqual([[["/r/x/a"], "/r/x"]]);
  });
});

describe("reconcileDelete / commonParent", () => {
  it("resets focus to the common parent", () => {
    const { port, log } = fakePort();
    reconcileDelete(["/r/a/x", "/r/a/y/z"], port);
    expect(log.forgotten).toEqual([[["/r/a/x", "/r/a/y/z"], "/r/a"]]);
    expect(commonParent(["/r/a/x", "/r/b/y"])).toBe("/r");
  });
});
