import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentStreamError, type AgentStreamSnapshot } from "./agent-stream.js";
import { DaemonClient, DEFAULT_RPC_TIMEOUT_MS, RpcTimeoutError } from "./daemon-client.js";
import * as clientIndex from "./index.js";
import {
  AgentTodosError,
  AgentUiError,
  COMPACT_TIMEOUT_MS,
  detectSkillSource,
  EXTENSION_PACKS_SYNC_TIMEOUT_MS,
  importAgentSession,
  INSTALL_SKILLS_TIMEOUT_MS,
  MCP_SIGN_OUT_TIMEOUT_MS,
  MCP_STATUS_TIMEOUT_MS,
  PI_COMMAND_TIMEOUT_MS,
  PI_PACKAGE_CHANGE_TIMEOUT_MS,
  PREVIEW_SKILL_SOURCE_TIMEOUT_MS,
  REMOVE_SKILL_TIMEOUT_MS,
  SESSION_START_TIMEOUT_MS,
  SHAKE_TIMEOUT_MS,
  UPDATE_ALL_SKILLS_TIMEOUT_MS,
  WORKTREE_TIMEOUT_MS,
  isAgentArchived,
  isAgentDeleted,
  isAgentTodosUpdate,
  isAgentUiRequest,
  isAgentUiResolved,
  PiStudioClient,
} from "./pistudio-client.js";
import type {
  GetMcpServerStatusOptions,
  McpServerView,
  McpStatusSnapshot,
  McpServersListResponse,
  SaveMcpServerRequest,
} from "./index.js";
import { makeFacade, makeScriptedDaemon } from "./test-support/scripted-daemon.js";

/** Hold the daemon's compact reply until the test releases it, as a slow summariser would. */
async function withHeldCompactReply() {
  const { client, fake } = await makeFacade(); // DaemonClient default rpcTimeoutMs is 1 s here
  const created = await client.createAgent({
    config: { provider: "mock", cwd: "/w" },
    labels: {},
  });
  const deliver = fake.transport.onMessage;
  const held: string[] = [];
  fake.transport.onMessage = (data) => {
    if (typeof data === "string" && data.includes("agent_compact_response")) held.push(data);
    else deliver?.(data);
  };
  const outcome = client
    .agent(created.agentId)
    .compact()
    .then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
  return { outcome, release: () => held.forEach((frame) => deliver?.(frame)) };
}

describe("PiStudioClient — agent create + stream", () => {
  it("creates an agent and returns its agentId", async () => {
    const { client } = await makeFacade();
    const created = await client.createAgent({
      config: { provider: "mock", cwd: "/work" },
      initialPrompt: "hi",
      labels: {},
    });
    expect(created.agentId).toBe("agent-1");
  });

  it("timeline.subscribe only delivers events for its own agent", async () => {
    const { client, fake } = await makeFacade();
    const created = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const mine: string[] = [];
    client.agent(created.agentId).timeline.subscribe((e) => mine.push(e.kind));
    // Push a stream event for a DIFFERENT agent — must be ignored.
    fake.push({ type: "agent_stream", agentId: "other", event: { kind: "assistant_message" } });
    // Push one for ours.
    fake.push({ type: "agent_stream", agentId: created.agentId, event: { kind: "reasoning" } });
    await new Promise((r) => setTimeout(r, 5));
    expect(mine).toEqual(["reasoning"]);
  });

  it("timeline.subscribe forwards the daemon-stamped timestamp/seq as meta", async () => {
    const { client, fake } = await makeFacade();
    const created = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const metas: unknown[] = [];
    client.agent(created.agentId).timeline.subscribe((_e, meta) => metas.push(meta));
    fake.push({
      type: "agent_stream",
      agentId: created.agentId,
      event: { kind: "reasoning" },
      timestamp: "2026-08-17T13:08:00.000Z",
      seq: 3,
    });
    await Promise.resolve();
    expect(metas).toEqual([{ timestamp: "2026-08-17T13:08:00.000Z", seq: 3 }]);
  });

  it("delivers a turn's rows to a subscriber, and waitForIdle still resolves", async () => {
    const { client } = await makeFacade();
    const { agentId } = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const kinds: string[] = [];
    const subscription = client.agent(agentId).timeline.subscribe((e) => kinds.push(e.kind));
    await subscription.ready;
    await client.agent(agentId).send("go");
    await expect(client.agent(agentId).waitForIdle()).resolves.toEqual({ status: "idle" });
    await new Promise((r) => setTimeout(r, 5));
    expect(kinds).toEqual(["turn_started", "assistant_message", "turn_completed"]);
  });

  it("a connection that never subscribed receives no stream", async () => {
    const { client, daemon } = await makeFacade();
    const frames: string[] = [];
    daemon.onSessionMessage((m) => {
      if (m.type === "agent_stream") frames.push(m.type);
    });
    const { agentId } = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      initialPrompt: "go",
      labels: {},
    });
    await client.agent(agentId).waitForIdle();
    expect(frames).toEqual([]);
  });
});

describe("PiStudioClient — create and send answer at acceptance", () => {
  beforeEach(() => {
    vi.useFakeTimers(); // microtask-only daemon: the fake clock just lets the tests drain it
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("send resolves { agentId } once the prompt is accepted, before its turn settles", async () => {
    const { client, fake } = await makeFacade({ holdTurns: true });
    const { agentId } = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const agent = client.agent(agentId);
    const statuses: Array<string | undefined> = [];
    agent.onUpdate((update) => statuses.push(update.status));

    await expect(agent.send("hi", { clientMessageId: "m1" })).resolves.toEqual({ agentId });
    expect(fake.sent.at(-1)).toMatchObject({
      type: "send_agent_prompt",
      agentId,
      prompt: "hi",
      clientMessageId: "m1",
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses).toEqual(["running"]); // the turn is under way, not finished

    fake.settle(agentId, "idle");
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses).toEqual(["running", "idle"]);
  });

  it("a send before the previous turn's agent_update is refused as busy; after it, accepted", async () => {
    const { client, fake } = await makeFacade({ holdTurns: true });
    const { agentId } = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const agent = client.agent(agentId);
    await agent.send("first");

    await expect(agent.send("second")).rejects.toMatchObject({
      name: "RpcError",
      message: expect.stringMatching(/^busy:/),
    });

    fake.settle(agentId, "idle");
    await expect(agent.send("third")).resolves.toEqual({ agentId });
  });

  it("createAgent with an initialPrompt answers at acceptance; the agent is running", async () => {
    const { client } = await makeFacade({ holdTurns: true });
    const created = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      initialPrompt: "go",
      labels: {},
    });

    expect(created).toEqual({ agentId: "agent-1" });
    await expect(client.agent(created.agentId).send("again")).rejects.toMatchObject({
      message: expect.stringMatching(/^busy:/),
    });
  });

  it("send then waitForIdle resolves idle once the turn has settled", async () => {
    const { client } = await makeFacade();
    const { agentId } = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const agent = client.agent(agentId);

    await agent.send("hi");

    await expect(agent.waitForIdle()).resolves.toEqual({ status: "idle" });
  });

  it("send to an unknown agent rejects, nothing started", async () => {
    const { client } = await makeFacade();

    await expect(client.agent("ghost").send("hi")).rejects.toMatchObject({
      name: "RpcError",
      message: "unknown agent: ghost",
    });
  });
});

describe("PiStudioClient — timeline handle", () => {
  it("fetches paged history", async () => {
    const { client } = await makeFacade();
    const created = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const page = await client.agent(created.agentId).timeline.fetch({ limit: 50 });
    expect(page.items).toHaveLength(1);
    expect(page.hasNewer).toBe(false);
    expect(page.endCursor).toBe("c1");
  });
});

describe("PiStudioClient — update handlers", () => {
  it("fires onAgentUpdate when an agent_update arrives", async () => {
    const { client } = await makeFacade();
    const created = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const updates: unknown[] = [];
    client.agent(created.agentId).onUpdate((u) => updates.push(u));
    await client.agent(created.agentId).update({ title: "Renamed" });
    await new Promise((r) => setTimeout(r, 5));
    expect(updates).toHaveLength(1);
    expect((updates[0] as Record<string, unknown>).title).toBe("Renamed");
  });

  it("fires onWorkspaceUpdate when a workspace_update arrives", async () => {
    const { client, fake } = await makeFacade();
    const updates: unknown[] = [];
    client.workspace("ws-1").onUpdate((u) => updates.push(u));
    fake.push({ type: "workspace_update", workspaceId: "ws-1", name: "Proj" });
    await new Promise((r) => setTimeout(r, 5));
    expect(updates).toHaveLength(1);
  });
});

