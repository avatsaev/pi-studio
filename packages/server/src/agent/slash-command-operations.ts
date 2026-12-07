import type { Session } from "../ws/session.js";
import type { HandlerRegistry } from "../ws/router.js";
import type { Logger } from "../logging/logger.js";
import type { AgentManager } from "./agent-manager.js";
import type { AgentStreamSubscriptions } from "./agent-stream-subscriptions.js";
import { appendStreamEvent, ensureSession, timelineFor } from "./agent-service.js";
import type {
  AgentClient,
  AgentCompactResult,
  AgentModelDefinition,
  PersistenceHandle,
} from "./provider-contract.js";
import type { TimelineRow } from "./timeline-store.js";

/**
 * Slash-command operations (sprint-037): Pi built-in commands that have a real Pi RPC equivalent
 * — /session, /compact, /new, /resume, /fork, /clone, /name, /export, /model, /copy — surfaced as
 * their own daemon RPCs. Delegates to the optional `AgentSession` methods added in
 * provider-contract.ts; each is implemented for the `pi` provider (providers/pi/agent.ts) and
 * absent by default elsewhere.
 *
 * Also hosts command *discovery* (sprint-040): `agent_list_commands_request` surfaces Pi's
 * `get_commands` (extension commands, prompt templates, skills) for a live session — a disjoint
 * set from the built-in slash commands above — and the model picker's `list_provider_models`,
 * next to the `set_model` it feeds.
 *
 * Pi's own RPC contract is explicit that TUI-only built-ins (/settings, /hotkeys, etc.) have no
 * RPC equivalent and would not execute if sent via `prompt` — those are intentionally NOT
 * represented here or on the wire (see swe/sprints/sprint-037-agent-slash-commands).
 */

export interface SlashCommandOpsDeps {
  manager: AgentManager;
  resolveClient: (provider: string) => AgentClient;
  broadcast: (sessions: Iterable<Session>, message: unknown) => void;
  /** Who receives each agent's `agent_stream` frames. */
  streams: AgentStreamSubscriptions;
  logger?: Logger;
  /**
   * Called after a fork rebinds the agent's native session and the timeline is reset (the same
   * branch that broadcasts `agent_timeline_reset`). The agent-todos service re-reads the new
   * branch here: the todo list is derived from the session file, which just changed. Not a stream
   * event, so nothing else would tell it.
   */
  onTimelineReset?: (agentId: string) => void;
}

export interface ListProviderModelsResult {
  type: "list_provider_models_response";
  requestId: string;
  provider: string;
  models: AgentModelDefinition[];
}

/** Resolve the live session for `agentId`, or throw an error the router turns into `rpc_error`. */
function requireSession(manager: AgentManager, agentId: string) {
  const managed = manager.get(agentId);
  if (!managed) throw new Error(`unknown agent: ${agentId}`);
  if (!managed.session) throw new Error(`agent ${agentId} has no live session`);
  return managed.session;
}

/** Build a clear, consistent error for a provider that doesn't implement an optional method. */
function unsupported(agentId: string, op: string): Error {
  return new Error(`agent ${agentId}'s provider does not support '${op}'`);
}

export class SlashCommandOperationsService {
  constructor(private readonly deps: SlashCommandOpsDeps) {}

