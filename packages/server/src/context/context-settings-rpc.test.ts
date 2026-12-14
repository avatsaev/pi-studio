import { mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { silentLogger } from "../logging/logger.js";
import { HandlerRegistry, routeTextFrame } from "../ws/router.js";
import type { Session } from "../ws/session.js";
import { registerContextSettingsHandlers } from "./context-settings-rpc.js";

interface FakeSession {
  sent: { message: Record<string, unknown> }[];
}

function fakeSession(): FakeSession & Session {
  const sent: FakeSession["sent"] = [];
  return { sent, send: (env: unknown) => sent.push(env as never) } as unknown as FakeSession &
    Session;
}

async function boot(): Promise<{
  home: string;
  registry: HandlerRegistry;
  sessions: (FakeSession & Session)[];
}> {
  const home = await mkdtemp(join(tmpdir(), "pi-studio-context-settings-"));
  const sessions = [fakeSession(), fakeSession()];
  const registry = new HandlerRegistry();
  registerContextSettingsHandlers(registry, {
    home,
    broadcast: (targets, message) => {
      for (const s of targets) s.send({ type: "session", message });
    },
    getActiveSessions: () => sessions,
    logger: silentLogger(),
  });
  return { home, registry, sessions };
}

async function call(
  registry: HandlerRegistry,
  message: Record<string, unknown>,
  session: FakeSession & Session = fakeSession(),
): Promise<Record<string, unknown>> {
  await routeTextFrame(
    session,
    JSON.stringify({ type: "session", message: { ...message, requestId: "r1" } }),
    registry,
  );
  return session.sent.filter((e) => e.message.requestId === "r1").at(-1)!.message;
}

const DEFAULTS = {
  enabled: true,
  methodOrder: "shake_then_summarize",
  thresholdPercent: -1,
  thresholdTokens: -1,
};

describe("context settings RPCs", () => {
  it("answers defaults without a file and creates none", async () => {
    const { home, registry } = await boot();
    const res = await call(registry, { type: "context_settings_request" });
    expect(res.payload).toEqual({ compaction: DEFAULTS });
    expect(await readdir(home)).toEqual([]);
  });

  it("merges a partial set, persists 0600 with no leftover temp, and broadcasts once", async () => {
    const { home, registry, sessions } = await boot();
    await call(registry, {
      type: "context_settings_set_request",
      compaction: { thresholdPercent: 80 },
    });
    const res = await call(registry, {
      type: "context_settings_set_request",
      compaction: { enabled: false },
    });
    expect(res.payload).toEqual({
      compaction: { ...DEFAULTS, thresholdPercent: 80, enabled: false },
    });
    expect(await readdir(home)).toEqual(["context-settings.json"]);
    expect((await stat(join(home, "context-settings.json"))).mode & 0o777).toBe(0o600);
    const onDisk = JSON.parse(await readFile(join(home, "context-settings.json"), "utf8"));
    expect(onDisk.compaction.thresholdPercent).toBe(80);
    // Two sets → two broadcasts per session, each carrying the new document.
    const updates = sessions[0]!.sent.filter((e) => e.message.type === "context_settings_update");
    expect(updates).toHaveLength(2);
    expect(updates[1]!.message.compaction).toEqual({
      ...DEFAULTS,
      thresholdPercent: 80,
      enabled: false,
    });
  });

  it("refuses an out-of-range value with rpc_error invalid and writes nothing", async () => {
    const { home, registry, sessions } = await boot();
    for (const compaction of [
      { thresholdPercent: 5 },
      { thresholdTokens: 1000 },
      { methodOrder: "x" },
    ]) {
      const res = await call(registry, { type: "context_settings_set_request", compaction });
      expect(res).toMatchObject({ type: "rpc_error", code: "invalid" });
    }
    expect(await readdir(home)).toEqual([]);
    expect(sessions[0]!.sent).toHaveLength(0);
  });

  it("sets a corrupt file aside and answers defaults", async () => {
    const { home, registry } = await boot();
    await writeFile(join(home, "context-settings.json"), "{not json");
    const res = await call(registry, { type: "context_settings_request" });
    expect(res.payload).toEqual({ compaction: DEFAULTS });
    const files = await readdir(home);
    expect(files.some((f) => f.startsWith("context-settings.json.corrupt-"))).toBe(true);
  });

  it("keeps both fields of two concurrent partial sets", async () => {
    const { registry } = await boot();
    await Promise.all([
      call(registry, {
        type: "context_settings_set_request",
        compaction: { thresholdPercent: 50 },
      }),
      call(registry, {
        type: "context_settings_set_request",
        compaction: { thresholdTokens: 100000 },
      }),
    ]);
    const res = await call(registry, { type: "context_settings_request" });
    expect(res.payload).toEqual({
      compaction: { ...DEFAULTS, thresholdPercent: 50, thresholdTokens: 100000 },
    });
  });
});