describe("PiStudioClient — provider actions", () => {
  it("lists models and triggers a snapshot refresh", async () => {
    const { client } = await makeFacade();
    const models = (await client.providers.listModels("mock")) as { models: { id: string }[] };
    const refresh = (await client.providers.refreshSnapshot()) as { refreshed: boolean };
    expect(models.models.map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(refresh.refreshed).toBe(true);
  });

  it("resolveDefaultModel issues resolve_default_model and returns the resolved model/provider", async () => {
    const { client, fake } = await makeFacade();
    const resolved = await client.providers.resolveDefaultModel("pi", "/work");
    expect(resolved.type).toBe("resolve_default_model_response");
    expect(resolved.model).toBe("claude-sonnet-5");
    expect(resolved.modelProvider).toBe("anthropic");
    const req = fake.sent.find((m) => m.type === "resolve_default_model");
    expect(req?.provider).toBe("pi");
    expect(req?.cwd).toBe("/work");
  });
});

describe("PiStudioClient — slash-command operations (sprint-037)", () => {
  it("sessionStats issues agent_session_stats_request and returns the mapped payload", async () => {
    const { client, fake } = await makeFacade();
    const created = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const stats = await client.agent(created.agentId).sessionStats();
    expect(stats).toEqual({ sessionId: "s1", totalMessages: 3 });
    expect(fake.sent.find((m) => m.type === "agent_session_stats_request")?.agentId).toBe(
      created.agentId,
    );
  });

  it("compact forwards customInstructions and returns the mapped payload", async () => {
    const { client, fake } = await makeFacade();
    const created = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const result = await client.agent(created.agentId).compact("focus on code");
    expect(result).toEqual({ summary: "compacted", tokensBefore: 1000, estimatedTokensAfter: 100 });
    const req = fake.sent.find((m) => m.type === "agent_compact_request");
    expect(req?.customInstructions).toBe("focus on code");
  });

  it("shake sends the agent id and returns the mapped payload", async () => {
    const { client, fake } = await makeFacade();
    const created = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const result = await client.agent(created.agentId).shake();
    expect(result).toEqual({
      outcome: "shaken",
      shakeId: "shake-1",
      tokensBefore: 84000,
      estimatedTokensAfter: 31000,
      regions: 12,
    });
    const req = fake.sent.find((m) => m.type === "agent_shake_request");
    expect(req?.agentId).toBe(created.agentId);
  });

  describe("compact timeout", () => {
    it("outlives the default RPC timeout", async () => {
      vi.useFakeTimers();
      try {
        const { outcome, release } = await withHeldCompactReply();
        await vi.advanceTimersByTimeAsync(COMPACT_TIMEOUT_MS - 1000);
        release();
        expect(await outcome).toEqual({
          value: { summary: "compacted", tokensBefore: 1000, estimatedTokensAfter: 100 },
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("still gives up after COMPACT_TIMEOUT_MS, with an operation error rather than a dead socket", async () => {
      vi.useFakeTimers();
      try {
        const { outcome } = await withHeldCompactReply();
        await vi.advanceTimersByTimeAsync(COMPACT_TIMEOUT_MS + 1);
        expect(await outcome).toEqual({ error: expect.any(RpcTimeoutError) });
      } finally {
        vi.useRealTimers();
      }
    });
  });
  it("newSession, switchSession, fork, forkMessages, clone, setSessionName, exportHtml, setModel, cycleModel, lastAssistantText all issue their correlated RPC with agentId", async () => {
    const { client, fake } = await makeFacade();
    const created = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const handle = client.agent(created.agentId);

    await handle.newSession();
    await handle.switchSession("/tmp/other.jsonl");
    await handle.fork("e1");
    await handle.forkMessages();
    await handle.clone();
    await handle.setSessionName("my-feature");
    await handle.exportHtml("/tmp/out.html");
    await handle.setModel("anthropic", "claude-sonnet-4-20250514");
    await handle.cycleModel();
    await handle.lastAssistantText();

    const types = fake.sent.map((m) => m.type);
    expect(types).toEqual(
      expect.arrayContaining([
        "agent_new_session_request",
        "agent_switch_session_request",
        "agent_fork_request",
        "agent_fork_messages_request",
        "agent_clone_request",
        "agent_set_session_name_request",
        "agent_export_html_request",
        "agent_set_model_request",
        "agent_cycle_model_request",
        "agent_last_assistant_text_request",
      ]),
    );
    for (const m of fake.sent) {
      if (m.type?.toString().startsWith("agent_") && m.type !== "create_agent_request") {
        expect(m.agentId, `${m.type} carries agentId`).toBe(created.agentId);
      }
    }
    expect(fake.sent.find((m) => m.type === "agent_switch_session_request")?.sessionPath).toBe(
      "/tmp/other.jsonl",
    );
    expect(fake.sent.find((m) => m.type === "agent_fork_request")?.entryId).toBe("e1");
    expect(fake.sent.find((m) => m.type === "agent_set_session_name_request")?.name).toBe(
      "my-feature",
    );
    expect(fake.sent.find((m) => m.type === "agent_export_html_request")?.outputPath).toBe(
      "/tmp/out.html",
    );
    const setModelReq = fake.sent.find((m) => m.type === "agent_set_model_request");
    expect(setModelReq?.provider).toBe("anthropic");
    expect(setModelReq?.modelId).toBe("claude-sonnet-4-20250514");
  });
});

describe("PiStudioClient — command discovery (sprint-040)", () => {
  it("listCommands issues agent_list_commands_request with agentId and returns the commands payload", async () => {
    const { client, fake } = await makeFacade();
    const created = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const payload = await client.agent(created.agentId).listCommands();
    expect(payload.commands.map((c) => c.name)).toEqual(["fix-tests", "skill:brave-search"]);
    expect(payload.commands[0]?.source).toBe("prompt");
    expect(payload.commands[0]?.scope).toBe("project");
    expect(fake.sent.find((m) => m.type === "agent_list_commands_request")?.agentId).toBe(
      created.agentId,
    );
  });
});
describe("PiStudioClient — thinking-level pair (sprint-070)", () => {
  it("setThinking issues agent_set_thinking_request and resolves to the EFFECTIVE level from the response", async () => {
    const { client, fake } = await makeFacade();
    const created = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const payload = await client.agent(created.agentId).setThinking("high");
    // The scripted daemon clamps every request to `medium` — the SDK must surface the
    // response's level, not echo the request.
    expect(payload).toEqual({ agentId: created.agentId, level: "medium" });
    const req = fake.sent.find((m) => m.type === "agent_set_thinking_request");
    expect(req?.agentId).toBe(created.agentId);
    expect(req?.level).toBe("high");
  });

  it("listThinkingLevels issues agent_thinking_levels_request and returns the levels payload", async () => {
    const { client, fake } = await makeFacade();
    const created = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    const payload = await client.agent(created.agentId).listThinkingLevels();
    expect(payload).toEqual({
      agentId: created.agentId,
      levels: ["off", "low", "medium", "high"],
    });
    expect(fake.sent.find((m) => m.type === "agent_thinking_levels_request")?.agentId).toBe(
      created.agentId,
    );
  });
});
describe("PiStudioClient — extension pack actions (sprint-057)", () => {
  it("listExtensionPacks sends extension_packs_list_request and returns the parsed response payload unchanged", async () => {
    const { client, fake } = await makeFacade();
    const payload = await client.listExtensionPacks();
    expect(payload.autoSync).toBe(true);
    expect(payload.selected).toEqual(["swe"]);
    expect(payload.packs).toHaveLength(2);
    const sent = fake.sent.find((m) => m.type === "extension_packs_list_request");
    expect(sent).toBeDefined();
    expect(sent).toEqual({ type: "extension_packs_list_request", requestId: expect.any(String) });
  });

  it("setExtensionPacks sends extension_packs_set_request with packs array", async () => {
    const { client, fake } = await makeFacade();
    const payload = await client.setExtensionPacks(["swe"]);
    expect(payload.ok).toBe(true);
    const sent = fake.sent.find((m) => m.type === "extension_packs_set_request");
    expect(sent).toBeDefined();
    expect(sent).toEqual({
      type: "extension_packs_set_request",
      requestId: expect.any(String),
      packs: ["swe"],
    });
  });

  it("syncExtensionPacks sends extension_packs_set_request with no packs key at all (not packs: [])", async () => {
    const { client, fake } = await makeFacade();
    const payload = await client.syncExtensionPacks();
    expect(payload.ok).toBe(true);
    const sent = fake.sent.find((m) => m.type === "extension_packs_set_request");
    expect(sent).toBeDefined();
    expect(sent).not.toHaveProperty("packs");
    expect(sent).toEqual({
      type: "extension_packs_set_request",
      requestId: expect.any(String),
    });
  });

  it("opts.timeoutMs reaches request()'s third parameter; omitting it names the sync timeout", async () => {
    const { client, daemon } = await makeFacade();
    const spy = vi.spyOn(daemon, "request");

    await client.setExtensionPacks(["swe"], { timeoutMs: 90_000 });
    expect(spy).toHaveBeenLastCalledWith(
      "extension_packs_set_request",
      expect.objectContaining({ packs: ["swe"] }),
      90_000,
    );

    await client.syncExtensionPacks({ timeoutMs: 120_000 });
    expect(spy).toHaveBeenLastCalledWith(
      "extension_packs_set_request",
      expect.objectContaining({}),
      120_000,
    );

    await client.setExtensionPacks(["swe"]);
    expect(spy).toHaveBeenLastCalledWith(
      "extension_packs_set_request",
      expect.objectContaining({ packs: ["swe"] }),
      EXTENSION_PACKS_SYNC_TIMEOUT_MS,
    );
  });

  it("an ok:false response (unknown slug) resolves as data, never throws — a UI can render error", async () => {
    const { client } = await makeFacade();
    const payload = await client.setExtensionPacks(["unknown"]);
    expect(payload.ok).toBe(false);
    expect(payload.error).toBe("unknown pack: unknown");
    expect(payload.report).toBeUndefined();
  });
});

describe("PiStudioClient — viewer settings (sprint-073)", () => {
  it("hasViewerSettingsCapability reflects the daemon's viewerSettings flag", async () => {
    const { client: withFlag } = await makeFacade({ features: { viewerSettings: true } });
    expect(withFlag.hasViewerSettingsCapability()).toBe(true);

    const { client: withoutFlag } = await makeFacade({ features: { providersSnapshot: true } });
    expect(withoutFlag.hasViewerSettingsCapability()).toBe(false);
  });

  it("getViewerSettings sends viewer_settings_get_request and returns the response's settings document", async () => {
    const { client, fake } = await makeFacade();
    const settings = await client.getViewerSettings();
    expect(settings).toEqual({ version: 1, viewers: {} });
    const sent = fake.sent.find((m) => m.type === "viewer_settings_get_request");
    expect(sent).toEqual({ type: "viewer_settings_get_request", requestId: expect.any(String) });
  });

  it("setViewerSettings sends viewer_settings_set_request carrying the patch verbatim and returns the effective document", async () => {
    const { client, fake } = await makeFacade();
    const settings = await client.setViewerSettings({ molviewer: { enabled: false } });
    expect(settings.viewers).toEqual({ molviewer: { enabled: false } });
    const sent = fake.sent.find((m) => m.type === "viewer_settings_set_request");
    expect(sent).toEqual({
      type: "viewer_settings_set_request",
      requestId: expect.any(String),
      patch: { molviewer: { enabled: false } },
    });
  });

  it("onViewerSettingsUpdate fires only for viewer_settings_update pushes; unsubscribe stops delivery", async () => {
    const { client, fake } = await makeFacade();
    const seen: unknown[] = [];
    const unsubscribe = client.onViewerSettingsUpdate((settings) => seen.push(settings));

    fake.push({ type: "agent_update", agentId: "a1", status: "idle" });
    fake.push({
      type: "viewer_settings_update",
      settings: { version: 1, viewers: { molviewer: { enabled: true } } },
    });
    await flushProviderAuthMicrotasks();
    expect(seen).toEqual([{ version: 1, viewers: { molviewer: { enabled: true } } }]);

    unsubscribe();
    fake.push({
      type: "viewer_settings_update",
      settings: { version: 1, viewers: { molviewer: { enabled: false } } },
    });
    await flushProviderAuthMicrotasks();
    expect(seen).toHaveLength(1);
  });
});

describe("PiStudioClient — context settings", () => {
  it("getContextSettings / setContextSettings return the response's compaction document", async () => {
    const { client, fake } = await makeFacade();
    expect((await client.getContextSettings()).methodOrder).toBe("shake_then_summarize");
    const next = await client.setContextSettings({ thresholdPercent: 70 });
    expect(next.thresholdPercent).toBe(70);
    expect(fake.sent.find((m) => m.type === "context_settings_set_request")).toEqual({
      type: "context_settings_set_request",
      requestId: expect.any(String),
      compaction: { thresholdPercent: 70 },
    });
  });

  it("onContextSettingsUpdate fires only for context_settings_update pushes; unsubscribe stops delivery", async () => {
    const { client, fake } = await makeFacade();
    const seen: unknown[] = [];
    const unsubscribe = client.onContextSettingsUpdate((c) => seen.push(c));
    const compaction = {
      enabled: false,
      methodOrder: "summarize_only",
      thresholdPercent: 80,
      thresholdTokens: -1,
    };
    fake.push({ type: "agent_update", agentId: "a1", status: "idle" });
    fake.push({ type: "context_settings_update", compaction });
    await flushProviderAuthMicrotasks();
    expect(seen).toEqual([compaction]);
    unsubscribe();
    fake.push({ type: "context_settings_update", compaction });
    await flushProviderAuthMicrotasks();
    expect(seen).toHaveLength(1);
  });
});

describe("PiStudioClient — daemon update", () => {
  it("hasDaemonUpdateCapability reflects the daemonUpdate flag", async () => {
    const { client: withFlag } = await makeFacade({ features: { daemonUpdate: true } });
    expect(withFlag.hasDaemonUpdateCapability()).toBe(true);
    const { client: withoutFlag } = await makeFacade({ features: { providersSnapshot: true } });
    expect(withoutFlag.hasDaemonUpdateCapability()).toBe(false);
  });

  it("getDaemonUpdateStatus sends daemon_update_status_request and returns the status", async () => {
    const { client, fake } = await makeFacade();
    const status = await client.getDaemonUpdateStatus();
    expect(status.currentVersion).toBe("0.0.130");
    expect(fake.sent.find((m) => m.type === "daemon_update_status_request")).toEqual({
      type: "daemon_update_status_request",
      requestId: expect.any(String),
    });
  });

  it("checkDaemonUpdate sends daemon_update_check_request with a 30 s timeout", async () => {
    const { client, daemon, fake } = await makeFacade();
    const spy = vi.spyOn(daemon, "request");
    const status = await client.checkDaemonUpdate();
    expect(status.checkedAt).toBe(1);
    expect(spy).toHaveBeenLastCalledWith("daemon_update_check_request", {}, 30_000);
    expect(fake.sent.some((m) => m.type === "daemon_update_check_request")).toBe(true);
  });

  it("applyDaemonUpdate resolves a refusal as data, never throws", async () => {
    const { client, fake } = await makeFacade();
    await expect(client.applyDaemonUpdate()).resolves.toEqual({
      ok: false,
      error: "cannot_update",
    });
    expect(fake.sent.find((m) => m.type === "daemon_update_apply_request")).toEqual({
      type: "daemon_update_apply_request",
      requestId: expect.any(String),
    });
  });

  it("setDaemonUpdateAutoCheck carries enabled and returns the new status", async () => {
    const { client, fake } = await makeFacade();
    const status = await client.setDaemonUpdateAutoCheck(false);
    expect(status.autoCheck).toBe(false);
    expect(fake.sent.find((m) => m.type === "daemon_update_set_auto_check_request")).toEqual({
      type: "daemon_update_set_auto_check_request",
      requestId: expect.any(String),
      enabled: false,
    });
  });

  it("onDaemonUpdateStatus fires only for daemon_update_status pushes; unsubscribe stops delivery", async () => {
    const { client, fake } = await makeFacade();
    const seen: unknown[] = [];
    const unsubscribe = client.onDaemonUpdateStatus((status) => seen.push(status));
    const status = {
      currentVersion: "0.0.130",
      installKind: "npm-global",
      autoCheck: true,
      state: { kind: "idle" },
    };

    fake.push({ type: "agent_update", agentId: "a1", status: "idle" });
    fake.push({ type: "daemon_update_status", status });
    await flushProviderAuthMicrotasks();
    expect(seen).toEqual([status]);

    unsubscribe();
    fake.push({ type: "daemon_update_status", status });
    await flushProviderAuthMicrotasks();
    expect(seen).toHaveLength(1);
  });
});

describe("PiStudioClient — skills (sprint-075)", () => {
  it("hasSkillsCapability reflects the daemon's skills flag", async () => {
    const { client: withFlag } = await makeFacade({ features: { skills: true } });
    expect(withFlag.hasSkillsCapability()).toBe(true);

    const { client: withoutFlag } = await makeFacade({ features: { providersSnapshot: true } });
    expect(withoutFlag.hasSkillsCapability()).toBe(false);
  });

  it("listSkills sends skills_list_request and resolves the typed response", async () => {
    const { client, fake } = await makeFacade();
    const payload = await client.listSkills();
    expect(payload.ok).toBe(true);
    expect(payload.skills).toEqual([
      {
        name: "brave-search",
        path: "/home/u/.pi/agent/skills/brave-search",
        enabled: true,
        origin: "agent_dir",
        originLabel: "User",
        removable: true,
      },
    ]);
    const sent = fake.sent.find((m) => m.type === "skills_list_request");
    expect(sent).toEqual({ type: "skills_list_request", requestId: expect.any(String) });
  });

  it("setSkillEnabled sends skills_set_enabled_request with path/enabled and resolves the typed response", async () => {
    const { client, fake } = await makeFacade();
    const payload = await client.setSkillEnabled("/home/u/.pi/agent/skills/brave-search", false);
    expect(payload.ok).toBe(true);
    expect(payload.skills[0]).toMatchObject({
      path: "/home/u/.pi/agent/skills/brave-search",
      enabled: false,
    });
    const sent = fake.sent.find((m) => m.type === "skills_set_enabled_request");
    expect(sent).toEqual({
      type: "skills_set_enabled_request",
      requestId: expect.any(String),
      path: "/home/u/.pi/agent/skills/brave-search",
      enabled: false,
    });
  });

  it("setSkillCategories sends skills_set_categories_request with source/enabled and resolves the typed response", async () => {
    const { client, fake } = await makeFacade();
    const payload = await client.setSkillCategories("npm:pi-pack", { qm: false, md: true });
    expect(payload.ok).toBe(true);
    const sent = fake.sent.find((m) => m.type === "skills_set_categories_request");
    expect(sent).toEqual({
      type: "skills_set_categories_request",
      requestId: expect.any(String),
      source: "npm:pi-pack",
      enabled: { qm: false, md: true },
    });
  });

  it("onSkillsChanged fires only for skills_changed pushes; unsubscribe stops delivery", async () => {
    const { client, fake } = await makeFacade();
    const seen: string[] = [];
    const unsubscribe = client.onSkillsChanged((reason) => seen.push(reason));

    fake.push({ type: "agent_update", agentId: "a1", status: "idle" });
    fake.push({ type: "skills_changed", reason: "mutation" });
    await flushProviderAuthMicrotasks();
    expect(seen).toEqual(["mutation"]);

    unsubscribe();
    fake.push({ type: "skills_changed", reason: "external" });
    await flushProviderAuthMicrotasks();
    expect(seen).toHaveLength(1);
  });

  it("onExtensionPacksChanged fires only for its broadcast; unsubscribe stops delivery", async () => {
    const { client, fake } = await makeFacade();
    const seen: string[] = [];
    const unsubscribe = client.onExtensionPacksChanged((reason) => seen.push(reason));

    fake.push({ type: "skills_changed", reason: "mutation" });
    fake.push({ type: "extension_packs_changed", reason: "selection" });
    await flushProviderAuthMicrotasks();
    expect(seen).toEqual(["selection"]);

    unsubscribe();
    fake.push({ type: "extension_packs_changed", reason: "sync_finished" });
    await flushProviderAuthMicrotasks();
    expect(seen).toHaveLength(1);
  });

  it("removeSkill sends skills_remove_request with path and the REMOVE_SKILL_TIMEOUT_MS timeout", async () => {
    const { client, daemon, fake } = await makeFacade();
    const spy = vi.spyOn(daemon, "request");
    const payload = await client.removeSkill("/home/u/.pi/agent/skills/brave-search");
    expect(payload.ok).toBe(true);
    const sent = fake.sent.find((m) => m.type === "skills_remove_request");
    expect(sent).toEqual({
      type: "skills_remove_request",
      requestId: expect.any(String),
      path: "/home/u/.pi/agent/skills/brave-search",
    });
    expect(spy).toHaveBeenLastCalledWith(
      "skills_remove_request",
      { path: "/home/u/.pi/agent/skills/brave-search" },
      REMOVE_SKILL_TIMEOUT_MS,
    );
  });

  it("installPiPackage sends the field's text verbatim; the daemon parses it", async () => {
    const { client, fake } = await makeFacade();
    await client.installPiPackage("pi install npm:pi-deltabox");
    expect(fake.sent.find((m) => m.type === "pi_packages_install_request")).toEqual({
      type: "pi_packages_install_request",
      requestId: expect.any(String),
      source: "pi install npm:pi-deltabox",
    });
  });

  it("setPiPackageEnabled sends the listed source and the wanted state", async () => {
    const { client, fake } = await makeFacade();
    await client.setPiPackageEnabled("npm:pi-deltabox", false);
    expect(fake.sent.find((m) => m.type === "pi_packages_set_enabled_request")).toEqual({
      type: "pi_packages_set_enabled_request",
      requestId: expect.any(String),
      source: "npm:pi-deltabox",
      enabled: false,
    });
  });

  it("updateAllSkills sends skills_update_all_request with no payload and the UPDATE_ALL_SKILLS_TIMEOUT_MS timeout", async () => {
    const { client, daemon, fake } = await makeFacade();
    const spy = vi.spyOn(daemon, "request");
    const payload = await client.updateAllSkills();
    expect(payload.ok).toBe(true);
    expect(payload.results).toEqual([{ target: "agent-skills", ok: true }]);
    const sent = fake.sent.find((m) => m.type === "skills_update_all_request");
    expect(sent).toEqual({ type: "skills_update_all_request", requestId: expect.any(String) });
    expect(spy).toHaveBeenLastCalledWith(
      "skills_update_all_request",
      {},
      UPDATE_ALL_SKILLS_TIMEOUT_MS,
    );
  });
  it("previewSkillSource sends skills_preview_request with source and the PREVIEW_SKILL_SOURCE_TIMEOUT_MS timeout", async () => {
    const { client, daemon, fake } = await makeFacade();
    const spy = vi.spyOn(daemon, "request");
    const payload = await client.previewSkillSource("vercel-labs/agent-skills");
    expect(payload.ok).toBe(true);
    expect(payload.kind).toBe("skills_repo");
    expect(payload.skills).toEqual([
      {
        name: "code-review",
        description: "Review a diff",
        relPath: "skills/code-review",
        valid: true,
        exists: false,
      },
    ]);
    const sent = fake.sent.find((m) => m.type === "skills_preview_request");
    expect(sent).toEqual({
      type: "skills_preview_request",
      requestId: expect.any(String),
      source: "vercel-labs/agent-skills",
    });
    expect(spy).toHaveBeenLastCalledWith(
      "skills_preview_request",
      { source: "vercel-labs/agent-skills" },
      PREVIEW_SKILL_SOURCE_TIMEOUT_MS,
    );
  });

  it("installSkills sends skills_install_request with source/skills/replace and the INSTALL_SKILLS_TIMEOUT_MS timeout", async () => {
    const { client, daemon, fake } = await makeFacade();
    const spy = vi.spyOn(daemon, "request");
    const payload = await client.installSkills({
      source: "vercel-labs/agent-skills",
      skills: ["code-review"],
      replace: true,
    });
    expect(payload.ok).toBe(true);
    expect(payload.results).toEqual([{ target: "vercel-labs/agent-skills", ok: true }]);
    const sent = fake.sent.find((m) => m.type === "skills_install_request");
    expect(sent).toEqual({
      type: "skills_install_request",
      requestId: expect.any(String),
      source: "vercel-labs/agent-skills",
      skills: ["code-review"],
      replace: true,
    });
    expect(spy).toHaveBeenLastCalledWith(
      "skills_install_request",
      { source: "vercel-labs/agent-skills", skills: ["code-review"], replace: true },
      INSTALL_SKILLS_TIMEOUT_MS,
    );
  });

  it("installSkills omits skills/replace when not provided", async () => {
    const { client, fake } = await makeFacade();
    await client.installSkills({ source: "npm:some-pack" });
    const sent = fake.sent.find((m) => m.type === "skills_install_request");
    expect(sent).toEqual({
      type: "skills_install_request",
      requestId: expect.any(String),
      source: "npm:some-pack",
    });
  });

  it("detectSkillSource is re-exported from the client package (sprint-077/task-006)", () => {
    expect(detectSkillSource("npm:some-pack")).toEqual({
      kind: "pi_npm",
      normalized: "npm:some-pack",
    });
    expect(detectSkillSource("not a valid source")).toBeNull();
  });
});

describe("PiStudioClient — MCP servers (sprint-201/task-005)", () => {
  it("hasMcpServersCapability reflects the daemon's mcpServers flag", async () => {
    const { client: withFlag } = await makeFacade({ features: { mcpServers: true } });
    expect(withFlag.hasMcpServersCapability()).toBe(true);
    const { client: withoutFlag } = await makeFacade({ features: {} });
    expect(withoutFlag.hasMcpServersCapability()).toBe(false);
  });

  it("listMcpServers sends mcp_servers_list_request and resolves the typed response", async () => {
    const { client, fake } = await makeFacade();
    const response: McpServersListResponse = await client.listMcpServers();
    expect(response.ok).toBe(true);
    expect(response.configPath).toBe("/home/u/.pi/agent/mcp.json");
    expect(response.autoEnableCodemode).toBe(true);
    const view: McpServerView | undefined = response.servers?.[0];
    expect(view).toMatchObject({
      name: "github",
      entryHash: "sha256-github",
      headers: { Authorization: { kind: "reference", value: "Bearer ${GITHUB_TOKEN}" } },
    });
    expect(fake.sent.find((m) => m.type === "mcp_servers_list_request")).toEqual({
      type: "mcp_servers_list_request",
      requestId: expect.any(String),
    });
  });

  it("saveMcpServer sends the request fields; a refusal resolves with its error", async () => {
    const { client, fake } = await makeFacade();
    const req: SaveMcpServerRequest = {
      name: "github",
      mode: "add",
      entry: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] },
      keepSecrets: { env: ["GITHUB_TOKEN"] },
    };
    const saved = await client.saveMcpServer(req);
    expect(saved.ok).toBe(true);
    expect(saved.servers?.[0]?.name).toBe("github");
    expect(fake.sent.find((m) => m.type === "mcp_servers_save_request")).toEqual({
      type: "mcp_servers_save_request",
      requestId: expect.any(String),
      ...req,
    });

    const refused = await client.saveMcpServer({
      ...req,
      name: "taken",
      mode: "replace",
      expectedHash: "stale-hash",
    });
    expect(refused).toMatchObject({
      ok: false,
      error: "stale",
      message: "mcp.json changed since it was listed",
    });
  });

  it("patchMcpServer sends name/expectedHash/enabled/exposure; a refusal resolves with its error", async () => {
    const { client, fake } = await makeFacade();
    const patched = await client.patchMcpServer({
      name: "github",
      expectedHash: "sha256-github",
      enabled: false,
      exposure: null,
    });
    expect(patched.ok).toBe(true);
    expect(patched.servers?.[0]?.enabled).toBe(false);
    const sent = fake.sent.find((m) => m.type === "mcp_servers_patch_request");
    expect(sent).toEqual({
      type: "mcp_servers_patch_request",
      requestId: expect.any(String),
      name: "github",
      expectedHash: "sha256-github",
      enabled: false,
      exposure: null,
    });

    const refused = await client.patchMcpServer({ name: "gone", expectedHash: "h" });
    expect(refused).toMatchObject({ ok: false, error: "not_found" });
  });

  it("removeMcpServer sends name/expectedHash/signOut; a refusal resolves with its error", async () => {
    const { client, fake } = await makeFacade();
    const removed = await client.removeMcpServer({
      name: "github",
      expectedHash: "sha256-github",
      signOut: true,
    });
    expect(removed.ok).toBe(true);
    expect(fake.sent.find((m) => m.type === "mcp_servers_remove_request")).toEqual({
      type: "mcp_servers_remove_request",
      requestId: expect.any(String),
      name: "github",
      expectedHash: "sha256-github",
      signOut: true,
    });

    const refused = await client.removeMcpServer({
      name: "gone",
      expectedHash: "h",
      signOut: false,
    });
    expect(refused).toMatchObject({ ok: false, error: "not_found" });
  });

  it("importMcpServers sends servers/replace; a refusal resolves with its error", async () => {
    const { client, fake } = await makeFacade();
    const imported = await client.importMcpServers({
      servers: { github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] } },
      replace: { existing: "sha256-existing" },
    });
    expect(imported.ok).toBe(true);
    expect(fake.sent.find((m) => m.type === "mcp_servers_import_request")).toEqual({
      type: "mcp_servers_import_request",
      requestId: expect.any(String),
      servers: { github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] } },
      replace: { existing: "sha256-existing" },
    });

    const refused = await client.importMcpServers({
      servers: { taken: { command: "npx" } },
      replace: {},
    });
    expect(refused).toMatchObject({ ok: false, error: "exists" });
  });

  it("setMcpServerOptions sends autoEnableCodemode, including null", async () => {
    const { client, fake } = await makeFacade();
    const on = await client.setMcpServerOptions({ autoEnableCodemode: true });
    expect(on).toMatchObject({ ok: true, autoEnableCodemode: true });
    expect(fake.sent.find((m) => m.type === "mcp_servers_set_options_request")).toEqual({
      type: "mcp_servers_set_options_request",
      requestId: expect.any(String),
      autoEnableCodemode: true,
    });

    const cleared = await client.setMcpServerOptions({ autoEnableCodemode: null });
    expect(cleared.ok).toBe(true);
    expect(cleared.autoEnableCodemode).toBeUndefined();
    const sent = fake.sent.filter((m) => m.type === "mcp_servers_set_options_request");
    expect(sent.at(-1)).toEqual({
      type: "mcp_servers_set_options_request",
      requestId: expect.any(String),
      autoEnableCodemode: null,
    });
  });

  it("signOutMcpServer sends name; a refusal resolves with its error", async () => {
    const { client, fake } = await makeFacade();
    const signedOut = await client.signOutMcpServer("github");
    expect(signedOut.ok).toBe(true);
    expect(fake.sent.find((m) => m.type === "mcp_servers_sign_out_request")).toEqual({
      type: "mcp_servers_sign_out_request",
      requestId: expect.any(String),
      name: "github",
    });

    const refused = await client.signOutMcpServer("no-oauth");
    expect(refused).toMatchObject({ ok: false, error: "not_oauth" });
  });

  it("getMcpServerStatus sends the status request with the 100 s timeout and forwards refresh", async () => {
    const { client, daemon, fake } = await makeFacade();
    const spy = vi.spyOn(daemon, "request");
    expect(MCP_STATUS_TIMEOUT_MS).toBe(100_000);

    const cached = await client.getMcpServerStatus();
    expect(cached.ok).toBe(true);
    const status: McpStatusSnapshot | undefined = cached.status;
    expect(status).toMatchObject({
      state: "ready",
      servers: [{ name: "github", state: "connected", tools: [{ name: "search" }] }],
      configErrors: [],
    });
    expect(spy).toHaveBeenLastCalledWith("mcp_servers_status_request", {}, MCP_STATUS_TIMEOUT_MS);

    const opts: GetMcpServerStatusOptions = { refresh: true };
    const refreshed = await client.getMcpServerStatus(opts);
    expect(refreshed.status?.checkedAt).toBe(1_700_000_001_000);
    expect(spy).toHaveBeenLastCalledWith(
      "mcp_servers_status_request",
      { refresh: true },
      MCP_STATUS_TIMEOUT_MS,
    );
    expect(
      fake.sent.find((m) => m.type === "mcp_servers_status_request" && m.refresh === true),
    ).toBeDefined();
  });

  it("getMcpServerStatus outlives the 1 s default and gives up at MCP_STATUS_TIMEOUT_MS", async () => {
    vi.useFakeTimers();
    try {
      const { client, fake } = await makeFacade();
      const deliver = fake.transport.onMessage;
      const held: string[] = [];
      fake.transport.onMessage = (data) => {
        if (typeof data === "string" && data.includes("mcp_servers_status_response")) {
          held.push(data);
        } else {
          deliver?.(data);
        }
      };
      const outcome = client.getMcpServerStatus({ refresh: true }).then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      await vi.advanceTimersByTimeAsync(MCP_STATUS_TIMEOUT_MS - 1000);
      held.forEach((frame) => deliver?.(frame));
      expect(await outcome).toEqual({ value: expect.objectContaining({ ok: true }) });

      const timedOut = client.getMcpServerStatus().then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      await vi.advanceTimersByTimeAsync(MCP_STATUS_TIMEOUT_MS + 1);
      expect(await timedOut).toEqual({ error: expect.any(RpcTimeoutError) });
    } finally {
      vi.useRealTimers();
    }
  });

  it("onMcpServersChanged fires only for mcp_servers_changed; unsubscribe stops delivery", async () => {
    const { client, fake } = await makeFacade();
    const seen: string[] = [];
    const unsubscribe = client.onMcpServersChanged((reason) => seen.push(reason));

    fake.push({
      type: "mcp_servers_status_update",
      status: { state: "none", servers: [], configErrors: [] },
    });
    fake.push({ type: "mcp_servers_changed", reason: "mutation" });
    await flushProviderAuthMicrotasks();
    expect(seen).toEqual(["mutation"]);

    unsubscribe();
    fake.push({ type: "mcp_servers_changed", reason: "mutation" });
    await flushProviderAuthMicrotasks();
    expect(seen).toHaveLength(1);
  });

  it("onMcpServerStatusUpdate fires only for mcp_servers_status_update; unsubscribe stops delivery", async () => {
    const { client, fake } = await makeFacade();
    const seen: McpStatusSnapshot[] = [];
    const unsubscribe = client.onMcpServerStatusUpdate((status) => seen.push(status));

    fake.push({ type: "mcp_servers_changed", reason: "mutation" });
    const snapshot: McpStatusSnapshot = {
      state: "unavailable",
      reason: "timeout",
      checkedAt: 42,
      durationMs: 90_000,
      servers: [],
      configErrors: [],
    };
    fake.push({ type: "mcp_servers_status_update", status: snapshot });
    await flushProviderAuthMicrotasks();
    expect(seen).toEqual([snapshot]);

    unsubscribe();
    fake.push({ type: "mcp_servers_status_update", status: { ...snapshot, state: "ready" } });
    await flushProviderAuthMicrotasks();
    expect(seen).toHaveLength(1);
  });

  it("MCP facade members, timeout constant and types are reachable from the package root", async () => {
    expect(clientIndex.MCP_STATUS_TIMEOUT_MS).toBe(MCP_STATUS_TIMEOUT_MS);
    expect(clientIndex.MCP_SIGN_OUT_TIMEOUT_MS).toBe(MCP_SIGN_OUT_TIMEOUT_MS);
    for (const name of [
      "hasMcpServersCapability",
      "listMcpServers",
      "saveMcpServer",
      "patchMcpServer",
      "removeMcpServer",
      "importMcpServers",
      "setMcpServerOptions",
      "signOutMcpServer",
      "getMcpServerStatus",
      "onMcpServersChanged",
      "onMcpServerStatusUpdate",
    ] as const) {
      expect(typeof clientIndex.PiStudioClient.prototype[name]).toBe("function");
    }
    // Type-level reachability: these protocol/client types come through `./index.js`'s exports.
    const response: clientIndex.McpServersListResponse = {
      type: "mcp_servers_list_response",
      requestId: "r",
      ok: true,
    };
    const view: clientIndex.McpServerView = {
      name: "n",
      entryHash: "h",
      transport: "stdio",
      valid: true,
      enabled: true,
    };
    const secret: clientIndex.SecretView = { kind: "set" };
    const status: clientIndex.McpStatusSnapshot = { state: "none", servers: [], configErrors: [] };
    expect([response.ok, view.valid, secret.kind, status.state]).toEqual([
      true,
      true,
      "set",
      "none",
    ]);
  });
});