  registerHandlers(registry: HandlerRegistry, getActiveSessions: () => Iterable<Session>): void {
    registry.register("agent_session_stats_request", (ctx) =>
      this.handleSessionStats(ctx.message as Record<string, unknown>),
    );
    registry.register("agent_compact_request", (ctx) =>
      this.handleCompact(ctx.message as Record<string, unknown>, getActiveSessions),
    );
    registry.register("agent_new_session_request", (ctx) =>
      this.handleNewSession(ctx.message as Record<string, unknown>, getActiveSessions),
    );
    registry.register("agent_switch_session_request", (ctx) =>
      this.handleSwitchSession(ctx.message as Record<string, unknown>, getActiveSessions),
    );
    registry.register("agent_fork_request", (ctx) =>
      this.handleFork(ctx.message as Record<string, unknown>, getActiveSessions),
    );
    registry.register("agent_fork_messages_request", (ctx) =>
      this.handleForkMessages(ctx.message as Record<string, unknown>),
    );
    registry.register("agent_clone_request", (ctx) =>
      this.handleClone(ctx.message as Record<string, unknown>, getActiveSessions),
    );
    registry.register("agent_set_session_name_request", (ctx) =>
      this.handleSetSessionName(ctx.message as Record<string, unknown>, getActiveSessions),
    );
    registry.register("agent_export_html_request", (ctx) =>
      this.handleExportHtml(ctx.message as Record<string, unknown>),
    );
    registry.register("list_provider_models", (ctx) =>
      this.handleListProviderModels(ctx.message as Record<string, unknown>, ctx.requestId),
    );
    registry.register("agent_set_model_request", (ctx) =>
      this.handleSetModel(ctx.message as Record<string, unknown>, getActiveSessions),
    );
    registry.register("agent_cycle_model_request", (ctx) =>
      this.handleCycleModel(ctx.message as Record<string, unknown>, getActiveSessions),
    );
    registry.register("agent_last_assistant_text_request", (ctx) =>
      this.handleLastAssistantText(ctx.message as Record<string, unknown>),
    );
    registry.register("agent_list_commands_request", (ctx) =>
      this.handleListCommands(ctx.message as Record<string, unknown>),
    );
    registry.register("agent_set_thinking_request", (ctx) =>
      this.handleSetThinking(ctx.message as Record<string, unknown>, getActiveSessions),
    );
    registry.register("agent_thinking_levels_request", (ctx) =>
      this.handleThinkingLevels(ctx.message as Record<string, unknown>),
    );
  }

  private broadcastAgentUpdate(
    getSessions: () => Iterable<Session>,
    agentId: string,
    extra: Record<string, unknown> = {},
  ): void {
    this.deps.broadcast(getSessions(), { type: "agent_update", agentId, ...extra });
  }

  /** `/session` — read-only, no broadcast needed. `model` is filled in from the session's live
   * runtime info when the provider's own stats payload omits it (sprint-042: makes the periodic
   * stats poll a self-correcting source for the status bar's model segment, covering `/model`
   * cycle and cross-client changes that `agent_update` alone doesn't fully convey). */
  async handleSessionStats(msg: Record<string, unknown>): Promise<unknown> {
    const agentId = msg.agentId as string;
    const session = requireSession(this.deps.manager, agentId);
    if (!session.getSessionStats) throw unsupported(agentId, "get_session_stats");
    const stats = await session.getSessionStats();
    const payload =
      stats.model !== undefined ? stats : { ...stats, model: session.getRuntimeInfo().model };
    return { type: "agent_session_stats_response", payload };
  }

  /**
   * `/compact` — context changed, broadcast.
   *
   * Pi's `compact()` starts with `abort()`, so compacting mid-turn would kill the run and a second
   * concurrent compact would cancel the first: both are refused with `busy` BEFORE anything is
   * resumed or subscribed (`AgentManager.runExclusive`, which also refuses a send, new session,
   * switch, fork, clone or resume while the compaction runs). A record with no live process (every
   * record after a daemon restart) is resumed first — compacting an old, oversized session before
   * continuing it is a primary use.
   *
   * Compaction runs outside any turn, so a turn's subscription is not there to record its
   * `compaction` events: this handler holds its own subscription window for the duration of the
   * call and forwards only `compaction` events through the shared `appendStreamEvent` path.
   */
  async handleCompact(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const agentId = msg.agentId as string;
    if (!this.deps.manager.get(agentId)) throw new Error(`unknown agent: ${agentId}`);
    // The claim covers the resume, the subscription window and the compaction itself.
    return this.deps.manager.runExclusive(agentId, "compaction", () =>
      this.compact(agentId, msg, getSessions),
    );
  }

