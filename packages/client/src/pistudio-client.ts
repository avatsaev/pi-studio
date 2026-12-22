import type {
  AgentCloneResponse,
  AgentCompactResponse,
  AgentCycleModelResponse,
  AgentExportHtmlResponse,
  AgentForkMessagesResponse,
  AgentForkResponse,
  AgentLastAssistantTextResponse,
  AgentListCommandsResponse,
  AgentNewSessionResponse,
  AgentSessionStatsResponse,
  AgentSetModelResponse,
  AgentSetSessionNameResponse,
  AgentSetThinkingResponse,
  AgentShakeResponse,
  ContextCompactionSettings,
  ContextCompactionSettingsPatch,
  ContextSettingsResponse,
  ContextSettingsUpdate,
  AgentStreamEvent,
  AgentSwitchSessionResponse,
  AgentThinkingLevelsResponse,
  AgentTodosListResponse,
  AgentTodosSnapshot,
  AgentTodosUpdate,
  AgentUiPendingRequest,
  AgentUiRequest,
  AgentUiResolved,
  AgentUiResponse,
  AgentUiSurface,
  CreateAgentRequest,
  DaemonUpdateApplyResponse,
  DaemonUpdateCheckResponse,
  DaemonUpdateSetAutoCheckResponse,
  DaemonUpdateStatus,
  DaemonUpdateStatusPush,
  DaemonUpdateStatusResponse,
  ExtensionPacksListResponse,
  ExtensionPacksSetResponse,
  ExtensionsUpdateResponse,
  FetchAgentTimelineResponse,
  McpServersImportRequest,
  McpServersImportResponse,
  McpServersListResponse,
  McpServersPatchRequest,
  McpServersPatchResponse,
  McpServersRemoveRequest,
  McpServersRemoveResponse,
  McpServersSaveRequest,
  McpServersSaveResponse,
  McpServersSetOptionsRequest,
  McpServersSetOptionsResponse,
  McpServersSignOutResponse,
  McpServersStatusResponse,
  McpStatusSnapshot,
  PiPackagesInstallResponse,
  PiPackagesListResponse,
  PiPackagesRemoveResponse,
  PiPackagesSetEnabledResponse,
  ProviderAuthInfo,
  ProviderAuthType,
  ProviderCustomRemoveResult,
  ProviderCustomSaveResult,
  SessionMessage,
  SkillsInstallResponse,
  SkillsListResponse,
  SkillsPreviewResponse,
  SkillsRemoveResponse,
  SkillsSetCategoriesResponse,
  SkillsSetEnabledResponse,
  SkillsUpdateAllResponse,
  SteerForceResponse,
  SteerRetractResponse,
  TimelineDirection,
  ViewerSettings,
  ViewerSettingsGetResponse,
  ViewerSettingsPatchEntry,
  ViewerSettingsSetResponse,
  ViewerSettingsUpdate,
} from "@av-pi-studio/protocol";
import {
  AgentStreamHub,
  type AgentStreamSubscribeOptions,
  type AgentStreamSubscription,
} from "./agent-stream.js";
import { waitForAgentIdle, type WaitForIdleOptions, type WaitForIdleResult } from "./agent-wait.js";
import type { DaemonClient } from "./daemon-client.js";

const DAEMON_UPDATE_CHECK_TIMEOUT_MS = 30_000;

// Pure skill-install-source classifier (sprint-077/task-002, `@av-pi-studio/protocol`) —
// re-exported so the web client can classify a pasted source string without a round trip.
export { detectSkillSource } from "@av-pi-studio/protocol";

/**
 * High-level `PiStudioClient` SDK facade over the low-level `DaemonClient` driver.
 *
 * Exposes workspace/agent/provider handles plus update handler registration, mirroring the
 * scope's `Pi-StudioClient` surface (architecture/client-app-runtime.md § Layered client library /
 * Facade and features/agent-sessions.md § Public Contract). Method names follow the server RPC
 * type names (`create_agent_request`, `send_agent_prompt`, `interrupt_agent`, `update_agent`,
 * `resume_agent`, `import_agent_session`, `fetch_agent_timeline_request`, and the sprint-037
 * slash-command RPCs: `agent_session_stats_request`, `agent_compact_request`,
 * `agent_new_session_request`, `agent_switch_session_request`, `agent_fork_request`,
 * `agent_fork_messages_request`, `agent_clone_request`, `agent_set_session_name_request`,
 * `agent_export_html_request`, `agent_set_model_request`, `agent_cycle_model_request`,
 * `agent_last_assistant_text_request`), plus command discovery `agent_list_commands_request`.
 *
 * Out of scope: app runtime controller (sprint-012), terminal router (task-003).
 */

/**
 * RPC timeout for `agent_compact_request`. Summarising a large context routinely outlasts the 30 s
 * default, and the daemon holds the request open for the whole compaction. A timeout fails only
 * this call (`rpcTimeoutMs ≠ socket death`); compaction progress keeps following the stream.
 */
export const COMPACT_TIMEOUT_MS = 10 * 60_000;

/**
 * RPC timeout for `agent_shake_request`. The daemon first closes the agent's Pi process and waits for
 * it to exit, then plans and writes on the session file in its file worker; a very large session can
 * outlast the 30 s default. No model call runs. A timeout fails only this call (the socket stays up).
 */
export const SHAKE_TIMEOUT_MS = 5 * 60_000;

/**
 * RPC timeout for `skills_remove_request`. The daemon bounds its own spawn at 600 s
 * (`swe/architecture/pi-resource-management.md` § Timeouts); the SDK timeout is set above that so
 * a slow `skills remove` process reports its own `timeout` domain error before the client gives up
 * and treats the socket as dead.
 */
export const REMOVE_SKILL_TIMEOUT_MS = 660 * 1000;

/**
 * RPC timeout for `skills_update_all_request`: one `skills update -g -y` spawn, bounded at 600 s
 * daemon-side; 660 s covers it plus margin (same idiom as `REMOVE_SKILL_TIMEOUT_MS`).
 */
export const UPDATE_ALL_SKILLS_TIMEOUT_MS = 660 * 1000;

/**
 * RPC timeout for `skills_preview_request`. The daemon bounds its own clone/fetch spawn at 120 s
 * (`swe/architecture/pi-resource-management.md` § Timeouts); the SDK timeout is set above that.
 */
export const PREVIEW_SKILL_SOURCE_TIMEOUT_MS = 150 * 1000;

/**
 * RPC timeout for `skills_install_request`. The daemon bounds its own `skills add` spawn at 600 s;
 * 660 s covers one spawn plus margin (same idiom as `REMOVE_SKILL_TIMEOUT_MS`).
 */
export const INSTALL_SKILLS_TIMEOUT_MS = 660 * 1000;

/**
 * RPC timeout for `mcp_servers_status_request`. The daemon kills a `pi mcp list` status run at
 * 90 s (`swe/features/mcp-servers.md` § Limits), so the client waits 100 s: enough for the
 * daemon's own `timeout` outcome to arrive as a domain answer before this gives up.
 */
export const MCP_STATUS_TIMEOUT_MS = 100 * 1000;

/**
 * RPC timeout for `mcp_servers_sign_out_request`. The daemon bounds its own `pi mcp logout` spawn
 * at 30 s (`MCP_LOGOUT_TIMEOUT_MS`) and then answers `sign_out_failed`; 45 s covers that domain
 * answer, which the 30 s default would cut off first.
 */
export const MCP_SIGN_OUT_TIMEOUT_MS = 45_000;

/**
 * RPC timeout for `pi_packages_install_request`/`_remove_request`/`_set_enabled_request`. The
 * daemon bounds `pi install`/`pi remove` at 600 s, but a change first waits for any sync, update
 * or other Pi package change in progress, so it gets the sync's 15 minutes.
 */
export const PI_PACKAGE_CHANGE_TIMEOUT_MS = 15 * 60_000;

/**
 * RPC timeout for `provider_custom_save_request`. The daemon bounds its model-list fetch at 15 s
 * and then writes two files; 45 s covers both with margin.
 */
export const CUSTOM_PROVIDER_SAVE_TIMEOUT_MS = 45_000;

/**
 * RPC timeout for `extension_packs_set_request`. The response arrives only after the triggered sync
 * finishes; the daemon installs entries one after another, each bounded at 180 s, so 900 s covers
 * five installs.
 */
export const EXTENSION_PACKS_SYNC_TIMEOUT_MS = 15 * 60_000;

/**
 * RPC timeout for `extensions_update_request`. The daemon bounds `pi update --extensions` at 600 s,
 * but the update first waits for any sync or other Pi package change in progress, so it gets the
 * sync's 15 minutes.
 */
export const EXTENSIONS_UPDATE_TIMEOUT_MS = 15 * 60_000;

/**
 * RPC timeout for the requests that may start the agent's Pi process before they act: `resume_agent`,
 * `import_agent_session`, `agent_fork_request`, `agent_fork_messages_request`,
 * `agent_clone_request` and `agent_list_commands_request` (a process spawned lazily after a daemon
 * restart, then one Pi command). The daemon bounds each Pi request at 60 s, so 150 s covers the
 * spawn and the command plus margin.
 */
export const SESSION_START_TIMEOUT_MS = 150 * 1000;

/**
 * RPC timeout for the requests that are one Pi command which is not instant: `interrupt_agent`,
 * `agent_new_session_request` and `agent_switch_session_request` (a large session file loads). The
 * daemon rejects a Pi command at 60 s, so 90 s lets its own error arrive instead of a generic
 * timeout.
 */
export const PI_COMMAND_TIMEOUT_MS = 90 * 1000;

/**
 * RPC timeout for `create_pistudio_worktree_request` and `pistudio_worktree_archive_request`.
 * `git worktree add` checks out a whole tree and the project's `setup`/`teardown` commands run
 * before the answer, with no daemon-side bound. No facade method sends these; the CLI does.
 */
export const WORKTREE_TIMEOUT_MS = 10 * 60_000;

// ─── Update handler types ─────────────────────────────────────────────────────

