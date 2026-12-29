import { randomUUID } from "node:crypto";

import type { AgentRecord } from "../persistence/entity-schemas.js";
import type { Session } from "../ws/session.js";
import type { HandlerRegistry } from "../ws/router.js";
import type { AgentManager } from "./agent-manager.js";
import type { AgentStreamSubscriptions } from "./agent-stream-subscriptions.js";
import type { AgentClient } from "./provider-contract.js";
import type { AgentService, McpReloadControl } from "./agent-service.js";
import { appendStreamEvent, spawnOrResumeSession } from "./agent-service.js";
import { FIGURES_AGENT_ID_ENV } from "./figure-store.js";
import type { QueueKind } from "./steering-queue.js";
import type { ImageAttachment } from "@av-pi-studio/protocol";

/**
 * Session operations beyond create/first-run (features/agent-sessions.md § Other operations,
 * features/agent-providers.md § Import & resume):
 * - interrupt current turn → `turn_canceled` → `idle`
 * - update config (model/mode/thinking/features/title) without recreating the session
 * - resume a closed session via PersistenceHandle
 * - import a native provider session (seed timeline → publish)
 */

export interface SessionOpsDeps {
  manager: AgentManager;
  resolveClient: (provider: string) => AgentClient;
  service: AgentService;
  broadcast: (sessions: Iterable<Session>, message: unknown) => void;
  /** Who receives each agent's `agent_stream` frames. */
  streams: AgentStreamSubscriptions;
  /** Live-session MCP reloads (`McpReloadControl`, sprint-203/t002): marks the fingerprint a
   *  forced resume spawns/resumes against. */
  mcpReload?: McpReloadControl;
  now?: () => string;
}

export class SessionOperationsService {
  private readonly now: () => string;

  constructor(private readonly deps: SessionOpsDeps) {
    this.now = deps.now ?? (() => new Date().toISOString());
  }

  registerHandlers(registry: HandlerRegistry, getActiveSessions: () => Iterable<Session>): void {
    registry.register("interrupt_agent", (ctx) =>
      this.handleInterrupt(ctx.message as Record<string, unknown>, getActiveSessions),
    );
    registry.register("update_agent", (ctx) =>
      this.handleUpdate(ctx.message as Record<string, unknown>, getActiveSessions),
    );
    registry.register("resume_agent", (ctx) =>
      this.handleResume(ctx.message as Record<string, unknown>, getActiveSessions),
    );
    registry.register("import_agent_session", (ctx) =>
      this.handleImport(ctx.message as Record<string, unknown>, getActiveSessions),
    );
    registry.register("steer_agent_request", (ctx) =>
      this.handleSteer(ctx.message as Record<string, unknown>, "steer"),
    );
    registry.register("follow_up_agent_request", (ctx) =>
      this.handleSteer(ctx.message as Record<string, unknown>, "followUp"),
    );
  }

  private broadcastAll(sessions: Iterable<Session>, msg: unknown): void {
    this.deps.broadcast(sessions, msg);
  }

  /**
   * `interrupt_agent`. A new/switch/clone waiting for MCP reload is canceled before reaching Pi.
   * A turn whose provider session is still starting is canceled
   * (`AgentService.cancelPendingStart`): it settles once, as `turn_canceled` then `idle`, and the
   * start carries on. A turn the provider already has is interrupted there; its `turn_canceled`
   * and its `idle` come from the turn itself. Only an agent with no turn in flight and a status
   * that needs one is healed here.
   */
  async handleInterrupt(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const agentId = msg.agentId as string;
    const managed = this.deps.manager.get(agentId);
    if (!managed) return { type: "interrupt_response", agentId, ok: false };

    if (
      this.deps.service.cancelSessionOperationWait(agentId) ||
      this.deps.service.cancelPendingStart(agentId)
    ) {
      return { type: "interrupt_response", agentId, ok: true };
    }
    const turnInFlight = this.deps.service.hasTurn(agentId);

    if (!managed.session) {
      // No live provider session to interrupt (e.g. a daemon restart that hasn't lazily
      // re-attached one yet — see AgentService.handleSendPrompt). If the record is stuck on a
      // status that requires a session — the same impossible state `AgentManager.recover()`
      // reconciles on boot — self-heal it here too, so Stop can clear a session wedged by an
      // out-of-band restart without waiting for the next one. Already idle/error/closed is a
      // legitimate no-op, and so is a turn in flight: it settles the status itself.
      if (
        !turnInFlight &&
        (managed.record.lastStatus === "running" || managed.record.lastStatus === "initializing")
      ) {
        await this.deps.manager.setStatus(agentId, "idle");
        this.broadcastAll(getSessions(), { type: "agent_update", agentId, status: "idle" });
        return { type: "interrupt_response", agentId, ok: true };
      }
      return { type: "interrupt_response", agentId, ok: false };
    }

    await managed.session.interrupt();
    // The provider session will emit turn_canceled which the session recorder records; the turn
    // (a client's, or one Pi started on its own) settles the status. With no turn in flight (the status is stale) nothing will: force it to
    // idle.
    if (!turnInFlight && managed.record.lastStatus === "running") {
      await this.deps.manager.setStatus(agentId, "idle");
      this.broadcastAll(getSessions(), { type: "agent_update", agentId, status: "idle" });
    }
    return { type: "interrupt_response", agentId, ok: true };
  }

