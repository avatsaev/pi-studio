import { DaemonClient } from "../daemon-client.js";
import { PiStudioClient } from "../pistudio-client.js";
import type { Transport } from "../transport.js";

/**
 * Scripted in-memory daemon transport, shared across `pistudio-client.test.ts` (sprint-055+) and
 * `agent-ui-controller.test.ts` (sprint-067/task-003). Speaks just enough of the protocol for the
 * facade/controller tests: completes the handshake, echoes responses correlated by `requestId`,
 * and can push broadcasts or drop the connection on command.
 *
 * `features` is the **live** object read on every `hello` — mutate it in place
 * (`fake.features.extensionUi = true`) before calling `daemon.connect()` again to simulate a
 * reconnect where the daemon-advertised capability set changed.
 */
export interface ScriptedDaemon {
  transport: Transport;
  sent: Array<Record<string, unknown>>;
  features: Record<string, boolean>;
  push: (sessionMessage: Record<string, unknown>) => void;
  /** Simulate the socket dying mid-session (distinct from a clean RPC response). */
  drop: (reason?: string) => void;
  /**
   * End an agent's running turn the way the daemon does: its status becomes `idle` or `error`, and
   * the one `agent_update` that says so is pushed. For `holdTurns` daemons, where no turn settles
   * by itself.
   */
  settle: (agentId: string, status: "idle" | "error") => void;
  /**
   * The daemon records a stream event in the agent's timeline (next `seq`) and, like the real one,
   * sends the `agent_stream` frame only to a connection that subscribed to the agent. Works while
   * the connection is down: the row is recorded, nothing is sent.
   */
  emit: (agentId: string, event: Record<string, unknown>) => void;
  /** The agents the current connection is subscribed to (cleared by a new `hello`). */
  subscribed: () => string[];
}

const MCP_SERVER_VIEW = {
  name: "github",
  entryHash: "sha256-github",
  transport: "http",
  valid: true,
  enabled: true,
  url: "https://mcp.example.com/mcp",
  headers: { Authorization: { kind: "reference", value: "Bearer ${GITHUB_TOKEN}" } },
};

const MCP_STATUS_SNAPSHOT = {
  state: "ready",
  checkedAt: 1_700_000_000_000,
  durationMs: 120,
  servers: [
    {
      name: "github",
      state: "connected",
      tools: [{ name: "search", exposure: "direct" }],
    },
  ],
  configErrors: [],
};

const DAEMON_UPDATE_STATUS = {
  currentVersion: "0.0.130",
  installKind: "npm-global",
  autoCheck: true,
  state: { kind: "available", version: "0.0.131" },
};

/**
 * `holdTurns`: an accepted prompt (`create_agent_request` with an `initialPrompt`, or
 * `send_agent_prompt`) leaves its agent `running` until the test calls `settle()`. Without it the
 * turn streams its rows and settles `idle` by itself.
 */
