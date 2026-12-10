import { describe, expect, it } from "vitest";

import { noStreams } from "../test-support/stream-sink.js";
import { agentCalls } from "../test-support/answer-then-run.js";
import { AgentManager } from "./agent-manager.js";
import { AgentService, spawnOrResumeSession } from "./agent-service.js";
import { FIGURES_AGENT_ID_ENV } from "./figure-store.js";
import type {
  AgentSession,
  AgentSessionConfig,
  ImportSessionArgs,
  LaunchContext,
  PersistenceHandle,
} from "./provider-contract.js";
import { MockAgentClient } from "./providers/mock/mock-provider.js";
import { SessionOperationsService } from "./session-operations.js";
import type { AgentRecord } from "../persistence/entity-schemas.js";

/**
 * Every session the daemon starts, by every route, tells its Pi process the agent's id (`show_figure`
 * keeps the agent's figures in a folder of that name): a first spawn, a resume, the eager spawn at
 * creation and an import (swe/features/timeline-figures.md § Daemon).
 */

const NOW = "2026-12-10T12:00:00.000Z";

/** The mock client, recording the environment each route launches a session with. */
class RecordingClient extends MockAgentClient {
  readonly launches: Array<{ route: string; env: Record<string, string> | undefined }> = [];

  override createSession(
    config: AgentSessionConfig,
    launchContext?: LaunchContext,
  ): Promise<AgentSession> {
    this.launches.push({ route: "create", env: launchContext?.env });
    return super.createSession(config, launchContext);
  }

  override resumeSession(
    handle: PersistenceHandle,
    overrides?: Partial<AgentSessionConfig>,
    launchContext?: LaunchContext,
  ): Promise<AgentSession> {
    this.launches.push({ route: "resume", env: launchContext?.env });
    return super.resumeSession(handle, overrides, launchContext);
  }

  override importSession(args: ImportSessionArgs): ReturnType<MockAgentClient["importSession"]> {
    this.launches.push({ route: "import", env: args.env });
    return super.importSession(args);
  }
}

function setup(): {
  client: RecordingClient;
  manager: AgentManager;
  service: AgentService;
  deps: ConstructorParameters<typeof SessionOperationsService>[0];
} {
  const client = new RecordingClient({ turnDelayMs: 0 });
  const manager = new AgentManager({
    home: "/unused",
    saveAgent: () => Promise.resolve(),
    loadAllAgents: () => Promise.resolve([]),
    now: () => NOW,
  });
  const service = new AgentService({
    manager,
    resolveClient: () => client,
    broadcast: () => {},
    streams: noStreams(),
    now: () => NOW,
  });
  const deps = {
    manager,
    resolveClient: () => client,
    service,
    broadcast: () => {},
    streams: noStreams(),
  };
  return { client, manager, service, deps };
}

function record(overrides: Partial<AgentRecord>): AgentRecord {
  return {
    id: "agent-1",
    provider: "mock",
    cwd: "/work",
    createdAt: NOW,
    updatedAt: NOW,
    labels: {},
    lastStatus: "idle",
    ...overrides,
  };
}

describe("the agent id reaches the Pi process", () => {
  it("on the eager spawn at creation", async () => {
    const { client, service } = setup();
    const answer = await agentCalls(service).create({
      requestId: "r1",
      config: { provider: "mock", cwd: "/work" },
      initialPrompt: "hi",
    });
    await service.turnSettled(answer.payload.agentId);
    expect(client.launches).toEqual([
      { route: "create", env: { [FIGURES_AGENT_ID_ENV]: answer.payload.agentId } },
    ]);
  });

  it("on a first spawn and on a resume", async () => {
    const { client, manager, deps } = setup();
    await manager.add(record({ id: "fresh" }));
    await manager.add(
      record({
        id: "restarted",
        persistence: { provider: "mock", sessionId: "s", nativeHandle: "h" },
      }),
    );
    await spawnOrResumeSession(deps, "fresh");
    await spawnOrResumeSession(deps, "restarted");
    expect(client.launches).toEqual([
      { route: "create", env: { [FIGURES_AGENT_ID_ENV]: "fresh" } },
      { route: "resume", env: { [FIGURES_AGENT_ID_ENV]: "restarted" } },
    ]);
  });

  it("on an import, with the id the new agent gets", async () => {
    const { client, manager, deps } = setup();
    const ops = new SessionOperationsService(deps);
    const answer = (await ops.handleImport(
      { provider: "mock", cwd: "/work", providerHandleId: "native" },
      () => [],
    )) as { agentId: string };
    expect(manager.get(answer.agentId)).toBeDefined();
    expect(client.launches).toEqual([
      { route: "import", env: { [FIGURES_AGENT_ID_ENV]: answer.agentId } },
    ]);
  });
});