  /**
   * `steer_agent_request` / `follow_up_agent_request` — inject a message into a LIVE turn without
   * starting a new turn (Pi RPC `steer`/`follow_up`, docs/rpc.md). Unlike `send_agent_prompt` this
   * never starts a turn (`AgentService`), never changes agent status, and is only meaningful while the
   * turn is running. We optimistically append the injected text as a `user_message` timeline row so
   * history shows what the user asked for, send Pi the request and, when it queued the message, add it
   * to the agent's queue copy (`manager.queues`, features/steering-queue-controls.md S4–S6): the
   * `queue_update` the clients get then names the message by id. Like every change to the queue it runs
   * one at a time per agent, and Pi's `queue_update` events are held until it ends. A message an input
   * hook handled (`disposition: "handled"`) was never queued: its row is retracted.
   */
  async handleSteer(msg: Record<string, unknown>, kind: QueueKind): Promise<unknown> {
    const responseType = kind === "steer" ? "steer_agent_response" : "follow_up_agent_response";
    const agentId = msg.agentId as string;
    const message = msg.message as string;
    const images = msg.images as ImageAttachment[] | undefined;
    const session = this.deps.manager.get(agentId)?.session;
    if (!session) return { type: responseType, agentId, ok: false };

    const fn = kind === "steer" ? session.steer : session.followUp;
    if (!fn) return { type: responseType, agentId, ok: false };

    // Optimistic user_message row (best-effort — only if a live timeline exists for this turn).
    const timeline = this.deps.manager.timelines.get(agentId);
    const messageId = (msg.clientMessageId as string | undefined) ?? randomUUID();
    const { streams, service } = this.deps;
    const queue = this.deps.manager.queues.of(agentId);

    const ok = await queue.run(
      async () => {
        // The session may have gone while this waited for the changes ahead of it.
        if (this.deps.manager.get(agentId)?.session !== session) return false;
        if (timeline) {
          appendStreamEvent(
            agentId,
            timeline,
            { kind: "user_message", messageId, text: message, images },
            streams,
          );
        }

        const seen = queue.updatesSeen;
        const { disposition } = await fn.call(session, message, images ? { images } : undefined);
        if (disposition === "handled") {
          // An input hook consumed it: nothing was queued and the agent never reads it.
          if (timeline) {
            appendStreamEvent(
              agentId,
              timeline,
              { kind: "user_message_retracted", messageId },
              streams,
            );
          }
          return true;
        }
        if (!timeline) return true;
        // Pi echoes the message when it delivers it; the row above already stands for it.
        service.expectEcho(agentId, message, messageId);
        // Pi's `queue_update` for this message precedes its answer: the recorder holds it once drained.
        await service.recorded(agentId);
        queue.add({
          messageId,
          kind,
          text: message,
          images,
          piText: queue.expandedSince(seen, kind) ?? message,
        });
        return true;
      },
      (update) => {
        if (timeline) appendStreamEvent(agentId, timeline, update, streams);
      },
    );
    return { type: responseType, agentId, ok };
  }