// Deterministic microtask drain — no real wall-clock wait. The scripted daemon delivers every
// message via `queueMicrotask`, and the SDK's own event handling is synchronous once a message is
// delivered; a handful of chained ticks comfortably drains any nesting this harness produces.
async function flushProviderAuthMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

describe("PiStudioClient — provider auth remote login (sprint-065/task-001)", () => {
  const flush = flushProviderAuthMicrotasks;

  it("hasProviderAuthCapability reflects the daemon's providerAuth flag; nothing is sent when it is false", async () => {
    const { client: withFlag } = await makeFacade();
    expect(withFlag.hasProviderAuthCapability()).toBe(true);

    const { client: withoutFlag, fake } = await makeFacade({
      features: { providersSnapshot: true },
    });
    expect(withoutFlag.hasProviderAuthCapability()).toBe(false);
    expect(fake.sent.some((m) => String(m.type).startsWith("provider_auth_"))).toBe(false);
  });

  it("listProviderAuth returns the provider list on ok:true", async () => {
    const { client, fake } = await makeFacade();
    const listPromise = client.listProviderAuth();
    await flush();
    const req = fake.sent.find((m) => m.type === "provider_auth_list_request");
    expect(req).toBeDefined();
    fake.push({
      type: "provider_auth_list_response",
      requestId: req?.requestId,
      payload: {
        ok: true,
        providers: [{ id: "openai", name: "OpenAI", authTypes: ["api_key"], configured: false }],
      },
    });
    const providers = await listPromise;
    expect(providers).toHaveLength(1);
    expect(providers[0]?.id).toBe("openai");
  });

  it("listProviderAuth throws ProviderAuthError on a payload-level ok:false (never a silent empty list)", async () => {
    const { client, fake } = await makeFacade();
    const listPromise = client.listProviderAuth();
    await flush();
    const req = fake.sent.find((m) => m.type === "provider_auth_list_request");
    fake.push({
      type: "provider_auth_list_response",
      requestId: req?.requestId,
      payload: { ok: false, error: "boom" },
    });
    await expect(listPromise).rejects.toThrow("boom");
  });

  it("logoutProvider reports stillConfigured", async () => {
    const { client, fake } = await makeFacade();
    const logoutPromise = client.logoutProvider("openai");
    await flush();
    const req = fake.sent.find((m) => m.type === "provider_auth_logout_request");
    expect(req?.provider).toBe("openai");
    fake.push({
      type: "provider_auth_logout_response",
      requestId: req?.requestId,
      payload: { ok: true, stillConfigured: true },
    });
    expect(await logoutPromise).toEqual({ stillConfigured: true });
  });

  it("secret-prompt round-trip: prompt resolves, respond is sent, done ok:true settles the promise", async () => {
    const { client, fake } = await makeFacade();
    const seen: unknown[] = [];
    const loginPromise = client.loginProvider(
      "openai",
      "api_key",
      {
        prompt: async (p) => {
          seen.push(p);
          return "sk-test-123";
        },
      },
      undefined,
    );
    await flush();
    const loginReq = fake.sent.find((m) => m.type === "provider_auth_login_request");
    expect(loginReq).toMatchObject({ provider: "openai", authType: "api_key" });
    fake.push({
      type: "provider_auth_login_response",
      requestId: loginReq?.requestId,
      payload: { ok: true, flowId: "flow-1" },
    });
    await flush();
    fake.push({
      type: "provider_auth_flow_event",
      flowId: "flow-1",
      event: { kind: "prompt", promptId: "p1", promptKind: "secret", message: "Enter API key" },
    });
    await flush();
    expect(seen).toEqual([
      {
        promptId: "p1",
        promptKind: "secret",
        message: "Enter API key",
        placeholder: undefined,
        options: undefined,
        // Every prompt carries the per-prompt cancellation signal a view needs to retire its input
        // when `prompt_cancelled` arrives out of band (see `ProviderAuthPromptUi.signal`).
        signal: expect.any(AbortSignal),
      },
    ]);
    expect(seen[0]?.signal?.aborted).toBe(false);
    const respondReq = fake.sent.find((m) => m.type === "provider_auth_respond_request");
    expect(respondReq).toMatchObject({ flowId: "flow-1", promptId: "p1", value: "sk-test-123" });
    fake.push({
      type: "provider_auth_respond_response",
      requestId: respondReq?.requestId,
      payload: { ok: true },
    });
    fake.push({
      type: "provider_auth_flow_event",
      flowId: "flow-1",
      event: { kind: "done", ok: true },
    });
    expect(await loginPromise).toEqual({ ok: true });
    // Never let a secret value leak into a presentation event.
    expect(JSON.stringify(seen)).not.toContain("sk-test-123");
  });

  it("a flow event delivered before the login response is buffered and still reaches the caller", async () => {
    const { client, fake } = await makeFacade();
    const promptsSeen: string[] = [];
    const loginPromise = client.loginProvider("openai", "api_key", {
      prompt: async (p) => {
        promptsSeen.push(p.promptId);
        return "value";
      },
    });
    await flush();
    const loginReq = fake.sent.find((m) => m.type === "provider_auth_login_request");
    // The daemon starts the flow the instant it handles the login RPC — push the flow event
    // BEFORE the login response, simulating that race.
    fake.push({
      type: "provider_auth_flow_event",
      flowId: "flow-2",
      event: { kind: "prompt", promptId: "p-early", promptKind: "text", message: "early" },
    });
    await flush();
    expect(promptsSeen).toEqual([]); // buffered — flowId not yet known
    fake.push({
      type: "provider_auth_login_response",
      requestId: loginReq?.requestId,
      payload: { ok: true, flowId: "flow-2" },
    });
    await flush();
    expect(promptsSeen).toEqual(["p-early"]); // drained the instant flowId is learned
    const respondReq = fake.sent.find((m) => m.type === "provider_auth_respond_request");
    fake.push({
      type: "provider_auth_respond_response",
      requestId: respondReq?.requestId,
      payload: { ok: true },
    });
    fake.push({
      type: "provider_auth_flow_event",
      flowId: "flow-2",
      event: { kind: "done", ok: true },
    });
    await loginPromise;
  });

  it("prompt_cancelled retires the pending prompt out of band; the flow continues and a later done settles the call", async () => {
    const { client, fake } = await makeFacade();
    const seenSignals: AbortSignal[] = [];
    const loginPromise = client.loginProvider("openai", "oauth", {
      // Never resolves on its own — only the daemon's out-of-band `prompt_cancelled` retires it
      // (an OAuth callback answered it a different way). The view's notice is the prompt's own
      // signal, which is why it is captured here.
      prompt: (prompt) => {
        if (prompt.signal) seenSignals.push(prompt.signal);
        return new Promise<string>(() => {});
      },
    });
    await flush();
    const loginReq = fake.sent.find((m) => m.type === "provider_auth_login_request");
    fake.push({
      type: "provider_auth_login_response",
      requestId: loginReq?.requestId,
      payload: { ok: true, flowId: "flow-3" },
    });
    await flush();
    fake.push({
      type: "provider_auth_flow_event",
      flowId: "flow-3",
      event: { kind: "prompt", promptId: "p-manual", promptKind: "manual_code", message: "code?" },
    });
    await flush();
    expect(seenSignals).toHaveLength(1);
    expect(seenSignals[0]?.aborted).toBe(false);
    // A stale/non-matching id is a no-op.
    fake.push({
      type: "provider_auth_flow_event",
      flowId: "flow-3",
      event: { kind: "prompt_cancelled", promptId: "stale-id" },
    });
    await flush();
    expect(seenSignals[0]?.aborted).toBe(false);
    fake.push({
      type: "provider_auth_flow_event",
      flowId: "flow-3",
      event: { kind: "prompt_cancelled", promptId: "p-manual" },
    });
    await flush();
    // The view's only notice that its input is dead — without it a `manual_code` field stays on
    // screen after the OAuth callback already won the race.
    expect(seenSignals[0]?.aborted).toBe(true);
    // Cancelling the SPECIFIC prompt must not cancel the whole flow.
    expect(fake.sent.some((m) => m.type === "provider_auth_cancel_request")).toBe(false);
    fake.push({
      type: "provider_auth_flow_event",
      flowId: "flow-3",
      event: { kind: "done", ok: true },
    });
    expect(await loginPromise).toEqual({ ok: true });
  });

  it("opts.signal abort sends provider_auth_cancel_request; the promise still settles from done ok:false", async () => {
    const { client, fake } = await makeFacade();
    const controller = new AbortController();
    const loginPromise = client.loginProvider(
      "openai",
      "api_key",
      { prompt: async () => "unused" },
      { signal: controller.signal },
    );
    await flush();
    const loginReq = fake.sent.find((m) => m.type === "provider_auth_login_request");
    fake.push({
      type: "provider_auth_login_response",
      requestId: loginReq?.requestId,
      payload: { ok: true, flowId: "flow-4" },
    });
    await flush();
    controller.abort();
    await flush();
    const cancelReq = fake.sent.find((m) => m.type === "provider_auth_cancel_request");
    expect(cancelReq?.flowId).toBe("flow-4");
    fake.push({
      type: "provider_auth_flow_event",
      flowId: "flow-4",
      event: { kind: "done", ok: false, error: "cancelled" },
    });
    expect(await loginPromise).toEqual({ ok: false, error: "cancelled" });
  });

  it("a socket drop mid-flow settles ok:false connection_lost — no hang, no unhandled rejection", async () => {
    const { client, fake } = await makeFacade();
    const loginPromise = client.loginProvider("openai", "api_key", { prompt: async () => "x" });
    await flush();
    const loginReq = fake.sent.find((m) => m.type === "provider_auth_login_request");
    fake.push({
      type: "provider_auth_login_response",
      requestId: loginReq?.requestId,
      payload: { ok: true, flowId: "flow-5" },
    });
    await flush();
    fake.drop();
    expect(await loginPromise).toEqual({ ok: false, error: "connection_lost" });
  });

  it(
    "a respond RPC that times out (peer unreachable but the socket itself stays open — e.g. a " +
      "a daemon that dies behind a proxy) settles ok:false connection_lost — no hang (sprint-065/task-007, " +
      "found live: the daemon's end of the connection had died, but the client's own socket had " +
      "not, so no `onStateChange('closed')` ever fired; only a genuine RPC timeout can detect this)",
    async () => {
      const { client, fake } = await makeFacade();
      const loginPromise = client.loginProvider("openai", "api_key", {
        prompt: async () => "typed-value",
      });
      await flush();
      const loginReq = fake.sent.find((m) => m.type === "provider_auth_login_request");
      fake.push({
        type: "provider_auth_login_response",
        requestId: loginReq?.requestId,
        payload: { ok: true, flowId: "flow-timeout" },
      });
      await flush();
      fake.push({
        type: "provider_auth_flow_event",
        flowId: "flow-timeout",
        event: { kind: "prompt", promptId: "p-timeout", promptKind: "api_key", message: "key?" },
      });
      await flush();
      // Never reply to provider_auth_respond_request — the daemon is unreachable, but nothing closes
      // the transport (`fake.drop()` is deliberately NOT called here; that is the other test above).
      // rpcTimeoutMs is 1000 in this harness; wait past it for the real setTimeout to fire.
      await new Promise((resolve) => setTimeout(resolve, 1100));
      expect(await loginPromise).toEqual({ ok: false, error: "connection_lost" });
      // The best-effort cancel still fires — it just must not be what the flow's own promise waits on.
      expect(fake.sent.some((m) => m.type === "provider_auth_cancel_request")).toBe(true);
    },
  );

  it("events for an unknown/stale flowId are dropped with no callback invocation", async () => {
    const { client, fake } = await makeFacade();
    const seen: unknown[] = [];
    const loginPromise = client.loginProvider("openai", "api_key", {
      prompt: async () => "x",
      onEvent: (e) => seen.push(e),
    });
    await flush();
    const loginReq = fake.sent.find((m) => m.type === "provider_auth_login_request");
    fake.push({
      type: "provider_auth_login_response",
      requestId: loginReq?.requestId,
      payload: { ok: true, flowId: "flow-6" },
    });
    await flush();
    fake.push({
      type: "provider_auth_flow_event",
      flowId: "some-other-flow",
      event: { kind: "info", message: "not mine" },
    });
    await flush();
    expect(seen).toEqual([]);
    fake.push({
      type: "provider_auth_flow_event",
      flowId: "flow-6",
      event: { kind: "done", ok: true },
    });
    await loginPromise;
  });

  it("a second concurrent loginProvider rejects locally without sending a second login request", async () => {
    const { client, fake } = await makeFacade();
    const first = client.loginProvider("openai", "api_key", { prompt: async () => "x" });
    await flush();
    await expect(
      client.loginProvider("anthropic", "api_key", { prompt: async () => "y" }),
    ).rejects.toThrow(/already in progress/);
    const loginReqs = fake.sent.filter((m) => m.type === "provider_auth_login_request");
    expect(loginReqs).toHaveLength(1);
    const loginReq = loginReqs[0];
    fake.push({
      type: "provider_auth_login_response",
      requestId: loginReq?.requestId,
      payload: { ok: true, flowId: "flow-7" },
    });
    await flush();
    fake.push({
      type: "provider_auth_flow_event",
      flowId: "flow-7",
      event: { kind: "done", ok: true },
    });
    await first;
  });

  it("every subscription is released once the flow settles", async () => {
    const { client, daemon, fake } = await makeFacade();
    const internals = daemon as unknown as {
      sessionHandlers: Set<unknown>;
      stateHandlers: Set<unknown>;
    };
    const sessionHandlersBefore = internals.sessionHandlers.size;
    const stateHandlersBefore = internals.stateHandlers.size;

    const loginPromise = client.loginProvider("openai", "api_key", { prompt: async () => "x" });
    await flush();
    expect(internals.sessionHandlers.size).toBe(sessionHandlersBefore + 1);
    expect(internals.stateHandlers.size).toBe(stateHandlersBefore + 1);

    const loginReq = fake.sent.find((m) => m.type === "provider_auth_login_request");
    fake.push({
      type: "provider_auth_login_response",
      requestId: loginReq?.requestId,
      payload: { ok: true, flowId: "flow-8" },
    });
    await flush();
    fake.push({
      type: "provider_auth_flow_event",
      flowId: "flow-8",
      event: { kind: "done", ok: true },
    });
    await loginPromise;

    expect(internals.sessionHandlers.size).toBe(sessionHandlersBefore);
    expect(internals.stateHandlers.size).toBe(stateHandlersBefore);
  });
});

