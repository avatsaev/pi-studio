import type {
  AgentCapabilityFlags,
  AgentSessionConfig,
  AgentStreamEvent,
  AgentTodo,
  ImageAttachment,
} from "@av-pi-studio/protocol";

import type { AgentFeature } from "../persistence/entity-schemas.js";
import type { TimelineRow } from "./timeline-store.js";

/**
 * Provider-neutral agent contracts (features/agent-providers.md § AgentClient / § AgentSession /
 * § Capability flags). The rest of the daemon depends only on these interfaces, never on a concrete
 * provider (`pi`, `mock`), so providers stay swappable.
 */

export type Unsubscribe = () => void;

/** Resume / persistence handle for a provider-native session. */
export interface PersistenceHandle {
  provider: string;
  sessionId?: string;
  /** Provider-opaque resume token (e.g. the Pi JSONL session file path). */
  nativeHandle?: unknown;
  metadata?: Record<string, unknown>;
}

export interface AgentModelDefinition {
  id: string;
  label?: string;
  description?: string;
  /**
   * The underlying LLM provider this model belongs to (e.g. `"anthropic"`, `"openai"`,
   * `"google"`) — Pi's own `Model` object always carries this (docs/rpc.md § Model), and it is
   * REQUIRED by Pi's `set_model` RPC's `provider` argument. Distinct from (and never to be
   * confused with) the pi-studio `AgentClient` provider id (`"pi"`, `"mock"`) used to pick which
   * client answers `list_provider_models` — passing that pi-studio id here to `setProviderModel`
   * instead of the model's own provider is exactly the sprint-043 bug ("Model not found:
   * pi/<modelId>"): Pi has no model registered under a provider literally named "pi".
   */
  provider?: string;
  /**
   * Whether the model supports reasoning (Pi's `Model.reasoning`, sprint-070/task-001). Absent
   * ⇒ non-reasoning. Feeds the workbench's draft thinking-level list without a live session.
   */
  reasoning?: boolean;
  /**
   * The thinking levels the model supports (Pi's `Model.thinkingLevelMap` derived via the Pi
   * adapter's `deriveThinkingLevels`, sprint-070/task-001; `["off"]` for non-reasoning models).
   * Absent ⇒ unknown; clients fall back to the full ladder and Pi clamps at apply time.
   */
  thinkingLevels?: string[];
}

/**
 * Provider-neutral shape for a discoverable session command (sprint-040: command discovery, e.g.
 * Pi `get_commands`). `id`/`label`/`description` predate discovery and stay put for backward
 * compatibility; `name`/`source`/`scope`/`path` carry the metadata `get_commands` actually returns
 * (append-only — no existing field narrowed or removed).
 */
export interface AgentCommandDefinition {
  id: string;
  label?: string;
  description?: string;
  /** Invoke token without the leading `/` (e.g. `"review"` for `/review`). */
  name: string;
  /** Origin kind: an extension-registered command, a prompt template, or a skill. */
  source?: "extension" | "prompt" | "skill";
  /** Where the command/template/skill is defined. */
  scope?: "user" | "project" | "temporary";
  /** Filesystem path to the defining file, when known. */
  path?: string;
}

/** Result shapes for the slash-command operations (sprint-037), mirroring Pi RPC response data. */
export interface AgentSessionStats {
  sessionId?: string;
  sessionFile?: string;
  userMessages?: number;
  assistantMessages?: number;
  toolCalls?: number;
  toolResults?: number;
  totalMessages?: number;
  tokens?: {
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    total?: number;
  };
  cost?: number;
  contextUsage?: { tokens?: number | null; contextWindow?: number; percent?: number | null };
  /** Current model id (sprint-042: back-filled from `getRuntimeInfo()` when the provider's own
   * stats payload omits it, so the periodic stats poll is a self-correcting model source). */
  model?: string;
}

export interface AgentCompactResult {
  summary?: string;
  firstKeptEntryId?: string;
  tokensBefore?: number;
  /** Pi's estimate of the context size after compaction (not persisted). */
  estimatedTokensAfter?: number;
  details?: unknown;
}

export interface AgentForkMessage {
  entryId: string;
  text: string;
}

/** Where `AgentClient.forkSession` puts the new session and what it calls it. */
export interface ForkSessionOptions {
  /** The working directory the new session runs in (the source agent's). */
  cwd: string;
  /** The session name the provider shows for the new session. */
  title: string;
}

