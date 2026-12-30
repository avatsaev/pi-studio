import { randomUUID } from "node:crypto";

import type { AgentStreamEvent, ImageAttachment } from "@av-pi-studio/protocol";

import type { AgentRecord } from "../persistence/entity-schemas.js";
import type { Logger } from "../logging/logger.js";
import type { Session } from "../ws/session.js";
import { RpcError, type HandlerRegistry, type RpcHandlerContext } from "../ws/router.js";
import { AgentManager } from "./agent-manager.js";
import type { AgentStreamSubscriptions } from "./agent-stream-subscriptions.js";
import { FIGURES_AGENT_ID_ENV } from "./figure-store.js";
import type {
  AgentClient,
  AgentSession,
  PersistenceHandle,
  RunOptions,
} from "./provider-contract.js";
import type { AgentTimelineStore } from "./timeline-store.js";
import { composeSystemPrompt } from "./compose-system-prompt.js";
import { SessionRecorder, isTurnEnd } from "./session-recorder.js";
import type { AgentTitleGenerator } from "./structured-generation-runtime.js";

/**
 * AgentService wires `create_agent_request` + run/turn loop + `agent_stream` broadcast
 * (features/agent-sessions.md § Create / § Behavior, architecture/websocket-protocol.md).
 */

/**
 * MCP config reload for live sessions (sprint-203/t002; swe/features/mcp-servers.md
 * § Applying changes to agents, D15/P3). Declared here so `agent/` never imports from `mcp/`:
 * the daemon bootstrap injects `mcp/mcp-reload-tracker.ts`'s `McpReloadTracker`, which implements
 * this structurally (it takes sessions through the provider contract only).
 */
export interface McpReloadControl {
  /** `mcp.json`'s fingerprint (`ino:mtimeMs:size`, `"missing"` when absent), read NOW: a spawn
   *  path calls this just before it starts the process and hands the value to `markApplied` with
   *  the session it produced, so a write that lands while the process starts is still caught at
   *  the next `reloadIfChanged`. Never rejects. */
  beforeSpawn(): Promise<string>;
  /** `session` was just spawned/resumed/attached: record the fingerprint its runtime read at
   *  start (`mcp.json` is read once per process, at start). */
  markApplied(session: AgentSession, fingerprint: string): void;
  /** When `mcp.json`'s fingerprint differs from the one `session` last applied, reload it (Pi:
   *  the hidden `/pi-studio-reload`); one reload per session at a time — a caller that arrives
   *  while one is in flight waits for it. A failed or unsupported reload counts as applied and is
   *  logged; never throws. */
  reloadIfChanged(session: AgentSession): Promise<void>;
  /** Resolves once an in-flight reload of `session` has settled; at once when none is.
   *  Compaction, shake, fork and new/switch/clone await it before touching a live session. */
  awaitReload(session: AgentSession): Promise<void>;
}

export interface AgentServiceDeps {
  manager: AgentManager;
  resolveClient: (provider: string) => AgentClient;
  broadcast: (sessions: Iterable<Session>, message: unknown) => void;
  /** Who receives each agent's `agent_stream` frames. */
  streams: AgentStreamSubscriptions;
  now?: () => string;
  /** Operational logger: agent created (info), turn started/finished (info), failures (error). */
  logger?: Logger;
  /** Live-session MCP reloads (sprint-203/t002, see `McpReloadControl`). Absent (a minimal test
   *  harness): sessions never reload, the next spawn reads the file. */
  mcpReload?: McpReloadControl;
  /** Daemon-side agent title generation (`structured-generation-runtime.ts`'s
   *  `createAgentTitleGenerator`). Absent -> auto-titling is off entirely (no bootstrap wires it,
   *  e.g. a minimal test harness); every production/dev bootstrap wires one. */
  generateAgentTitle?: AgentTitleGenerator;
}

/** Agent ids with an in-flight `generateAgentTitle` call — prevents two overlapping prompts on
 *  the same still-untitled agent from firing two concurrent generations. */
const titleGenerationInFlight = new Set<string>();

/** Whether `agentId` is a live agent that may gain history: present, and not archived. */
function acceptsHistory(manager: AgentManager, agentId: string): boolean {
  const record = manager.get(agentId)?.record;
  return record !== undefined && !record.archivedAt;
}

/** Longest `turn_failed.error` the service writes itself, in characters. */
const TURN_ERROR_MAX_CHARS = 2048;

/** New/switch/clone must fail before their client's 90 s timeout, never execute minutes later. */
export const SESSION_OPERATION_RELOAD_WAIT_MS = 15_000;

/** Per-prompt options: what the provider's `run` takes, plus what only the service reads. */
type TurnOptions = RunOptions & { clientMessageId?: string; autoArchive?: boolean };

/** Schedules work to run once the router has sent the request's answer (`RpcHandlerContext`). */
export type AfterReply = RpcHandlerContext["afterReply"];

/** Answer to `create_agent_request`: the agent exists; a prompt's turn runs on after it. */
export interface CreateAgentAnswer {
  type: "create_agent_response";
  requestId: string;
  payload: { agentId: string };
}

/** Answer to `send_agent_prompt` (the router adds the `requestId`): the turn runs on after it. */
export interface SendPromptAnswer {
  type: "agent_prompt_response";
  payload: { agentId: string };
}

/**
 * One prompt's hold on its agent, from acceptance until its turn has settled: the busy claim
 * (`AgentManager.claim`), the promise `AgentService.turnSettled` hands out, and the one thing that
 * can end the turn early — an interrupt while the provider session is starting or reloading.
 */
class TurnClaim {
  /** True until the provider gets the prompt; an interrupt can cancel this whole waiting window. */
  private starting = true;
  private cancelRequested = false;
  private readonly cancelSignal = Promise.withResolvers<void>();
  private readonly settleSignal = Promise.withResolvers<void>();

  constructor(private readonly releaseBusy: () => void) {}