export type PiStudioAgentUpdateHandler = (update: AgentUpdateMessage) => void;
export type PiStudioWorkspaceUpdateHandler = (update: WorkspaceUpdateMessage) => void;
/** Metadata carried alongside a live `agent_stream` event (daemon-owned, not provider-replayed). */
export interface AgentStreamEventMeta {
  /** ISO-8601 or epoch-millis timestamp the daemon stamped on this event's timeline row. */
  timestamp?: string | number;
  seq?: number;
}

export type PiStudioAgentStreamHandler = (
  event: AgentStreamEvent,
  meta: AgentStreamEventMeta,
) => void;

/** Shape of an inbound `agent_update` session message (append-only; passthrough). */
export interface AgentUpdateMessage {
  type: "agent_update";
  agentId: string;
  status?: string;
  title?: string;
  labels?: Record<string, string>;
  /** Effective thinking level (sprint-070) — present on set/model-change/update broadcasts. */
  thinkingLevel?: string;
  [key: string]: unknown;
}

/** Shape of an inbound `workspace_update` session message. */
export interface WorkspaceUpdateMessage {
  type: "workspace_update";
  workspaceId: string;
  [key: string]: unknown;
}

// ─── Agent / timeline / workspace / provider handle interfaces ──────────────────

export interface PiStudioAgentTimelineHandle {
  /** Fetch a bounded page of authoritative timeline history. */
  fetch(opts?: {
    cursor?: string;
    direction?: TimelineDirection;
    limit?: number;
  }): Promise<FetchAgentTimelineResponse>;
  /**
   * Receive this agent's `agent_stream` events. The daemon sends them only to a connection that
   * subscribed: the first local subscriber of an agent subscribes on the daemon (one
   * subscription per agent, shared), and the last `unsubscribe` ends it. The subscription is made
   * again after a reconnect (with what was last seen as `known`; an unchanged timeline answers
   * with no rows). `opts`:
   * `limit` rows wanted in snapshots (default 0, live frames only), `known` (what the caller
   * holds) and `onSnapshot` (each page answered for this subscriber, delivered before any later
   * frame). A refusal rejects `ready` with `AgentStreamError`; the handler never fires.
   */
  subscribe(
    handler: PiStudioAgentStreamHandler,
    opts?: AgentStreamSubscribeOptions,
  ): AgentStreamSubscription;
}

export interface PiStudioAgentActions {
  readonly agentId: string;
  readonly timeline: PiStudioAgentTimelineHandle;
  /**
   * Send a prompt. Resolves `{ agentId }` as soon as the daemon has ACCEPTED it (the agent is
   * `running`); the turn runs on after the answer and reports through `timeline.subscribe` rows and
   * one `agent_update` (`idle` or `error`). Use `waitForIdle()` to wait for that. A refusal
   * (`RpcError` with message `busy: …` or `unknown agent: …`) means nothing started — including a
   * send made after the previous answer but before that turn's `agent_update`.
   */
  send(
    prompt: string,
    opts?: { clientMessageId?: string; images?: unknown[] },
  ): Promise<{ agentId: string }>;
  /**
   * Resolve when the agent is not `running` or `initializing`: at once if it is not now, else on
   * its next `agent_update` with status `idle` or `error` (`closed` when it is archived or deleted
   * meanwhile; an agent the daemon does not list is `closed` too). Rejects with
   * `WaitForIdleTimeoutError` after `timeoutMs` (no limit when omitted), with an `AbortError` when
   * `signal` aborts, and with `WaitForIdleConnectionClosedError` when the connection closes. Call
   * it after `send` or `createAgent` has answered: the agent is `running` from that answer on.
   */
  waitForIdle(opts?: WaitForIdleOptions): Promise<WaitForIdleResult>;
  /** Interrupt the current turn. */
  interrupt(): Promise<unknown>;
  /** Steer the LIVE turn — inject a message delivered after the current assistant turn's tool
   *  calls, before the next LLM call. Provider must support steering (Pi does). */
  steer(message: string, opts?: { clientMessageId?: string; images?: unknown[] }): Promise<unknown>;
  /** Take a queued message back (`steeringControls`): `ok: true` hands its text/images back. */
  retractSteer(messageId: string): Promise<SteerRetractResponse>;
  /** Cancel the live turn and send queued message(s) now (`steeringControls`); no id = the oldest. */
  forceSteer(messageId?: string): Promise<SteerForceResponse>;
  /** Queue a follow-up message delivered only after the agent fully stops. */
  followUp(
    message: string,
    opts?: { clientMessageId?: string; images?: unknown[] },
  ): Promise<unknown>;
  /** Update model/thinking/features/title/labels without recreating the session. */
  update(patch: {
    model?: string;
    thinkingOptionId?: string;
    featureValues?: Record<string, unknown>;
    title?: string;
    labels?: Record<string, string>;
  }): Promise<unknown>;
  /** Resume a closed session via its persistence handle. */
  resume(): Promise<unknown>;
  /** Archive (soft-delete) the agent — closes the runtime, keeps the record for resume. */
  archive(): Promise<unknown>;
  /** Permanently delete the agent's persisted record (hard delete — no trace, cannot resume). */
  delete(): Promise<unknown>;
  /** Subscribe to `agent_update` events scoped to this agent. */
  onUpdate(handler: PiStudioAgentUpdateHandler): () => void;

  // Slash-command operations (sprint-037): Pi built-ins with a real Pi RPC equivalent. Each
  // resolves to the RPC's `payload` (the daemon unwraps `{type, requestId, payload}` to just
  // `payload` for a correlated response — see DaemonClient.request's resolvePending contract).
  /** `/session` — read-only stats (tokens, cost, context-window usage). */
  sessionStats(): Promise<AgentSessionStatsResponse["payload"]>;
  /** `/compact` — manually compact conversation context. */
  compact(customInstructions?: string): Promise<AgentCompactResponse["payload"]>;
  /**
   * Context shake — replace heavy old content with placeholders that name a saved copy, no model
   * call. Refused with `rpc_error` `busy` while the agent is running or compacting.
   */
  shake(): Promise<AgentShakeResponse["payload"]>;
  /** `/new` — start a fresh session in place. */
  newSession(): Promise<AgentNewSessionResponse["payload"]>;
  /** `/resume` — load a different session file in place. */
  switchSession(sessionPath: string): Promise<AgentSwitchSessionResponse["payload"]>;
  /**
   * `/fork` — fork a new session from a previous user message. The source agent is untouched; the
   * payload carries the new `agent`, and the message's `text` and `images` for the composer.
   */
  fork(entryId: string): Promise<AgentForkResponse["payload"]>;
  /** Fork picker — user messages available to fork from. */
  forkMessages(): Promise<AgentForkMessagesResponse["payload"]>;
  /** `/clone` — duplicate the active branch into a new session at the current position. */
  clone(): Promise<AgentCloneResponse["payload"]>;
  /** `/name` — set the session display name. */
  setSessionName(name: string): Promise<AgentSetSessionNameResponse["payload"]>;
  /** `/export` — export the session to an HTML file. */
  exportHtml(outputPath?: string): Promise<AgentExportHtmlResponse["payload"]>;
  /** `/model` (set) — switch to a specific provider model. */
  setModel(provider: string, modelId: string): Promise<AgentSetModelResponse["payload"]>;
  /** `/model` (cycle) — cycle to the next available model. */
  cycleModel(): Promise<AgentCycleModelResponse["payload"]>;
  /** `/copy` — the text content of the last assistant message. */
  lastAssistantText(): Promise<AgentLastAssistantTextResponse["payload"]>;

  // Command discovery (sprint-040): user/project-authored commands — extension commands,
  // prompt templates, and skills — surfaced from Pi's `get_commands`. Disjoint from the
  // built-in slash commands above.
  /** List the session's discoverable commands (extensions, prompt templates, skills). */
  listCommands(): Promise<AgentListCommandsResponse["payload"]>;

  // Thinking-level pair (sprint-070): `setThinking` applies and resolves to the EFFECTIVE
  // (possibly Pi-clamped) level; `listThinkingLevels` answers live sessions only (drafts read
  // the model catalogue). Gate on the `thinkingLevels` server feature flag
  // (`server_info.features`).
  /** Set the thinking level; response `level` is the effective value after provider clamping. */
  setThinking(level: string): Promise<AgentSetThinkingResponse["payload"]>;
  /** Available thinking levels for the session's current model. */
  listThinkingLevels(): Promise<AgentThinkingLevelsResponse["payload"]>;
}

export interface PiStudioWorkspaceActions {
  readonly workspaceId: string;
  /** Subscribe to `workspace_update` events scoped to this workspace. */
  onUpdate(handler: PiStudioWorkspaceUpdateHandler): () => void;
}

export interface ProviderModel {
  id: string;
  label?: string;
  description?: string;
  /**
   * The model's own underlying LLM provider (e.g. `"anthropic"`) — REQUIRED by
   * `AgentHandle.setModel(provider, modelId)`'s `provider` argument. Distinct from the
   * `ListProviderModelsResponse.provider` field above, which is the pi-studio `AgentClient` id
   * (`"pi"`/`"mock"`) used only to pick which client answered this list.
   */
  provider?: string;
  /** Whether the model supports reasoning (Pi `Model.reasoning`; sprint-070). Absent ⇒
   * non-reasoning. Lets a draft's thinking selector offer the right levels with no live
   * session. */
  reasoning?: boolean;
  /** The thinking levels the model supports (derived from Pi's `thinkingLevelMap`; `["off"]`
   * for non-reasoning models; sprint-070). Absent ⇒ unknown — fall back to the full ladder and
   * let Pi clamp at apply time. */
  thinkingLevels?: string[];
}

export interface ListProviderModelsResponse {
  type: "list_provider_models_response";
  requestId: string;
  provider: string;
  models: ProviderModel[];
}