  private async compact(
    agentId: string,
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const session = await ensureSession(this.deps, agentId);
    if (!session.compact) throw unsupported(agentId, "compact");
    const customInstructions =
      typeof msg.customInstructions === "string" ? msg.customInstructions : undefined;

    const timeline = await timelineFor(this.deps, agentId);

    let openId: string | undefined;
    let terminalSeen = false;
    const unsubscribe = session.subscribe((event) => {
      if (event.kind !== "compaction") return;
      if (event.phase === "started") openId = event.compactionId;
      else terminalSeen = true;
      appendStreamEvent(agentId, timeline, event, this.deps.streams);
    });
    let payload: AgentCompactResult;
    try {
      payload = await session.compact(customInstructions);
    } catch (err) {
      // A started row must never be left without its terminal row (process crash, transport
      // failure). Pi's own failures emit `failed` before throwing, so `terminalSeen` is set then.
      if (openId !== undefined && !terminalSeen) {
        appendStreamEvent(
          agentId,
          timeline,
          {
            kind: "compaction",
            compactionId: openId,
            phase: "failed",
            error: err instanceof Error ? err.message : String(err),
          },
          this.deps.streams,
        );
      }
      throw err;
    } finally {
      unsubscribe();
    }
    this.broadcastAgentUpdate(getSessions, agentId, { compacted: true });
    return { type: "agent_compact_response", payload };
  }

  /**
   * `/new` — starts a fresh session in place; broadcast.
   *
   * `/new`, `/resume`, `/fork` and `/clone` all move the provider onto a DIFFERENT native session
   * file, so the record's persistence handle has to follow: it is what a restarted daemon
   * rehydrates the timeline from and resumes into (`timeline-rpc.ts`, `spawnOrResumeSession`).
   * Leaving the pre-operation handle in place makes the next daemon start silently restore — and
   * continue — the pre-operation conversation.
   */
  async handleNewSession(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const agentId = msg.agentId as string;
    const session = requireSession(this.deps.manager, agentId);
    const newSession = session.newSession?.bind(session);
    if (!newSession) throw unsupported(agentId, "new_session");
    return this.deps.manager.runExclusive(agentId, "session", async () => {
      const payload = await newSession();
      if (!payload.cancelled) {
        await this.deps.manager.persistSessionHandle(agentId);
        this.broadcastAgentUpdate(getSessions, agentId, { status: "idle" });
      }
      return { type: "agent_new_session_response", payload };
    });
  }

  /** `/resume` — loads a different session file in place; broadcast. */
  async handleSwitchSession(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const agentId = msg.agentId as string;
    const sessionPath = msg.sessionPath as string;
    if (!sessionPath) throw new Error("sessionPath is required");
    const session = requireSession(this.deps.manager, agentId);
    const switchSession = session.switchSession?.bind(session);
    if (!switchSession) throw unsupported(agentId, "switch_session");
    return this.deps.manager.runExclusive(agentId, "session", async () => {
      const payload = await switchSession(sessionPath);
      if (!payload.cancelled) {
        await this.deps.manager.persistSessionHandle(agentId);
        this.broadcastAgentUpdate(getSessions, agentId, { status: "idle" });
      }
      return { type: "agent_switch_session_response", payload };
    });
  }