  /** Settles once the turn has ended and the claim is released; never rejects. */
  get settled(): Promise<void> {
    return this.settleSignal.promise;
  }

  /** Settles when `cancelStart` ended the turn before the provider got its prompt. */
  get canceled(): Promise<void> {
    return this.cancelSignal.promise;
  }

  get wasCanceled(): boolean {
    return this.cancelRequested;
  }

  /** The turn goes to the provider now: from here an interrupt is the provider's to handle. */
  handToProvider(): void {
    this.starting = false;
  }

  /** An interrupt arrived: true when the turn has not reached the provider yet and is now canceled. */
  cancelStart(): boolean {
    if (!this.starting) return false;
    this.cancelRequested = true;
    this.cancelSignal.resolve();
    return true;
  }

  release(): void {
    this.releaseBusy();
    this.settleSignal.resolve();
  }
}

/** A prompt the service accepted: its claim is held and the agent is `running`. */
interface AcceptedTurn {
  agentId: string;
  prompt: string;
  getSessions: () => Iterable<Session>;
  opts: TurnOptions;
  claim: TurnClaim;
  /** The store the turn records into; stays valid if an archive or delete evicts it mid-turn. */
  timeline: AgentTimelineStore;
  userMessageId: string;
  startedAt: number;
}

/** The text a failure carries on the timeline: its message, capped. */
function failureText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.slice(0, TURN_ERROR_MAX_CHARS);
}

/** The agent was archived or deleted: a turn still in flight has nothing left to settle. */
function agentIsClosed(manager: AgentManager, agentId: string): boolean {
  const managed = manager.get(agentId);
  return !managed || !!managed.record.archivedAt || managed.record.lastStatus === "closed";
}

/**
 * Record `event` on `timeline` (`agentId`'s store, from `timelineFor`) and send it as an
 * `agent_stream` frame, carrying the daemon-owned seq/timestamp, to the sessions subscribed to the
 * agent (`streams`). The one append-and-send path for stream events: the session recorder, the
 * steer row and the rows the service writes itself all use it. Taking
 * the store rather than looking it up means no caller can append to an unseeded one. With no
 * subscriber the event is recorded and nothing is serialised.
 *
 * Two kinds are EPHEMERAL (live-stream-only, see timeline-streaming.md § Timeline model): a partial
 * `tool_call` (a superseded in-flight output snapshot) and `queue_update` (a snapshot of the
 * pending steer/follow-up queues). They are sent with a daemon-owned `timestamp` but NO `seq`,
 * and are never appended to the timeline, so they never appear in fetched history.
 */
export function appendStreamEvent(
  agentId: string,
  timeline: AgentTimelineStore,
  event: AgentStreamEvent,
  streams: AgentStreamSubscriptions,
): void {
  if ((event.kind === "tool_call" && event.partial) || event.kind === "queue_update") {
    sendStreamFrame(streams, agentId, undefined, new Date().toISOString(), event);
    return;
  }
  const row = timeline.append(event);
  sendStreamFrame(streams, agentId, row.seq, row.timestamp, event);
}

/** Send one `agent_stream` frame to `agentId`'s subscribers, serialised once; nothing when it has none. */
function sendStreamFrame(
  streams: AgentStreamSubscriptions,
  agentId: string,
  seq: number | undefined,
  timestamp: string,
  event: AgentStreamEvent,
): void {
  if (streams.count(agentId) === 0) return;
  const text = streamFrameText(agentId, seq, timestamp, event);
  for (const session of streams.of(agentId)) {
    try {
      session.sendText(text);
    } catch {
      // A dead socket: its close drops the subscription.
    }
  }
}

/** One `agent_stream` frame as the text a session is sent. */
function streamFrameText(
  agentId: string,
  seq: number | undefined,
  timestamp: string,
  event: AgentStreamEvent,
): string {
  return JSON.stringify({
    type: "session",
    message: { type: "agent_stream", agentId, seq, timestamp, event },
  });
}

/**
 * Send an ephemeral `event` (no `seq`, never recorded) to one session only: what a session that
 * subscribes while the agent's queue is not empty gets right after its answer (`queue_update`).
 */
export function sendEphemeralStreamEvent(
  session: Session,
  agentId: string,
  event: AgentStreamEvent,
): void {
  try {
    session.sendText(streamFrameText(agentId, undefined, new Date().toISOString(), event));
  } catch {
    // A dead socket: its close drops the subscription.
  }
}

/**
 * Seed `agentId`'s in-memory timeline from its provider's durable history when it has none yet (a
 * restarted daemon never has one). No-op when a store exists, or when the record has no persisted
 * handle / the provider has nothing to replay. The provider reads its history off the event loop,
 * so this is asynchronous; one read runs per agent at a time and a caller that arrives meanwhile
 * waits for it (`TimelineRegistry.seedOnce`). Rejects when the read itself failed, leaving no store
 * so the next call reads again. Prefer `timelineFor` for anything that appends: the first append
 * would otherwise create an empty store, and `TimelineRegistry.seed` never overwrites an existing
 * one, so history would never hydrate.
 */
export function ensureTimelineSeeded(
  agentId: string,
  manager: AgentManager,
  resolveClient: (provider: string) => AgentClient,
  now?: () => string,
): Promise<void> {
  if (manager.timelines.get(agentId)) return Promise.resolve();
  const record = manager.get(agentId)?.record;
  const handle = record?.persistence as PersistenceHandle | undefined;
  if (!record || !handle) return Promise.resolve();
  const client = resolveClient(record.provider);
  const hydrate = client.hydrateTimeline;
  if (!hydrate) return Promise.resolve();
  return manager.timelines.seedOnce(agentId, () => hydrate.call(client, handle), now);
}