export interface ResolveDefaultModelResponse {
  type: "resolve_default_model_response";
  requestId: string;
  provider: string;
  /** The model a brand-new session with no override would run on — settings' configured default,
   * else the provider's built-in default — or `undefined` if the provider can't resolve one
   * without spawning a session. Display-only: never itself sent back to the daemon as a pick. */
  model?: string;
  /** The fresh default thinking level Pi would start a new session at (sprint-070), when the
   * provider reports one. */
  thinkingLevel?: string;
  /** The resolved model's own underlying LLM provider (e.g. `"anthropic"`) — same distinction as
   * `ProviderModel.provider`, required to pin it via `config.modelProvider` if the draft
   * materializes without the user ever changing it. */
  modelProvider?: string;
}

export interface PiStudioProviderActions {
  /** List available providers. */
  listProviders(): Promise<unknown>;
  /** List models for a provider. `agentId`: answer from that agent's live process when it has
   *  one — the list its `setModel` accepts (the daemon has it re-read `models.json` when the file
   *  changed). `refresh`: first ask custom providers' endpoints for their current models (throttled
   *  daemon-side, up to a few seconds); for a user opening a model picker, not for polling. */
  listModels(
    provider: string,
    opts?: { agentId?: string; refresh?: boolean },
  ): Promise<ListProviderModelsResponse>;
  /** Resolve the model a brand-new session would run on with no override — backs the
   * web-client's "preselect the default model on a new chat" before anything is spawned. */
  resolveDefaultModel(provider: string, cwd?: string): Promise<ResolveDefaultModelResponse>;
  /** Trigger an explicit provider snapshot refresh (no hidden revalidation). */
  refreshSnapshot(): Promise<unknown>;
}

// ─── Provider auth (remote login flows) ─────────────────────────────────────────

/**
 * The five `provider_auth_*` request/response pairs have real protocol schemas (sprint-055), but the
 * per-flow progress push does **not** — it rides `sessionMessageBaseSchema`'s passthrough fallback,
 * the established convention for this family (see `swe/features/provider-auth-rpc.md`
 * § Registration style, and `checkout_status_update` / `file_changed` before it). So the push's
 * shape is narrowed here with a local interface + type guard, mirroring how `TimelineHandle`
 * narrows `agent_stream`.
 */
export interface ProviderAuthFlowEventPush {
  type: "provider_auth_flow_event";
  flowId: string;
  event: { kind: string } & Record<string, unknown>;
}

/** Narrows an inbound session message to the `provider_auth_flow_event` push. */
export function isProviderAuthFlowEvent(message: unknown): message is ProviderAuthFlowEventPush {
  const m = message as { type?: unknown; flowId?: unknown; event?: unknown } | null;
  if (!m || m.type !== "provider_auth_flow_event" || typeof m.flowId !== "string") return false;
  const event = m.event as { kind?: unknown } | null;
  return typeof event === "object" && event !== null && typeof event.kind === "string";
}

/** One question Pi's auth engine asks mid-flow. `promptKind` decides the input control; a `select`
 *  carries its own option list. Answering means resolving `ProviderAuthCallbacks.prompt`. */
export interface ProviderAuthPromptUi {
  promptId: string;
  promptKind: "text" | "secret" | "select" | "manual_code";
  message: string;
  placeholder?: string;
  options?: readonly { id: string; label: string; description?: string }[];
  /**
   * Aborts when this specific prompt is cancelled out of band — Pi races a `manual_code` prompt
   * against its own OAuth callback server, so the callback winning cancels the question while the
   * flow carries on. A view MUST drop the input when this fires (and keep the rest of the flow's
   * presentation): the promise it returned from `prompt` is discarded by the SDK, so nothing else
   * tells it the question is gone. Also aborts when the flow itself ends.
   */
  signal?: AbortSignal;
}

/**
 * The `notify()`-sourced events the daemon forwards verbatim. Carries no secret by construction —
 * a prompt *value* travels only in the `provider_auth_respond_request` payload, never in an event.
 * Unknown future kinds still reach `onEvent` (append-only wire rule), so a view must tolerate them.
 */
export type ProviderAuthNotifyEvent =
  | { kind: "info"; message: string; links?: readonly { url: string; label?: string }[] }
  | { kind: "auth_url"; url: string; instructions?: string }
  | {
      kind: "device_code";
      userCode: string;
      verificationUri: string;
      intervalSeconds?: number;
      expiresInSeconds?: number;
    }
  | { kind: "progress"; message: string };

/**
 * Every event a login-flow view reduces over: the daemon's notify events plus the three the SDK
 * driver consumes itself (`prompt` is delivered through `callbacks.prompt`, `prompt_cancelled`
 * rejects that pending prompt, `done` settles `loginProvider`). A view re-dispatches those three
 * into its own reducer from the callback/promise boundary.
 */
export type ProviderAuthFlowUiEvent =
  | ProviderAuthNotifyEvent
  | ({ kind: "prompt" } & ProviderAuthPromptUi)
  | { kind: "prompt_cancelled"; promptId: string }
  | { kind: "done"; ok: boolean; error?: string };

export interface ProviderAuthCallbacks {
  /**
   * Ask the user for a value. Resolve with the answer; **reject to cancel the whole flow**.
   * The returned promise is also rejected by the SDK when the daemon cancels the prompt
   * out-of-band (an OAuth callback won the race) or the flow otherwise ends — a view should treat
   * a rejection as "stop showing this input", not as an error to report.
   */
  prompt(prompt: ProviderAuthPromptUi): Promise<string>;
  /** Presentation/progress events. Never carries a secret. */
  onEvent?(event: ProviderAuthNotifyEvent): void;
}

export interface ProviderAuthLoginOptions {
  /** Abort to cancel the flow server-side. The promise still settles from the terminal `done`. */
  signal?: AbortSignal;
}

/** How a login flow ended. `error` is a daemon-sanitized reason, never a credential. */
export interface ProviderAuthLoginResult {
  ok: boolean;
  error?: string;
}

/**
 * A domain failure reported *in a response payload* rather than as an `rpc_error`. This family
 * puts domain errors in payloads by design (`swe/features/provider-auth-rpc.md`), so a caller that
 * only catches `RpcError` would silently read an empty provider list as "nothing configured".
 */
export class ProviderAuthError extends Error {
  constructor(
    message: string,
    readonly operation: "list" | "logout",
  ) {
    super(message);
    this.name = "ProviderAuthError";
  }
}

/** Rejection used for a prompt the daemon cancelled out-of-band — distinguishes "the user refused"
 *  (cancel the flow) from "this question is moot now" (let the flow continue). */
class PromptCancelledError extends Error {
  constructor(readonly promptId: string) {
    super("prompt_cancelled");
    this.name = "PromptCancelledError";
  }
}

/** Live state of the one login flow a client may run at a time. */
interface ActiveProviderAuthFlow {
  /** `null` until the login response lands — events that arrive first are buffered, not dropped. */
  flowId: string | null;
  buffered: ProviderAuthFlowEventPush[];
  pendingPrompt: { promptId: string; reject: (error: Error) => void } | null;
  /** An abort that arrived before `flowId` was known; the cancel RPC is sent once it is. */
  cancelRequested: boolean;
  terminal: boolean;
  settle: (result: ProviderAuthLoginResult) => void;
  unsubscribe: (() => void) | null;
}

// ─── Extension UI (agent_ui_*, sprint-066) ───────────────────────────────────────

/**
 * Local-clock anchor stamped when the SDK receives the push. Deliberately **not** shaped like
 * `AgentStreamEventMeta` (daemon `timestamp`/`seq`, line 49): the daemon may run on another host,
 * and this family's whole timeout-display story (`extension-ui-client-sdk.md` § Timeout display)
 * depends on the client noticing that its own clock and the daemon's `createdAt` may be skewed —
 * reusing the stream shape here would bake that skew in silently.
 */
export interface AgentUiEventMeta {
  receivedAt: number;
}

/**
 * `respondToUi`'s outcome. `not_found` is the **normal** result of a multi-client broadcast race
 * (another client answered first) — it is returned, not thrown, so a caller cannot ignore it
 * without a type error, but also is not forced into a `try`/`catch` around the happy path. Compare
 * `AgentUiError` below, which is used for `listAgentUi`'s genuinely-exceptional failure instead.
 */
export type AgentUiRespondResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "unsupported" | string };

/**
 * A domain failure reported *in a response payload* rather than as an `rpc_error` — same hazard
 * `ProviderAuthError` (line 313) guards against. Unlike `AgentUiRespondResult` above, a failed
 * snapshot is genuinely exceptional, so this one throws.
 */
export class AgentUiError extends Error {
  constructor(
    message: string,
    readonly operation: "list",
  ) {
    super(message);
    this.name = "AgentUiError";
  }
}

/** Narrows an inbound session message to the `agent_ui_request` broadcast. */
export function isAgentUiRequest(message: unknown): message is AgentUiRequest {
  const m = message as { type?: unknown; requestId?: unknown; agentId?: unknown } | null;
  return (
    !!m &&
    m.type === "agent_ui_request" &&
    typeof m.requestId === "string" &&
    typeof m.agentId === "string"
  );
}

/** Narrows an inbound session message to the `agent_ui_resolved` broadcast. */
export function isAgentUiResolved(message: unknown): message is AgentUiResolved {
  const m = message as { type?: unknown; requestId?: unknown; agentId?: unknown } | null;
  return (
    !!m &&
    m.type === "agent_ui_resolved" &&
    typeof m.requestId === "string" &&
    typeof m.agentId === "string"
  );
}

/**
 * A domain failure reported *in `agent_todos_list_response`* (`{ok:false, error}`) rather than as
 * an `rpc_error` — same hazard `ProviderAuthError`/`AgentUiError` guard against. `code` forwards
 * the daemon's `error` string verbatim (open, not enumerated — only `not_found` is documented).
 */
export class AgentTodosError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "AgentTodosError";
  }
}

/** Narrows an inbound session message to the `agent_todos_update` broadcast. */
export function isAgentTodosUpdate(message: unknown): message is AgentTodosUpdate {
  const m = message as { type?: unknown; snapshot?: unknown } | null;
  return (
    !!m && m.type === "agent_todos_update" && typeof m.snapshot === "object" && m.snapshot !== null
  );
}

/** The `agent_archived` lifecycle push (`messages.ts`'s `agentArchivedSchema`). */
export interface AgentArchivedMessage {
  type: "agent_archived";
  agentId: string;
  archivedAt?: string;
}