  /**
   * `/fork` — forks the session onto a new branch and, when the rebind actually happened,
   * resyncs the daemon's in-memory timeline to the forked branch and broadcasts
   * `agent_timeline_reset` to every active session (features/conversation-fork.md § Daemon:
   * post-fork resync).
   *
   * The guard is "the persistence handle changed", not "the fork returned rows" or "provider is
   * pi": a fork to before the first user message legitimately hydrates to a near-empty branch and
   * MUST still reset, while the mock provider's inert stub fork changes no handle (its
   * `nativeHandle` is derived from the session id, which fork never touches) and therefore resets
   * nothing — provider-agnostic, no `provider === "pi"` check anywhere. The RPC response is
   * returned only after the reset + broadcast, so the requester never observes success while the
   * daemon-side timeline still shows the abandoned branch.
   *
   * Like `handleListCommands`, this must work on a recovered-but-unattached record (every agent
   * survives a daemon restart with `managed.session === null` until something re-spawns it) or a
   * never-spawned deferred draft — `requireSession`'s hard throw here was a real bug: a user could
   * never fork a conversation that outlived a daemon restart without first provoking a live
   * session some other way. Spawn/resume exactly as `handleListCommands`/`AgentService.
   * handleSendPrompt` do.
   */
  async handleFork(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const agentId = msg.agentId as string;
    const entryId = msg.entryId as string;
    if (!entryId) throw new Error("entryId is required");
    const managed = this.deps.manager.get(agentId);
    if (!managed) throw new Error(`unknown agent: ${agentId}`);
    return this.deps.manager.runExclusive(agentId, "session", async () => {
      const session = await ensureSession(this.deps, agentId);
      if (!session.fork) throw unsupported(agentId, "fork");
      const payload = await session.fork(entryId);
      if (!payload.cancelled) {
        const handleBefore = this.deps.manager.get(agentId)?.record.persistence?.nativeHandle;
        await this.deps.manager.persistSessionHandle(agentId);
        const record = this.deps.manager.get(agentId)?.record;
        const handleAfter = record?.persistence?.nativeHandle;
        if (record && !record.archivedAt && handleAfter != null && handleAfter !== handleBefore) {
          const client = this.deps.resolveClient(record.provider);
          const handle = record.persistence as PersistenceHandle | undefined;
          let rows: TimelineRow[] | undefined = [];
          if (handle) {
            try {
              rows = (await client.hydrateTimeline?.(handle)) ?? [];
            } catch (err) {
              // The fork happened; only the rebuild failed. No store: the next read rebuilds it.
              rows = undefined;
              this.deps.logger?.warn(
                { agentId, err: err instanceof Error ? err.message : String(err) },
                "fork: reading the new session history failed",
              );
            }
          }
          if (rows) this.deps.manager.timelines.reset(agentId, rows);
          else this.deps.manager.timelines.evict(agentId);
          this.deps.broadcast(getSessions(), {
            type: "agent_timeline_reset",
            agentId,
            reason: "fork",
          });
          this.deps.onTimelineReset?.(agentId);
        }
      }
      return { type: "agent_fork_response", payload };
    });
  }

  /** Fork picker — read-only. Same "must work without a live session" requirement as
   * `handleFork` above (and for the identical reason): the picker is the FIRST RPC the fork flow
   * makes (`use-fork-action.ts` calls `forkMessages()` before ever showing a dialog), so if this
   * one still hard-threw, no agent recovered from a restart could even OPEN the fork UI, let
   * alone complete it. */
  async handleForkMessages(msg: Record<string, unknown>): Promise<unknown> {
    const agentId = msg.agentId as string;
    const managed = this.deps.manager.get(agentId);
    if (!managed) throw new Error(`unknown agent: ${agentId}`);
    const session = await ensureSession(this.deps, agentId);
    if (!session.getForkMessages) throw unsupported(agentId, "get_fork_messages");
    const messages = await session.getForkMessages();
    return { type: "agent_fork_messages_response", payload: { messages } };
  }

  /** `/clone` — duplicates the active branch into a new session at the current position. Same
   * "must work without a live session" requirement as `handleFork`/`handleForkMessages` above —
   * cloning a recovered-but-unattached record is no less legitimate than cloning a live one. */
  async handleClone(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const agentId = msg.agentId as string;
    const managed = this.deps.manager.get(agentId);
    if (!managed) throw new Error(`unknown agent: ${agentId}`);
    return this.deps.manager.runExclusive(agentId, "session", async () => {
      const session = await ensureSession(this.deps, agentId);
      if (!session.clone) throw unsupported(agentId, "clone");
      const payload = await session.clone();
      if (!payload.cancelled) {
        await this.deps.manager.persistSessionHandle(agentId);
        this.broadcastAgentUpdate(getSessions, agentId);
      }
      return { type: "agent_clone_response", payload };
    });
  }