/**
 * The one way to get a timeline store to append to: seeds it from the provider's durable history
 * first (`ensureTimelineSeeded`), then returns the existing or a fresh store. A turn and
 * compaction append through it, so whichever of send, compact or fetch comes first after a
 * restart, earlier history is already in the store.
 *
 * Refuses an agent that is gone or archived, before and after the seed: the registry never regains
 * a store an archive or delete evicted (`AgentManager.timelines`), so an operation that races one
 * cannot bring it back. The store is handed out in the same step that follows the seed, with no
 * yield in between.
 */
export async function timelineFor(
  deps: {
    manager: AgentManager;
    resolveClient: (provider: string) => AgentClient;
    now?: () => string;
  },
  agentId: string,
): Promise<AgentTimelineStore> {
  if (!acceptsHistory(deps.manager, agentId)) {
    throw new Error(`agent ${agentId} is gone or archived`);
  }
  await ensureTimelineSeeded(agentId, deps.manager, deps.resolveClient, deps.now);
  if (!acceptsHistory(deps.manager, agentId)) {
    throw new Error(`agent ${agentId} is gone or archived`);
  }
  return deps.manager.timelines.getOrCreate(agentId, deps.now);
}

/**
 * Ensure `agentId` has a live provider session: the attached one, or a fresh one from
 * `spawnOrResumeSession`. The one entry point for every caller that needs a process but did not
 * start one itself (send, list commands, fork, clone, compact).
 */
export function ensureSession(
  deps: {
    manager: AgentManager;
    resolveClient: (provider: string) => AgentClient;
    logger?: Logger;
    /** Live-session MCP reloads (`McpReloadControl`): marks the fingerprint a spawn/resume reads. */
    mcpReload?: McpReloadControl;
  },
  agentId: string,
): Promise<AgentSession> {
  const managed = deps.manager.get(agentId);
  if (!managed) return Promise.reject(new Error(`unknown agent: ${agentId}`));
  if (!managed.session) return spawnOrResumeSession(deps, agentId);
  // Handing out the live session is activity: it restarts the agent's idle clock.
  deps.manager.touch(agentId);
  return Promise.resolve(managed.session);
}

/**
 * Spawn `agentId`'s provider session: resume from a persisted handle, or — for a deferred draft
 * that was never spawned (`record.persistence` absent; see `AgentService.handleCreate` step 2) —
 * spawn it for the first time. Either way, replay the record's pinned model
 * (`config.model`/`config.modelProvider`, written when a draft materializes — see
 * `slash-command-operations.ts` `persistModel` and the workbench's `ensureMaterialized`) via
 * `setProviderModel`, since neither `createSession` nor `resumeSession` consult
 * `AgentSessionConfig.model` — Pi resolves its own default at spawn regardless
 * (`providers/pi/agent.ts` `discoverState`'s doc comment). Attaches the session and persists its
 * handle either way. Always spawns/resumes fresh — callers that want "reuse the live session if
 * there is one" use `ensureSession` (`SessionOperationsService.handleResume` intentionally always
 * forces a fresh process, and `AgentManager.attachSession` closes the one it replaces).
 *
 * One spawn per agent at a time (`AgentManager.spawnOnce`): a caller that arrives while one is in
 * flight gets that spawn's session. A failure after the process started closes it.
 */
export function spawnOrResumeSession(
  deps: {
    manager: AgentManager;
    resolveClient: (provider: string) => AgentClient;
    logger?: Logger;
    /** Live-session MCP reloads (`McpReloadControl`): marks the fingerprint a spawn/resume reads. */
    mcpReload?: McpReloadControl;
  },
  agentId: string,
): Promise<AgentSession> {
  if (!deps.manager.get(agentId)) return Promise.reject(new Error(`unknown agent: ${agentId}`));
  return deps.manager.spawnOnce(agentId, () => spawnSession(deps, agentId));
}

async function spawnSession(
  deps: {
    manager: AgentManager;
    resolveClient: (provider: string) => AgentClient;
    logger?: Logger;
    /** Live-session MCP reloads (`McpReloadControl`): marks the fingerprint a spawn/resume reads. */
    mcpReload?: McpReloadControl;
  },
  agentId: string,
): Promise<AgentSession> {
  const managed = deps.manager.get(agentId);
  if (!managed) throw new Error(`unknown agent: ${agentId}`);
  const { record } = managed;
  const client = deps.resolveClient(record.provider);
  const cwd = record.cwd;
  const handle = record.persistence;
  // The fingerprint the new process is about to read (P3): `mcp.json` is read just before the
  // spawn, so a write that lands while the process starts is still caught at the next
  // `reloadIfChanged` (a fingerprint recorded after the start could swallow it).
  const mcpFingerprint = await deps.mcpReload?.beforeSpawn();
  // Resume must re-apply the persisted system prompt: Pi takes it as a spawn flag
  // (`--append-system-prompt`), so a fresh process without it silently loses capability-gated
  // instructions (inline images, file links, mermaid) composed at create time.
  const session = handle
    ? await client.resumeSession(
        handle as PersistenceHandle,
        { cwd, systemPrompt: record.config?.systemPrompt },
        { cwd, env: { [FIGURES_AGENT_ID_ENV]: agentId } },
      )
    : await client.createSession(
        { provider: record.provider, cwd, ...record.config } as Parameters<
          AgentClient["createSession"]
        >[0],
        { cwd, env: { [FIGURES_AGENT_ID_ENV]: agentId } },
      );

  try {
    if (!handle) {
      const modelId = record.config?.model;
      const modelProvider = record.config?.modelProvider;
      if (modelId && modelProvider) await session.setProviderModel?.(modelProvider, modelId);
      // Replay the pinned thinking level strictly AFTER the model (sprint-070/task-003): Pi
      // clamps thinking against the model, so a thinking-first replay would be silently
      // overwritten by the model switch's own clamp. Skipped entirely when the record has no
      // explicit pick — never clobber Pi's own restored/default level with a synthetic value.
      // On RESUME the block does not run — Pi restores its own level from the session JSONL,
      // exactly like the model, and with the clamp write-back (slash-command-operations.ts)
      // config and JSONL cannot diverge, so the restored value already matches the record.
      const thinking = record.config?.thinkingOptionId;
      if (thinking) await session.setThinkingOption?.(thinking);
    }
    // Archived or deleted while the process started: nothing owns this session any more.
    const current = deps.manager.get(agentId);
    if (!current || current.record.archivedAt) {
      throw new Error(`agent ${agentId} was closed while its session started`);
    }
  } catch (error) {
    await session.close().catch(() => {});
    throw error;
  }

  deps.manager.attachSession(agentId, session);
  // The session read `mcp.json` at its start: the pre-spawn fingerprint is what it applied.
  if (mcpFingerprint !== undefined) deps.mcpReload?.markApplied(session, mcpFingerprint);
  await deps.manager.persistSessionHandle(agentId);
  deps.logger?.info(
    { agentId, firstSpawn: !handle },
    handle ? "agent session resumed" : "agent session spawned (deferred draft)",
  );
  return session;
}