/** The `agent_deleted` lifecycle push (`messages.ts`'s `agentDeletedSchema`). */
export interface AgentDeletedMessage {
  type: "agent_deleted";
  agentId: string;
}

/**
 * Narrows an inbound session message to `agent_archived`. **Not** part of the `agent_ui_*` family —
 * exported so a controller (task-003) can prune retained extension-UI state on archive/delete.
 * Deliberately **not** `onAgentUpdate` (line 418): `AgentManager.archiveAgent`/`deleteAgent` call
 * `broadcastArchived`/`broadcastDeleted` exclusively and never the `agent_update`-emitting
 * `broadcast(record)` path, so `onAgentUpdate` (which filters `type === "agent_update"`) can never
 * see an archive or delete.
 */
export function isAgentArchived(message: unknown): message is AgentArchivedMessage {
  const m = message as { type?: unknown; agentId?: unknown } | null;
  return !!m && m.type === "agent_archived" && typeof m.agentId === "string";
}

/** Narrows an inbound session message to `agent_deleted`. See `isAgentArchived`. */
export function isAgentDeleted(message: unknown): message is AgentDeletedMessage {
  const m = message as { type?: unknown; agentId?: unknown } | null;
  return !!m && m.type === "agent_deleted" && typeof m.agentId === "string";
}

// ─── Viewer settings (viewer_settings_*, sprint-073) ─────────────────────────────

/** A `viewer_settings_set_request`'s patch body — per-viewer, both fields optional. */
export type ViewerSettingsPatch = Record<string, ViewerSettingsPatchEntry>;

// ─── MCP servers (mcp_servers_*, sprint-201) ────────────────────────────────────
/** `mcp_servers_save_request` fields the caller supplies; the facade adds `type`/`requestId`. */
export type SaveMcpServerRequest = Omit<McpServersSaveRequest, "type" | "requestId">;
/** `mcp_servers_patch_request` fields the caller supplies. */
export type PatchMcpServerRequest = Omit<McpServersPatchRequest, "type" | "requestId">;
/** `mcp_servers_remove_request` fields the caller supplies. */
export type RemoveMcpServerRequest = Omit<McpServersRemoveRequest, "type" | "requestId">;
/** `mcp_servers_import_request` fields the caller supplies. */
export type ImportMcpServersRequest = Omit<McpServersImportRequest, "type" | "requestId">;
/** `mcp_servers_set_options_request` fields the caller supplies. */
export type SetMcpServerOptionsRequest = Omit<McpServersSetOptionsRequest, "type" | "requestId">;
/** Options of `getMcpServerStatus()` — `refresh: true` forces a fresh `pi mcp list` run. */
export interface GetMcpServerStatusOptions {
  refresh?: boolean;
}

// ─── Facade implementation ──────────────────────────────────────────────────────

export class PiStudioClient {
  /** Exactly one login flow per client instance, per `swe/features/provider-auth-rpc.md`. */
  private activeProviderAuthFlow: ActiveProviderAuthFlow | null = null;

  constructor(private readonly daemon: DaemonClient) {}

  get connection(): DaemonClient {
    return this.daemon;
  }

  /**
   * Create a new agent session. Resolves `{ agentId }` as soon as the daemon has accepted the
   * request. With `initialPrompt` the first turn is accepted too (the agent is `running`) and runs
   * on after the answer, like `agent(id).send`; `agent(id).waitForIdle()` waits for it.
   */
  async createAgent(
    req: Omit<CreateAgentRequest, "type" | "requestId"> & { requestId?: string },
  ): Promise<{ agentId: string }> {
    return this.daemon.request<{ agentId: string }>("create_agent_request", { ...req });
  }

  /** Get an agent handle for an existing agentId. */
  agent(agentId: string): PiStudioAgentActions {
    return new AgentHandle(this.daemon, agentId);
  }

  /** Get a workspace handle for an existing workspaceId. */
  workspace(workspaceId: string): PiStudioWorkspaceActions {
    return new WorkspaceHandle(this.daemon, workspaceId);
  }

  /** Provider actions (list providers/models/modes, refresh snapshot). */
  get providers(): PiStudioProviderActions {
    return new ProviderHandle(this.daemon);
  }

  listExtensionPacks(): Promise<ExtensionPacksListResponse> {
    return this.daemon.request<ExtensionPacksListResponse>("extension_packs_list_request", {});
  }

  /**
   * Change the selection and sync. Resolves only after the daemon's sync completes, so the request
   * waits `EXTENSION_PACKS_SYNC_TIMEOUT_MS` unless `opts.timeoutMs` says otherwise.
   */
  setExtensionPacks(
    packs: string[],
    opts?: { timeoutMs?: number },
  ): Promise<ExtensionPacksSetResponse> {
    return this.daemon.request<ExtensionPacksSetResponse>(
      "extension_packs_set_request",
      { packs },
      opts?.timeoutMs ?? EXTENSION_PACKS_SYNC_TIMEOUT_MS,
    );
  }

  /**
   * Sync now without changing the selection (sends the request with no `packs` key at all — the
   * ungated manual-sync path).
   */
  syncExtensionPacks(opts?: { timeoutMs?: number }): Promise<ExtensionPacksSetResponse> {
    return this.daemon.request<ExtensionPacksSetResponse>(
      "extension_packs_set_request",
      {},
      opts?.timeoutMs ?? EXTENSION_PACKS_SYNC_TIMEOUT_MS,
    );
  }

  /**
   * Update every unpinned Pi package installed on the daemon's host (`pi update --extensions`) —
   * `extensions_update_request`. Resolves once the update has ended, with `{ok, error?}` and the
   * extension-pack list as it is afterwards; waits `EXTENSIONS_UPDATE_TIMEOUT_MS` unless
   * `opts.timeoutMs` says otherwise.
   */
  updateExtensions(opts?: { timeoutMs?: number }): Promise<ExtensionsUpdateResponse> {
    return this.daemon.request<ExtensionsUpdateResponse>(
      "extensions_update_request",
      {},
      opts?.timeoutMs ?? EXTENSIONS_UPDATE_TIMEOUT_MS,
    );
  }

  /** Subscribe to ALL `agent_update` events (any agent). */
  onAgentUpdate(handler: PiStudioAgentUpdateHandler): () => void {
    return this.daemon.onSessionMessage((msg) => {
      if ((msg as { type?: string }).type === "agent_update") {
        handler(msg as unknown as AgentUpdateMessage);
      }
    });
  }

  /** Subscribe to ALL `workspace_update` events (any workspace). */
  onWorkspaceUpdate(handler: PiStudioWorkspaceUpdateHandler): () => void {
    return this.daemon.onSessionMessage((msg) => {
      if ((msg as { type?: string }).type === "workspace_update") {
        handler(msg as unknown as WorkspaceUpdateMessage);
      }
    });
  }

  // ─── Provider auth ──────────────────────────────────────────────────────────

  /** True iff the daemon advertised the `providerAuth` capability in `server_info.features`. */
  hasProviderAuthCapability(): boolean {
    return this.daemon.hasFeature("providerAuth");
  }

  /** Every provider's login capability + current state. */
  async listProviderAuth(): Promise<ProviderAuthInfo[]> {
    const payload = await this.daemon.request<{
      ok: boolean;
      providers: ProviderAuthInfo[];
      error?: string;
    }>("provider_auth_list_request", {});
    if (!payload.ok) {
      throw new ProviderAuthError(payload.error ?? "failed to list provider auth state", "list");
    }
    return payload.providers;
  }

  /** Clear a provider's stored credential. `stillConfigured` flags a surviving ambient one
   *  (e.g. an env var) — the provider may still show as configured after this resolves. */
  async logoutProvider(provider: string): Promise<{ stillConfigured?: boolean }> {
    const payload = await this.daemon.request<{
      ok: boolean;
      stillConfigured?: boolean;
      error?: string;
    }>("provider_auth_logout_request", { provider });
    if (!payload.ok) {
      throw new ProviderAuthError(payload.error ?? "failed to log out", "logout");
    }
    return { stillConfigured: payload.stillConfigured };
  }

  /** Adds a custom OpenAI-compatible provider, or (with `provider`) edits one and fetches its
   *  model list again — `provider_custom_save_request`. The daemon fetches `<baseUrl>/models`
   *  with the key and writes the list into Pi's `models.json`. An empty `apiKey` keeps the stored
   *  key of an edited provider. Resolves `{ok, provider?, models?, error?, message?}`; a refused
   *  or failed save is a result, never thrown. */
  async saveCustomProvider(input: {
    provider?: string;
    name: string;
    baseUrl: string;
    apiKey?: string;
  }): Promise<ProviderCustomSaveResult> {
    return this.daemon.request<ProviderCustomSaveResult>(
      "provider_custom_save_request",
      input,
      CUSTOM_PROVIDER_SAVE_TIMEOUT_MS,
    );
  }

  /** Removes a custom provider's `models.json` entry and stored key —
   *  `provider_custom_remove_request`. */
  async removeCustomProvider(provider: string): Promise<ProviderCustomRemoveResult> {
    return this.daemon.request<ProviderCustomRemoveResult>("provider_custom_remove_request", {
      provider,
    });
  }