  async handleUpdate(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const agentId = msg.agentId as string;
    const managed = this.deps.manager.get(agentId);
    if (!managed) throw new Error(`unknown agent: ${agentId}`);

    // Apply model/thinking to the live session (if attached).
    let effectiveThinking: string | undefined;
    if (managed.session) {
      if (typeof msg.model === "string") await managed.session.setModel?.(msg.model);
      if (typeof msg.thinkingOptionId === "string") {
        // Same apply-then-effective semantics as `agent_set_thinking_request`
        // (sprint-070/task-003): apply, then persist/broadcast the EFFECTIVE level the
        // provider reports (Pi clamps silently), never the requested one. A provider
        // without `setThinkingOption` keeps the old pin-only behavior.
        if (managed.session.setThinkingOption) {
          await managed.session.setThinkingOption(msg.thinkingOptionId);
          effectiveThinking =
            managed.session.getRuntimeInfo().thinkingLevel ?? msg.thinkingOptionId;
        }
      }
    }

    // Merge into the record only now, after every await above: a model or thinking-level change
    // that landed meanwhile (`agent_set_model_request`, `agent_set_thinking_request`) is already in
    // the record, and a config computed before the awaits would write it back over.
    const record = this.deps.manager.get(agentId)?.record;
    if (!record) throw new Error(`unknown agent: ${agentId}`);
    const title = typeof msg.title === "string" ? msg.title : record.title;
    const labels = (msg.labels as Record<string, string> | undefined) ?? record.labels;
    const config = {
      ...record.config,
      ...(msg.config as Record<string, unknown> | undefined),
    };
    if (effectiveThinking !== undefined) config.thinkingOptionId = effectiveThinking;

    // Persist updated record without recreating the session — actually write it to disk
    // (`$PI_STUDIO_HOME/agents/**.json`), not just mutate the in-memory copy.
    await this.deps.manager.updateRecord(agentId, {
      title,
      labels,
      config: config as AgentRecord["config"],
    });
    this.broadcastAll(getSessions(), {
      type: "agent_update",
      agentId,
      status: managed.record.lastStatus,
      title,
      labels,
      ...(effectiveThinking !== undefined ? { thinkingLevel: effectiveThinking } : {}),
    });
    return { type: "update_agent_response", agentId, ok: true };
  }

  async handleResume(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const agentId = msg.agentId as string;
    // Always spawns/resumes fresh, even over an already-live session (an explicit resume is a
    // deliberate "restart the process" action) — and, for a deferred draft that was never spawned
    // (`record.persistence` absent), first-spawns it and replays its pinned model instead of the
    // old "no persistence handle → rpc_error" behavior (see `spawnOrResumeSession`'s doc comment).
    // Replacing the process under a running turn or compaction would orphan it: refused with `busy`.
    await this.deps.manager.runExclusive(agentId, "session", async () => {
      await spawnOrResumeSession(this.deps, agentId);
      await this.deps.manager.setStatus(agentId, "idle");
    });
    this.broadcastAll(getSessions(), {
      type: "agent_update",
      agentId,
      status: "idle",
    });
    return { type: "resume_agent_response", agentId, ok: true };
  }

  async handleImport(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const provider = (msg.provider as string) ?? "pi";
    const cwd = (msg.cwd as string) ?? ".";
    const providerHandleId = msg.providerHandleId as string;

    const client = this.deps.resolveClient(provider);
    if (!client.importSession) throw new Error(`provider ${provider} does not support import`);

    // The id is minted first: the imported session's process needs it (`show_figure`'s folder).
    const agentId = randomUUID();
    const mcpFingerprint = await this.deps.mcpReload?.beforeSpawn();
    const result = await client.importSession({
      providerHandleId,
      cwd,
      env: { [FIGURES_AGENT_ID_ENV]: agentId },
    });

    if (mcpFingerprint !== undefined) {
      this.deps.mcpReload?.markApplied(result.session, mcpFingerprint);
    }

    // Create the agent record and seed the timeline BEFORE publishing.
    const record: AgentRecord = {
      id: agentId,
      provider,
      cwd,
      createdAt: this.now(),
      updatedAt: this.now(),
      labels: {},
      lastStatus: "idle",
      persistence: result.persistence as unknown as AgentRecord["persistence"],
    };

    await this.deps.manager.add(record);
    this.deps.manager.attachSession(record.id, result.session);

    // Publish only once the agent is ready.
    this.broadcastAll(getSessions(), {
      type: "agent_update",
      agentId: record.id,
      status: "idle",
    });
    return {
      type: "import_agent_session_response",
      agentId: record.id,
      ok: true,
    };
  }
}