export class AgentService {
  private readonly now: () => string;
  /** The claim of every prompt between its acceptance and its settle, by agent id. */
  private readonly turns = new Map<string, TurnClaim>();
  /** Only the pre-provider wait of a session replacement; the caller holds the session claim. */
  private readonly sessionOperationWaits = new Map<string, (message: string) => void>();
  /** Records every event of every attached session: the one path from a session to the timeline. */
  private readonly recorder: SessionRecorder;
  /** Who a run Pi starts on its own announces its status to; set by `registerHandlers`. */
  private getSessions: () => Iterable<Session> = () => [];

  constructor(private readonly deps: AgentServiceDeps) {
    this.now = deps.now ?? (() => new Date().toISOString());
    this.recorder = new SessionRecorder({
      manager: deps.manager,
      timelineFor: (agentId) => timelineFor(deps, agentId),
      append: (agentId, timeline, event) =>
        appendStreamEvent(agentId, timeline, event, deps.streams),
      announce: (message) => this.broadcastAll(this.getSessions(), message),
      logger: deps.logger,
    });
    // Every session the manager attaches is recorded for its whole life, whichever path spawned it.
    deps.manager.observeSessions({
      attached: (agentId, session) => this.attach(agentId, session),
      detached: (agentId, session) => this.detach(agentId, session),
    });
    deps.manager.subscribe((event) => {
      if (event.type === "agent_archived" || event.type === "agent_deleted") {
        this.cancelPendingStart(event.agentId);
        this.cancelSessionOperationWait(
          event.agentId,
          "Session operation canceled: agent archived or deleted while waiting for MCP reload",
        );
      }
    });
    // Sessions attached before this service existed are recorded from now on.
    for (const { record, session } of deps.manager.listAll()) {
      if (session) this.attach(record.id, session);
    }
  }

  /**
   * Record everything `session` emits, whenever it emits it, from the events it held before this
   * call on (`SessionRecorder`). Called by the manager for every session it attaches.
   */
  attach(agentId: string, session: AgentSession): void {
    this.recorder.attach(agentId, session);
  }

  /** `session` is gone (replaced, closed, archived, deleted): stop recording it and settle what it left open. */
  detach(agentId: string, session: AgentSession): void {
    this.recorder.detach(agentId, session);
  }

  /** The daemon recorded a steer or follow-up itself: Pi echoes it when it delivers it. */
  expectEcho(agentId: string, text: string, messageId?: string): void {
    this.recorder.expectEcho(agentId, text, messageId);
  }

  /** The message `expectEcho` registered is not queued any more (taken back): Pi will not echo it. */
  forgetEcho(agentId: string, text: string, messageId?: string): void {
    this.recorder.forgetEcho(agentId, text, messageId);
  }

  /** Resolves once every event `agentId`'s session emitted so far is recorded and sent. */
  recorded(agentId: string): Promise<void> {
    return this.recorder.drained(agentId);
  }

  /** A compaction call failed: closes the compaction row it left open, if any, as `failed`. */
  failOpenCompaction(agentId: string, error: unknown): Promise<void> {
    return this.recorder.failOpenCompaction(agentId, error);
  }

  registerHandlers(registry: HandlerRegistry, getActiveSessions: () => Iterable<Session>): void {
    this.getSessions = getActiveSessions;
    registry.register("create_agent_request", (ctx) =>
      this.handleCreate(ctx.message, getActiveSessions, ctx.afterReply, ctx.session),
    );
    registry.register("send_agent_prompt", (ctx) =>
      this.handleSendPrompt(ctx.message, getActiveSessions, ctx.afterReply),
    );
  }

  /**
   * Resolves once no prompt is in flight for `agentId`: its turn has settled (the status is `idle`
   * or `error`, `autoArchive` has run) and the agent can take another. At once when none is.
   * `create_agent_request` and `send_agent_prompt` answer when a prompt is accepted, so this is
   * how a caller (a test, an in-process client) waits for the turn they started. Never rejects.
   */
  turnSettled(agentId: string): Promise<void> {
    return this.turns.get(agentId)?.settled ?? Promise.resolve();
  }

  /**
   * Whether a turn is in flight for `agentId`: a prompt's claim is held, from acceptance to settle, or
   * a run Pi started on its own is open. Either way an interrupt is Pi's to handle.
   */
  hasTurn(agentId: string): boolean {
    return this.turns.has(agentId) || this.recorder.hasProviderTurn(agentId);
  }

  /**
   * Cancel the turn of `agentId` if the provider has not got its prompt yet (its session is still
   * being spawned, resumed or reloaded): the turn settles once, as `turn_canceled` and `idle`, while the
   * start carries on and the next prompt finds that session. False when no turn is in that window
   * (none in flight, or Pi already has the prompt, which `AgentSession.interrupt` reaches).
   */
  cancelPendingStart(agentId: string): boolean {
    return this.turns.get(agentId)?.cancelStart() ?? false;
  }