describe("PiStudioClient — extension UI SDK surface (sprint-067/task-001)", () => {
  const flush = flushProviderAuthMicrotasks;

  it("all five facade members and the four guards/error class are reachable from the package root", () => {
    const client = new PiStudioClient(
      new DaemonClient({
        url: "ws://mock/ws",
        clientId: "c1",
        clientType: "cli",
        transport: makeScriptedDaemon().transport,
      }),
    );
    expect(typeof client.onAgentUiRequest).toBe("function");
    expect(typeof client.onAgentUiResolved).toBe("function");
    expect(typeof client.respondToUi).toBe("function");
    expect(typeof client.listAgentUi).toBe("function");
    expect(typeof client.extensionUiAvailable).toBe("function");
    expect(clientIndex.isAgentUiRequest).toBe(isAgentUiRequest);
    expect(clientIndex.isAgentUiResolved).toBe(isAgentUiResolved);
    expect(clientIndex.isAgentArchived).toBe(isAgentArchived);
    expect(clientIndex.isAgentDeleted).toBe(isAgentDeleted);
    expect(clientIndex.AgentUiError).toBe(AgentUiError);
  });

  it("extensionUiAvailable() reflects the daemon's extensionUi flag in both directions", async () => {
    const { client: withFlag } = await makeFacade({ features: { extensionUi: true } });
    const { client: withoutFlag } = await makeFacade({ features: {} });
    expect(withFlag.extensionUiAvailable()).toBe(true);
    expect(withoutFlag.extensionUiAvailable()).toBe(false);
  });

  it("onAgentUiRequest fires once per matching push with a finite local receivedAt, ignores non-matching messages, and stops after unsubscribe", async () => {
    const { client, fake } = await makeFacade({ features: { extensionUi: true } });
    const events: Array<{ requestId: string }> = [];
    const metas: Array<{ receivedAt: number }> = [];
    const unsubscribe = client.onAgentUiRequest((event, meta) => {
      events.push(event as unknown as { requestId: string });
      metas.push(meta);
    });
    fake.push({
      type: "agent_ui_request",
      requestId: "req-1",
      agentId: "agent-1",
      method: "confirm",
      expectsResponse: true,
      payload: { message: "Proceed?" },
      createdAt: Date.now(),
    });
    // Non-matching: missing agentId, and an unrelated type — neither should fire the handler.
    fake.push({ type: "agent_ui_request", requestId: "req-2" });
    fake.push({ type: "agent_update", agentId: "agent-1", status: "idle" });
    await flush();
    expect(events).toHaveLength(1);
    expect(events[0]?.requestId).toBe("req-1");
    expect(metas[0]?.receivedAt).toBeTypeOf("number");
    expect(Number.isFinite(metas[0]?.receivedAt)).toBe(true);

    unsubscribe();
    fake.push({
      type: "agent_ui_request",
      requestId: "req-3",
      agentId: "agent-1",
      method: "confirm",
      expectsResponse: true,
      payload: {},
      createdAt: Date.now(),
    });
    await flush();
    expect(events).toHaveLength(1);
  });

  it("onAgentUiResolved fires only for agent_ui_resolved pushes", async () => {
    const { client, fake } = await makeFacade({ features: { extensionUi: true } });
    const events: unknown[] = [];
    client.onAgentUiResolved((event) => events.push(event));
    fake.push({
      type: "agent_ui_resolved",
      requestId: "req-1",
      agentId: "agent-1",
      reason: "answered",
    });
    fake.push({ type: "agent_update", agentId: "agent-1", status: "idle" });
    await flush();
    expect(events).toHaveLength(1);
  });

  it("respondToUi resolves { ok: true } on { ok: true }", async () => {
    const { client, fake } = await makeFacade({ features: { extensionUi: true } });
    const resultPromise = client.respondToUi("req-1", { confirmed: true });
    await flush();
    const req = fake.sent.find((m) => m.type === "agent_ui_respond_request");
    expect(req?.uiRequestId).toBe("req-1");
    fake.push({
      type: "agent_ui_respond_response",
      requestId: req?.requestId,
      payload: { ok: true },
    });
    await expect(resultPromise).resolves.toEqual({ ok: true });
  });

  it('respondToUi resolves { ok: false, reason: "not_found" } without throwing', async () => {
    const { client, fake } = await makeFacade({ features: { extensionUi: true } });
    const resultPromise = client.respondToUi("req-1", { confirmed: true });
    await flush();
    const req = fake.sent.find((m) => m.type === "agent_ui_respond_request");
    fake.push({
      type: "agent_ui_respond_response",
      requestId: req?.requestId,
      payload: { ok: false, error: "not_found" },
    });
    await expect(resultPromise).resolves.toEqual({ ok: false, reason: "not_found" });
  });

  it("respondToUi forwards an undocumented error string verbatim", async () => {
    const { client, fake } = await makeFacade({ features: { extensionUi: true } });
    const resultPromise = client.respondToUi("req-1", { confirmed: true });
    await flush();
    const req = fake.sent.find((m) => m.type === "agent_ui_respond_request");
    fake.push({
      type: "agent_ui_respond_response",
      requestId: req?.requestId,
      payload: { ok: false, error: "surface_gone_mid_flight" },
    });
    await expect(resultPromise).resolves.toEqual({ ok: false, reason: "surface_gone_mid_flight" });
  });

  it("respondToUi rejects on a transport-level RpcError (domain vs. transport failure stay distinguishable)", async () => {
    const { client, fake } = await makeFacade({ features: { extensionUi: true } });
    const resultPromise = client.respondToUi("req-1", { confirmed: true });
    await flush();
    const req = fake.sent.find((m) => m.type === "agent_ui_respond_request");
    fake.push({ type: "rpc_error", requestId: req?.requestId, message: "boom" });
    await expect(resultPromise).rejects.toThrow("boom");
  });

  it("listAgentUi() throws AgentUiError carrying the daemon's message on payload.ok === false", async () => {
    const { client, fake } = await makeFacade({ features: { extensionUi: true } });
    const listPromise = client.listAgentUi();
    await flush();
    const req = fake.sent.find((m) => m.type === "agent_ui_list_request");
    fake.push({
      type: "agent_ui_list_response",
      requestId: req?.requestId,
      payload: { ok: false, error: "daemon unreachable" },
    });
    await expect(listPromise).rejects.toThrow("daemon unreachable");
    await expect(listPromise).rejects.toBeInstanceOf(AgentUiError);
  });

  it("listAgentUi(agentId) sends agentId; listAgentUi() omits the key entirely", async () => {
    const { client, fake } = await makeFacade({ features: { extensionUi: true } });

    const scoped = client.listAgentUi("agent-1");
    await flush();
    const scopedReq = fake.sent.find((m) => m.type === "agent_ui_list_request");
    expect(scopedReq?.agentId).toBe("agent-1");
    fake.push({
      type: "agent_ui_list_response",
      requestId: scopedReq?.requestId,
      payload: { ok: true, pending: [], surfaces: [] },
    });
    await scoped;

    const all = client.listAgentUi();
    await flush();
    const allReq = fake.sent.filter((m) => m.type === "agent_ui_list_request")[1];
    expect("agentId" in (allReq ?? {})).toBe(false);
    fake.push({
      type: "agent_ui_list_response",
      requestId: allReq?.requestId,
      payload: { ok: true, pending: [], surfaces: [] },
    });
    await all;
  });

  it("isAgentUiRequest / isAgentUiResolved reject a same-type message missing requestId or agentId", () => {
    expect(isAgentUiRequest({ type: "agent_ui_request", requestId: "r1", agentId: "a1" })).toBe(
      true,
    );
    expect(isAgentUiRequest({ type: "agent_ui_request", agentId: "a1" })).toBe(false);
    expect(isAgentUiRequest({ type: "agent_ui_request", requestId: "r1" })).toBe(false);
    expect(isAgentUiResolved({ type: "agent_ui_resolved", requestId: "r1", agentId: "a1" })).toBe(
      true,
    );
    expect(isAgentUiResolved({ type: "agent_ui_resolved", agentId: "a1" })).toBe(false);
    expect(isAgentUiResolved({ type: "agent_ui_resolved", requestId: "r1" })).toBe(false);
  });

  it("isAgentArchived / isAgentDeleted accept their real shapes, reject each other's type, and reject agent_update", () => {
    expect(
      isAgentArchived({
        type: "agent_archived",
        agentId: "a1",
        archivedAt: "2026-08-21T00:00:00Z",
      }),
    ).toBe(true);
    expect(isAgentArchived({ type: "agent_archived", agentId: "a1" })).toBe(true);
    expect(isAgentArchived({ type: "agent_archived" })).toBe(false);
    expect(isAgentDeleted({ type: "agent_deleted", agentId: "a1" })).toBe(true);
    expect(isAgentDeleted({ type: "agent_deleted" })).toBe(false);

    expect(isAgentArchived({ type: "agent_deleted", agentId: "a1" })).toBe(false);
    expect(isAgentDeleted({ type: "agent_archived", agentId: "a1" })).toBe(false);
    expect(isAgentArchived({ type: "agent_update", agentId: "a1", status: "idle" })).toBe(false);
    expect(isAgentDeleted({ type: "agent_update", agentId: "a1", status: "idle" })).toBe(false);
  });
});

