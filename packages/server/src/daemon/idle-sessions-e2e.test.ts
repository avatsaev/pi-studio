import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { silentLogger } from "../logging/logger.js";
import { connectTestClient, listeningPort } from "../test-support/daemon-test-client.js";
import type { TestClient, WireFrame } from "../test-support/daemon-test-client.js";
import { startDaemon } from "./bootstrap.js";
import type { DaemonHandle } from "./bootstrap.js";

/**
 * Idle Pi processes, daemon level (features/daemon-performance.md § Part A). A real daemon with the
 * mock provider, an idle period of 60 ms and a sweep every 20 ms: a mock session closes like a Pi
 * process does, and the next prompt resumes it.
 */

const IDLE_MINUTES = 0.001;

/** Polls `check` (which may be async and throw) until it passes. */
const waitUntil = (check: () => Promise<void>): Promise<void> =>
  vi.waitFor(check, { timeout: 4000, interval: 15 });

let handle: DaemonHandle | undefined;
let client: TestClient | undefined;

afterEach(async () => {
  await client?.close();
  client = undefined;
  await handle?.close();
  handle = undefined;
});

async function boot(idleTimeoutMinutes: number): Promise<TestClient> {
  const home = mkdtempSync(join(tmpdir(), "pi-studio-idle-"));
  const piHome = mkdtempSync(join(tmpdir(), "pi-studio-idle-pihome-"));
  writeFileSync(
    join(home, "config.json"),
    JSON.stringify({
      daemon: { piHome, extensions: { autoSync: false } },
      agents: { idleTimeoutMinutes },
    }),
    "utf8",
  );
  handle = startDaemon({
    host: "127.0.0.1",
    port: 0,
    home,
    logger: silentLogger(),
    idleSweepPeriodMs: 20,
  });
  client = await connectTestClient(await listeningPort(handle.httpServer));
  return client;
}

const updatesFor = (c: TestClient, agentId: string): WireFrame[] =>
  c.frames
    .map((frame) => (frame.type === "session" ? (frame.message as WireFrame) : frame))
    .filter((m) => m.type === "agent_update" && m.agentId === agentId);

/**
 * Waits for the turn's end signal on the wire: the last `agent_update` carrying a status is `idle`.
 * `list_agents_request` is not enough: `setStatus` sets the status before its write to disk and
 * the `agent_update` follows the write, so a list answered meanwhile already reads `idle`.
 */
async function untilIdle(c: TestClient, agentId: string): Promise<void> {
  await waitUntil(async () => {
    const statuses = updatesFor(c, agentId).filter((u) => u.status !== undefined);
    expect(statuses.at(-1)?.status).toBe("idle");
  });
}

/** Whether the agent has a live session: its stats answer, or the request is refused. */
async function hasLiveSession(c: TestClient, agentId: string): Promise<boolean> {
  const reply = await c.rpc("agent_session_stats_request", { agentId });
  return reply.type === "agent_session_stats_response";
}

describe("idle Pi processes, real daemon", () => {
  it("closes an idle agent's session without a broadcast, then resumes it on the next prompt", async () => {
    const c = await boot(IDLE_MINUTES);
    const created = await c.rpc("create_agent_request", {
      config: { provider: "mock", cwd: "/tmp" },
      initialPrompt: "hello",
    });
    const agentId = (created.payload as { agentId: string }).agentId;
    await untilIdle(c, agentId);
    // The first prompt's title arrives on its own `agent_update`, not awaited by the turn: under
    // load it can land after the agent is idle, so wait for it before counting.
    await waitUntil(async () =>
      expect(updatesFor(c, agentId).some((u) => u.title !== undefined)).toBe(true),
    );
    const updatesBefore = updatesFor(c, agentId).length;

    // Stats requests are polled throughout: they must neither keep the agent alive nor start a process.
    await waitUntil(async () => expect(await hasLiveSession(c, agentId)).toBe(false));

    const list = await c.rpc("list_agents_request");
    const entry = (list.agents as { agentId: string; status: string }[]).find(
      (a) => a.agentId === agentId,
    );
    expect(entry?.status).toBe("idle");
    expect(updatesFor(c, agentId)).toHaveLength(updatesBefore);
    // Still not started by the stats requests that found it closed.
    expect(await hasLiveSession(c, agentId)).toBe(false);

    await c.rpc("send_agent_prompt", { agentId, prompt: "again" });
    await waitUntil(async () => {
      expect(updatesFor(c, agentId).length).toBeGreaterThan(updatesBefore);
    });
    await untilIdle(c, agentId);
    // The turn ran on a new session, which the idle period then closes again.
    await waitUntil(async () => expect(await hasLiveSession(c, agentId)).toBe(false));
  }, 15000);

  it("closes nothing when the idle period is 0", async () => {
    const c = await boot(0);
    const created = await c.rpc("create_agent_request", {
      config: { provider: "mock", cwd: "/tmp" },
      initialPrompt: "hello",
    });
    const agentId = (created.payload as { agentId: string }).agentId;
    await untilIdle(c, agentId);

    await new Promise<void>((resolve) => setTimeout(resolve, 250));

    expect(await hasLiveSession(c, agentId)).toBe(true);
  }, 15000);
});