  /** Stop cancels only the waiting replacement, never the shared reload itself. */
  cancelSessionOperationWait(
    agentId: string,
    message = "Session operation canceled by Stop while waiting for MCP reload",
  ): boolean {
    const cancel = this.sessionOperationWaits.get(agentId);
    if (!cancel) return false;
    cancel(message);
    return true;
  }

  /**
   * Under the caller's session claim, bound/cancel a reload wait then invoke the replacement.
   * Race only the wait, not a queued callback: expiration or Stop can never run the operation
   * later when the old reload eventually resolves. Keep cancellation registered through the
   * final check and synchronously handoff, with no await in between.
   */
  async afterSessionOperationReload<T>(
    agentId: string,
    session: AgentSession,
    operation: () => Promise<T>,
  ): Promise<T> {
    let refusal: RpcError | undefined;
    const interrupted = Promise.withResolvers<void>();
    const refuse = (code: string, message: string): void => {
      refusal ??= new RpcError(code, message);
      interrupted.resolve();
    };
    const cancel = (message: string): void => refuse("canceled", message);
    this.sessionOperationWaits.set(agentId, cancel);
    const timer = setTimeout(
      () =>
        refuse(
          "reload_timeout",
          "Session operation timed out waiting for MCP reload (15 s); try again after the reload finishes",
        ),
      SESSION_OPERATION_RELOAD_WAIT_MS,
    );
    const cleanup = (): void => {
      clearTimeout(timer);
      if (this.sessionOperationWaits.get(agentId) === cancel)
        this.sessionOperationWaits.delete(agentId);
    };
    try {
      await Promise.race([this.deps.mcpReload?.awaitReload(session), interrupted.promise]);
      if (refusal) throw refusal;
      if (
        agentIsClosed(this.deps.manager, agentId) ||
        this.deps.manager.get(agentId)?.session !== session
      ) {
        throw new RpcError(
          "session_changed",
          "Session operation aborted: agent session closed or changed while waiting for MCP reload",
        );
      }
      cleanup();
      return await operation();
    } finally {
      cleanup();
    }
  }

  private broadcastAll(sessions: Iterable<Session>, message: unknown): void {
    this.deps.broadcast(sessions, message);
  }

  /**
   * Accept a prompt for `agentId`'s turn: take the agent's claim now (the caller releases it when
   * the turn settles, or at once if the request is refused). Throws `busy` when it is held.
   */
  private claimTurn(agentId: string): TurnClaim {
    const releaseBusy = this.deps.manager.claim(agentId, "turn");
    const claim: TurnClaim = new TurnClaim(() => {
      releaseBusy();
      if (this.turns.get(agentId) === claim) this.turns.delete(agentId);
      // Pi can still be compacting on its own account (a summary it started as the run settled): the
      // agent goes from this turn's claim to the compaction's, never to free.
      this.recorder.holdOpenCompaction(agentId);
    });
    this.turns.set(agentId, claim);
    return claim;
  }

  /**
   * `create_agent_request`: the agent exists, and with an `initialPrompt` its turn is accepted
   * (the claim is held, the status is `running`); the answer carries the agent id at once. What
   * follows — the spawn, the turn, its settle, `autoArchive` — runs after the answer
   * (`afterReply`), and its outcome reaches clients as stream rows and one `agent_update`. Without
   * a prompt the agent is a deferred draft and nothing runs.
   */
  async handleCreate(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
    afterReply: AfterReply,
    wsSession?: Pick<Session, "supports">,
  ): Promise<CreateAgentAnswer> {
    const requestId = (msg.requestId as string) ?? randomUUID();
    const config = msg.config as Record<string, unknown> | undefined;
    if (!config) throw new Error("missing config");
    const provider = (config.provider as string | undefined) ?? "mock";
    const cwd = (config.cwd as string | undefined) ?? ".";
    const initialPrompt = msg.initialPrompt as string | undefined;
    const title = (config.title as string | undefined) ?? (msg.title as string | undefined);
    const labels = (msg.labels as Record<string, string> | undefined) ?? {};
    if (title && !labels["title"]) labels["title"] = title;
    const clientMessageId = msg.clientMessageId as string | undefined;
    const autoArchive = Boolean(msg.autoArchive);
    // Compose the system prompt from capability-gated instructions. When the creating connection
    // advertises capabilities like `inline_image_markdown` or `file_link_markdown`, their
    // instruction blocks are appended to the persisted system prompt in a stable order, never
    // mutating the caller's `config`, and never reordering/replacing a caller-supplied prompt:
    // it always comes first, the instructions always after, separated by a blank line. Absent
    // stays absent when no capabilities are advertised (e.g. every CLI-created session).
    const effectiveConfig = {
      ...config,
      systemPrompt: composeSystemPrompt(
        config.systemPrompt as string | undefined,
        (flag) => wsSession?.supports(flag) ?? false,
      ),
    };

    // 1. Create the agent record at status "initializing". `config` is persisted verbatim
    // (`AgentRecord.config`) so a deferred draft (no `initialPrompt`, see step 2) can still spawn
    // with it later, and so a materialized model pick (`config.model`/`config.modelProvider`)
    // survives to first spawn (`spawnOrResumeSession` below).
    const record: AgentRecord = {
      id: randomUUID(),
      provider,
      cwd,
      createdAt: this.now(),
      updatedAt: this.now(),
      labels,
      lastStatus: "initializing",
      config: effectiveConfig as AgentRecord["config"],
    };

    await this.deps.manager.add(record);
    const agentId = record.id;
    this.broadcastAll(getSessions(), {
      type: "agent_update",
      agentId,
      status: "initializing",
      labels,
    });

    // 2. Deferred draft: no `initialPrompt` → persist the record and stop here, WITHOUT spawning
    // a provider process. A brand-new chat tab materializes into exactly this shape the instant
    // the user picks a model or starts typing (workbench `ensureMaterialized`) — persisted so it
    // survives a reload/reconnect, but costing nothing (no process, no Pi-owned JSONL session
    // file) until the first real send actually needs one. That first send (`handleSendPrompt`) or
    // an explicit `resume_agent` (`session-operations.ts`) spawns it via `spawnOrResumeSession`,
    // which also replays any pinned model. Every other caller of this RPC (CLI `run`, scheduled/loop
    // agents) always passes `initialPrompt`, so this branch is
    // new behavior only for the workbench's deferred-draft path, never a regression for them.
    if (!initialPrompt) {
      await this.deps.manager.setStatus(agentId, "idle");
      this.deps.logger?.info(
        { agentId, provider, model: config.model, cwd, title },
        "agent created (deferred draft, no process spawned)",
      );
      this.broadcastAll(getSessions(), { type: "agent_update", agentId, status: "idle", labels });
      return { type: "create_agent_response", requestId, payload: { agentId } };
    }

    // 3. Eager path: accept the prompt now, spawn and run it after the answer. The agent is the
    // turn's from here on: a send that arrives once `agent_update` has announced the id is refused
    // with `busy`. Acceptance puts the agent in `running` (it never reads `idle`: it goes
    // `initializing` -> `running` -> the turn's outcome) and the answer goes out; the user's
    // message, the spawn and the turn follow (`runAccepted`), so a spawn that fails still leaves
    // its reason on the timeline and the status (`startSession`).
    const turn = await this.acceptPrompt(
      agentId,
      initialPrompt,
      getSessions,
      { clientMessageId, autoArchive, images: msg.images as ImageAttachment[] | undefined },
      this.claimTurn(agentId),
    );
    afterReply(() =>
      this.runAccepted(turn, async () => {
        const created = await this.deps.manager.spawnOnce(agentId, async () => {
          // The pre-spawn fingerprint (P3), recorded on the session below — see `spawnSession`.
          const mcpFingerprint = await this.deps.mcpReload?.beforeSpawn();
          const spawned = await this.createEagerSession(agentId, provider, cwd, effectiveConfig);
          if (mcpFingerprint !== undefined) {
            this.deps.mcpReload?.markApplied(spawned, mcpFingerprint);
          }
          this.deps.manager.attachSession(agentId, spawned);
          return spawned;
        });
        await this.deps.manager.persistSessionHandle(agentId);
        this.deps.logger?.info(
          {
            agentId,
            provider,
            model: config.model,
            cwd,
            title,
            autoArchive: autoArchive || undefined,
          },
          "agent created",
        );
        return created;
      }),
    );

    return { type: "create_agent_response", requestId, payload: { agentId } };
  }