describe("PiStudioClient — agent todos SDK surface (sprint-079/task-008)", () => {
  it("hasAgentTodosCapability reflects the daemon's agentTodos flag", async () => {
    const { client: withFlag } = await makeFacade({ features: { agentTodos: true } });
    expect(withFlag.hasAgentTodosCapability()).toBe(true);

    const { client: withoutFlag } = await makeFacade({ features: { providersSnapshot: true } });
    expect(withoutFlag.hasAgentTodosCapability()).toBe(false);
  });

  it("listAgentTodos sends agent_todos_list_request and resolves the snapshot on success", async () => {
    const { client, fake } = await makeFacade({ features: { agentTodos: true } });
    const promise = client.listAgentTodos("agent-1");
    const sent = fake.sent.find((m) => m.type === "agent_todos_list_request");
    expect(sent).toEqual({
      type: "agent_todos_list_request",
      requestId: expect.any(String),
      agentId: "agent-1",
    });
    fake.push({
      type: "agent_todos_list_response",
      requestId: sent?.requestId,
      snapshot: { agentId: "agent-1", seq: 1, tasks: [] },
    });
    await expect(promise).resolves.toEqual({ agentId: "agent-1", seq: 1, tasks: [] });
  });

  it("listAgentTodos rejects with a typed AgentTodosError carrying the server's error code on {ok:false}", async () => {
    const { client, fake } = await makeFacade({ features: { agentTodos: true } });
    const promise = client.listAgentTodos("missing-agent");
    const sent = fake.sent.find((m) => m.type === "agent_todos_list_request");
    fake.push({
      type: "agent_todos_list_response",
      requestId: sent?.requestId,
      ok: false,
      error: "not_found",
    });
    await expect(promise).rejects.toThrow(AgentTodosError);
    await expect(promise).rejects.toMatchObject({ code: "not_found" });
  });

  it("listAgentTodos rejects with AgentTodosError on a malformed success (no snapshot, no ok:false)", async () => {
    const { client, fake } = await makeFacade({ features: { agentTodos: true } });
    const promise = client.listAgentTodos("agent-1");
    const sent = fake.sent.find((m) => m.type === "agent_todos_list_request");
    fake.push({
      type: "agent_todos_list_response",
      requestId: sent?.requestId,
    });
    await expect(promise).rejects.toThrow(AgentTodosError);
  });

  it("onAgentTodosUpdate fires only for agent_todos_update pushes and stops after unsubscribe", async () => {
    const { client, fake } = await makeFacade({ features: { agentTodos: true } });
    const seen: Array<{ agentId: string; seq: number }> = [];
    const unsubscribe = client.onAgentTodosUpdate((snapshot) =>
      seen.push({ agentId: snapshot.agentId, seq: snapshot.seq }),
    );

    fake.push({ type: "agent_update", agentId: "a1", status: "idle" });
    fake.push({
      type: "agent_todos_update",
      snapshot: { agentId: "agent-1", seq: 1, tasks: [] },
    });
    await flushProviderAuthMicrotasks();
    expect(seen).toEqual([{ agentId: "agent-1", seq: 1 }]);

    unsubscribe();
    fake.push({
      type: "agent_todos_update",
      snapshot: { agentId: "agent-1", seq: 2, tasks: [] },
    });
    await flushProviderAuthMicrotasks();
    expect(seen).toHaveLength(1);
  });

  it("isAgentTodosUpdate accepts the real shape and rejects other types/shapes", () => {
    expect(
      isAgentTodosUpdate({
        type: "agent_todos_update",
        snapshot: { agentId: "agent-1", seq: 1, tasks: [] },
      }),
    ).toBe(true);
    expect(isAgentTodosUpdate({ type: "agent_todos_update" })).toBe(false);
    expect(isAgentTodosUpdate({ type: "agent_update", agentId: "a1", status: "idle" })).toBe(false);
    expect(isAgentTodosUpdate(null)).toBe(false);
  });

  it("all three facade members and the guard/error class are reachable from the package root", () => {
    const client = new PiStudioClient(
      new DaemonClient({
        url: "ws://mock/ws",
        clientId: "c1",
        clientType: "cli",
        transport: makeScriptedDaemon().transport,
      }),
    );
    expect(typeof client.hasAgentTodosCapability).toBe("function");
    expect(typeof client.listAgentTodos).toBe("function");
    expect(typeof client.onAgentTodosUpdate).toBe("function");
    expect(clientIndex.isAgentTodosUpdate).toBe(isAgentTodosUpdate);
    expect(clientIndex.AgentTodosError).toBe(AgentTodosError);
  });
});