  /**
   * Drive one remote provider login end to end. `callbacks` answers Pi's questions and observes
   * presentation events; the returned promise settles only once — from the flow's terminal `done`
   * event, an immediate login rejection, or a lost connection — never left hanging.
   *
   * Only one flow may run per client instance; a second concurrent call rejects locally without
   * sending a second `provider_auth_login_request`.
   */
  async loginProvider(
    provider: string,
    authType: ProviderAuthType,
    callbacks: ProviderAuthCallbacks,
    opts?: ProviderAuthLoginOptions,
  ): Promise<ProviderAuthLoginResult> {
    if (this.activeProviderAuthFlow) {
      throw new Error("a provider-auth login is already in progress for this client");
    }

    let settleResult!: (result: ProviderAuthLoginResult) => void;
    const resultPromise = new Promise<ProviderAuthLoginResult>((resolve) => {
      settleResult = resolve;
    });
    const flow: ActiveProviderAuthFlow = {
      flowId: null,
      buffered: [],
      pendingPrompt: null,
      cancelRequested: opts?.signal?.aborted ?? false,
      terminal: false,
      settle: settleResult,
      unsubscribe: null,
    };
    this.activeProviderAuthFlow = flow;

    // Subscribe BEFORE sending the login request: the daemon starts Pi's flow the moment it
    // handles the RPC, so a `prompt`/`auth_url` can legitimately arrive before this request's own
    // response does. Subscribing after the await would silently drop it and hang the dialog.
    const unsubMessages = this.daemon.onSessionMessage((message) => {
      if (isProviderAuthFlowEvent(message)) this.routeProviderAuthEvent(flow, message, callbacks);
    });
    const unsubState = this.daemon.onStateChange((state) => {
      if (state === "closed") {
        this.settleProviderAuthFlow(flow, { ok: false, error: "connection_lost" });
      }
    });
    let onAbort: (() => void) | null = null;
    if (opts?.signal) {
      const signal = opts.signal;
      onAbort = () => {
        flow.cancelRequested = true;
        if (flow.flowId && !flow.terminal) {
          this.daemon
            .request("provider_auth_cancel_request", { flowId: flow.flowId })
            .catch(() => {});
        }
      };
      signal.addEventListener("abort", onAbort, { once: true });
      flow.unsubscribe = () => {
        unsubMessages();
        unsubState();
        signal.removeEventListener("abort", onAbort as () => void);
      };
    } else {
      flow.unsubscribe = () => {
        unsubMessages();
        unsubState();
      };
    }

    try {
      const response = await this.daemon.request<{
        ok: boolean;
        flowId?: string;
        error?: string;
      }>("provider_auth_login_request", { provider, authType });
      if (flow.terminal) return resultPromise;
      if (!response.ok || !response.flowId) {
        this.settleProviderAuthFlow(flow, { ok: false, error: response.error });
        return resultPromise;
      }
      flow.flowId = response.flowId;
      const buffered = flow.buffered;
      flow.buffered = [];
      for (const message of buffered) {
        if (message.flowId === flow.flowId) {
          this.dispatchProviderAuthEvent(flow, message.event, callbacks);
        }
      }
      if (flow.cancelRequested && !flow.terminal) {
        this.daemon
          .request("provider_auth_cancel_request", { flowId: flow.flowId })
          .catch(() => {});
      }
    } catch {
      if (!flow.terminal) {
        this.settleProviderAuthFlow(flow, { ok: false, error: "connection_lost" });
      }
    }

    return resultPromise;
  }

  /** Route one inbound flow-event push: buffer until `flowId` is known, drop stale/unknown flows,
   *  else dispatch by `kind`. */
  private routeProviderAuthEvent(
    flow: ActiveProviderAuthFlow,
    message: ProviderAuthFlowEventPush,
    callbacks: ProviderAuthCallbacks,
  ): void {
    if (flow.terminal) return;
    if (flow.flowId === null) {
      flow.buffered.push(message);
      return;
    }
    if (message.flowId !== flow.flowId) return;
    this.dispatchProviderAuthEvent(flow, message.event, callbacks);
  }

  private dispatchProviderAuthEvent(
    flow: ActiveProviderAuthFlow,
    event: { kind: string } & Record<string, unknown>,
    callbacks: ProviderAuthCallbacks,
  ): void {
    switch (event.kind) {
      case "done":
        this.settleProviderAuthFlow(flow, {
          ok: Boolean(event.ok),
          error: typeof event.error === "string" ? event.error : undefined,
        });
        return;
      case "prompt_cancelled": {
        const promptId = event.promptId as string;
        if (flow.pendingPrompt && flow.pendingPrompt.promptId === promptId) {
          flow.pendingPrompt.reject(new PromptCancelledError(promptId));
          flow.pendingPrompt = null;
        }
        return;
      }
      case "prompt":
        void this.handleProviderAuthPrompt(flow, event, callbacks);
        return;
      default:
        callbacks.onEvent?.(event as unknown as ProviderAuthNotifyEvent);
        return;
    }
  }

  /** Ask the caller for a value, racing its answer against an out-of-band `prompt_cancelled`
   *  (an OAuth callback can win first). Never lets an unanswered promise dangle: a caller refusal
   *  or a failed `respond` RPC settles the whole flow as `connection_lost` — a best-effort
   *  server-side cancel is fired alongside, but the flow's OWN promise does not wait on it (that
   *  RPC is just as unreachable as the one that failed, so awaiting it left the dialog stuck
   *  forever — the live defect this comment now documents, sprint-065/task-007).
   */
  private async handleProviderAuthPrompt(
    flow: ActiveProviderAuthFlow,
    event: Record<string, unknown>,
    callbacks: ProviderAuthCallbacks,
  ): Promise<void> {
    // Aborted when this prompt is cancelled out of band (or the flow ends). The view cannot learn
    // that any other way: `prompt_cancelled` is consumed here rather than forwarded to `onEvent`,
    // and the promise the view returned is simply discarded by the race below — so without this
    // signal a `manual_code` input stays on screen after the OAuth callback already won.
    const cancelledController = new AbortController();
    const prompt: ProviderAuthPromptUi = {
      promptId: event.promptId as string,
      promptKind: event.promptKind as ProviderAuthPromptUi["promptKind"],
      message: event.message as string,
      placeholder: event.placeholder as string | undefined,
      options: event.options as ProviderAuthPromptUi["options"],
      signal: cancelledController.signal,
    };

    let rejectCancelled!: (error: Error) => void;
    const cancelled = new Promise<never>((_resolve, reject) => {
      rejectCancelled = reject;
    });
    cancelled.catch(() => {});
    flow.pendingPrompt = {
      promptId: prompt.promptId,
      reject: (error) => {
        cancelledController.abort();
        rejectCancelled(error);
      },
    };

    const answered = callbacks.prompt(prompt);
    answered.catch(() => {});

    try {
      const value = await Promise.race([answered, cancelled]);
      if (flow.terminal) return;
      flow.pendingPrompt = null;
      await this.daemon.request("provider_auth_respond_request", {
        flowId: flow.flowId,
        promptId: prompt.promptId,
        value,
      });
    } catch (err) {
      flow.pendingPrompt = null;
      if (flow.terminal || err instanceof PromptCancelledError) return;
      if (flow.flowId) {
        this.daemon
          .request("provider_auth_cancel_request", { flowId: flow.flowId })
          .catch(() => {});
      }
      this.settleProviderAuthFlow(flow, { ok: false, error: "connection_lost" });
    }
  }

  /** The single place a flow ends. Idempotent — whichever path (a `done` event, a lost connection,
   *  an immediate login rejection) settles it first wins; releases every subscription exactly once. */
  private settleProviderAuthFlow(
    flow: ActiveProviderAuthFlow,
    result: ProviderAuthLoginResult,
  ): void {
    if (flow.terminal) return;
    flow.terminal = true;
    if (flow.pendingPrompt) {
      flow.pendingPrompt.reject(new Error("provider-auth: flow ended"));
      flow.pendingPrompt = null;
    }
    flow.unsubscribe?.();
    if (this.activeProviderAuthFlow === flow) this.activeProviderAuthFlow = null;
    flow.settle(result);
  }

  // ─── Viewer settings (viewer_settings_*, sprint-073) ───────────────────────

  /** True iff the daemon advertised the `viewerSettings` capability in `server_info.features`.
   *  A `false` result means "treat every viewer as enabled", never "no viewers available" — the
   *  degrade direction always offers a viewer, never hides one behind a daemon version. */
  hasViewerSettingsCapability(): boolean {
    return this.daemon.hasFeature("viewerSettings");
  }

  /** The current per-viewer enable/disable document. */
  async getViewerSettings(): Promise<ViewerSettings> {
    const payload = await this.daemon.request<ViewerSettingsGetResponse["payload"]>(
      "viewer_settings_get_request",
      {},
    );
    return payload.settings;
  }

  /** Patches one or more viewer rows; resolves to the EFFECTIVE document after the daemon's
   *  merge, never an echo of `patch`. */
  async setViewerSettings(patch: ViewerSettingsPatch): Promise<ViewerSettings> {
    const payload = await this.daemon.request<ViewerSettingsSetResponse["payload"]>(
      "viewer_settings_set_request",
      { patch },
    );
    return payload.settings;
  }

  /** Subscribe to the daemon's `viewer_settings_update` broadcast — every viewer-settings change
   *  on this daemon, from any session, including this client's own. */
  onViewerSettingsUpdate(handler: (settings: ViewerSettings) => void): () => void {
    return this.daemon.onSessionMessage((msg) => {
      if ((msg as { type?: string }).type === "viewer_settings_update") {
        handler((msg as unknown as ViewerSettingsUpdate).settings);
      }
    });
  }

  // ─── Context settings (context_settings_*) ─────────────────────────────────

  /** Reads the daemon-wide automatic-compaction settings (`contextSettings`). */
  async getContextSettings(): Promise<ContextCompactionSettings> {
    const payload = await this.daemon.request<ContextSettingsResponse["payload"]>(
      "context_settings_request",
      {},
    );
    return payload.compaction;
  }

  /** Patches the settings; resolves to the EFFECTIVE values. An out-of-range value rejects
   *  (`rpc_error invalid`). */
  async setContextSettings(
    compaction: ContextCompactionSettingsPatch,
  ): Promise<ContextCompactionSettings> {
    const payload = await this.daemon.request<ContextSettingsResponse["payload"]>(
      "context_settings_set_request",
      { compaction },
    );
    return payload.compaction;
  }

  /** Subscribe to the `context_settings_update` broadcast — every change, including this client's own. */
  onContextSettingsUpdate(handler: (compaction: ContextCompactionSettings) => void): () => void {
    return this.daemon.onSessionMessage((msg) => {
      if ((msg as { type?: string }).type === "context_settings_update") {
        handler((msg as unknown as ContextSettingsUpdate).compaction);
      }
    });
  }