/** What `AgentClient.forkSession` made, and the message it forked from. */
export interface ForkSessionResult {
  /**
   * Resume handle of the new session, or `null` when the part of the conversation before the
   * message holds nothing (forking the first message): the new agent then starts empty.
   */
  handle: PersistenceHandle | null;
  /** The selected message's text ("" for an image-only message). */
  text: string;
  /** The selected message's images, for the new session's composer. */
  images: { mimeType: string; data: string }[];
}

/** Why a provider refused a fork. */
export type ForkErrorCode = "invalid_entry";

/**
 * A fork the provider refuses, for a reason a client can act on. `message` starts with `<code>: `,
 * like the daemon's other refusals (`busy: …`).
 */
export class ForkError extends Error {
  constructor(
    readonly code: ForkErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ForkError";
  }
}

/** The entry is missing, or is not a user message on the session's active branch. */
export function invalidForkEntry(entryId: string): ForkError {
  return new ForkError(
    "invalid_entry",
    `invalid_entry: entry ${entryId} is not a user message of this session`,
  );
}

/** Where `AgentClient.shakeSession` keeps the originals it replaces. */
export interface ShakeSessionOptions {
  agentId: string;
  /** The daemon's home (`$PI_STUDIO_HOME`); the spill goes to `<home>/shake/<agentId>/`. */
  home: string;
}

/** What `AgentClient.shakeSession` did to a stored session. */
export type ShakeSessionResult =
  | {
      outcome: "shaken";
      shakeId: string;
      tokensBefore: number;
      tokensAfter: number;
      regions: number;
    }
  | { outcome: "nothing_to_shake"; tokensBefore: number };

/** Why a provider refused a shake: no session file yet, or the agent's spill folder is full. */
export type ShakeErrorCode = "not_shakeable" | "cap_exceeded";

/** A shake the provider refuses, for a reason a client can act on. */
export class ShakeError extends Error {
  constructor(
    readonly code: ShakeErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ShakeError";
  }
}

export interface AgentCycleModelResult {
  model?: unknown;
  thinkingLevel?: string;
  isScoped?: boolean;
}

/** Runtime info echoed from a live session. */
export interface ProviderRuntimeInfo {
  provider: string;
  sessionId?: string;
  model?: string;
  thinkingOptionId?: string;
  /** Effective thinking level of a LIVE session (sprint-070/task-001) — what the provider is
   * actually running with after Pi's own clamping, re-read from Pi `get_state` after every
   * set/model-switch. Distinct from `thinkingOptionId` (the requested/pinned option id). */
  thinkingLevel?: string;
  extra?: Record<string, unknown>;
}

/**
 * One agent's todo list as a provider reports it: already sorted by id and capped to the protocol
 * limits (`capAgentTodos`), so `truncated` has to travel with the tasks. The service adds the
 * agent id and `seq` to make the wire `AgentTodosSnapshot`.
 */
export interface AgentTodoList {
  tasks: AgentTodo[];
  truncated: boolean;
}

/**
 * A provider UI request translated onto the generic channel (features/extension-ui-rpc.md § Provider
 * contract extension). All Pi-specific knowledge (which methods block, surface-key namespacing,
 * clear-by-omission, timeout field name) lives in the adapter that produces this — the daemon layers
 * above never interpret `payload` or know `method`'s vocabulary.
 */
export interface ProviderUiRequest {
  /** Provider-scoped id (Pi's `id`). NEVER use this as a daemon-global map key — two agents may
   *  reuse the same provider id independently; the daemon mints its own wire id per request. */
  requestId: string;
  method: string;
  expectsResponse: boolean;
  payload: Record<string, unknown>;
  /** Present only for retained (last-value-wins) surfaces; already namespaced by the adapter. */
  surfaceKey?: string;
  /** True ⇒ this update clears the surface at `surfaceKey` rather than setting it. */
  removed?: boolean;
  timeoutMs?: number;
}

/** The answer forwarded back to the provider for a dialog method. */
export interface ProviderUiResponse {
  value?: string;
  confirmed?: boolean;
  cancelled?: boolean;
}

/** Context passed when launching/resuming a session (cwd, env, logger, …). */
export interface LaunchContext {
  cwd?: string;
  env?: Record<string, string>;
  logger?: Pick<Console, "info" | "warn" | "error">;
}