  /** First spawn of a freshly created agent (`handleCreate` step 3); logs a provider failure. */
  private async createEagerSession(
    agentId: string,
    provider: string,
    cwd: string,
    config: Record<string, unknown>,
  ): Promise<AgentSession> {
    try {
      return await this.deps
        .resolveClient(provider)
        .createSession(
          { provider, cwd, ...config } as Parameters<AgentClient["createSession"]>[0],
          { cwd, env: { [FIGURES_AGENT_ID_ENV]: agentId } },
        );
    } catch (error) {
      this.deps.logger?.error(
        {
          agentId,
          provider,
          model: config.model,
          cwd,
          err: (error as Error)?.message ?? String(error),
        },
        "agent provider session failed",
      );
      throw error;
    }
  }

  /**
   * `send_agent_prompt`: the prompt is accepted (the agent exists, its claim is taken, its status
   * is `running`) and the answer carries the agent id at once. A refusal — an invalid request, an
   * unknown or archived agent, `busy` — throws, and nothing was started. The user's message, the
   * provider session's spawn or resume, the turn and its settle run after the answer
   * (`afterReply`); their outcome reaches clients as stream rows and one `agent_update`.
   */
  async handleSendPrompt(
    msg: Record<string, unknown>,
    getSessions: () => Iterable<Session>,
    afterReply: AfterReply,
  ): Promise<SendPromptAnswer> {
    const agentId = msg.agentId as string;
    const { prompt } = msg;
    if (typeof prompt !== "string") throw new Error("invalid request: prompt must be a string");
    if (!this.deps.manager.get(agentId)) throw new Error(`unknown agent: ${agentId}`);

    // One turn at a time: claimed before anything starts, so two concurrent sends cannot both
    // start a turn (each would subscribe and broadcast every later event twice). The workbench
    // steers while a turn runs instead of sending; a send that loses the race gets `busy`.
    const turn = await this.acceptPrompt(
      agentId,
      prompt,
      getSessions,
      {
        clientMessageId: msg.clientMessageId as string | undefined,
        images: msg.images as ImageAttachment[] | undefined,
      },
      this.claimTurn(agentId),
    );
    // No live provider session — either a daemon restart (reloads records but never
    // auto-resumes runtime, daemon-bootstrap.md § Recovery) or a deferred draft's first-ever
    // send. Either way, `spawnOrResumeSession` resumes from the persisted handle or, for a
    // draft that was never spawned, spawns it for the first time and replays its pinned model.
    afterReply(() => void this.runAccepted(turn, () => ensureSession(this.deps, agentId)));
    return { type: "agent_prompt_response", payload: { agentId } };
  }