  // ─── Daemon update (daemon_update_*) ───────────────────────────────────────

  /** True iff the daemon advertised the `daemonUpdate` capability in `server_info.features`. */
  hasDaemonUpdateCapability(): boolean {
    return this.daemon.hasFeature("daemonUpdate");
  }

  /** The daemon's current update status (cached; no registry call). */
  async getDaemonUpdateStatus(): Promise<DaemonUpdateStatus> {
    const response = await this.daemon.request<DaemonUpdateStatusResponse>(
      "daemon_update_status_request",
      {},
    );
    return response.status;
  }

  /** Forces a registry check now; resolves to the resulting status. Uses a 30 s timeout. */
  async checkDaemonUpdate(): Promise<DaemonUpdateStatus> {
    const response = await this.daemon.request<DaemonUpdateCheckResponse>(
      "daemon_update_check_request",
      {},
      DAEMON_UPDATE_CHECK_TIMEOUT_MS,
    );
    return response.status;
  }

  /** Starts the update. A refusal (`not_available | cannot_update | in_progress`) resolves
   *  `{ ok: false, error }` instead of throwing; transport errors still reject. */
  async applyDaemonUpdate(): Promise<{ ok: boolean; error?: string }> {
    const response = await this.daemon.request<DaemonUpdateApplyResponse>(
      "daemon_update_apply_request",
      {},
    );
    return response.error === undefined
      ? { ok: response.ok }
      : { ok: response.ok, error: response.error };
  }

  /** Turns the daemon's periodic update check on or off; resolves to the new status. */
  async setDaemonUpdateAutoCheck(enabled: boolean): Promise<DaemonUpdateStatus> {
    const response = await this.daemon.request<DaemonUpdateSetAutoCheckResponse>(
      "daemon_update_set_auto_check_request",
      { enabled },
    );
    return response.status;
  }

  /** Subscribe to the `daemon_update_status` broadcast (every change, from any session). */
  onDaemonUpdateStatus(handler: (status: DaemonUpdateStatus) => void): () => void {
    return this.daemon.onSessionMessage((msg) => {
      if ((msg as { type?: string }).type === "daemon_update_status") {
        handler((msg as unknown as DaemonUpdateStatusPush).status);
      }
    });
  }

  // ─── Extension UI (agent_ui_*, sprint-066) ─────────────────────────────────

  /**
   * Subscribe to every `agent_ui_request` broadcast (any agent) — a new dialog, a fire-and-forget
   * UI event, or a surface upsert/clear. `meta.receivedAt` is stamped here, not forwarded from the
   * wire (see `AgentUiEventMeta`).
   */
  onAgentUiRequest(handler: (event: AgentUiRequest, meta: AgentUiEventMeta) => void): () => void {
    return this.daemon.onSessionMessage((msg) => {
      if (isAgentUiRequest(msg)) handler(msg, { receivedAt: Date.now() });
    });
  }

  /** Subscribe to every `agent_ui_resolved` broadcast (any agent) — a dialog is no longer
   *  answerable (answered elsewhere, cancelled, timed out, or the agent was swept). */
  onAgentUiResolved(handler: (event: AgentUiResolved) => void): () => void {
    return this.daemon.onSessionMessage((msg) => {
      if (isAgentUiResolved(msg)) handler(msg);
    });
  }

  /**
   * Answer a pending extension-UI dialog. `uiRequestId` is the dialog's id (`AgentUiRequest.requestId`
   * off the wire) — **not** the RPC's own `requestId`, which `daemon.request` stamps separately; do
   * not collapse the two. Resolves `{ ok: false, reason }` rather than throwing when the daemon
   * reports a domain failure — `reason` forwards the daemon's string verbatim (open, not
   * relabelled: `not_found` covers answered-elsewhere, a bogus id, and an already-swept agent
   * alike). A transport-level `RpcError` still rejects; that is not a domain outcome.
   */
  async respondToUi(uiRequestId: string, response: AgentUiResponse): Promise<AgentUiRespondResult> {
    const payload = await this.daemon.request<{ ok: boolean; error?: string }>(
      "agent_ui_respond_request",
      { uiRequestId, response },
    );
    if (!payload.ok) return { ok: false, reason: payload.error ?? "unknown" };
    return { ok: true };
  }

  /**
   * Reconnect catch-up snapshot: every pending dialog and retained surface, for one agent or all.
   * Throws `AgentUiError` on a failed snapshot — unlike `respondToUi`, this has no benign failure
   * mode to return instead of throw.
   */
  async listAgentUi(
    agentId?: string,
  ): Promise<{ pending: AgentUiPendingRequest[]; surfaces: AgentUiSurface[] }> {
    const payload = await this.daemon.request<{
      ok: boolean;
      pending?: AgentUiPendingRequest[];
      surfaces?: AgentUiSurface[];
      error?: string;
    }>("agent_ui_list_request", agentId ? { agentId } : {});
    if (!payload.ok) {
      throw new AgentUiError(payload.error ?? "failed to list extension UI state", "list");
    }
    return { pending: payload.pending ?? [], surfaces: payload.surfaces ?? [] };
  }

  /**
   * True iff the daemon advertised the `extensionUi` capability in `server_info.features`. **Not**
   * named `supportsExtensionUi()` — that name is already the *provider* capability flag
   * (`protocol/src/provider-manifest.ts`, "this provider forwards UI events"), a different question
   * from "does this daemon speak the `agent_ui_*` RPC family at all".
   */
  extensionUiAvailable(): boolean {
    return this.daemon.hasFeature("extensionUi");
  }

  // ─── Agent Todos (agent_todos_*, sprint-079) ───────────────────────────────

  /** True iff the daemon advertised the `agentTodos` capability in `server_info.features`. An old
   *  daemon never gets `listAgentTodos`/`onAgentTodosUpdate` called against it. */
  hasAgentTodosCapability(): boolean {
    return this.daemon.hasFeature("agentTodos");
  }

  /**
   * Reconnect/first-load snapshot for one agent's todo list — `agent_todos_list_request`, the
   * default RPC timeout. The response is flat (`{type, requestId, snapshot}` on success, no
   * `ok`), unlike most other RPCs on this facade: `daemon.request` only unwraps a `payload`
   * field, and this family has none. A domain refusal (`{ok:false, error}`, e.g. unknown
   * `agentId`) **throws** `AgentTodosError` — the caller treats any rejection as "keep what you
   * have" (`agent-todos-state.ts`), so a malformed success (neither `snapshot` nor `ok:false`) is
   * also raised rather than silently returning `undefined`.
   */
  async listAgentTodos(agentId: string): Promise<AgentTodosSnapshot> {
    const payload = await this.daemon.request<AgentTodosListResponse>("agent_todos_list_request", {
      agentId,
    });
    if (payload.ok === false) {
      throw new AgentTodosError(
        payload.error ?? "failed to list agent todos",
        payload.error ?? "unknown",
      );
    }
    if (!payload.snapshot) {
      throw new AgentTodosError(
        "malformed agent_todos_list_response: missing snapshot",
        "malformed_response",
      );
    }
    return payload.snapshot;
  }

  /** Subscribe to every `agent_todos_update` broadcast (any agent) — raw pushes, undeduped and
   *  unfiltered by agent; feed them through `agent-todos-state.ts`'s `applyAgentTodosSnapshot`. */
  onAgentTodosUpdate(handler: (snapshot: AgentTodosSnapshot) => void): () => void {
    return this.daemon.onSessionMessage((msg) => {
      if (isAgentTodosUpdate(msg)) handler(msg.snapshot);
    });
  }

  // ─── Skills (skills_*, sprint-075) ─────────────────────────────────────────

  /** True iff the daemon advertised the `skills` capability in `server_info.features`. */
  hasSkillsCapability(): boolean {
    return this.daemon.hasFeature("skills");
  }

  /** Every resolved Agent Skill plus every resolved `settings.json` package — `skills_list_request`.
   *  A domain failure (e.g. unreadable `settings.json`) resolves `{ok:false, error}`, never throws. */
  async listSkills(): Promise<SkillsListResponse> {
    return this.daemon.request<SkillsListResponse>("skills_list_request", {});
  }

  /** Enables/disables one skill by path — `skills_set_enabled_request`. Resolves to the full
   *  post-mutation `{skills, packages}` document (domain `{ok:false}` on failure, never thrown). */
  async setSkillEnabled(path: string, enabled: boolean): Promise<SkillsSetEnabledResponse> {
    return this.daemon.request<SkillsSetEnabledResponse>("skills_set_enabled_request", {
      path,
      enabled,
    });
  }

  /** Turns skill categories of one package on/off — `skills_set_categories_request` (feature
   *  `skillCategories`). `enabled` maps category id → state; ids not named stay as they are.
   *  Resolves to the full post-mutation `{skills, packages}` document (domain `{ok:false, error}`
   *  on failure, never thrown). */
  async setSkillCategories(
    source: string,
    enabled: Record<string, boolean>,
  ): Promise<SkillsSetCategoriesResponse> {
    return this.daemon.request<SkillsSetCategoriesResponse>("skills_set_categories_request", {
      source,
      enabled,
    });
  }

  /** Removes one top-level skill by `path` — `skills_remove_request`. Whole Pi packages are
   *  removed with `removePiPackage`. Resolves to the full post-mutation `{skills, packages}`
   *  document (domain `{ok:false, error}` on failure, never thrown); the daemon's own spawn bound
   *  is 600 s, so the SDK timeout (`REMOVE_SKILL_TIMEOUT_MS`) is set above that rather than the
   *  client's default. */
  async removeSkill(path: string): Promise<SkillsRemoveResponse> {
    return this.daemon.request<SkillsRemoveResponse>(
      "skills_remove_request",
      { path },
      REMOVE_SKILL_TIMEOUT_MS,
    );
  }