export interface RunOptions {
  images?: ImageAttachment[];
  attachments?: unknown;
  clientMessageId?: string;
  outputSchema?: Record<string, unknown>;
}

export type StartTurnOptions = RunOptions;

/** What the provider did with a steer / follow-up: held it in its queue, or handled it at once. */
export interface SteerResult {
  disposition: "queued" | "handled";
}

/** Options for a steering / follow-up message injected into a live turn. */
export interface SteerOptions {
  images?: ImageAttachment[];
}

export interface CreateSessionOptions {
  env?: Record<string, string>;
}

export interface ImportSessionArgs {
  providerHandleId: string;
  cwd: string;
  /** Environment of the session's process, on top of the provider's own (`LaunchContext.env`). */
  env?: Record<string, string>;
}

export interface ImportSessionResult {
  session: AgentSession;
  persistence: PersistenceHandle;
}

/** One running instance of an agent: one provider, one model, one cwd, one timeline. */
export interface AgentSession {
  readonly provider: string;
  readonly id: string;
  readonly capabilities: AgentCapabilityFlags;
  readonly features?: AgentFeature[];

  run(prompt: string, opts?: RunOptions): Promise<void>;
  startTurn(prompt: string, opts?: StartTurnOptions): Promise<{ turnId: string }>;

  /**
   * Events the session emits, whenever it emits them: during a `run()`, between runs, and for a run
   * the runtime started on its own (a Pi extension's `sendUserMessage` from a timer or a handler).
   *
   * - Events emitted before the first subscriber are held, at most 256 (when more arrive the oldest
   *   are dropped and one `warn` is logged), and delivered to the first subscriber, in order, before
   *   anything newer. A session can emit before the daemon attaches to it: Pi runs `session_start`
   *   handlers at process start.
   * - A provider emits a turn's `turn_started` and its one terminal event (`turn_completed`,
   *   `turn_failed`, `turn_canceled`) for EVERY run, whoever started it.
   */
  subscribe(cb: (event: AgentStreamEvent) => void): Unsubscribe;
  /**
   * Called once, with the reason, when the session's runtime ends without `close()` asking for it
   * (Pi: the process was killed or exited). A run in progress, whoever started it, has already ended
   * by then, with a `turn_failed` carrying the same reason; no turn is invented between turns. The session is dead
   * from then on: the owner detaches it and the next prompt starts a fresh one. `close()` never
   * calls it. A session already dead when this is called reports at once. Absent on a provider
   * whose sessions have no runtime that can end on its own.
   */
  onExit?(cb: (reason: string) => void): Unsubscribe;

  getRuntimeInfo(): ProviderRuntimeInfo;

  describePersistence(): PersistenceHandle | null;
  /**
   * Whether the session's runtime has child processes other than its own enabled stdio MCP servers
   * (Pi: a helper an extension started, a stdio server that is no longer enabled —
   * features/mcp-servers.md § Reaper, D16/D26). The daemon never closes such a session for
   * idleness; a runtime whose answer cannot be had answers `true`. Absent: the session is never
   * closed for idleness.
   */
  hasBlockingChildProcesses?(): Promise<boolean>;
  interrupt(): Promise<void>;
  /**
   * Ends the runtime. A turn still running ends first as `turn_canceled` (never `turn_failed`), so
   * its `run()` resolves; subscribers and `onExit` listeners are dropped afterwards.
   */
  close(): Promise<void>;

  // Optional capabilities.
  listCommands?(): Promise<AgentCommandDefinition[]>;
  setModel?(id: string): Promise<void>;
  setThinkingOption?(id: string): Promise<void>;
  /** Available thinking levels for the session's CURRENT model (sprint-070/task-001) — Pi RPC
   * `get_available_thinking_levels`, authoritative for a live process. Absent on providers
   * without thinking support. */
  listThinkingLevels?(): Promise<string[]>;
  setFeature?(id: string, value: unknown): Promise<void>;
  tryHandleOutOfBand?(message: unknown): boolean;

