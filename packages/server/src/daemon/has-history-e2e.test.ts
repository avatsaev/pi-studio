import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { silentLogger } from "../logging/logger.js";
import { connectTestClient, listeningPort } from "../test-support/daemon-test-client.js";
import type { TestClient } from "../test-support/daemon-test-client.js";
import { startDaemon } from "./bootstrap.js";
import type { DaemonHandle } from "./bootstrap.js";

/**
 * `list_agents_response.agents[].hasHistory` (features/daemon-performance.md § C2, P11), on a real
 * daemon with the mock provider: false for a draft that never took a prompt, true once its first
 * prompt was accepted (also after the daemon restarts), and true for an old record that has a
 * persistence handle but no `lastUserMessageAt`.
 */

let handle: DaemonHandle | undefined;
let client: TestClient | undefined;

afterEach(async () => {
  await client?.close();
  client = undefined;
  await handle?.close();
  handle = undefined;
});

/** (Re)starts the daemon on `home` and connects. */
async function boot(home: string): Promise<TestClient> {
  await client?.close();
  await handle?.close();
  handle = startDaemon({ host: "127.0.0.1", port: 0, home, logger: silentLogger() });
  client = await connectTestClient(await listeningPort(handle.httpServer));
  return client;
}

function newHome(): string {
  const home = mkdtempSync(join(tmpdir(), "pi-studio-has-history-"));
  const piHome = mkdtempSync(join(tmpdir(), "pi-studio-has-history-pihome-"));
  writeFileSync(
    join(home, "config.json"),
    JSON.stringify({ daemon: { piHome, extensions: { autoSync: false } } }),
    "utf8",
  );
  return home;
}

async function listed(c: TestClient): Promise<Map<string, { hasHistory?: boolean }>> {
  const reply = await c.rpc("list_agents_request");
  const agents = reply.agents as { agentId: string; hasHistory?: boolean }[];
  return new Map(agents.map((a) => [a.agentId, a]));
}

/** The agent list once recovery (which runs after the daemon starts listening) has loaded `agentId`. */
async function listedAfterRecovery(
  c: TestClient,
  agentId: string,
): Promise<Map<string, { hasHistory?: boolean }>> {
  await vi.waitFor(async () => expect((await listed(c)).has(agentId)).toBe(true), {
    timeout: 4000,
    interval: 15,
  });
  return listed(c);
}

const untilIdle = (c: TestClient, agentId: string): Promise<void> =>
  vi.waitFor(
    async () => {
      const list = await c.rpc("list_agents_request");
      const agents = list.agents as { agentId: string; status: string }[];
      expect(agents.find((a) => a.agentId === agentId)?.status).toBe("idle");
    },
    { timeout: 4000, interval: 15 },
  );

describe("hasHistory in the agent list, real daemon", () => {
  it("is false for a draft, true after its first accepted prompt, and still true after a restart", async () => {
    const home = newHome();
    const c = await boot(home);
    const draft = await c.rpc("create_agent_request", {
      config: { provider: "mock", cwd: "/tmp" },
    });
    const agentId = (draft.payload as { agentId: string }).agentId;
    expect((await listed(c)).get(agentId)?.hasHistory).toBe(false);

    await c.rpc("send_agent_prompt", { agentId, prompt: "hello" });
    await untilIdle(c, agentId);
    expect((await listed(c)).get(agentId)?.hasHistory).toBe(true);

    const restarted = await boot(home);
    expect((await listedAfterRecovery(restarted, agentId)).get(agentId)?.hasHistory).toBe(true);
  }, 15000);

  it("is true for an old record with a persistence handle and no lastUserMessageAt, false without a handle", async () => {
    const home = newHome();
    const folder = join(home, "agents", "tmp");
    mkdirSync(folder, { recursive: true });
    const base = {
      provider: "mock",
      cwd: "/tmp",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      labels: {},
      lastStatus: "idle",
    };
    const oldId = "11111111-1111-4111-8111-111111111111";
    const draftId = "22222222-2222-4222-8222-222222222222";
    writeFileSync(
      join(folder, `${oldId}.json`),
      JSON.stringify({
        ...base,
        id: oldId,
        persistence: { provider: "mock", sessionId: "s", nativeHandle: "mock:s" },
      }),
    );
    writeFileSync(join(folder, `${draftId}.json`), JSON.stringify({ ...base, id: draftId }));

    const c = await boot(home);
    await listedAfterRecovery(c, draftId);
    const agents = await listedAfterRecovery(c, oldId);

    expect(agents.get(oldId)?.hasHistory).toBe(true);
    expect(agents.get(draftId)?.hasHistory).toBe(false);
  }, 15000);

  it("writes lastUserMessageAt once, with the status change of the accepted prompt", async () => {
    const home = newHome();
    const c = await boot(home);
    const draft = await c.rpc("create_agent_request", {
      config: { provider: "mock", cwd: "/tmp" },
    });
    const agentId = (draft.payload as { agentId: string }).agentId;
    const recordFile = (): string => {
      const folder = join(home, "agents", readdirSync(join(home, "agents"))[0]!);
      return join(folder, `${agentId}.json`);
    };
    expect(JSON.parse(readFileSync(recordFile(), "utf8")).lastUserMessageAt).toBeUndefined();

    const before = Date.now();
    await c.rpc("send_agent_prompt", { agentId, prompt: "hello" });
    await untilIdle(c, agentId);

    const stamp = JSON.parse(readFileSync(recordFile(), "utf8")).lastUserMessageAt as string;
    expect(Date.parse(stamp)).toBeGreaterThanOrEqual(before - 1000);
  }, 15000);
});