/** Spy on the facade's one request path; every request resolves at once with an empty payload. */
async function spiedFacade() {
  const { client, daemon } = await makeFacade();
  const spy = vi.spyOn(daemon, "request").mockResolvedValue({ ok: true, status: {} });
  return { client, daemon, spy };
}

/** A facade whose DaemonClient keeps the SDK's default `rpcTimeoutMs`. */
async function defaultTimeoutFacade() {
  const fake = makeScriptedDaemon();
  const daemon = new DaemonClient({
    url: "ws://mock/ws",
    clientId: "c1",
    clientType: "cli",
    transport: fake.transport,
  });
  await daemon.connect();
  return { client: new PiStudioClient(daemon), daemon, fake };
}

describe("PiStudioClient — per-request timeouts", () => {
  const AGENT_ID = "a1";

  type Call = (client: PiStudioClient, daemon: DaemonClient) => Promise<unknown>;
  const longRequests: Array<[method: string, type: string, call: Call, timeoutMs: number]> = [
    ["compact", "agent_compact_request", (c) => c.agent(AGENT_ID).compact(), COMPACT_TIMEOUT_MS],
    ["shake", "agent_shake_request", (c) => c.agent(AGENT_ID).shake(), SHAKE_TIMEOUT_MS],
    ["interrupt", "interrupt_agent", (c) => c.agent(AGENT_ID).interrupt(), PI_COMMAND_TIMEOUT_MS],
    [
      "newSession",
      "agent_new_session_request",
      (c) => c.agent(AGENT_ID).newSession(),
      PI_COMMAND_TIMEOUT_MS,
    ],
    [
      "switchSession",
      "agent_switch_session_request",
      (c) => c.agent(AGENT_ID).switchSession("/s.jsonl"),
      PI_COMMAND_TIMEOUT_MS,
    ],
    [
      "forceSteer",
      "steer_force_request",
      (c) => c.agent(AGENT_ID).forceSteer("m1"),
      PI_COMMAND_TIMEOUT_MS,
    ],
    ["resume", "resume_agent", (c) => c.agent(AGENT_ID).resume(), SESSION_START_TIMEOUT_MS],
    ["fork", "agent_fork_request", (c) => c.agent(AGENT_ID).fork("e1"), SESSION_START_TIMEOUT_MS],
    [
      "forkMessages",
      "agent_fork_messages_request",
      (c) => c.agent(AGENT_ID).forkMessages(),
      SESSION_START_TIMEOUT_MS,
    ],
    ["clone", "agent_clone_request", (c) => c.agent(AGENT_ID).clone(), SESSION_START_TIMEOUT_MS],
    [
      "listCommands",
      "agent_list_commands_request",
      (c) => c.agent(AGENT_ID).listCommands(),
      SESSION_START_TIMEOUT_MS,
    ],
    [
      "importAgentSession",
      "import_agent_session",
      (_c, d) => importAgentSession(d, { provider: "pi", cwd: "/w", providerHandleId: "h" }),
      SESSION_START_TIMEOUT_MS,
    ],
    [
      "setExtensionPacks",
      "extension_packs_set_request",
      (c) => c.setExtensionPacks(["swe"]),
      EXTENSION_PACKS_SYNC_TIMEOUT_MS,
    ],
    [
      "syncExtensionPacks",
      "extension_packs_set_request",
      (c) => c.syncExtensionPacks(),
      EXTENSION_PACKS_SYNC_TIMEOUT_MS,
    ],
    ["removeSkill", "skills_remove_request", (c) => c.removeSkill("/s"), REMOVE_SKILL_TIMEOUT_MS],
    [
      "updateAllSkills",
      "skills_update_all_request",
      (c) => c.updateAllSkills(),
      UPDATE_ALL_SKILLS_TIMEOUT_MS,
    ],
    [
      "previewSkillSource",
      "skills_preview_request",
      (c) => c.previewSkillSource("o/r"),
      PREVIEW_SKILL_SOURCE_TIMEOUT_MS,
    ],
    [
      "installSkills",
      "skills_install_request",
      (c) => c.installSkills({ source: "o/r", skills: [] }),
      INSTALL_SKILLS_TIMEOUT_MS,
    ],
    [
      "installPiPackage",
      "pi_packages_install_request",
      (c) => c.installPiPackage("npm:x"),
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    ],
    [
      "removePiPackage",
      "pi_packages_remove_request",
      (c) => c.removePiPackage("npm:x"),
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    ],
    [
      "setPiPackageEnabled",
      "pi_packages_set_enabled_request",
      (c) => c.setPiPackageEnabled("npm:x", true),
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    ],
    [
      "saveMcpServer",
      "mcp_servers_save_request",
      (c) => c.saveMcpServer({ name: "n", mode: "add", entry: { command: "node" } }),
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    ],
    [
      "patchMcpServer",
      "mcp_servers_patch_request",
      (c) => c.patchMcpServer({ name: "n", expectedHash: "h" }),
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    ],
    [
      "removeMcpServer",
      "mcp_servers_remove_request",
      (c) => c.removeMcpServer({ name: "n", expectedHash: "h", signOut: false }),
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    ],
    [
      "importMcpServers",
      "mcp_servers_import_request",
      (c) => c.importMcpServers({ servers: { n: { command: "node" } }, replace: {} }),
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    ],
    [
      "setMcpServerOptions",
      "mcp_servers_set_options_request",
      (c) => c.setMcpServerOptions({ autoEnableCodemode: true }),
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    ],
    [
      "signOutMcpServer",
      "mcp_servers_sign_out_request",
      (c) => c.signOutMcpServer("n"),
      MCP_SIGN_OUT_TIMEOUT_MS,
    ],
  ];

  const defaultRequests: Array<[method: string, type: string, call: Call]> = [
    [
      "createAgent",
      "create_agent_request",
      (c) => c.createAgent({ config: { provider: "mock", cwd: "/w" } }),
    ],
    ["send", "send_agent_prompt", (c) => c.agent(AGENT_ID).send("hi")],
    ["steer", "steer_agent_request", (c) => c.agent(AGENT_ID).steer("hi")],
    ["retractSteer", "steer_retract_request", (c) => c.agent(AGENT_ID).retractSteer("m1")],
    ["setModel", "agent_set_model_request", (c) => c.agent(AGENT_ID).setModel("p", "m")],
    ["sessionStats", "agent_session_stats_request", (c) => c.agent(AGENT_ID).sessionStats()],
    ["applyDaemonUpdate", "daemon_update_apply_request", (c) => c.applyDaemonUpdate()],
    ["logoutProvider", "provider_auth_logout_request", (c) => c.logoutProvider("openai")],
    ["listPiPackages", "pi_packages_list_request", (c) => c.listPiPackages()],
  ];

  it.each(longRequests)(
    "%s sends %s with its own timeout",
    async (_method, type, call, timeoutMs) => {
      const { client, daemon, spy } = await spiedFacade();
      await call(client, daemon);
      expect(spy).toHaveBeenLastCalledWith(type, expect.anything(), timeoutMs);
    },
  );

  it.each(defaultRequests)(
    "%s sends %s with the client's default timeout",
    async (_method, type, call) => {
      const { client, daemon, spy } = await spiedFacade();
      await call(client, daemon);
      expect(spy.mock.lastCall?.[0]).toBe(type);
      expect(spy.mock.lastCall?.[2]).toBeUndefined();
    },
  );

  it("every named timeout outlasts the 30 s default", () => {
    for (const timeoutMs of [
      COMPACT_TIMEOUT_MS,
      EXTENSION_PACKS_SYNC_TIMEOUT_MS,
      INSTALL_SKILLS_TIMEOUT_MS,
      MCP_SIGN_OUT_TIMEOUT_MS,
      MCP_STATUS_TIMEOUT_MS,
      PI_COMMAND_TIMEOUT_MS,
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
      PREVIEW_SKILL_SOURCE_TIMEOUT_MS,
      REMOVE_SKILL_TIMEOUT_MS,
      SESSION_START_TIMEOUT_MS,
      SHAKE_TIMEOUT_MS,
      UPDATE_ALL_SKILLS_TIMEOUT_MS,
      WORKTREE_TIMEOUT_MS,
    ]) {
      expect(timeoutMs).toBeGreaterThan(DEFAULT_RPC_TIMEOUT_MS);
    }
  });

  describe("with the real clock rules", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("a provider login that runs two minutes does not time out", async () => {
      const { client, fake } = await defaultTimeoutFacade();
      const login = client.loginProvider("openai", "oauth", { prompt: async () => "x" });
      await flushProviderAuthMicrotasks();
      const request = fake.sent.find((m) => m.type === "provider_auth_login_request");
      fake.push({
        type: "provider_auth_login_response",
        requestId: request?.requestId,
        payload: { ok: true, flowId: "flow-1" },
      });
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      fake.push({
        type: "provider_auth_flow_event",
        flowId: "flow-1",
        event: { kind: "done", ok: true },
      });
      expect(await login).toEqual({ ok: true });
    });

    it("a request the daemon never answers fails at the default timeout and the socket stays up", async () => {
      const { client, daemon } = await defaultTimeoutFacade();
      let settled = false;
      const outcome = client.listProviderAuth().then(
        () => {
          settled = true;
          return null;
        },
        (error: unknown) => {
          settled = true;
          return error;
        },
      );
      await vi.advanceTimersByTimeAsync(DEFAULT_RPC_TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await outcome).toBeInstanceOf(RpcTimeoutError);
      expect(daemon.state).toBe("open");
    });
  });
});