  /** `/name` — sets the session display name; persist it to the record (single source of truth:
   * `AgentManager.updateRecord`) and broadcast the new title. */
  async handleSetSessionName(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const agentId = msg.agentId as string;
    const name = msg.name as string;
    if (!name) throw new Error("name is required");
    const session = requireSession(this.deps.manager, agentId);
    if (!session.setSessionName) throw unsupported(agentId, "set_session_name");
    await session.setSessionName(name);
    await this.deps.manager.updateRecord(agentId, { title: name });
    this.broadcastAgentUpdate(getSessions, agentId, { title: name });
    return { type: "agent_set_session_name_response", payload: {} };
  }

  /** `/export` — read-only side effect (writes a file), no live-record broadcast needed. */
  async handleExportHtml(msg: Record<string, unknown>): Promise<unknown> {
    const agentId = msg.agentId as string;
    const outputPath = typeof msg.outputPath === "string" ? msg.outputPath : undefined;
    const session = requireSession(this.deps.manager, agentId);
    if (!session.exportHtml) throw unsupported(agentId, "export_html");
    const payload = await session.exportHtml(outputPath);
    return { type: "agent_export_html_response", payload };
  }

  /** Persist the resolved model, and its own underlying LLM `provider` (e.g. `"anthropic"` —
   * distinct from the pi-studio `AgentClient` id on `record.provider`), into the record's config
   * so `list_agents_request` can surface it after a daemon restart, a fresh connection, or a
   * pick on a still-unspawned deferred draft (`managed.session` is `null` in all three cases, so
   * `bootstrap.ts`/`dev-bootstrap.ts` fall back to `record.config`) — previously only `model` was
   * written here, which is why a restored session's model selector came back with no known
   * provider even though `/model` had been set earlier in the same session. */
  private async persistModel(
    agentId: string,
    modelId: string | undefined,
    modelProvider?: string,
  ): Promise<void> {
    if (!modelId) return;
    const config = {
      ...this.deps.manager.get(agentId)?.record.config,
      model: modelId,
      ...(modelProvider && { modelProvider }),
    };
    await this.deps.manager.updateRecord(agentId, { config });
  }
  /** Persist the effective thinking level into the record's config (`config.thinkingOptionId`) so
   * `list_agents_request` can surface it after a daemon restart / fresh connection / pick on a
   * still-unspawned deferred draft, and `spawnOrResumeSession` can replay it on first spawn
   * (sprint-070). Mirror of `persistModel` — one helper serves both the `agent_set_thinking`
   * handler and (task-003) `update_agent_request`'s thinkingOptionId branch. The value stored is
   * always the EFFECTIVE level (Pi clamps silently; the provider re-reads `get_state`), so the
   * wire, the record, and the live process can never disagree. */
  private async persistThinking(agentId: string, level: string | undefined): Promise<void> {
    if (!level) return;
    const config = {
      ...this.deps.manager.get(agentId)?.record.config,
      thinkingOptionId: level,
    };
    await this.deps.manager.updateRecord(agentId, { config });
  }