  /**
   * Accept a prompt for `agentId` under `claim`, which the caller just took: the agent is
   * `running` from here until the turn's outcome (`settleTurn`). Nothing is sent to clients yet:
   * the answer to the request comes first, then `beginTurn`. Throws, having released the claim and
   * recorded nothing, when the agent is gone, archived or cannot become `running`.
   */
  private async acceptPrompt(
    agentId: string,
    prompt: string,
    getSessions: () => Iterable<Session>,
    opts: TurnOptions,
    claim: TurnClaim,
  ): Promise<AcceptedTurn> {
    try {
      const timeline = await timelineFor(this.deps, agentId);
      // One write: the status and the first sign of a conversation (`hasHistory`).
      await this.deps.manager.setStatus(agentId, "running", { lastUserMessageAt: this.now() });
      const userMessageId = opts.clientMessageId ?? randomUUID();
      return {
        agentId,
        prompt,
        getSessions,
        opts,
        claim,
        timeline,
        userMessageId,
        startedAt: Date.now(),
      };
    } catch (error) {
      claim.release();
      throw error;
    }
  }

  /**
   * Everything an accepted prompt does after its answer was sent, under its claim: tell clients
   * the agent is `running` and show the user's message (`beginTurn`), get the provider session
   * (`startSession`), run the turn and settle it (`executeTurn`). The claim is released when the
   * turn has settled, whatever happened. Never rejects: the outcome of a failure is already on the
   * timeline and in the status (`startSession`, `executeTurn`), and an error that got past those
   * is only logged, so a detached turn can never become an unhandled rejection.
   */
  private async runAccepted(turn: AcceptedTurn, start: () => Promise<AgentSession>): Promise<void> {
    try {
      this.beginTurn(turn);
      const session = await this.startSession(turn, start);
      if (session) {
        // P3: if `mcp.json` changed since this session applied it, reload before the prompt — a
        // reload another caller started is awaited, so a prompt accepted mid-reload waits for it.
        await Promise.race([this.deps.mcpReload?.reloadIfChanged(session), turn.claim.canceled]);
        if (turn.claim.wasCanceled) {
          await this.cancelTurn(turn);
        } else if (!agentIsClosed(this.deps.manager, turn.agentId)) {
          // No await between the cancellation check and handing the prompt to the provider.
          turn.claim.handToProvider();
          await this.executeTurn(turn, session);
        }
      }
    } catch (error) {
      this.deps.logger?.error(
        { agentId: turn.agentId, err: failureText(error) },
        "turn ended on an unexpected error",
      );
    } finally {
      turn.claim.release();
    }
  }

  /**
   * The first frames of an accepted turn, in this order: the agent is `running`, then the user's
   * message, which is also the turn's first row. The row is keyed by `clientMessageId`, else a new
   * id; a provider that echoes it back does not add a second one (`SessionRecorder`'s echo matching).
   * It is recorded before the provider session is spawned or resumed, so whatever goes wrong after
   * it (`startSession`, `executeTurn`) has a message to answer.
   */
  private beginTurn(turn: AcceptedTurn): void {
    const { agentId, prompt, getSessions, opts, timeline } = turn;
    timeline.startEpoch();
    // Log prompt SIZE, never the prompt itself — message contents are user data, not ops metadata.
    this.deps.logger?.info({ agentId, promptChars: prompt.length }, "turn started");
    this.broadcastAll(getSessions(), { type: "agent_update", agentId, status: "running" });
    appendStreamEvent(
      agentId,
      timeline,
      { kind: "user_message", messageId: turn.userMessageId, text: prompt, images: opts.images },
      this.deps.streams,
    );
  }

  /**
   * Get the accepted turn's provider session from `start` (a spawn, a resume or the attached one),
   * or end the turn without one and return undefined. A failure — Pi cannot start or resume, the
   * process dies before the prompt — ends it as a `turn_failed` row and the status `error`
   * (`failTurn`). An interrupt while the session is still starting ends it as `turn_canceled` and
   * `idle` (`cancelTurn`); the start itself carries on, so the next prompt finds the session.
   */
  private async startSession(
    turn: AcceptedTurn,
    start: () => Promise<AgentSession>,
  ): Promise<AgentSession | undefined> {
    const { claim } = turn;
    let started: Promise<AgentSession>;
    let session: AgentSession | undefined;
    try {
      started = start();
      session = await Promise.race([started, claim.canceled.then(() => undefined)]);
    } catch (error) {
      await this.failTurn(turn, error);
      return undefined;
    }
    if (session && !claim.wasCanceled) {
      return session;
    }
    started.catch((error: unknown) =>
      this.deps.logger?.warn(
        { agentId: turn.agentId, err: failureText(error) },
        "session start of a canceled turn failed",
      ),
    );
    await this.cancelTurn(turn);
    return undefined;
  }

  /**
   * Run the accepted turn on `session` and settle it: the events the provider emits are recorded
   * and broadcast as they come (`SessionRecorder`), then the status is settled to `idle` or `error`
   * with one `agent_update`, whether or not the turn left a `turn_*` row (a slash command an
   * extension handles inline leaves none). A `run` that rejects is the turn's failure, recorded and
   * logged like any other: there is no caller left to throw it to.
   */
  private async executeTurn(turn: AcceptedTurn, session: AgentSession): Promise<void> {
    const { agentId, prompt, opts, timeline } = turn;
    // Fire-and-forget: runs concurrently with the turn below, never delays it. See
    // `maybeGenerateTitle` for the write-once/decline-retry contract.
    this.maybeGenerateTitle(agentId, session, prompt, turn.getSessions);

    // A turn MUST always leave the agent in a recoverable state, on every exit path. `session.run`
    // can reject outright rather than ending with a terminal event: a Pi ack rejected at preflight
    // (missing/invalid credentials, provider 403/429, "Agent is already processing") propagates
    // straight out of `run`/`runSlashPrompt`. Finalizing only on the happy path pinned the agent at
    // "running" forever — the composer then offers Steer instead of Send, steering an agent with no
    // live turn answers `{ok:false}`, and every later message in that conversation rendered
    // "failed to send" with no way back. The rejection is recorded as the turn's `turn_failed` row
    // (unless the provider already ended the turn), after which the status is settled.
    let runError: unknown;
    let runRejected = false;
    const endRun = this.recorder.beginClientRun(agentId, session, {
      prompt,
      messageId: turn.userMessageId,
      timeline,
    });
    try {
      await session.run(prompt, opts);
    } catch (err) {
      runError = err;
      runRejected = true;
    }
    // Everything the session emitted is recorded before the turn's own rows and its status.
    const providerEndedTurn = await endRun();

    // The agent was archived or deleted while the turn ran (the close ended it): nothing is left to
    // settle, and the rejection `run()` may carry is the close's own doing, not a failure.
    if (agentIsClosed(this.deps.manager, agentId)) {
      this.deps.logger?.info({ agentId }, "turn ended: agent closed");
      return;
    }
    const lastEvent = timeline.allRows().at(-1)?.event;
    if (runRejected && !providerEndedTurn) this.recordTurnFailure(turn, runError);
    const newStatus =
      runRejected || lastEvent?.kind === "turn_failed" || lastEvent?.kind === "error"
        ? "error"
        : "idle";
    await this.settleTurn(turn, newStatus);

    // autoArchive hook (worktree coupling wired in sprint-008).
    if (opts.autoArchive && lastEvent && isTurnEnd(lastEvent)) {
      await this.deps.manager.archiveAgent(agentId);
    }
  }