  /** Updates the Agent Skills skills (`skills update -g -y`) — `skills_update_all_request`. Pi
   *  packages are not touched: `updateExtensions` updates them. Resolves to `results: ItemResult[]`
   *  (one `agent-skills` entry) plus the full post-mutation `{skills, packages}` document. The spawn
   *  is bounded at 600 s daemon-side; `UPDATE_ALL_SKILLS_TIMEOUT_MS` covers it plus margin. */
  async updateAllSkills(): Promise<SkillsUpdateAllResponse> {
    return this.daemon.request<SkillsUpdateAllResponse>(
      "skills_update_all_request",
      {},
      UPDATE_ALL_SKILLS_TIMEOUT_MS,
    );
  }

  /** Previews one install source's picklist before installing — `skills_preview_request`.
   *  `skills_repo`/`local_path` resolve the candidate `skills` array; `pi_npm`/`pi_git` resolve
   *  `{ok:false, error:"pi_package_source"}` (`installPiPackage` installs Pi packages). Domain
   *  failure (e.g. `invalid_source`) resolves `{ok:false, error}`, never thrown; the daemon bounds
   *  its own clone/fetch spawn at 120 s, so `PREVIEW_SKILL_SOURCE_TIMEOUT_MS` (150 s) is set above
   *  that rather than the client's default. */
  async previewSkillSource(source: string): Promise<SkillsPreviewResponse> {
    return this.daemon.request<SkillsPreviewResponse>(
      "skills_preview_request",
      { source },
      PREVIEW_SKILL_SOURCE_TIMEOUT_MS,
    );
  }

  /** Installs one source — `skills_install_request`. `skills` is the picked names from a prior
   *  `previewSkillSource()` call (meaningful for `skills_repo` only; `local_path` registers the
   *  whole folder; a Pi package source is refused as `pi_package_source`); `replace` resends an
   *  already-installed picked name instead of excluding it as `name_exists`. Resolves one
   *  `ItemResult` per engine/picked-name outcome plus the full post-mutation `{skills, packages}`
   *  document (domain `{ok:false, error}` on failure, never thrown); the daemon's own spawn bound
   *  is 600 s, so `INSTALL_SKILLS_TIMEOUT_MS` (660 s) is set above that. */
  async installSkills(opts: {
    source: string;
    skills?: string[];
    replace?: boolean;
  }): Promise<SkillsInstallResponse> {
    return this.daemon.request<SkillsInstallResponse>(
      "skills_install_request",
      opts,
      INSTALL_SKILLS_TIMEOUT_MS,
    );
  }

  /** The Pi packages installed for this daemon's Pi home — `pi_packages_list_request`. */
  async listPiPackages(): Promise<PiPackagesListResponse> {
    return this.daemon.request<PiPackagesListResponse>("pi_packages_list_request", {});
  }

  /** Installs one Pi package — `pi_packages_install_request`. `source` is the install field's
   *  text: `npm:…`, `git:…`, a URL, a path on the daemon host, or a whole `pi install …` command
   *  (`parsePiPackageSource`; the daemon parses it again). Resolves `{ok, error?, message?,
   *  stderr?, packages}`, never thrown for a refused source or a failed `pi install`. */
  async installPiPackage(source: string): Promise<PiPackagesInstallResponse> {
    return this.daemon.request<PiPackagesInstallResponse>(
      "pi_packages_install_request",
      { source },
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    );
  }

  /** Uninstalls one Pi package (`pi remove`) — `pi_packages_remove_request`; `source` is the
   *  listed `PiPackageInfo.source`. */
  async removePiPackage(source: string): Promise<PiPackagesRemoveResponse> {
    return this.daemon.request<PiPackagesRemoveResponse>(
      "pi_packages_remove_request",
      { source },
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    );
  }

  /** Switches one Pi package on or off — `pi_packages_set_enabled_request`; off keeps it
   *  installed and loads nothing from it. `source` is the listed `PiPackageInfo.source`. */
  async setPiPackageEnabled(
    source: string,
    enabled: boolean,
  ): Promise<PiPackagesSetEnabledResponse> {
    return this.daemon.request<PiPackagesSetEnabledResponse>(
      "pi_packages_set_enabled_request",
      { source, enabled },
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    );
  }

  /** Subscribe to the daemon's `skills_changed` broadcast — fired after any mutation (this
   *  client's own or another's) or an external filesystem change the daemon detected. */
  onSkillsChanged(handler: (reason: string) => void): () => void {
    return this.daemon.onSessionMessage((msg) => {
      if (msg.type === "skills_changed") handler(msg.reason);
    });
  }

  /** Subscribe to the daemon's `extension_packs_changed` broadcast — selection or sync state
   *  changed (this client's own or another's); re-list to pick it up. */
  onExtensionPacksChanged(handler: (reason: string) => void): () => void {
    return this.daemon.onSessionMessage((msg) => {
      if (msg.type === "extension_packs_changed") handler(msg.reason);
    });
  }

  // ─── MCP servers (mcp_servers_*, sprint-201) ───────────────────────────────

  /** True iff the daemon advertised the `mcpServers` capability in `server_info.features` —
   *  the `mcp_servers_*` family and the two broadcasts are spoken. (`tool_call.parentCallId` has
   *  no feature flag.) */
  hasMcpServersCapability(): boolean {
    return this.daemon.hasFeature("mcpServers");
  }

  /** Lists the rows of `mcp.json` — `mcp_servers_list_request`. A `config_unreadable` answer
   *  resolves `{ ok: false, error, configPath, logPath, message }`, never thrown. */
  async listMcpServers(): Promise<McpServersListResponse> {
    return this.daemon.request<McpServersListResponse>("mcp_servers_list_request", {});
  }

  /** Adds or replaces one entry — `mcp_servers_save_request`. `mode: "replace"` needs the
   *  `expectedHash` the panel listed (`stale` otherwise); `keepSecrets` names the `env`/`headers`
   *  keys whose stored secret is kept because the form left them untyped. Domain refusals
   *  (`invalid`, `stale`, `config_unreadable`, `write_failed`, …) resolve `{ ok: false, error }`.
   *  Uses `PI_PACKAGE_CHANGE_TIMEOUT_MS`: the write waits on the daemon's Pi-config lock. */
  async saveMcpServer(req: SaveMcpServerRequest): Promise<McpServersSaveResponse> {
    return this.daemon.request<McpServersSaveResponse>(
      "mcp_servers_save_request",
      { ...req },
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    );
  }

  /** Toggles `enabled` and/or sets `exposure` (`null` resets to Pi's default) —
   *  `mcp_servers_patch_request`. Domain refusals resolve `{ ok: false, error }`. Uses
   *  `PI_PACKAGE_CHANGE_TIMEOUT_MS`, like every other Pi-config-lock waiter. */
  async patchMcpServer(req: PatchMcpServerRequest): Promise<McpServersPatchResponse> {
    return this.daemon.request<McpServersPatchResponse>(
      "mcp_servers_patch_request",
      { ...req },
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    );
  }

  /** Removes one entry — `mcp_servers_remove_request`; `signOut: true` also deletes its stored
   *  OAuth credentials (`signOutMcpServer`). Domain refusals resolve `{ ok: false, error }`. Uses
   *  `PI_PACKAGE_CHANGE_TIMEOUT_MS`: after the sign-out the removal waits on the Pi-config lock. */
  async removeMcpServer(req: RemoveMcpServerRequest): Promise<McpServersRemoveResponse> {
    return this.daemon.request<McpServersRemoveResponse>(
      "mcp_servers_remove_request",
      { ...req },
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    );
  }

  /** Writes several entries in one daemon write — `mcp_servers_import_request`. `replace` maps
   *  every existing name the user opted to replace to its listed `entryHash`. Domain refusals
   *  (`exists`, `stale`, `too_large`, …) resolve `{ ok: false, error }`. Uses
   *  `PI_PACKAGE_CHANGE_TIMEOUT_MS`: the write waits on the daemon's Pi-config lock. */
  async importMcpServers(req: ImportMcpServersRequest): Promise<McpServersImportResponse> {
    return this.daemon.request<McpServersImportResponse>(
      "mcp_servers_import_request",
      { ...req },
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    );
  }

  /** Sets the daemon-wide `autoEnableCodemode` option (`null` removes the key) —
   *  `mcp_servers_set_options_request`. Domain refusals resolve `{ ok: false, error }`. Uses
   *  `PI_PACKAGE_CHANGE_TIMEOUT_MS`: the write waits on the daemon's Pi-config lock. */
  async setMcpServerOptions(
    req: SetMcpServerOptionsRequest,
  ): Promise<McpServersSetOptionsResponse> {
    return this.daemon.request<McpServersSetOptionsResponse>(
      "mcp_servers_set_options_request",
      { ...req },
      PI_PACKAGE_CHANGE_TIMEOUT_MS,
    );
  }

  /** Signs one server out of its stored OAuth credentials (`pi mcp logout`) —
   *  `mcp_servers_sign_out_request`. Domain refusals (`not_found`, `not_oauth`,
   *  `sign_out_failed`, `spawn_failed`) resolve `{ ok: false, error }`. Uses
   *  `MCP_SIGN_OUT_TIMEOUT_MS` (45 s): the daemon caps the logout child at 30 s. */
  async signOutMcpServer(name: string): Promise<McpServersSignOutResponse> {
    return this.daemon.request<McpServersSignOutResponse>(
      "mcp_servers_sign_out_request",
      { name },
      MCP_SIGN_OUT_TIMEOUT_MS,
    );
  }

  /** The cached status snapshot, or a fresh `pi mcp list` run with `refresh: true` —
   *  `mcp_servers_status_request`. Uses `MCP_STATUS_TIMEOUT_MS` (100 s): the daemon kills its own
   *  run at 90 s and answers `ok: true` with `status.state: "unavailable"`, so this timeout only
   *  fires when the daemon itself is unresponsive (`rpc_error`/timeouts still reject). */
  async getMcpServerStatus(
    opts: GetMcpServerStatusOptions = {},
  ): Promise<McpServersStatusResponse> {
    return this.daemon.request<McpServersStatusResponse>(
      "mcp_servers_status_request",
      opts.refresh ? { refresh: true } : {},
      MCP_STATUS_TIMEOUT_MS,
    );
  }