  /** Model picker list (sprint-043). With an `agentId` whose live session belongs to `provider`,
   * the agent's own process answers: Pi loads `models.json` once at spawn, so a fresh process can
   * offer a model this agent's `set_model` then rejects ("Model not found") after the file was
   * edited. With no agent, or no live process (it spawns fresh, reading the current file), a
   * sessionless discovery answers as before. */
  async handleListProviderModels(
    msg: Record<string, unknown>,
    requestId: string | undefined,
  ): Promise<ListProviderModelsResult> {
    const provider = String(msg.provider ?? "pi");
    const cwd = msg.cwd ? String(msg.cwd) : undefined;
    const agentId = typeof msg.agentId === "string" ? msg.agentId : undefined;
    const live = agentId ? this.deps.manager.get(agentId)?.session : undefined;
    const session = live?.provider === provider ? live : undefined;
    const models = await this.deps.resolveClient(provider).listModels({ cwd, session });
    return { type: "list_provider_models_response", requestId: requestId ?? "", provider, models };
  }

  /** `/model` (set) — broadcast the model change and persist it (see `persistModel`). A
   * materialized draft with no live process yet (`managed.session === null` — deferred-draft
   * creation, `agent-service.ts` `handleCreate`, defers the real spawn to first send) has no
   * live session to call `setProviderModel` on; picking a model there just pins it into the
   * persisted config directly, the same way the untouched preselected default gets pinned at
   * materialization time, for `spawnOrResumeSession` to replay on first spawn. Skipping this
   * branch (routing straight to `requireSession`, which throws `"has no live session"`) was a
   * real bug: the thrown RPC error is swallowed client-side (`ModelMenu`'s caller has no
   * dedicated UI surface for it), so the pick silently never reached disk — reverting to the
   * default on the next reconnect even though the picker showed the new model the whole time. */
  async handleSetModel(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const agentId = msg.agentId as string;
    const provider = msg.provider as string;
    const modelId = msg.modelId as string;
    if (!provider || !modelId) throw new Error("provider and modelId are required");
    const managed = this.deps.manager.get(agentId);
    if (!managed) throw new Error(`unknown agent: ${agentId}`);
    if (!managed.session) {
      await this.persistModel(agentId, modelId, provider);
      this.broadcastAgentUpdate(getSessions, agentId, { model: modelId, modelProvider: provider });
      return { type: "agent_set_model_response", payload: { id: modelId, provider } };
    }
    if (!managed.session.setProviderModel) throw unsupported(agentId, "set_model");
    const payload = await managed.session.setProviderModel(provider, modelId);
    await this.persistModel(agentId, modelId, provider);
    // A model switch can silently clamp the thinking level (Pi clamps against the new model);
    // task-001's `setProviderModel` re-read `get_state`, so write back the EFFECTIVE level or
    // the record goes stale and dead-session `list_agents` would lie (sprint-070/task-003).
    const thinkingLevel = managed.session.getRuntimeInfo().thinkingLevel;
    if (thinkingLevel !== undefined) await this.persistThinking(agentId, thinkingLevel);
    this.broadcastAgentUpdate(getSessions, agentId, {
      model: modelId,
      modelProvider: provider,
      ...(thinkingLevel !== undefined ? { thinkingLevel } : {}),
    });
    return { type: "agent_set_model_response", payload };
  }