const sentOf = (fake: { sent: Array<Record<string, unknown>> }, type: string) =>
  fake.sent.filter((m) => m.type === type);

describe("PiStudioClient — steering controls", () => {
  it("retractSteer sends agentId and messageId and resolves with the answer", async () => {
    const { client, daemon } = await makeFacade();
    const answer = { ok: true, text: "hi" };
    const spy = vi.spyOn(daemon, "request").mockResolvedValue(answer);
    await expect(client.agent("a1").retractSteer("m1")).resolves.toBe(answer);
    expect(spy).toHaveBeenCalledWith("steer_retract_request", { agentId: "a1", messageId: "m1" });
  });

  it("forceSteer sends the messageId, and none for the oldest", async () => {
    const { client, daemon } = await makeFacade();
    const answer = { ok: false, reason: "busy", text: "t" };
    const spy = vi.spyOn(daemon, "request").mockResolvedValue(answer);
    await expect(client.agent("a1").forceSteer("m1")).resolves.toBe(answer);
    expect(spy).toHaveBeenLastCalledWith(
      "steer_force_request",
      { agentId: "a1", messageId: "m1" },
      PI_COMMAND_TIMEOUT_MS,
    );
    await client.agent("a1").forceSteer();
    const params = spy.mock.lastCall?.[1] as Record<string, unknown>;
    expect(params.messageId).toBeUndefined();
  });
});
const tick = () => new Promise((r) => setTimeout(r, 5));