  /** Subscribe to the daemon's `mcp_servers_changed` broadcast — after every successful daemon
   *  write (this client's own or another's); re-list to pick it up. */
  onMcpServersChanged(handler: (reason: string) => void): () => void {
    return this.daemon.onSessionMessage((msg) => {
      if (msg.type === "mcp_servers_changed") handler(msg.reason);
    });
  }

  /** Subscribe to the daemon's `mcp_servers_status_update` broadcast — a status run finished
   *  (any outcome); replaces the panel's snapshot. */
  onMcpServerStatusUpdate(handler: (status: McpStatusSnapshot) => void): () => void {
    return this.daemon.onSessionMessage((msg) => {
      if (msg.type === "mcp_servers_status_update") handler(msg.status);
    });
  }
}

// ─── Handle classes ──────────────────────────────────────────────────────────────

class TimelineHandle implements PiStudioAgentTimelineHandle {
  constructor(
    private readonly daemon: DaemonClient,
    private readonly agentId: string,
  ) {}

  fetch(
    opts: { cursor?: string; direction?: TimelineDirection; limit?: number } = {},
  ): Promise<FetchAgentTimelineResponse> {
    return this.daemon.request<FetchAgentTimelineResponse>("fetch_agent_timeline_request", {
      agentId: this.agentId,
      cursor: opts.cursor,
      direction: opts.direction,
      limit: opts.limit,
    });
  }

  subscribe(
    handler: PiStudioAgentStreamHandler,
    opts?: AgentStreamSubscribeOptions,
  ): AgentStreamSubscription {
    return AgentStreamHub.of(this.daemon).subscribe(this.agentId, handler, opts);
  }
}

class AgentHandle implements PiStudioAgentActions {
  readonly timeline: PiStudioAgentTimelineHandle;

  constructor(
    private readonly daemon: DaemonClient,
    readonly agentId: string,
  ) {
    this.timeline = new TimelineHandle(daemon, agentId);
  }

  send(
    prompt: string,
    opts: { clientMessageId?: string; images?: unknown[] } = {},
  ): Promise<{ agentId: string }> {
    return this.daemon.request<{ agentId: string }>("send_agent_prompt", {
      agentId: this.agentId,
      prompt,
      clientMessageId: opts.clientMessageId,
      images: opts.images,
    });
  }

  waitForIdle(opts?: WaitForIdleOptions): Promise<WaitForIdleResult> {
    return waitForAgentIdle(this.daemon, this.agentId, opts);
  }

  interrupt(): Promise<unknown> {
    return this.daemon.request("interrupt_agent", { agentId: this.agentId }, PI_COMMAND_TIMEOUT_MS);
  }

  steer(
    message: string,
    opts: { clientMessageId?: string; images?: unknown[] } = {},
  ): Promise<unknown> {
    return this.daemon.request("steer_agent_request", {
      agentId: this.agentId,
      message,
      clientMessageId: opts.clientMessageId,
      images: opts.images,
    });
  }

  /** Take a queued steer/follow-up back. Needs `steeringControls`. */
  retractSteer(messageId: string): Promise<SteerRetractResponse> {
    return this.daemon.request<SteerRetractResponse>("steer_retract_request", {
      agentId: this.agentId,
      messageId,
    });
  }

  /** Cancel the live turn and send queued message(s) now; no `messageId` = the oldest. */
  forceSteer(messageId?: string): Promise<SteerForceResponse> {
    return this.daemon.request<SteerForceResponse>(
      "steer_force_request",
      { agentId: this.agentId, messageId },
      PI_COMMAND_TIMEOUT_MS,
    );
  }

  followUp(
    message: string,
    opts: { clientMessageId?: string; images?: unknown[] } = {},
  ): Promise<unknown> {
    return this.daemon.request("follow_up_agent_request", {
      agentId: this.agentId,
      message,
      clientMessageId: opts.clientMessageId,
      images: opts.images,
    });
  }

  update(patch: {
    model?: string;
    thinkingOptionId?: string;
    featureValues?: Record<string, unknown>;
    title?: string;
    labels?: Record<string, string>;
  }): Promise<unknown> {
    return this.daemon.request("update_agent", { agentId: this.agentId, ...patch });
  }

  resume(): Promise<unknown> {
    return this.daemon.request("resume_agent", { agentId: this.agentId }, SESSION_START_TIMEOUT_MS);
  }

  archive(): Promise<unknown> {
    return this.daemon.request("archive_agent", { agentId: this.agentId });
  }

  delete(): Promise<unknown> {
    return this.daemon.request("delete_agent", { agentId: this.agentId });
  }

  onUpdate(handler: PiStudioAgentUpdateHandler): () => void {
    return this.daemon.onSessionMessage((msg) => {
      const m = msg as unknown as AgentUpdateMessage;
      if (m.type === "agent_update" && m.agentId === this.agentId) handler(m);
    });
  }

  // Slash-command operations (sprint-037).

  sessionStats(): Promise<AgentSessionStatsResponse["payload"]> {
    return this.daemon.request("agent_session_stats_request", { agentId: this.agentId });
  }

  compact(customInstructions?: string): Promise<AgentCompactResponse["payload"]> {
    return this.daemon.request(
      "agent_compact_request",
      { agentId: this.agentId, customInstructions },
      COMPACT_TIMEOUT_MS,
    );
  }

  shake(): Promise<AgentShakeResponse["payload"]> {
    return this.daemon.request("agent_shake_request", { agentId: this.agentId }, SHAKE_TIMEOUT_MS);
  }

  newSession(): Promise<AgentNewSessionResponse["payload"]> {
    return this.daemon.request(
      "agent_new_session_request",
      { agentId: this.agentId },
      PI_COMMAND_TIMEOUT_MS,
    );
  }

  switchSession(sessionPath: string): Promise<AgentSwitchSessionResponse["payload"]> {
    return this.daemon.request(
      "agent_switch_session_request",
      { agentId: this.agentId, sessionPath },
      PI_COMMAND_TIMEOUT_MS,
    );
  }

  fork(entryId: string): Promise<AgentForkResponse["payload"]> {
    return this.daemon.request(
      "agent_fork_request",
      { agentId: this.agentId, entryId },
      SESSION_START_TIMEOUT_MS,
    );
  }

  forkMessages(): Promise<AgentForkMessagesResponse["payload"]> {
    return this.daemon.request(
      "agent_fork_messages_request",
      { agentId: this.agentId },
      SESSION_START_TIMEOUT_MS,
    );
  }

  clone(): Promise<AgentCloneResponse["payload"]> {
    return this.daemon.request(
      "agent_clone_request",
      { agentId: this.agentId },
      SESSION_START_TIMEOUT_MS,
    );
  }

  setSessionName(name: string): Promise<AgentSetSessionNameResponse["payload"]> {
    return this.daemon.request("agent_set_session_name_request", {
      agentId: this.agentId,
      name,
    });
  }

  exportHtml(outputPath?: string): Promise<AgentExportHtmlResponse["payload"]> {
    return this.daemon.request("agent_export_html_request", {
      agentId: this.agentId,
      outputPath,
    });
  }

  setModel(provider: string, modelId: string): Promise<AgentSetModelResponse["payload"]> {
    return this.daemon.request("agent_set_model_request", {
      agentId: this.agentId,
      provider,
      modelId,
    });
  }

  cycleModel(): Promise<AgentCycleModelResponse["payload"]> {
    return this.daemon.request("agent_cycle_model_request", { agentId: this.agentId });
  }

  lastAssistantText(): Promise<AgentLastAssistantTextResponse["payload"]> {
    return this.daemon.request("agent_last_assistant_text_request", { agentId: this.agentId });
  }

  /** Command discovery (sprint-040) — Pi `get_commands` via the daemon. */
  listCommands(): Promise<AgentListCommandsResponse["payload"]> {
    return this.daemon.request(
      "agent_list_commands_request",
      { agentId: this.agentId },
      SESSION_START_TIMEOUT_MS,
    );
  }

  setThinking(level: string): Promise<AgentSetThinkingResponse["payload"]> {
    return this.daemon.request("agent_set_thinking_request", {
      agentId: this.agentId,
      level,
    });
  }

  listThinkingLevels(): Promise<AgentThinkingLevelsResponse["payload"]> {
    return this.daemon.request("agent_thinking_levels_request", { agentId: this.agentId });
  }
}

class WorkspaceHandle implements PiStudioWorkspaceActions {
  constructor(
    private readonly daemon: DaemonClient,
    readonly workspaceId: string,
  ) {}

  onUpdate(handler: PiStudioWorkspaceUpdateHandler): () => void {
    return this.daemon.onSessionMessage((msg) => {
      const m = msg as unknown as WorkspaceUpdateMessage;
      if (m.type === "workspace_update" && m.workspaceId === this.workspaceId) handler(m);
    });
  }
}

class ProviderHandle implements PiStudioProviderActions {
  constructor(private readonly daemon: DaemonClient) {}

  listProviders(): Promise<unknown> {
    return this.daemon.request("list_providers", {});
  }
  listModels(
    provider: string,
    opts?: { agentId?: string; refresh?: boolean },
  ): Promise<ListProviderModelsResponse> {
    return this.daemon.request<ListProviderModelsResponse>("list_provider_models", {
      provider,
      ...(opts?.agentId ? { agentId: opts.agentId } : {}),
      ...(opts?.refresh ? { refresh: true } : {}),
    });
  }
  resolveDefaultModel(provider: string, cwd?: string): Promise<ResolveDefaultModelResponse> {
    return this.daemon.request<ResolveDefaultModelResponse>("resolve_default_model", {
      provider,
      ...(cwd ? { cwd } : {}),
    });
  }
  refreshSnapshot(): Promise<unknown> {
    // Dotted-namespace RPC per the protocol convention.
    return this.daemon.request("providers.snapshot.refresh.request", {});
  }
}

/** Convenience re-export of the import operation (not agent-scoped). */
export function importAgentSession(
  daemon: DaemonClient,
  args: { provider: string; cwd: string; providerHandleId: string },
): Promise<unknown> {
  return daemon.request("import_agent_session", args, SESSION_START_TIMEOUT_MS);
}

export type { SessionMessage };
