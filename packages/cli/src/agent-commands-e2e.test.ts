import { afterEach, describe, expect, it } from "vitest";
import { type Server } from "node:http";
import { type AddressInfo } from "node:net";
import { WebSocket } from "ws";

import { createWebSocketTransport, DaemonClient, type AnyWebSocket } from "@av-pi-studio/client";
import { silentLogger, startDevDaemon, type DevBootstrapHandle } from "@av-pi-studio/server";

import { AGENT_RPC, attachAgent, runAgent, sendAgent, waitAgent } from "./agent-commands.js";
import type { CliContext } from "./cli-core.js";

/**
 * The agent commands against a REAL dev daemon over a real WebSocket (sprint-166/task-006): the
 * stream comes from a daemon subscription, and the reason of a failed turn from the timeline.
 */

let handle: DevBootstrapHandle | undefined;
let clients: DaemonClient[] = [];

afterEach(async () => {
  for (const client of clients) client.close();
  clients = [];
  await handle?.close();
  handle = undefined;
});

function listeningPort(server: Server): Promise<number> {
  if (server.listening) return Promise.resolve((server.address() as AddressInfo).port);
  return new Promise<number>((resolve, reject) => {
    server.once("listening", () => resolve((server.address() as AddressInfo).port));
    server.once("error", reject);
  });
}

async function connect(): Promise<{
  client: DaemonClient;
  ctx: CliContext;
  out: string[];
  err: string[];
}> {
  handle = startDevDaemon({
    host: "127.0.0.1",
    port: 0,
    logger: silentLogger(),
    mockTurnDelayMs: 5,
  });
  const port = await listeningPort(handle.httpServer);
  const client = new DaemonClient({
    url: `ws://127.0.0.1:${port}`,
    clientId: "cli-e2e",
    clientType: "cli",
    transport: createWebSocketTransport((url) => new WebSocket(url) as unknown as AnyWebSocket),
  });
  await client.connect();
  clients.push(client);
  const out: string[] = [];
  const err: string[] = [];
  const ctx: CliContext = {
    connect: () => Promise.reject(new Error("not used")),
    sink: { write: (l) => out.push(l), error: (l) => err.push(l) },
  };
  return { client, ctx, out, err };
}

describe("agent commands, real dev daemon (sprint-166/task-006)", () => {
  it("run exits 0 for a turn that completes and names the reason of one that fails", async () => {
    const { client, ctx, out, err } = await connect();
    expect(await runAgent(client, ctx, "hello", { provider: "mock", cwd: "/tmp" })).toBe(0);
    expect(out).toHaveLength(1);
    expect(err).toEqual([]);

    out.length = 0;
    expect(await runAgent(client, ctx, "#stream fail", { provider: "mock", cwd: "/tmp" })).toBe(1);
    expect(err).toEqual(["error: mock turn failure"]);
  });

  it("send and wait follow a follow-up turn that fails, with its reason", async () => {
    const { client, ctx, out, err } = await connect();
    expect(await runAgent(client, ctx, "hello", { provider: "mock", cwd: "/tmp" })).toBe(0);
    const agentId = out[0]!;

    expect(await sendAgent(client, ctx, agentId, "#stream fail", { json: true })).toBe(1);
    expect(JSON.parse(out[1]!)).toEqual({ agentId, status: "error", error: "mock turn failure" });
    expect(err).toEqual(["error: mock turn failure"]);

    // The agent is still in `error`; a wait finds the same reason with nothing seen on the wire.
    expect(await waitAgent(client, ctx, agentId, {})).toBe(1);
    expect(err[1]).toBe("error: mock turn failure");
  });

  it("attach --until-idle prints the turn's live rows once each and exits with its outcome", async () => {
    const { client, ctx, out } = await connect();
    expect(await runAgent(client, ctx, "hello", { provider: "mock", cwd: "/tmp" })).toBe(0);
    const agentId = out[0]!;
    out.length = 0;

    // One socket: the daemon sees the subscription before the prompt that starts the turn.
    const attached = attachAgent(client, ctx, agentId, { untilTurnEnd: true });
    await client.request(AGENT_RPC.send, { agentId, prompt: "#stream fail" });
    expect(await attached).toBe(1);
    expect(out.filter((line) => line.includes("turn started"))).toHaveLength(1);
    expect(out.filter((line) => line.includes("turn failed"))).toHaveLength(1);
  });

  it("attach to an unknown agent exits non-zero with one error line", async () => {
    const { client, ctx, out, err } = await connect();
    expect(await attachAgent(client, ctx, "no-such-agent", { untilTurnEnd: true })).toBe(1);
    expect(err).toEqual(["error: agent no-such-agent not found"]);
    expect(out).toEqual([]);
  });
});
