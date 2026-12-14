import { afterEach, describe, expect, it } from "vitest";

import { silentLogger } from "../logging/logger.js";
import {
  connectTestClient,
  listeningPort,
  messageOf,
  type TestClient,
} from "../test-support/daemon-test-client.js";
import { createdAgentId } from "../test-support/wire-answers.js";
import { startDevDaemon, type DevBootstrapHandle } from "./dev-bootstrap.js";

/**
 * Proves the mock producers added for the external-client fixtures (sprint-083/task-002) reach the
 * wire through the real dev daemon: `#stream` recipes as `agent_stream` frames. Also exercises the shared `daemon-test-client` helper.
 */

let handle: DevBootstrapHandle | undefined;
let client: TestClient | undefined;

afterEach(async () => {
  await client?.close();
  await handle?.close();
  client = undefined;
  handle = undefined;
});

async function boot(): Promise<{ client: TestClient; agentId: string }> {
  handle = startDevDaemon({ host: "127.0.0.1", port: 0, logger: silentLogger() });
  client = await connectTestClient(await listeningPort(handle.httpServer));
  const created = await client.rpc("create_agent_request", {
    config: { provider: "mock", cwd: "/tmp" },
    initialPrompt: "hello",
  });
  const agentId = createdAgentId(created);
  // The answer only accepts the prompt: a send while the first turn runs is refused with `busy`.
  await client.waitFor((frame) => {
    const m = messageOf(frame);
    return m.type === "agent_update" && m.agentId === agentId && m.status === "idle";
  });
  await client.subscribeStream(agentId);
  return { client, agentId };
}

function streamKind(kind: string): (frame: Record<string, unknown>) => boolean {
  return (frame) => {
    const m = messageOf(frame);
    return m.type === "agent_stream" && (m.event as { kind?: string }).kind === kind;
  };
}

describe("mock stream producers over the dev daemon (sprint-083/task-002)", () => {
  it("handshake returns the status frame", async () => {
    const { client: c } = await boot();
    expect(c.status.type).toBe("status");
  });

  it.each([
    ["reasoning", "#stream reasoning"],
    ["turn_failed", "#stream fail"],
    ["error", "#stream error"],
  ])("a %s agent_stream frame is observed for `%s`", async (kind, prompt) => {
    const { client: c, agentId } = await boot();
    await c.rpc("send_agent_prompt", { agentId, prompt });
    const frame = await c.waitFor(streamKind(kind));
    expect(messageOf(frame).agentId).toBe(agentId);
  });
});