export function makeScriptedDaemon(opts?: {
  features?: Record<string, boolean>;
  holdTurns?: boolean;
}): ScriptedDaemon {
  const sent: Array<Record<string, unknown>> = [];
  let agentSeq = 0;
  const features = opts?.features ?? { providersSnapshot: true, providerAuth: true };
  const holdTurns = opts?.holdTurns ?? false;
  /** Each agent's status as the daemon would report it (`list_agents_request`). */
  const statuses = new Map<string, string>();
  /** Agents that accepted a prompt: `list_agents_request`'s `hasHistory`. */
  const withHistory = new Set<string>();
  /** Each agent's recorded timeline: an id and the rows (events) with their sequence numbers. */
  const timelines = new Map<string, { id: string; rows: Array<{ seq: number; event: unknown }> }>();
  let timelineGeneration = 0;
  /** Agents the connection subscribed to; a new `hello` is a new daemon session, so it starts empty. */
  const subscribed = new Set<string>();

  function timelineOf(agentId: string): {
    id: string;
    rows: Array<{ seq: number; event: unknown }>;
  } {
    let timeline = timelines.get(agentId);
    if (!timeline) {
      timeline = { id: `tl-${agentId}-${++timelineGeneration}`, rows: [] };
      timelines.set(agentId, timeline);
    }
    return timeline;
  }

  const transport: Transport = {
    onMessage: null,
    onClose: null,
    onError: null,
    isOpen: true,
    connect: () => Promise.resolve(),
    sendBinary: () => {},
    close: () => {},
    sendText: (data) => {
      const frame = JSON.parse(data) as Record<string, unknown>;
      if (frame.type === "hello") {
        subscribed.clear();
        queueMicrotask(() =>
          transport.onMessage?.(
            JSON.stringify({
              type: "status",
              payload: {
                status: "server_info",
                serverId: "srv-mock",
                capabilities: {},
                features,
              },
            }),
          ),
        );
        return;
      }
      if (frame.type === "session") {
        const msg = frame.message as Record<string, unknown>;
        sent.push(msg);
        respond(msg);
      }
    },
  };

  function reply(message: Record<string, unknown>): void {
    queueMicrotask(() => transport.onMessage?.(JSON.stringify({ type: "session", message })));
  }

  function emit(agentId: string, event: Record<string, unknown>): void {
    const timeline = timelineOf(agentId);
    const seq = (timeline.rows.at(-1)?.seq ?? 0) + 1;
    timeline.rows.push({ seq, event });
    if (subscribed.has(agentId)) reply({ type: "agent_stream", agentId, event, seq });
  }

  function settle(agentId: string, status: "idle" | "error"): void {
    statuses.set(agentId, status);
    reply({ type: "agent_update", agentId, status });
  }

  /** What follows the answer to an accepted prompt: `running` is announced, the turn's rows
   *  stream, and unless the turn is held it settles `idle`. */
  function runTurn(agentId: string): void {
    withHistory.add(agentId);
    reply({ type: "agent_update", agentId, status: "running" });
    emit(agentId, { kind: "turn_started" });
    if (holdTurns) return;
    emit(agentId, { kind: "assistant_message", text: "hello from mock" });
    emit(agentId, { kind: "turn_completed" });
    settle(agentId, "idle");
  }

  function respond(msg: Record<string, unknown>): void {
    const requestId = msg.requestId as string;
    // The `provider_auth_*` family is driven manually by each test via `fake.push()` — real
    // flows are ordering-sensitive (buffering-before-response, prompt races), so an automatic
    // reply here would hide exactly the bugs those tests exist to catch.
    if (typeof msg.type === "string" && msg.type.startsWith("provider_auth_")) {
      return;
    }
    switch (msg.type) {
      case "agent_ui_respond_request":
      case "agent_ui_list_request":
      case "agent_todos_list_request":
        // Driven manually by each test via `fake.push()` — the ok/error mix (and, for
        // agent_ui_list_request/agent_todos_list_request, the exact moment the reply lands
        // relative to other pushed events) is exactly what the acceptance criteria
        // differentiate on; an automatic reply would hide it.
        return;
      case "create_agent_request": {
        const agentId = `agent-${++agentSeq}`;
        // Like the daemon, acceptance makes the agent `running` before the answer goes out.
        statuses.set(agentId, msg.initialPrompt ? "running" : "idle");
        reply({ type: "create_agent_response", requestId, payload: { agentId } });
        if (msg.initialPrompt) runTurn(agentId);
        return;
      }
      case "send_agent_prompt": {
        const agentId = String(msg.agentId);
        // Refusals are `rpc_error`s as the daemon's router sends them: code `handler_error`,
        // the reason in the message.
        if (!statuses.has(agentId)) {
          reply({
            type: "rpc_error",
            requestId,
            code: "handler_error",
            message: `unknown agent: ${agentId}`,
          });
          return;
        }
        if (statuses.get(agentId) === "running") {
          reply({
            type: "rpc_error",
            requestId,
            code: "handler_error",
            message: `busy: agent ${agentId} has a turn running`,
          });
          return;
        }
        statuses.set(agentId, "running");
        reply({ type: "agent_prompt_response", requestId, payload: { agentId } });
        runTurn(agentId);
        return;
      }
      case "list_agents_request": {
        // Flat `agents` on the message, as the daemon answers (no schema, no `payload` wrapper).
        reply({
          type: "list_agents_response",
          requestId,
          agents: [...statuses].map(([agentId, status]) => ({
            agentId,
            status,
            cwd: "/w",
            labels: {},
            hasHistory: withHistory.has(agentId),
          })),
        });
        return;
      }
      case "fetch_agent_timeline_request": {
        reply({
          type: "fetch_agent_timeline_response",
          requestId,
          payload: {
            agentId: msg.agentId,
            timelineId: timelineOf(String(msg.agentId)).id,
            items: [{ kind: "assistant_message", text: "hello from mock" }],
            startCursor: "c0",
            endCursor: "c1",
            hasOlder: false,
            hasNewer: false,
            seqStart: 1,
            seqEnd: 1,
          },
        });
        return;
      }
      case "agent_stream_subscribe_request": {
        const agentId = String(msg.agentId);
        if (!statuses.has(agentId)) {
          reply({
            type: "agent_stream_subscribe_response",
            requestId,
            ok: false,
            error: "not_found",
          });
          return;
        }
        const timeline = timelineOf(agentId);
        const seqEnd = timeline.rows.at(-1)?.seq ?? null;
        const known = msg.known as { timelineId: string; seqEnd: number | null } | undefined;
        // The answer and the registration are one step, as on the daemon.
        subscribed.add(agentId);
        if (known && known.timelineId === timeline.id && known.seqEnd === seqEnd) {
          reply({
            type: "agent_stream_subscribe_response",
            requestId,
            ok: true,
            agentId,
            timelineId: timeline.id,
            seqEnd,
            unchanged: true,
          });
          return;
        }
        const limit = typeof msg.limit === "number" ? msg.limit : 0;
        const rows = limit > 0 ? timeline.rows.slice(-limit) : [];
        reply({
          type: "agent_stream_subscribe_response",
          requestId,
          ok: true,
          agentId,
          timelineId: timeline.id,
          // Projected items as the daemon sends them; one `other` item per row (no grouping).
          items: rows.map((row) => ({
            kind: "other",
            sourceSeq: row.seq,
            timestamp: new Date(1_700_000_000_000 + row.seq * 1000).toISOString(),
            event: row.event,
          })),
          seqStart: rows[0]?.seq ?? (seqEnd ?? 0) + 1,
          seqEnd,
          hasOlder: rows.length < timeline.rows.length,
        });
        return;
      }
      case "agent_stream_unsubscribe_request": {
        subscribed.delete(String(msg.agentId));
        reply({ type: "agent_stream_unsubscribe_response", requestId, ok: true });
        return;
      }
      case "update_agent": {
        reply({ type: "update_agent_response", requestId, payload: { ok: true } });
        reply({
          type: "agent_update",
          agentId: msg.agentId,
          title: msg.title,
        });
        return;
      }
      case "agent_session_stats_request": {
        reply({
          type: "agent_session_stats_response",
          requestId,
          payload: { sessionId: "s1", totalMessages: 3 },
        });
        return;
      }
      case "agent_compact_request": {
        reply({
          type: "agent_compact_response",
          requestId,
          payload: { summary: "compacted", tokensBefore: 1000, estimatedTokensAfter: 100 },
        });
        return;
      }
      case "agent_shake_request": {
        reply({
          type: "agent_shake_response",
          requestId,
          payload: {
            outcome: "shaken",
            shakeId: "shake-1",
            tokensBefore: 84000,
            estimatedTokensAfter: 31000,
            regions: 12,
          },
        });
        return;
      }
      case "agent_list_commands_request": {
        reply({
          type: "agent_list_commands_response",
          requestId,
          payload: {
            commands: [
              {
                name: "fix-tests",
                description: "Fix failing tests",
                source: "prompt",
                scope: "project",
                path: "/w/.pi/agent/prompts/fix-tests.md",
              },
              { name: "skill:brave-search", source: "skill", scope: "user" },
            ],
          },
        });
        return;
      }
      case "agent_set_thinking_request": {
        // Mirrors the daemon's effective-level semantics (sprint-070): the scripted fake
        // "clamps" every request down to `medium` so client tests can assert they read the
        // response, not their own request.
        reply({
          type: "agent_set_thinking_response",
          requestId,
          payload: { agentId: msg.agentId, level: "medium" },
        });
        return;
      }
      case "agent_thinking_levels_request": {
        reply({
          type: "agent_thinking_levels_response",
          requestId,
          payload: { agentId: msg.agentId, levels: ["off", "low", "medium", "high"] },
        });
        return;
      }
      case "list_provider_models": {
        reply({
          type: "list_provider_models_response",
          requestId,
          payload: { models: [{ id: "m1" }, { id: "m2" }] },
        });
        return;
      }
      case "providers.snapshot.refresh.request": {
        reply({
          type: "providers.snapshot.refresh.response",
          requestId,
          payload: { refreshed: true },
        });
        return;
      }
      case "resolve_default_model": {
        reply({
          type: "resolve_default_model_response",
          requestId,
          provider: msg.provider,
          model: "claude-sonnet-5",
          modelProvider: "anthropic",
        });
        return;
      }
      case "extension_packs_list_request": {
        // Flat fields on the message — the real wire schema (packages/protocol/src/messages.ts)
        // has no `payload` wrapper for this pair, unlike several older RPCs above.
        reply({
          type: "extension_packs_list_response",
          requestId,
          autoSync: true,
          selected: ["swe"],
          packs: [
            { id: "core", title: "Core", description: "Always-on core pack", packages: [] },
            { id: "swe", title: "Software Engineering", description: "SWE tools", packages: [] },
          ],
          syncInProgress: false,
        });
        return;
      }
      case "extension_packs_set_request": {
        const packs = msg.packs as string[] | undefined;
        if (packs?.includes("unknown")) {
          reply({
            type: "extension_packs_set_response",
            requestId,
            autoSync: true,
            selected: ["swe"],
            packs: [],
            ok: false,
            error: "unknown pack: unknown",
          });
          return;
        }
        reply({
          type: "extension_packs_set_response",
          requestId,
          autoSync: true,
          selected: packs ?? ["swe"],
          packs: [],
          ok: true,
          syncInProgress: false,
          report: {
            at: new Date().toISOString(),
            outcome: "ok",
            installed: [],
            removed: [],
            kept: [],
            failures: [],
          },
        });
        return;
      }
      case "viewer_settings_get_request": {
        reply({
          type: "viewer_settings_get_response",
          requestId,
          payload: { settings: { version: 1, viewers: {} } },
        });
        return;
      }
      case "viewer_settings_set_request": {
        // Echoes the patch verbatim as the "effective document" — sufficient for the facade's
        // pass-through tests; the real merge semantics are tested against the daemon
        // (viewer-settings-rpc.test.ts), not re-tested here.
        reply({
          type: "viewer_settings_set_response",
          requestId,
          payload: { settings: { version: 1, viewers: msg.patch } },
        });
        return;
      }
      case "context_settings_request":
      case "context_settings_set_request": {
        reply({
          type: "context_settings_response",
          requestId,
          payload: {
            compaction: {
              enabled: true,
              methodOrder: "shake_then_summarize",
              thresholdPercent: -1,
              thresholdTokens: -1,
              ...(msg.compaction as object | undefined),
            },
          },
        });
        return;
      }
      case "daemon_update_status_request": {
        reply({
          type: "daemon_update_status_response",
          requestId,
          status: DAEMON_UPDATE_STATUS,
        });
        return;
      }
      case "daemon_update_check_request": {
        reply({
          type: "daemon_update_check_response",
          requestId,
          status: { ...DAEMON_UPDATE_STATUS, checkedAt: 1 },
        });
        return;
      }
      case "daemon_update_apply_request": {
        reply({
          type: "daemon_update_apply_response",
          requestId,
          ok: false,
          error: "cannot_update",
        });
        return;
      }
      case "daemon_update_set_auto_check_request": {
        reply({
          type: "daemon_update_set_auto_check_response",
          requestId,
          status: { ...DAEMON_UPDATE_STATUS, autoCheck: msg.enabled },
        });
        return;
      }
      case "skills_list_request": {
        reply({
          type: "skills_list_response",
          requestId,
          ok: true,
          skills: [
            {
              name: "brave-search",
              path: "/home/u/.pi/agent/skills/brave-search",
              enabled: true,
              origin: "agent_dir",
              originLabel: "User",
              removable: true,
            },
          ],
          packages: [],
        });
        return;
      }
      case "skills_set_enabled_request": {
        reply({
          type: "skills_set_enabled_response",
          requestId,
          ok: true,
          skills: [
            {
              name: "brave-search",
              path: msg.path,
              enabled: msg.enabled,
              origin: "agent_dir",
              originLabel: "User",
              removable: true,
            },
          ],
          packages: [],
        });
        return;
      }
      case "skills_set_categories_request": {
        reply({
          type: "skills_set_categories_response",
          requestId,
          ok: true,
          skills: [],
          packages: [],
        });
        return;
      }
      case "skills_remove_request": {
        reply({
          type: "skills_remove_response",
          requestId,
          ok: true,
          skills: [],
          packages: [],
        });
        return;
      }
      case "skills_update_all_request": {
        reply({
          type: "skills_update_all_response",
          requestId,
          ok: true,
          results: [{ target: "agent-skills", ok: true }],
          skills: [],
          packages: [],
        });
        return;
      }
      case "skills_preview_request": {
        reply({
          type: "skills_preview_response",
          requestId,
          ok: true,
          kind: "skills_repo",
          source: msg.source,
          skills: [
            {
              name: "code-review",
              description: "Review a diff",
              relPath: "skills/code-review",
              valid: true,
              exists: false,
            },
          ],
        });
        return;
      }
      case "skills_install_request": {
        reply({
          type: "skills_install_response",
          requestId,
          ok: true,
          results: [{ target: String(msg.source), ok: true }],
          skills: [],
          packages: [],
        });
        return;
      }
      case "mcp_servers_list_request": {
        reply({
          type: "mcp_servers_list_response",
          requestId,
          ok: true,
          configPath: "/home/u/.pi/agent/mcp.json",
          logPath: "/home/u/.pi/logs/mcp.log",
          servers: [MCP_SERVER_VIEW],
          autoEnableCodemode: true,
          builtinDisabled: false,
        });
        return;
      }
      case "mcp_servers_save_request": {
        // Domain refusals are `ok:false` answers (never `rpc_error`): name `taken` is stale here.
        if (msg.name === "taken") {
          reply({
            type: "mcp_servers_save_response",
            requestId,
            ok: false,
            error: "stale",
            message: "mcp.json changed since it was listed",
          });
          return;
        }
        reply({
          type: "mcp_servers_save_response",
          requestId,
          ok: true,
          servers: [{ ...MCP_SERVER_VIEW, name: msg.name }],
        });
        return;
      }
      case "mcp_servers_patch_request": {
        if (msg.name === "gone") {
          reply({
            type: "mcp_servers_patch_response",
            requestId,
            ok: false,
            error: "not_found",
          });
          return;
        }
        reply({
          type: "mcp_servers_patch_response",
          requestId,
          ok: true,
          servers: [{ ...MCP_SERVER_VIEW, enabled: (msg.enabled as boolean | undefined) ?? true }],
        });
        return;
      }
      case "mcp_servers_remove_request": {
        if (msg.name === "gone") {
          reply({
            type: "mcp_servers_remove_response",
            requestId,
            ok: false,
            error: "not_found",
          });
          return;
        }
        reply({ type: "mcp_servers_remove_response", requestId, ok: true, servers: [] });
        return;
      }
      case "mcp_servers_import_request": {
        const names = Object.keys((msg.servers as Record<string, unknown> | undefined) ?? {});
        if (names.includes("taken")) {
          reply({
            type: "mcp_servers_import_response",
            requestId,
            ok: false,
            error: "exists",
            message: "taken exists; include it in replace",
          });
          return;
        }
        reply({ type: "mcp_servers_import_response", requestId, ok: true, servers: [] });
        return;
      }
      case "mcp_servers_set_options_request": {
        reply({
          type: "mcp_servers_set_options_response",
          requestId,
          ok: true,
          ...(typeof msg.autoEnableCodemode === "boolean"
            ? { autoEnableCodemode: msg.autoEnableCodemode }
            : {}),
        });
        return;
      }
      case "mcp_servers_sign_out_request": {
        if (msg.name === "no-oauth") {
          reply({
            type: "mcp_servers_sign_out_response",
            requestId,
            ok: false,
            error: "not_oauth",
          });
          return;
        }
        reply({ type: "mcp_servers_sign_out_response", requestId, ok: true });
        return;
      }
      case "mcp_servers_status_request": {
        reply({
          type: "mcp_servers_status_response",
          requestId,
          ok: true,
          status: {
            ...MCP_STATUS_SNAPSHOT,
            ...(msg.refresh ? { checkedAt: 1_700_000_001_000 } : {}),
          },
        });
        return;
      }
      default:
        reply({ type: `${String(msg.type)}_response`, requestId, payload: { ok: true } });
    }
  }

  return {
    transport,
    sent,
    features,
    push: (sessionMessage) => reply(sessionMessage),
    drop: (reason = "test drop") => {
      subscribed.clear(); // the daemon session is gone with its socket
      transport.onClose?.(1006, reason);
    },
    settle,
    emit,
    subscribed: () => [...subscribed],
  };
}

export interface ScriptedFacade {
  client: PiStudioClient;
  daemon: DaemonClient;
  fake: ScriptedDaemon;
}

/** Builds a connected `PiStudioClient` over `makeScriptedDaemon`. */
export async function makeFacade(opts?: {
  features?: Record<string, boolean>;
  holdTurns?: boolean;
}): Promise<ScriptedFacade> {
  const fake = makeScriptedDaemon(opts);
  const daemon = new DaemonClient({
    url: "ws://mock/ws",
    clientId: "c1",
    clientType: "cli",
    transport: fake.transport,
    rpcTimeoutMs: 1000,
  });
  await daemon.connect();
  return { client: new PiStudioClient(daemon), daemon, fake };
}