  /** `/model` (cycle) — broadcast and persist the resulting model (see `persistModel`). Reads the
   * resolved id back off `getRuntimeInfo()` rather than the raw `cycleModel()` payload since the
   * provider (`providers/pi/agent.ts`) already normalizes it there via `modelIdFrom`. */
  async handleCycleModel(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const agentId = msg.agentId as string;
    const session = requireSession(this.deps.manager, agentId);
    if (!session.cycleModel) throw unsupported(agentId, "cycle_model");
    const payload = await session.cycleModel();
    const modelId = session.getRuntimeInfo().model;
    await this.persistModel(agentId, modelId);
    const thinkingLevel = session.getRuntimeInfo().thinkingLevel;
    if (thinkingLevel !== undefined) await this.persistThinking(agentId, thinkingLevel);
    this.broadcastAgentUpdate(getSessions, agentId, {
      ...(modelId ? { model: modelId } : {}),
      ...(thinkingLevel !== undefined ? { thinkingLevel } : {}),
    });
    return { type: "agent_cycle_model_response", payload };
  }
  /** Thinking level (set) — sprint-070. Mirrors `handleSetModel`'s two-branch shape exactly: a
   * materialized draft with no live process yet (`managed.session === null`) pins the requested
   * level into the persisted config and broadcasts it, for `spawnOrResumeSession` to replay on
   * first spawn (after the model — Pi clamps thinking against the model); routing drafts to
   * `requireSession` was the exact silently-swallowed-pick bug sprint-043's corrections fixed
   * for model. The live branch applies via `setThinkingOption`, then answers/persists/broadcasts
   * the EFFECTIVE level read back off `getRuntimeInfo().thinkingLevel` (the provider re-reads
   * Pi `get_state` after the set, since Pi clamps silently and the RPC response carries no
   * data) — never the requested one. */
  async handleSetThinking(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
  ): Promise<unknown> {
    const agentId = msg.agentId as string;
    const level = msg.level as string;
    if (!level) throw new Error("level is required");
    const managed = this.deps.manager.get(agentId);
    if (!managed) throw new Error(`unknown agent: ${agentId}`);
    if (!managed.session) {
      await this.persistThinking(agentId, level);
      this.broadcastAgentUpdate(getSessions, agentId, { thinkingLevel: level });
      return {
        type: "agent_set_thinking_response",
        payload: { agentId, level },
      };
    }
    if (!managed.session.setThinkingOption) throw unsupported(agentId, "set_thinking_level");
    await managed.session.setThinkingOption(level);
    const effective = managed.session.getRuntimeInfo().thinkingLevel ?? level;
    await this.persistThinking(agentId, effective);
    this.broadcastAgentUpdate(getSessions, agentId, { thinkingLevel: effective });
    return { type: "agent_set_thinking_response", payload: { agentId, level: effective } };
  }

  /** Thinking levels (list) — sprint-070. Live sessions only: a draft's level list comes from
   * the model catalogue client-side (features/thinking-level-selector.md § Level discovery), so
   * a draft here is a legitimate `rpc_error`, not a silent empty list. */
  async handleThinkingLevels(msg: Record<string, unknown>): Promise<unknown> {
    const agentId = msg.agentId as string;
    const session = requireSession(this.deps.manager, agentId);
    if (!session.listThinkingLevels) throw unsupported(agentId, "get_available_thinking_levels");
    const levels = await session.listThinkingLevels();
    return { type: "agent_thinking_levels_response", payload: { agentId, levels } };
  }

  /** `/copy` — read-only. */
  async handleLastAssistantText(msg: Record<string, unknown>): Promise<unknown> {
    const agentId = msg.agentId as string;
    const session = requireSession(this.deps.manager, agentId);
    if (!session.getLastAssistantText) throw unsupported(agentId, "get_last_assistant_text");
    const text = await session.getLastAssistantText();
    return { type: "agent_last_assistant_text_response", payload: { text } };
  }

  /**
   * Command discovery (sprint-040) — surfaces Pi's `get_commands`; read-only, no broadcast.
   * Unlike every other handler in this file, this one must work on a not-yet-spawned draft
   * (deferred-draft creation, `agent-service.ts` `handleCreate`) or a post-restart record —
   * both leave `managed.session` `null`, which the picker's whole "list commands before you've
   * sent anything" flow needs to succeed rather than throw `has no live session`. Spawn/resume
   * exactly as `AgentService.handleSendPrompt` does.
   */
  async handleListCommands(msg: Record<string, unknown>): Promise<unknown> {
    const agentId = msg.agentId as string;
    const managed = this.deps.manager.get(agentId);
    if (!managed) throw new Error(`unknown agent: ${agentId}`);
    const session = await ensureSession(this.deps, agentId);
    if (!session.listCommands) throw unsupported(agentId, "get_commands");
    const commands = await session.listCommands();
    return { type: "agent_list_commands_response", payload: { commands } };
  }
}