  // Steering (features/agent-sessions.md § Steering) — inject a message into a LIVE turn without
  // starting a new turn. Request/response, mirroring Pi RPC `steer`/`follow_up`. Present only where
  // the provider supports it (capabilities.supportsSteering).
  /** `steer` — queue a message delivered after the current assistant turn's tool calls. */
  steer?(message: string, opts?: SteerOptions): Promise<SteerResult>;
  /** `follow_up` — queue a message delivered only after the agent fully stops. */
  followUp?(message: string, opts?: SteerOptions): Promise<SteerResult>;
  /** `clear_queue` — empty the provider's steering and follow-up queues, returning what they held. */
  clearQueue?(): Promise<{ steering: string[]; followUp: string[] }>;

  // Slash-command operations (sprint-037) — optional, present only where the provider RPC exists.
  /** `/session` — mirrors Pi RPC `get_session_stats`. */
  getSessionStats?(): Promise<AgentSessionStats>;
  /** `/compact` — mirrors Pi RPC `compact`. */
  compact?(customInstructions?: string): Promise<AgentCompactResult>;
  /** `/new` — mirrors Pi RPC `new_session`. Does NOT replace this `AgentSession` instance. */
  newSession?(): Promise<{ cancelled: boolean }>;
  /** `/resume` — mirrors Pi RPC `switch_session`. */
  switchSession?(sessionPath: string): Promise<{ cancelled: boolean }>;
  /** `/clone` — mirrors Pi RPC `clone`. */
  clone?(): Promise<{ cancelled: boolean }>;
  /** `/name` — mirrors Pi RPC `set_session_name`. */
  setSessionName?(name: string): Promise<void>;
  /** `/export` — mirrors Pi RPC `export_html`. */
  exportHtml?(outputPath?: string): Promise<{ path: string }>;
  /** `/model` (set) — mirrors Pi RPC `set_model` (distinct from the legacy string-only `setModel?`). */
  setProviderModel?(provider: string, modelId: string): Promise<unknown>;
  /** The models THIS process can switch to — mirrors Pi RPC `get_available_models`. Pi loads
   *  `models.json` once at spawn, so after an edit a fresh process's list can differ from this one. */
  listModels?(): Promise<AgentModelDefinition[]>;
  /** Re-read the model configuration (Pi: `models.json`, credentials) in this process, so `listModels` and
   *  `setProviderModel` see later edits without a restart. Resolves `false` when the runtime cannot. */
  reloadModels?(): Promise<boolean>;
  /** Re-read the runtime's resources in this process — Pi's MCP config included
   *  (swe/features/mcp-servers.md § Applying changes to agents, D15) — so MCP servers and other
   *  file-defined resources apply to the LIVE process without a restart. Resolves `true` when the
   *  runtime acked the reload handled, which is after the reload finished; `false` when the runtime
   *  cannot (Pi without the hidden command). */
  reloadResources?(): Promise<boolean>;

  /** `/model` (cycle) — mirrors Pi RPC `cycle_model`. */
  cycleModel?(): Promise<AgentCycleModelResult>;
  /** `/copy` — mirrors Pi RPC `get_last_assistant_text`. */
  getLastAssistantText?(): Promise<string | null>;

  // Extension UI (features/extension-ui-rpc.md) — present only where the provider supports it
  // (capabilities.supportsExtensionUi). The daemon never interprets `ProviderUiRequest.payload`;
  // all method-specific semantics live in the adapter that implements these two members.
  /**
   * Subscribe to provider-emitted UI dialogs and fire-and-forget events. Requests emitted before the
   * first subscriber are held, at most 256 (when more arrive the oldest are dropped and one `warn` is
   * logged), and delivered to it first, in order, as `subscribe` holds events: a session's
   * `session_start` handlers can raise a status or a notification before the daemon attaches.
   */
  onUiRequest?(cb: (req: ProviderUiRequest) => void): Unsubscribe;
  /** Answer a dialog by its provider-scoped `requestId` (never the daemon's minted wire id). */
  respondToUi?(providerRequestId: string, response: ProviderUiResponse): void;

  // Agent todos (features/agent-todos.md) — present only where the provider supports it
  // (capabilities.supportsTodos). Payloads are provider-neutral `AgentTodoList`s, already capped; the
  // daemon never sees an extension's own task shape.
  /** Subscribe to live snapshots of the agent's whole todo list (last-value-wins). */
  onTodos?(cb: (list: AgentTodoList) => void): Unsubscribe;
  /**
   * Re-derive the list from the session's CURRENT native session file (re-read each call, so it
   * follows a fork/new_session rebind). Throws on an unreadable file so the caller can log it with
   * the agent id; a missing file is an empty list. Asynchronous: the file is read off the event loop.
   */
  readTodos?(): Promise<AgentTodoList>;
}