  /**
   * End an accepted turn that never reached `session.run`: the reason becomes the turn's
   * `turn_failed` row and the status settles to `error`. An agent archived or deleted meanwhile
   * is left alone (its own notice is the signal).
   */
  private async failTurn(turn: AcceptedTurn, error: unknown): Promise<void> {
    if (agentIsClosed(this.deps.manager, turn.agentId)) {
      this.deps.logger?.info({ agentId: turn.agentId }, "turn ended: agent closed");
      return;
    }
    this.recordTurnFailure(turn, error);
    await this.settleTurn(turn, "error");
  }

  /**
   * End an accepted turn that an interrupt canceled before it reached `session.run`: a
   * `turn_canceled` row, as the provider writes for a turn it cancels, and the status `idle`.
   */
  private async cancelTurn(turn: AcceptedTurn): Promise<void> {
    if (agentIsClosed(this.deps.manager, turn.agentId)) {
      this.deps.logger?.info({ agentId: turn.agentId }, "turn ended: agent closed");
      return;
    }
    appendStreamEvent(turn.agentId, turn.timeline, { kind: "turn_canceled" }, this.deps.streams);
    await this.settleTurn(turn, "idle");
  }

  /** Append and broadcast the turn's `turn_failed` row, carrying `error`'s message (capped); logs it. */
  private recordTurnFailure(turn: AcceptedTurn, error: unknown): void {
    const text = failureText(error);
    this.deps.logger?.warn({ agentId: turn.agentId, err: text }, "turn failure recorded");
    appendStreamEvent(
      turn.agentId,
      turn.timeline,
      { kind: "turn_failed", error: text },
      this.deps.streams,
    );
  }

  /** The turn's end signal: persist the status and broadcast the one `agent_update` that ends it. */
  private async settleTurn(turn: AcceptedTurn, status: "idle" | "error"): Promise<void> {
    const { agentId, getSessions } = turn;
    this.deps.logger?.info(
      { agentId, outcome: status, durationMs: Date.now() - turn.startedAt },
      status === "error" ? "turn failed" : "turn finished",
    );
    await this.deps.manager.setStatus(agentId, status);
    this.broadcastAll(getSessions(), { type: "agent_update", agentId, status });
  }

  /**
   * Fire-and-forget agent title generation on an agent's first substantive prompt. Never awaited
   * by the caller — runs concurrently with the turn itself, so a slow/unavailable provider never
   * delays the actual response.
   *
   * Gates (all must pass to fire): `deps.generateAgentTitle` configured, the record has no title
   * yet (`record.title` — a rename — and `record.labels.title` — an explicit create-time pick —
   * are both write-once: once either is set, this never fires again for that agent), the prompt
   * isn't a slash command, and no generation is already in flight for this agent.
   *
   * On resolve: re-checks the agent still exists AND is still untitled (closes the race against a
   * concurrent rename, delete, or a second prompt's own generation winning first) before writing.
   * `generateAgentTitle` returning `null` (a candidate actually ran and explicitly declined —
   * `<title/>`, "no real task in this message"; failures instead yield the deterministic fallback,
   * see `structured-generation-runtime.ts`) leaves the record untitled on purpose: the same gate
   * lets the NEXT prompt retry, rather than permanently pinning a low-signal first message as the
   * title.
   */
  private maybeGenerateTitle(
    agentId: string,
    session: AgentSession,
    prompt: string,
    getSessions: () => Iterable<Session>,
  ): void {
    if (!this.deps.generateAgentTitle) return;
    const record = this.deps.manager.get(agentId)?.record;
    if (!record || record.title || record.labels?.["title"]) return;
    if (prompt.trim().startsWith("/")) return;
    if (titleGenerationInFlight.has(agentId)) return;
    titleGenerationInFlight.add(agentId);

    this.deps
      .generateAgentTitle({
        modelProvider: record.config?.modelProvider,
        model: record.config?.model,
        prompt,
      })
      .then(async (title) => {
        if (!title) {
          this.deps.logger?.debug({ agentId }, "agent title generation declined");
          return;
        }
        const current = this.deps.manager.get(agentId);
        if (!current || current.record.title || current.record.labels?.["title"]) return;
        await this.deps.manager.updateRecord(agentId, { title });
        try {
          await (current.session ?? session).setSessionName?.(title);
        } catch {
          // Best-effort sync to the provider's own session name; the daemon record is
          // authoritative and already broadcast below either way.
        }
        this.broadcastAll(getSessions(), { type: "agent_update", agentId, title });
      })
      .catch((err) => {
        this.deps.logger?.warn(
          { agentId, err: err instanceof Error ? err.message : String(err) },
          "agent title generation failed",
        );
      })
      .finally(() => titleGenerationInFlight.delete(agentId));
  }
}