async function agentWithRows(rows = 3) {
  const facade = await makeFacade();
  const { agentId } = await facade.client.createAgent({
    config: { provider: "mock", cwd: "/w" },
    labels: {},
  });
  for (let i = 1; i <= rows; i++) facade.fake.emit(agentId, { kind: "reasoning", text: `r${i}` });
  return { ...facade, agentId };
}

describe("PiStudioClient — timeline.subscribe subscribes on the daemon", () => {
  it("two local subscribers cause one request; a later onSnapshot subscriber asks for itself, and its snapshot precedes later frames", async () => {
    const { client, fake, agentId } = await agentWithRows();
    const order: string[] = [];
    const first = client.agent(agentId).timeline.subscribe(() => order.push("first-frame"));
    const second = client.agent(agentId).timeline.subscribe(() => order.push("second-frame"));
    await Promise.all([first.ready, second.ready]);
    expect(sentOf(fake, "agent_stream_subscribe_request")).toHaveLength(1);

    const snapshots: AgentStreamSnapshot[] = [];
    const third = client.agent(agentId).timeline.subscribe(() => order.push("third-frame"), {
      limit: 2,
      onSnapshot: (snapshot) => {
        snapshots.push(snapshot);
        order.push("snapshot");
      },
    });
    expect(sentOf(fake, "agent_stream_subscribe_request")).toHaveLength(2);
    await third.ready;
    fake.emit(agentId, { kind: "reasoning", text: "r4" });
    await tick();

    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({ seqStart: 2, seqEnd: 3, hasOlder: true });
    expect(snapshots[0]?.items).toHaveLength(2);
    // The request carried the largest limit among the local subscribers.
    expect(sentOf(fake, "agent_stream_subscribe_request")[1]).toMatchObject({ limit: 2 });
    expect(order).toEqual(["snapshot", "first-frame", "second-frame", "third-frame"]);
  });

  it("drops a frame whose seq the snapshot already covers", async () => {
    const { client, fake, agentId } = await agentWithRows();
    const seen: unknown[] = [];
    const subscription = client
      .agent(agentId)
      .timeline.subscribe((_e, meta) => seen.push(meta.seq));
    await subscription.ready; // the answer's seqEnd is 3
    for (const seq of [2, 3, 4]) {
      fake.push({ type: "agent_stream", agentId, event: { kind: "reasoning" }, seq });
    }
    fake.push({ type: "agent_stream", agentId, event: { kind: "queue_state" } }); // live-only: no seq
    await tick();
    expect(seen).toEqual([4, undefined]);
  });

  it("subscribes again after the connection opens again, with what it saw; unchanged calls no onSnapshot, a page calls each", async () => {
    const { client, daemon, fake, agentId } = await agentWithRows();
    const a: AgentStreamSnapshot[] = [];
    const b: AgentStreamSnapshot[] = [];
    const subscriptions = [a, b].map((into) =>
      client.agent(agentId).timeline.subscribe(() => {}, {
        limit: 10,
        onSnapshot: (snapshot) => into.push(snapshot),
      }),
    );
    await Promise.all(subscriptions.map((s) => s.ready));
    fake.emit(agentId, { kind: "reasoning", text: "live" }); // seq 4, seen live
    await tick();
    a.length = 0;
    b.length = 0;

    fake.drop();
    await daemon.connect();
    await tick();
    const resubscribed = sentOf(fake, "agent_stream_subscribe_request").at(-1);
    expect(resubscribed).toMatchObject({ agentId });
    expect(resubscribed?.known).toEqual({ timelineId: "tl-agent-1-1", seqEnd: 4 });
    expect(a).toEqual([]);
    expect(b).toEqual([]);

    // A row recorded while the connection was down: the next resubscription gets a page.
    fake.drop();
    fake.emit(agentId, { kind: "reasoning", text: "while away" });
    await daemon.connect();
    await tick();
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(a[0]).toMatchObject({ timelineId: "tl-agent-1-1", seqEnd: 5 });
    expect(fake.subscribed()).toEqual([agentId]);
  });

  it("a refusal rejects ready with AgentStreamError and the handler never fires", async () => {
    const { client, fake } = await makeFacade();
    const handler = vi.fn();
    const subscription = client.agent("ghost").timeline.subscribe(handler);
    await expect(subscription.ready).rejects.toBeInstanceOf(AgentStreamError);
    await expect(subscription.ready).rejects.toMatchObject({ code: "not_found" });
    fake.push({ type: "agent_stream", agentId: "ghost", event: { kind: "reasoning" } });
    await tick();
    expect(handler).not.toHaveBeenCalled();
    // The refused subscription is gone: nothing to undo on the daemon.
    subscription.unsubscribe();
    expect(sentOf(fake, "agent_stream_unsubscribe_request")).toEqual([]);
  });

  it("only the last unsubscribe ends the daemon subscription", async () => {
    const { client, fake, agentId } = await agentWithRows(0);
    const a = client.agent(agentId).timeline.subscribe(() => {});
    const b = client.agent(agentId).timeline.subscribe(() => {});
    await Promise.all([a.ready, b.ready]);

    a.unsubscribe();
    a.unsubscribe();
    expect(sentOf(fake, "agent_stream_unsubscribe_request")).toEqual([]);
    b.unsubscribe();
    expect(sentOf(fake, "agent_stream_unsubscribe_request")).toHaveLength(1);
    expect(sentOf(fake, "agent_stream_unsubscribe_request")[0]).toMatchObject({ agentId });
    await tick();
    expect(fake.subscribed()).toEqual([]);

    // A new subscriber starts a new daemon subscription.
    const c = client.agent(agentId).timeline.subscribe(() => {});
    await c.ready;
    expect(sentOf(fake, "agent_stream_subscribe_request")).toHaveLength(2);
  });

  it("a subscription made before the connection opens is requested once it opens", async () => {
    const fake = makeScriptedDaemon();
    const daemon = new DaemonClient({
      url: "ws://mock/ws",
      clientId: "c1",
      clientType: "cli",
      transport: fake.transport,
      rpcTimeoutMs: 1000,
    });
    const client = new PiStudioClient(daemon);
    const snapshots: AgentStreamSnapshot[] = [];
    const subscription = client.agent("agent-1").timeline.subscribe(() => {}, {
      limit: 5,
      onSnapshot: (snapshot) => snapshots.push(snapshot),
    });
    expect(fake.sent).toEqual([]);
    await daemon.connect();
    const { agentId } = await client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    expect(agentId).toBe("agent-1");
    // The agent did not exist when the subscribe request was answered: refused, not hung.
    await expect(subscription.ready).rejects.toMatchObject({ code: "not_found" });
    expect(snapshots).toEqual([]);
  });
});