/** A provider client: creates/resumes sessions and exposes discovery. */
export interface AgentClient {
  readonly provider: string;
  readonly capabilities: AgentCapabilityFlags;

  createSession(
    config: AgentSessionConfig,
    launchContext?: LaunchContext,
    options?: CreateSessionOptions,
  ): Promise<AgentSession>;

  resumeSession(
    handle: PersistenceHandle,
    overrides?: Partial<AgentSessionConfig>,
    launchContext?: LaunchContext,
  ): Promise<AgentSession>;

  /** `session`: a live session of this provider whose own list should answer (see
   *  `AgentSession.listModels`) — otherwise a fresh, sessionless discovery. */
  listModels(opts?: { cwd?: string; session?: AgentSession }): Promise<AgentModelDefinition[]>;
  isAvailable(): Promise<boolean> | boolean;

  // Optional capabilities.
  importSession?(args: ImportSessionArgs): Promise<ImportSessionResult>;
  getDiagnostic?(): Promise<unknown>;
  /**
   * Resolve the model a brand-new session with no explicit override would run on — settings'
   * configured default, else the provider's built-in default — WITHOUT spawning a persistent
   * session. Backs the workbench's "preselect the default model on a new chat": the value is a
   * display seed only, pinned into `config.model`/`config.modelProvider` only once the draft
   * materializes (`slash-command-operations.ts` `persistModel`, `agent-service.ts`
   * `spawnOrResumeSession`). Providers without a cheap session-less lookup omit this — the RPC
   * handler (`resolve_default_model`) just returns an empty result and the client shows a
   * placeholder.
   */
  resolveDefaultModel?(opts?: {
    cwd?: string;
  }): Promise<{ provider?: string; model?: string; thinkingLevel?: string } | null>;
  /**
   * Rebuild a full timeline from a provider-native resume handle, without spawning a live
   * session. Used when the daemon's in-memory `AgentTimelineStore` is empty (e.g. after a
   * restart) but the agent record still carries a `persistence` handle — the `pi` provider
   * implements this by reading its own on-disk JSONL session file
   * (`session-hydration.ts`) in a worker thread, so the daemon's event loop is not blocked while
   * the file is parsed. Resolves `[]` for a missing or damaged file; rejects when the read itself
   * failed (a dead worker). Providers without durable native history omit this.
   */
  hydrateTimeline?(handle: PersistenceHandle): Promise<TimelineRow[]>;
  /**
   * Process-less counterpart of `AgentSession.readTodos`: derive the list from a provider-native
   * resume handle without spawning anything (the `hydrateTimeline` precedent), for a record that
   * has no live session after a daemon restart. Rejects on an unreadable file.
   */
  readTodos?(handle: PersistenceHandle): Promise<AgentTodoList>;
  /**
   * Branch a stored session into a NEW one, without spawning anything (features/conversation-fork.md
   * § Provider contract): the new session holds the source's conversation up to, and excluding,
   * the user message `entryId`; the source is not changed. Rejects with a `ForkError`
   * (`invalid_entry`) when `entryId` is not a user message of the source's active branch, and with
   * the provider's own error when the source cannot be read. Providers without durable native
   * history omit this.
   */
  forkSession?(
    source: PersistenceHandle,
    entryId: string,
    opts: ForkSessionOptions,
  ): Promise<ForkSessionResult>;
  /**
   * The user messages of a stored session's active branch, oldest first, one entry per message (an
   * image-only message has `text: ""`) — the fork picker's list, read without spawning anything.
   * A source with no saved history lists none; rejects when the read itself failed.
   */
  forkMessages?(source: PersistenceHandle): Promise<AgentForkMessage[]>;
  /**
   * Manual context shake (swe/features/context-shake.md § Manual shake): replace heavy old tool
   * output of a stored session with placeholders by appending edits to its history, without
   * spawning anything. The caller guarantees no provider process is attached. Rejects with a
   * `ShakeError` (`not_shakeable`, `cap_exceeded`) or the provider's own error. Providers without
   * editable native history omit this.
   */
  shakeSession?(source: PersistenceHandle, opts: ShakeSessionOptions): Promise<ShakeSessionResult>;
}
