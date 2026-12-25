import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";

import { stripAnsi } from "@av-pi-studio/protocol";
import type {
  AgentCapabilityFlags,
  AgentSessionConfig,
  AgentStreamEvent,
} from "@av-pi-studio/protocol";

import { piCommand } from "../../../runtime/self.js";
import { createLimiter } from "../../../util/concurrency.js";
import { HeldEvents } from "../../held-events.js";
import {
  ShakeError,
  type AgentClient,
  type AgentCommandDefinition,
  type AgentCompactResult,
  type AgentCycleModelResult,
  type AgentForkMessage,
  type AgentModelDefinition,
  type AgentSession,
  type AgentSessionStats,
  type AgentTodoList,
  type CreateSessionOptions,
  type ForkSessionOptions,
  type ForkSessionResult,
  type ImportSessionArgs,
  type ImportSessionResult,
  type LaunchContext,
  type PersistenceHandle,
  type ProviderRuntimeInfo,
  type ProviderUiRequest,
  type ProviderUiResponse,
  type RunOptions,
  type ShakeSessionOptions,
  type ShakeSessionResult,
  type SteerResult,
  type Unsubscribe,
} from "../../provider-contract.js";
import type { TimelineRow } from "../../timeline-store.js";
import { createBlockingChildProcessCheck } from "./child-processes.js";
import type { PgrepRunner, StdioEntryLike } from "./child-processes.js";
import { createPiEventMapper } from "./event-mapper.js";
import {
  createProcessTransport,
  type PiRpcTransport,
  type PiTransportFactory,
  resolveBinaryOnPath,
} from "./rpc-transport.js";
import { SessionFileReader, startInlineSessionFileWorker } from "./session-file-reader.js";
import { deriveThinkingLevels } from "./thinking-levels.js";
import { createThresholdCompactionGate } from "./threshold-compaction-gate.js";
import { toAgentTodos, todoDetailsFromFrame } from "./todos.js";
import { createToolOutputCoalescer } from "./tool-output-coalescer.js";

/**
 * Pi provider adapter (features/agent-providers.md § Pi lifecycle / § Models·features /
 * § Import & resume). Spawns `pi --mode rpc` (or a configured `command`), maps RPC events to
 * `AgentStreamEvent`s, passes Pi-Studio system prompts via `--append-system-prompt` (preserving Pi's
 * default prompt), and discovers models via top-level RPC calls (never a scratch session).
 */

/** The arguments that start Pi's RPC mode, after the command `piCommand` builds. */
const PI_RPC_ARGS = ["--mode", "rpc"] as const;

/** At most one sessionless Pi process (model list, default model) at a time in this daemon: each
 *  is a cold start of Pi and every configured package, and several at once starve a small or
 *  slow host until all of them time out (incident 2026-12-09). The rest wait their turn. */
const sessionlessPi = createLimiter(1);

/** Built-in extension files already reported missing (`PiAgentClient.usableExtensions`). */
const missingBuiltinExtensions = new Set<string>();

/** The built-in maintenance extension's hidden command that re-reads `models.json` and the credentials
 *  (`builtin-extensions/maintenance.ts` `REFRESH_MODELS_COMMAND`; a test keeps the two equal). */
export const REFRESH_MODELS_COMMAND = "pi-studio-refresh-models";

/** The built-in maintenance extension's hidden command that makes the live process re-read its resources
 *  — MCP config included (swe/features/mcp-servers.md § Applying changes to agents; the extension's
 *  `builtin-extensions/maintenance.ts` `RELOAD_COMMAND`; a test keeps the two equal). */
export const RELOAD_COMMAND = "pi-studio-reload";

type PiCommandList = { commands?: Array<{ name?: unknown }> } | undefined;

export const PI_CAPABILITIES: AgentCapabilityFlags = {
  supportsStreaming: true,
  supportsSessionPersistence: true,
  supportsReasoningStream: true,
  supportsToolInvocations: true,
  supportsSteering: true,
  supportsExtensionUi: true,
  supportsTodos: true,
};

export interface PiClientDeps {
  /** Launch command; defaults to `pi --mode rpc`. */
  command?: string[];
  env?: Record<string, string>;
  /** Injected for tests; defaults to the real process transport. */
  transportFactory?: PiTransportFactory;
  /** Injected for tests; defaults to a `$PATH` scan. */
  binaryResolver?: (bin: string, env?: Record<string, string | undefined>) => boolean;
  /** Operational logger, forwarded to every spawned `pi` process transport. */
  logger?: Pick<Console, "info" | "warn" | "error">;
  /** Injected for tests; defaults to `pgrep -P <pid>` for the child pids (`hasBlockingChildProcesses`). */
  pgrep?: PgrepRunner;
  /**
   * Reads the enabled stdio MCP entries of the daemon's `mcp.json` — the direct children the idle
   * reaper may ignore (features/mcp-servers.md § Reaper, D16/D26). Injected by the daemon
   * (`bootstrap.ts`, from `mcp/mcp-config.ts`); defaults to none, which keeps the plain rule that
   * any child keeps the process. `agent/` never imports `mcp/`: the entries are consumed
   * structurally (`StdioEntryLike`).
   */
  enabledStdioEntries?: () => Promise<readonly StdioEntryLike[]>;
  /**
   * Reads Pi's session files off the event loop; the daemon passes its one reader. Defaults to a
   * reader that answers on the calling thread, which is what tests and tools running from
   * TypeScript sources need (a worker thread cannot load them).
   */
  sessionFiles?: SessionFileReader;
  /**
   * Absolute paths of the extensions the daemon ships, loaded into every session (create and resume) with
   * `-e <path>`; never into a sessionless process. A path whose file is missing is left out and logged once.
   * Defaults to none: the daemon passes `builtinExtensionPaths()`.
   */
  builtinExtensions?: readonly string[];
}

export interface PiSessionLaunch {
  args: string[];
  cwd: string;
  env: Record<string, string>;
  sessionFile?: string;
}

/** Build Pi argv, appending (never replacing) the system prompt and loading `extensions` with `-e`. */
export function buildPiArgs(
  base: string[],
  opts: { appendSystemPrompt?: string; extensions?: readonly string[] },
): string[] {
  const args = [...base];
  for (const path of opts.extensions ?? []) args.push("-e", path);
  if (opts.appendSystemPrompt) args.push("--append-system-prompt", opts.appendSystemPrompt);
  return args;
}

/** Extract a usable model identifier from a Pi `Model` object (`{id, name, api, provider}`,
 * docs/rpc.md § Model) or `null`/`undefined`. Prefers `id` (the wire-stable identifier); falls
 * back to `name` (display label) if `id` is somehow absent. */
function modelIdFrom(model: unknown): string | undefined {
  if (!model || typeof model !== "object") return undefined;
  const rec = model as Record<string, unknown>;
  if (typeof rec.id === "string") return rec.id;
  if (typeof rec.name === "string") return rec.name;
  return undefined;
}

/** Map a `get_available_models` response (raw Pi `Model` objects, docs/rpc.md § Model) to the
 * contract's definitions. Each entry's own `provider` (the underlying LLM provider, e.g.
 * `"anthropic"`) is REQUIRED to call `set_model` back (sprint-043: dropping it caused every
 * `agent_set_model_request` to fail with "Model not found: pi/<modelId>" — "pi" is the pi-studio
 * `AgentClient` id, never a real LLM provider Pi recognizes). */
function toModelDefinitions(data: unknown): AgentModelDefinition[] {
  const raw = data && typeof data === "object" && "models" in data ? data.models : undefined;
  const models = Array.isArray(raw) ? raw : [];
  return models.map((m) => {
    const rec = m as Record<string, unknown>;
    return {
      id: String(rec.id ?? rec.name ?? ""),
      label: typeof rec.name === "string" ? rec.name : String(rec.id ?? ""),
      provider: typeof rec.provider === "string" ? rec.provider : undefined,
      // Raw Pi `Model` objects carry `reasoning` + `thinkingLevelMap`; surface the derived
      // per-model level list so clients can offer draft sessions the right levels with no
      // live process (sprint-070/task-001).
      reasoning: typeof rec.reasoning === "boolean" ? rec.reasoning : undefined,
      thinkingLevels: deriveThinkingLevels(rec),
    } as AgentModelDefinition;
  });
}

/** Dialog methods block for a client answer; every other extension UI method is fire-and-forget
 * (docs/rpc.md § Extension UI Protocol). The single place the blocking set is encoded — a future Pi
 * release that adds a method only ever touches this constant. */
const DIALOG_METHODS = new Set(["select", "confirm", "input", "editor"]);

/**
 * Translate a raw Pi `extension_ui_request` event onto the provider-neutral UI channel
 * (features/extension-ui-rpc.md § Provider contract extension). All Pi-specific knowledge — which
 * methods block, surface-key namespacing, clear-by-omission, the `timeout` field name — lives here;
 * nothing above this adapter learns Pi's vocabulary.
 *
 * Surface-key namespacing is mandatory, not cosmetic: Pi's own docs reuse the same key
 * (`"my-ext"`) for both `statusKey` and `widgetKey` (rpc.md:1273,1289) because the natural pattern
 * is an extension naming everything after itself. Un-namespaced, a status tick would silently
 * delete that extension's own widget.
 */
function translateUiRequest(rec: Record<string, unknown>): ProviderUiRequest {
  const { type: _type, id, method, ...payload } = rec;
  const methodName = method as string;

  let surfaceKey: string | undefined;
  let removed = false;
  if (methodName === "setStatus") {
    surfaceKey = `status:${rec.statusKey as string}`;
    removed = rec.statusText === undefined;
  } else if (methodName === "setWidget") {
    surfaceKey = `widget:${rec.widgetKey as string}`;
    removed = rec.widgetLines === undefined;
  } else if (methodName === "setTitle") {
    surfaceKey = "title";
  }

  return {
    requestId: id as string,
    method: methodName,
    expectsResponse: DIALOG_METHODS.has(methodName),
    payload,
    ...(surfaceKey !== undefined ? { surfaceKey } : {}),
    ...(removed ? { removed: true } : {}),
    ...(typeof rec.timeout === "number" ? { timeoutMs: rec.timeout } : {}),
  };
}

/** `value` with every string in it, at any depth, run through `stripAnsi`; anything else is kept as it is. */
function stripAnsiDeep(value: unknown): unknown {
  if (typeof value === "string") return stripAnsi(value);
  if (Array.isArray(value)) return value.map(stripAnsiDeep);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, field]) => [key, stripAnsiDeep(field)]),
    );
  }
  return value;
}

/**
 * The `select` options of `raw` that changed when cleaned, by their cleaned text: what a client
 * answers with, mapped back to the string the extension offered (features/extension-surfaces.md §
 * Behavior & algorithms). The first of two options that clean to the same text wins. `undefined`
 * when nothing changed.
 */
function styledSelectOptions(raw: Record<string, unknown>): Map<string, string> | undefined {
  if (raw.method !== "select" || !Array.isArray(raw.options)) return undefined;
  const originals = new Map<string, string>();
  for (const option of raw.options) {
    if (typeof option !== "string") continue;
    const cleaned = stripAnsi(option);
    if (cleaned !== option && !originals.has(cleaned)) originals.set(cleaned, option);
  }
  return originals.size > 0 ? originals : undefined;
}

class PiAgentSession implements AgentSession {
  readonly provider: string;
  readonly id = randomUUID();
  readonly capabilities = PI_CAPABILITIES;

  private readonly subscribers = new Set<(event: AgentStreamEvent) => void>();
  /** Events emitted before the first subscriber (`HeldEvents`): extensions' `session_start` handlers run before the daemon attaches. */
  private readonly heldEvents: HeldEvents<AgentStreamEvent>;
  private readonly uiSubscribers = new Set<(req: ProviderUiRequest) => void>();
  /** UI requests emitted before the first `onUiRequest` subscriber, held as the events are (`session_start` handlers' `setStatus` and `notify`). */
  private readonly heldUiRequests: HeldEvents<ProviderUiRequest>;
  /** Per Pi request id: a `select`'s styled options by cleaned text (`styledSelectOptions`), until it is answered or the session closes. */
  private readonly selectOriginals = new Map<string, Map<string, string>>();
  private readonly todoSubscribers = new Set<(list: AgentTodoList) => void>();
  private readonly eventMapper = createPiEventMapper();
  /** Drops the compactions the maintenance extension cancelled and consumes its marker (`threshold-compaction-gate.ts`). */
  private readonly compactionGate = createThresholdCompactionGate();
  /** Owns ephemeral `partial: true` tool output: throttled, tail-capped, kept out of the live-delivery path's replay. */
  private readonly partialOutput = createToolOutputCoalescer({
    deliver: (event) => this.fanOut(event),
  });
  private model: string | undefined;
  private sessionFile?: string;
  private thinkingLevel?: string;
  /** Why the Pi process is gone, once the transport reported it (see `handleProcessExit`). */
  private processFailure?: string;
  /** True from `run()` until it settles: only then does a dead process end a turn this daemon started. */
  private turnRunning = false;
  /** True from Pi's `agent_start` to its `agent_settled`: a run is active, whoever started it. */
  private runActive = false;
  /** Set by `close()`: the exit that follows is requested, so it reports nothing. */
  private closed = false;
  private readonly exitListeners = new Set<(reason: string) => void>();
  /** Whether the process lists {@link REFRESH_MODELS_COMMAND}; asked once (`reloadModels`). */
  private hasRefreshCommand: Promise<boolean> | undefined;
  /** Whether the process lists {@link RELOAD_COMMAND}; asked once (`reloadResources`). */
  private hasReloadCommand: Promise<boolean> | undefined;
  private readonly childProcessCheck: (pid: number | undefined) => Promise<boolean>;
  private readonly sessionFiles: SessionFileReader;

  constructor(
    private readonly transport: PiRpcTransport,
    opts: {
      provider: string;
      config: AgentSessionConfig;
      sessionFile?: string;
      childProcessCheck: (pid: number | undefined) => Promise<boolean>;
      sessionFiles: SessionFileReader;
      logger?: PiClientDeps["logger"];
    },
  ) {
    this.heldEvents = new HeldEvents(() =>
      opts.logger?.warn(
        "pi session: more than 256 events before the first subscriber; dropped the oldest",
      ),
    );
    this.heldUiRequests = new HeldEvents(() =>
      opts.logger?.warn(
        "pi session: more than 256 UI requests before the first subscriber; dropped the oldest",
      ),
    );
    this.childProcessCheck = opts.childProcessCheck;
    this.sessionFiles = opts.sessionFiles;
    this.provider = opts.provider;
    this.sessionFile = opts.sessionFile;
    transport.onEvent((raw) => {
      const rec = raw as Record<string, unknown>;
      // Only the transport emits an `error` frame, and only once the process is gone (exit status
      // and stderr, `rpc-transport.ts` `failAll`).
      if (rec?.type === "error") {
        this.handleProcessExit(typeof rec.error === "string" ? rec.error : "pi process failed");
        return;
      }
      for (const frame of this.compactionGate.accept(raw)) this.handleFrame(frame);
    });
  }

  /** One frame Pi wrote, after the compaction gate: a UI request, or an event to map. */
  private handleFrame(raw: unknown): void {
    const rec = raw as Record<string, unknown>;
    if (rec?.type === "extension_ui_request") {
      // Forward to the daemon's UI channel — write no response here; the daemon answers, or
      // nobody does (features/extension-ui-rpc.md § Behavior & algorithms).
      this.forwardUiRequest(rec);
      return;
    }
    // Agent todos (features/agent-todos.md § Pi adapter: live updates) — runs IN ADDITION to
    // the mapping below; the timeline row for the same frame is unchanged. Pi announces a
    // `todo` change twice (`entry_appended` then `tool_execution_end`); the service, not this
    // adapter, dedupes the pair. No `parentToolCallId` filter on purpose: a nested call (e.g.
    // `ctx.executeTool`/`codemode`) runs in the same session and mutates the same list, so it
    // is a legitimate snapshot too.
    const details = todoDetailsFromFrame(raw);
    if (details) {
      const list = toAgentTodos(details);
      for (const cb of this.todoSubscribers) cb(list);
    }
    if (rec?.type === "agent_start") this.runActive = true;
    else if (rec?.type === "agent_settled") this.runActive = false;
    const event = this.eventMapper.map(raw);
    if (event) this.emit(event);
  }

  /**
   * Clean an `extension_ui_request` and hand it to the UI channel, or hold it until the first
   * subscriber. Text an extension styled (`theme.fg()` emits ANSI escape sequences in RPC mode too)
   * is cleaned at any depth; the envelope (`type`, `id`, `method`) is left as Pi sent it. A `select`
   * whose options changed remembers the originals, so the answer reaches the extension as its own
   * string (`respondToUi`).
   */
  private forwardUiRequest(raw: Record<string, unknown>): void {
    const { type, id, method, ...body } = raw;
    const cleaned = { type, id, method, ...(stripAnsiDeep(body) as Record<string, unknown>) };
    const originals = styledSelectOptions(raw);
    if (originals && typeof id === "string") this.selectOriginals.set(id, originals);
    const req = translateUiRequest(cleaned);
    if (this.heldUiRequests.hold(req)) return;
    for (const cb of this.uiSubscribers) cb(req);
  }

  private emit(event: AgentStreamEvent): void {
    // Partials are live-stream-only (features/tool-output-streaming.md): the coalescer delivers
    // them to subscribers itself, so they never reach a replay. Every other event
    // fans out immediately; the coalescer has already cancelled any partial
    // flush it supersedes (a call's terminal, a turn terminal), so no partial outruns it.
    if (this.partialOutput.accept(event)) return;
    this.fanOut(event);
  }

  private fanOut(event: AgentStreamEvent): void {
    if (this.heldEvents.hold(event)) return;
    for (const cb of this.subscribers) cb(event);
  }

  /**
   * Learn state Pi already knows about THIS process via `get_state` (docs/rpc.md § get_state):
   * the JSONL session file it picked (`sessionFile`) and its current model (`model`).
   *
   * `sessionFile`: a freshly spawned `createSession` never sets it at construction (only resume/
   * import do, since they choose the file up front) — without this, `describePersistence()` would
   * return no `nativeHandle` and a plain restart could never find the conversation Pi already
   * wrote to disk.
   *
   * `model`: the Pi provider otherwise never tracks its own current model at all —
   * `AgentSessionConfig.model` isn't consulted at spawn (Pi resolves its own default/persisted
   * model), and `getRuntimeInfo()` is a synchronous contract method, so it cannot make its own RPC
   * call. Without this, `getRuntimeInfo().model` would always be `undefined`, leaving both
   * `list_agents` (sprint-042/task-001) and the session-stats poll's runtime-info fallback
   * (sprint-042/task-002) with nothing to report for the ONLY provider used in production (the
   * mock provider always has a model, which is why this gap wasn't caught by unit tests — only a
   * live smoke test against a real `pi` process surfaced it).
   *
   * Best-effort: a request failure leaves both fields exactly as they were (unset for a fresh
   * session), which is a legitimate state, not an error.
   */
  async discoverState(): Promise<void> {
    try {
      const state = (await this.transport.request("get_state")) as Record<string, unknown>;
      // Never clobber an already-known sessionFile (resume/import chose it up front and already
      // `switchSession()`ed to it) — only a fresh, never-anchored session learns it here.
      if (!this.sessionFile && typeof state.sessionFile === "string") {
        this.sessionFile = state.sessionFile;
      }
      const modelId = modelIdFrom(state.model);
      if (modelId) this.model = modelId;
      // Pi's `get_state` also reports the process's current thinking level (docs/rpc.md §
      // get_state) — capture it so `getRuntimeInfo()` reflects the live truth from the first
      // create/resume, not only after an explicit set/model-switch.
      if (typeof state.thinkingLevel === "string") this.thinkingLevel = state.thinkingLevel;
    } catch {
      /* best-effort */
    }
  }

  subscribe(cb: (event: AgentStreamEvent) => void): Unsubscribe {
    this.subscribers.add(cb);
    for (const event of this.heldEvents.takeAll()) cb(event);
    return () => this.subscribers.delete(cb);
  }

  onExit(cb: (reason: string) => void): Unsubscribe {
    if (this.processFailure !== undefined && !this.closed) {
      cb(this.processFailure);
      return () => {};
    }
    this.exitListeners.add(cb);
    return () => this.exitListeners.delete(cb);
  }

  /**
   * The transport says the process is gone and `close()` did not ask for it (killed by a signal,
   * crashed, or exited on its own). Only the first report counts. A run waiting for a terminal
   * event that will never come ends as `turn_failed` with the reason, whether a client's `run()`
   * started it or Pi did on its own (an extension's `sendUserMessage`); between runs nothing is
   * emitted, because no turn is there to fail. Then the owners learn the session is dead.
   */
  private handleProcessExit(reason: string): void {
    if (this.closed || this.processFailure !== undefined) return;
    this.processFailure = reason;
    if (this.turnRunning || this.runActive) this.emit({ kind: "turn_failed", error: reason });
    const listeners = [...this.exitListeners];
    this.exitListeners.clear();
    for (const cb of listeners) cb(reason);
  }

  /**
   * Convert client `{mimeType, data}` attachments to Pi's `ImageContent` shape
   * (`{type:"image", data, mimeType}`, docs/rpc.md). Shared by `prompt`, `steer`, `follow_up`.
   */
  private toPiImages(
    images: RunOptions["images"],
  ): { type: "image"; data: string; mimeType: string }[] | undefined {
    const mapped = images
      ?.map((img) => {
        const rec = img as Record<string, unknown>;
        const data = typeof rec.data === "string" ? rec.data : undefined;
        const mimeType = typeof rec.mimeType === "string" ? rec.mimeType : undefined;
        return data && mimeType ? { type: "image" as const, data, mimeType } : undefined;
      })
      .filter((img): img is { type: "image"; data: string; mimeType: string } => img !== undefined);
    return mapped && mapped.length > 0 ? mapped : undefined;
  }

  startTurn(prompt: string, opts?: RunOptions): Promise<{ turnId: string }> {
    const turnId = randomUUID();
    // Pi RPC `prompt` command (docs/rpc.md): `{type:"prompt", message, images?}`.
    const images = this.toPiImages(opts?.images);
    this.transport.notify("prompt", { message: prompt, ...(images ? { images } : {}) });
    return Promise.resolve({ turnId });
  }

  run(prompt: string, opts?: RunOptions): Promise<void> {
    this.turnRunning = true;
    // A prompt starting with `/` may be an extension command, which Pi runs inline and emits NO
    // turn lifecycle for (dist/core/agent-session.js `prompt()` returns right after
    // `_tryExecuteExtensionCommand`) — awaiting a terminal event for one hangs the turn, and with
    // it the agent's `running` status, forever. Those go through `runSlashPrompt`.
    const done = prompt.startsWith("/")
      ? this.runSlashPrompt(prompt, opts)
      : this.runPrompt(prompt, opts);
    return done.finally(() => {
      this.turnRunning = false;
    });
  }

  private runPrompt(prompt: string, opts?: RunOptions): Promise<void> {
    return new Promise<void>((resolve) => {
      // The process died before this turn and `handleProcessExit` ran while no turn was running: a
      // `prompt` would be written to nothing, so end the turn now, with the reason on the timeline.
      if (this.processFailure !== undefined) {
        this.emit({ kind: "turn_failed", error: this.processFailure });
        resolve();
        return;
      }
      const unsub = this.subscribe((event) => {
        if (
          event.kind === "turn_completed" ||
          event.kind === "turn_failed" ||
          event.kind === "turn_canceled"
        ) {
          unsub();
          resolve();
        }
      });
      void this.startTurn(prompt, opts);
    });
  }

  /**
   * Send a `/command` prompt *correlated* (`request`, not `notify`) so Pi's own ack is observable.
   * Pi acks on preflight with `data.disposition` (dist/modes/rpc/rpc-mode.js `case "prompt"`,
   * Pi ≥ 0.99.0): `"handled"` ⇒ an extension command ran inline, no run started and no
   * `agent_settled` will follow, so this turn is already over; `"started"`/`"queued"` ⇒ a run is
   * (or will be) in flight, so await its terminal event. A rejected ack (no model, no auth, "Agent
   * is already processing") surfaces as a failed turn instead of being silently dropped the way an
   * unmatched `notify` response is (rpc-transport.ts `handleLine`).
   */
  private async runSlashPrompt(prompt: string, opts?: RunOptions): Promise<void> {
    let terminated = false;
    let onTerminal: (() => void) | undefined;
    const terminal = new Promise<void>((resolve) => {
      onTerminal = resolve;
    });
    const unsub = this.subscribe((event) => {
      if (
        event.kind === "turn_completed" ||
        event.kind === "turn_failed" ||
        event.kind === "turn_canceled"
      ) {
        terminated = true;
        onTerminal?.();
      }
    });
    try {
      const images = this.toPiImages(opts?.images);
      const ack = (await this.transport.request("prompt", {
        message: prompt,
        ...(images ? { images } : {}),
      })) as { disposition?: string } | undefined;
      if (terminated || ack?.disposition === "handled") return;
      await terminal;
    } catch (err) {
      // `close()` ended the turn (`turn_canceled`) and rejected the pending ack: not a failure.
      if (this.closed) return;
      throw err;
    } finally {
      unsub();
    }
  }

  getRuntimeInfo(): ProviderRuntimeInfo {
    return {
      provider: this.provider,
      sessionId: this.id,
      model: this.model,
      thinkingLevel: this.thinkingLevel,
    };
  }

  onUiRequest(cb: (req: ProviderUiRequest) => void): Unsubscribe {
    this.uiSubscribers.add(cb);
    for (const req of this.heldUiRequests.takeAll()) cb(req);
    return () => this.uiSubscribers.delete(cb);
  }

  /** A styled `select` answer is mapped back to the option string the extension offered; then the
   *  body is spread first and `id` stamped last — a response containing an `id`/`type` key cannot
   *  redirect which dialog it resolves (features/extension-ui-rpc.md § Public contract). */
  respondToUi(providerRequestId: string, response: ProviderUiResponse): void {
    const original =
      typeof response.value === "string"
        ? this.selectOriginals.get(providerRequestId)?.get(response.value)
        : undefined;
    this.selectOriginals.delete(providerRequestId);
    this.transport.notify("extension_ui_response", {
      ...response,
      ...(original !== undefined ? { value: original } : {}),
      id: providerRequestId,
    });
  }

  onTodos(cb: (list: AgentTodoList) => void): Unsubscribe {
    this.todoSubscribers.add(cb);
    return () => this.todoSubscribers.delete(cb);
  }

  /** Re-read `this.sessionFile` each call so it follows a fork/new_session rebind
   * (`refreshSessionFile`). Rejects on an unreadable file so the caller (the agent-todos service)
   * can log it with the agent id; no file at all is a legitimate empty state, not an error. */
  readTodos(): Promise<AgentTodoList> {
    if (!this.sessionFile) return Promise.resolve({ tasks: [], truncated: false });
    return this.sessionFiles.readTodos(this.sessionFile);
  }

  describePersistence(): PersistenceHandle | null {
    return {
      provider: this.provider,
      sessionId: this.id,
      ...(this.sessionFile ? { nativeHandle: this.sessionFile } : {}),
    };
  }

  hasBlockingChildProcesses(): Promise<boolean> {
    return this.childProcessCheck(this.transport.pid);
  }

  interrupt(): Promise<void> {
    this.transport.notify("abort", {});
    return Promise.resolve();
  }

  // Steering (docs/rpc.md `steer`/`follow_up`/`clear_queue`): request/response. Pi answers with
  // `{disposition}` (`handled` when an extension consumed the message, otherwise `queued`); queue
  // contents are reported via the `queue_update` event.
  steer(message: string, opts?: { images?: RunOptions["images"] }): Promise<SteerResult> {
    return this.queueRequest("steer", message, opts);
  }

  followUp(message: string, opts?: { images?: RunOptions["images"] }): Promise<SteerResult> {
    return this.queueRequest("follow_up", message, opts);
  }

  async clearQueue(): Promise<{ steering: string[]; followUp: string[] }> {
    const data = (await this.transport.request("clear_queue")) as
      | { steering?: string[]; followUp?: string[] }
      | undefined;
    return { steering: data?.steering ?? [], followUp: data?.followUp ?? [] };
  }

  private async queueRequest(
    command: "steer" | "follow_up",
    message: string,
    opts?: { images?: RunOptions["images"] },
  ): Promise<SteerResult> {
    const images = this.toPiImages(opts?.images);
    const data = (await this.transport.request(command, {
      message,
      ...(images ? { images } : {}),
    })) as { disposition?: string } | undefined;
    return { disposition: data?.disposition === "handled" ? "handled" : "queued" };
  }

  // Slash-command operations (sprint-037): request/response Pi RPC commands, not fire-and-forget
  // like `prompt`/`abort`. Response `data` is mapped into the provider-neutral result shape.

  async getSessionStats(): Promise<AgentSessionStats> {
    const data = (await this.transport.request("get_session_stats")) as AgentSessionStats;
    return data ?? {};
  }

  async compact(customInstructions?: string): Promise<AgentCompactResult> {
    const params = customInstructions ? { customInstructions } : {};
    const data = (await this.transport.request("compact", params)) as AgentCompactResult;
    return data ?? {};
  }

  /**
   * Re-read the JSONL file Pi is writing to now. `new_session`/`switch_session`/`fork`/`clone` all
   * REBIND the process to a different session file (Pi's `agent-session-runtime` builds a fresh
   * `SessionManager` for each), so the file learned at spawn is stale the instant one succeeds.
   * That matters beyond bookkeeping: `describePersistence()`'s `nativeHandle` is what a restarted
   * daemon rehydrates the timeline from (`session-hydration.ts`) and resumes the process into — a
   * stale one silently restores the pre-operation conversation while the live agent remembers the
   * newer one. Unlike `discoverState()`, this deliberately overwrites the known file.
   */
  private async refreshSessionFile(): Promise<void> {
    try {
      const state = (await this.transport.request("get_state")) as Record<string, unknown>;
      if (typeof state.sessionFile === "string") this.sessionFile = state.sessionFile;
    } catch {
      /* best-effort: keep the previous handle rather than dropping it */
    }
  }

  async newSession(): Promise<{ cancelled: boolean }> {
    const data = (await this.transport.request("new_session")) as { cancelled?: boolean };
    const cancelled = data?.cancelled ?? false;
    if (!cancelled) await this.refreshSessionFile();
    return { cancelled };
  }

  async switchSession(sessionPath: string): Promise<{ cancelled: boolean }> {
    const data = (await this.transport.request("switch_session", { sessionPath })) as {
      cancelled?: boolean;
    };
    const cancelled = data?.cancelled ?? false;
    if (!cancelled) await this.refreshSessionFile();
    return { cancelled };
  }

  async clone(): Promise<{ cancelled: boolean }> {
    const data = (await this.transport.request("clone")) as { cancelled?: boolean };
    const cancelled = data?.cancelled ?? false;
    if (!cancelled) await this.refreshSessionFile();
    return { cancelled };
  }

  async setSessionName(name: string): Promise<void> {
    await this.transport.request("set_session_name", { name });
  }

  async exportHtml(outputPath?: string): Promise<{ path: string }> {
    const params = outputPath ? { outputPath } : {};
    const data = (await this.transport.request("export_html", params)) as { path?: string };
    return { path: data?.path ?? "" };
  }

  async listModels(): Promise<AgentModelDefinition[]> {
    return toModelDefinitions(await this.transport.request("get_available_models"));
  }

  /**
   * Re-read `models.json` and the credentials in this process through {@link REFRESH_MODELS_COMMAND}. The command
   * is sent only when the process lists it: an unknown `/command` would reach the model as a prompt. Pi acks a
   * handled extension command after its handler ran, even during a turn, and records nothing in the session.
   */
  async reloadModels(): Promise<boolean> {
    this.hasRefreshCommand ??= this.transport
      .request("get_commands")
      .then(
        (data) =>
          (data as PiCommandList)?.commands?.some((cmd) => cmd.name === REFRESH_MODELS_COMMAND) ===
          true,
      );
    let available: boolean;
    try {
      available = await this.hasRefreshCommand;
    } catch (err) {
      this.hasRefreshCommand = undefined;
      throw err;
    }
    if (!available) return false;
    const ack = (await this.transport.request("prompt", {
      message: `/${REFRESH_MODELS_COMMAND}`,
    })) as { disposition?: string } | undefined;
    return ack?.disposition === "handled";
  }

  /**
   * Re-read Pi's resources in this process — MCP config included (swe/features/mcp-servers.md
   * § Applying changes to agents) — through {@link RELOAD_COMMAND}. The command is sent only when
   * the process lists it: an unknown `/command` would reach the model as a prompt. Pi acks a handled
   * extension command after its handler (and thus `ctx.reload()`) has run, even during a turn, and
   * records nothing in the session — so the ack is the "done" signal, and nothing waits for the
   * `session_start`/`session_shutdown` events the reload fires: those go through the extension
   * runner, which RPC does not forward (dist/core/agent-session.js emits them there, not through the
   * session's public `_emit`; the T2 probe of mcp-servers-live-results.md). One caveat the ack cannot
   * express: a reload refused while a run is active STILL acks handled (Pi catches the handler's
   * "Wait for the current response to finish" error and reports the command handled), so a caller
   * must never reload a claimed agent — § Applying changes to agents only reloads unclaimed ones.
   */
  async reloadResources(): Promise<boolean> {
    this.hasReloadCommand ??= this.transport
      .request("get_commands")
      .then(
        (data) =>
          (data as PiCommandList)?.commands?.some((cmd) => cmd.name === RELOAD_COMMAND) === true,
      );
    let available: boolean;
    try {
      available = await this.hasReloadCommand;
    } catch (err) {
      this.hasReloadCommand = undefined;
      throw err;
    }
    if (!available) return false;
    const ack = (await this.transport.request("prompt", {
      message: `/${RELOAD_COMMAND}`,
    })) as { disposition?: string } | undefined;
    return ack?.disposition === "handled";
  }

  async setProviderModel(provider: string, modelId: string): Promise<unknown> {
    const data = await this.transport.request("set_model", { provider, modelId });
    const resolved = modelIdFrom(data);
    if (resolved) this.model = resolved;
    // `set_model`'s response is the bare Model object and does NOT carry `thinkingLevel`, even
    // though a model switch is exactly when Pi clamps the level (sprint-070/task-001; verified
    // against the bundled Pi: only `cycle_model`'s response includes it). Re-read `get_state`
    // so `getRuntimeInfo()` reports the post-switch effective level, never a stale pre-switch
    // one. Best-effort like `discoverState`: a probe failure leaves the level as it was.
    await this.refreshThinkingLevel();
    return data;
  }

  async cycleModel(): Promise<AgentCycleModelResult> {
    const data = (await this.transport.request("cycle_model")) as AgentCycleModelResult;
    const resolved = modelIdFrom(data?.model);
    if (resolved) this.model = resolved;
    // `cycle_model`'s response DOES carry the post-switch level — no extra probe needed.
    if (typeof data?.thinkingLevel === "string") this.thinkingLevel = data.thinkingLevel;
    return data ?? {};
  }

  /**
   * `set_thinking_level` (docs/rpc.md) — Pi clamps silently to the current model's
   * capabilities and the response carries no data, so re-read `get_state` to learn the
   * EFFECTIVE level (sprint-070/task-001). The daemon persists/broadcasts that effective
   * value, never the requested one.
   */
  async setThinkingOption(id: string): Promise<void> {
    await this.transport.request("set_thinking_level", { level: id });
    await this.refreshThinkingLevel();
  }

  /** `get_available_thinking_levels` (docs/rpc.md) — authoritative levels for the process's
   * current model (`["off"]` for non-reasoning models). */
  async listThinkingLevels(): Promise<string[]> {
    const data = (await this.transport.request("get_available_thinking_levels")) as {
      levels?: string[];
    };
    return Array.isArray(data?.levels) ? data.levels : [];
  }

  /** Re-read `get_state` and store `thinkingLevel` (the silent-clamping write-back probe). */
  private async refreshThinkingLevel(): Promise<void> {
    try {
      const state = (await this.transport.request("get_state")) as Record<string, unknown>;
      if (typeof state.thinkingLevel === "string") this.thinkingLevel = state.thinkingLevel;
    } catch {
      /* best-effort */
    }
  }

  async getLastAssistantText(): Promise<string | null> {
    const data = (await this.transport.request("get_last_assistant_text")) as {
      text?: string | null;
    };
    return data?.text ?? null;
  }

  /** `get_commands` (docs/rpc.md § get_commands) — extension/prompt/skill discovery. */
  async listCommands(): Promise<AgentCommandDefinition[]> {
    const data = (await this.transport.request("get_commands")) as {
      commands?: Array<{
        name: string;
        description?: string;
        source?: "extension" | "prompt" | "skill";
        sourceInfo?: { scope?: "user" | "project" | "temporary"; path?: string };
      }>;
    };
    if (!Array.isArray(data?.commands)) return [];
    // The daemon's own commands are not the user's to run.
    const visible = data.commands.filter(
      (cmd) => cmd.name !== REFRESH_MODELS_COMMAND && cmd.name !== RELOAD_COMMAND,
    );
    return visible.map((cmd) => ({
      id: cmd.name,
      name: cmd.name,
      description: cmd.description,
      source: cmd.source,
      scope: cmd.sourceInfo?.scope,
      path: cmd.sourceInfo?.path,
    }));
  }

  /**
   * Ends the process. A turn still running ends as `turn_canceled`, so its `run()` resolves
   * instead of waiting for a terminal event that can no longer come; this is not a crash, so no
   * `turn_failed` and no `onExit`.
   */
  close(): Promise<void> {
    this.closed = true;
    this.exitListeners.clear();
    if (this.turnRunning) this.emit({ kind: "turn_canceled" });
    this.partialOutput.cancelAll();
    this.subscribers.clear();
    this.selectOriginals.clear();
    return this.transport.close();
  }
}

export class PiAgentClient implements AgentClient {
  readonly provider: string;
  readonly capabilities = PI_CAPABILITIES;
  private readonly command: string[];
  private readonly factory: PiTransportFactory;
  private readonly resolver: (bin: string, env?: Record<string, string | undefined>) => boolean;
  private readonly childProcessCheck: (pid: number | undefined) => Promise<boolean>;
  private readonly sessionFiles: SessionFileReader;

  constructor(private readonly deps: PiClientDeps = {}) {
    this.provider = "pi";
    this.command = deps.command ?? piCommand(PI_RPC_ARGS) ?? ["pi", ...PI_RPC_ARGS];
    this.factory = deps.transportFactory ?? createProcessTransport;
    this.resolver = deps.binaryResolver ?? resolveBinaryOnPath;
    this.childProcessCheck = createBlockingChildProcessCheck({
      run: deps.pgrep,
      logger: deps.logger,
      enabledStdioEntries: deps.enabledStdioEntries,
    });
    this.sessionFiles =
      deps.sessionFiles ?? new SessionFileReader({ spawn: startInlineSessionFileWorker });
  }

  isAvailable(): boolean {
    return this.resolver(this.command[0] as string, this.deps.env);
  }

  /** The built-in extensions whose file exists; a missing one is logged once per daemon, not once per session. */
  private usableExtensions(): string[] {
    const usable: string[] = [];
    for (const path of this.deps.builtinExtensions ?? []) {
      if (existsSync(path)) usable.push(path);
      else if (!missingBuiltinExtensions.has(path)) {
        missingBuiltinExtensions.add(path);
        this.deps.logger?.error(`built-in extension missing, sessions start without it: ${path}`);
      }
    }
    return usable;
  }

  /** Build a clear error when the Pi binary cannot be resolved (avoids a raw spawn ENOENT). */
  private unavailableError(): Error {
    return new Error(
      `Pi provider unavailable: '${this.command[0] as string}' was not found on PATH. ` +
        `Install the Pi CLI, ensure it is on the daemon's PATH, or set ` +
        `agents.providers.pi.command to its absolute path in config.json. ` +
        `(Or use the 'mock' provider for a dependency-free test.)`,
    );
  }

  private buildEnv(
    launchContext?: LaunchContext,
    options?: CreateSessionOptions,
  ): Record<string, string> {
    return { ...this.deps.env, ...launchContext?.env, ...options?.env };
  }

  // NOTE: create and resume must stay in agreement on how systemPrompt is handled; see task-005.
  async createSession(
    config: AgentSessionConfig,
    launchContext?: LaunchContext,
    options?: CreateSessionOptions,
  ): Promise<AgentSession> {
    if (!this.isAvailable()) return Promise.reject(this.unavailableError());
    const args = buildPiArgs(this.command, {
      appendSystemPrompt: config.systemPrompt,
      extensions: this.usableExtensions(),
    });
    const transport = this.factory({
      args,
      cwd: launchContext?.cwd ?? config.cwd,
      env: this.buildEnv(launchContext, options),
      logger: this.deps.logger,
    });
    const session = new PiAgentSession(transport, {
      provider: this.provider,
      config,
      childProcessCheck: this.childProcessCheck,
      sessionFiles: this.sessionFiles,
      logger: this.deps.logger,
    });
    // Learn the JSONL file Pi picked for this fresh process (so `describePersistence()` can hand
    // back a `nativeHandle` a restarted daemon can later rehydrate the timeline from) and its
    // current model (sprint-042 — see `discoverState`'s doc comment for why).
    await session.discoverState();
    return session;
  }

  /**
   * Resume a persisted session by spawning a FRESH `pi --mode rpc` process and loading `handle`'s
   * JSONL file into it via `switch_session` (docs/rpc.md § switch_session — "Load a different
   * session file"). RPC mode has no CLI flag to preload a session at spawn (`--session <path>` is
   * a TUI-only flag per docs/usage.md, absent from rpc.md's own "Common options"), so a freshly
   * spawned process always starts on its own new/default session with zero history — without this
   * call the resumed session is conversationally empty. The daemon's *own* record/timeline still
   * shows the full prior conversation in the UI (that's fetched separately from
   * `agents/**.json`/the timeline store), which is what made this bug easy to miss: the UI looked
   * fine right up until the next prompt, which then got no prior context at all. `importSession`
   * shares this exact path and was equally affected.
   * NOTE: create and resume must stay in agreement on how systemPrompt is handled; see task-005.
   */
  async resumeSession(
    handle: PersistenceHandle,
    overrides?: Partial<AgentSessionConfig>,
    launchContext?: LaunchContext,
  ): Promise<AgentSession> {
    if (!this.isAvailable()) return Promise.reject(this.unavailableError());
    const sessionFile = typeof handle.nativeHandle === "string" ? handle.nativeHandle : undefined;
    const cwd = launchContext?.cwd ?? overrides?.cwd ?? ".";
    const transport = this.factory({
      args: buildPiArgs(this.command, {
        appendSystemPrompt: overrides?.systemPrompt,
        extensions: this.usableExtensions(),
      }),
      cwd,
      env: this.buildEnv(launchContext),
      sessionFile,
      logger: this.deps.logger,
    });
    const session = new PiAgentSession(transport, {
      provider: this.provider,
      config: { provider: this.provider, cwd, ...overrides },
      sessionFile,
      childProcessCheck: this.childProcessCheck,
      sessionFiles: this.sessionFiles,
      logger: this.deps.logger,
    });
    try {
      if (sessionFile) await session.switchSession(sessionFile);
      // Learn the resumed process's current model (sprint-042 — a fresh `pi --mode rpc` process has
      // no local model state until asked; see `discoverState`'s doc comment).
      await session.discoverState();
    } catch (err) {
      // A process whose handshake failed belongs to nobody: close it before the error escapes.
      await session.close().catch(() => {});
      throw err;
    }
    return session;
  }

  /**
   * Discover models via the Pi RPC `get_available_models` command (no scratch session): from the
   * given live `session`'s own process when there is one — the only list its `set_model` accepts —
   * else from a fresh top-level process, which reads the current `models.json`.
   */
  async listModels(opts?: {
    cwd?: string;
    session?: AgentSession;
  }): Promise<AgentModelDefinition[]> {
    if (opts?.session?.listModels) return opts.session.listModels();
    return toModelDefinitions(await this.topLevel("get_available_models", opts?.cwd));
  }

  /**
   * Resolve the model a brand-new session would run on with no `--model`/`--provider` override:
   * settings.json `defaultModel`/`defaultProvider`, else Pi's built-in default (docs/settings.md
   * § Global settings, docs/rpc.md § get_state). Spawns a transient `pi --mode rpc --no-session`
   * process (`--no-session`: docs/rpc.md's own common-options list, "Disable session
   * persistence") purely to ask `get_state`, then closes it — `--no-session` guarantees this never
   * leaves a scratch JSONL file, the exact risk `listModels`'s doc comment above flags for
   * spawning a session-anchored process just to read metadata. Display-only: the result is never
   * itself persisted or replayed — see `AgentClient.resolveDefaultModel`'s doc comment.
   */
  async resolveDefaultModel(opts?: {
    cwd?: string;
  }): Promise<{ provider?: string; model?: string; thinkingLevel?: string } | null> {
    const data = (await this.topLevel("get_state", opts?.cwd, { noSession: true })) as
      | Record<string, unknown>
      | undefined;
    const rec = data?.model as Record<string, unknown> | undefined;
    if (!rec) return null;
    return {
      provider: typeof rec.provider === "string" ? rec.provider : undefined,
      model: modelIdFrom(rec),
      // The `--no-session get_state` also reports the fresh default thinking level
      // (sprint-070/task-003) — carried through the daemon's cache into
      // `resolve_default_model`'s response so a brand-new draft can show it.
      thinkingLevel: typeof data?.thinkingLevel === "string" ? data.thinkingLevel : undefined,
    };
  }

  /** One sessionless request in a fresh process, which is closed afterwards; one at a time
   *  (`sessionlessPi`). */
  private async topLevel(
    command: string,
    cwd?: string,
    opts?: { noSession?: boolean },
  ): Promise<unknown> {
    if (!this.isAvailable()) throw this.unavailableError();
    const args = [...this.command];
    if (opts?.noSession) args.push("--no-session");
    return sessionlessPi(async () => {
      const transport = this.factory({
        args,
        cwd: cwd ?? ".",
        env: this.buildEnv(),
        logger: this.deps.logger,
      });
      try {
        return await transport.request(command);
      } finally {
        await transport.close();
      }
    });
  }

  /** Resume one native session (the JSONL file is the `nativeHandle`); a fetch rebuilds its history from that file. */
  async importSession(args: ImportSessionArgs): Promise<ImportSessionResult> {
    const session = await this.resumeSession(
      { provider: this.provider, nativeHandle: args.providerHandleId },
      { cwd: args.cwd },
      { cwd: args.cwd, env: args.env },
    );
    const persistence = session.describePersistence() as PersistenceHandle;
    return {
      session,
      persistence,
    };
  }

  /** Rebuild a timeline by reading Pi's own on-disk JSONL session file (no live process needed). */
  hydrateTimeline(handle: PersistenceHandle): Promise<TimelineRow[]> {
    const sessionFile = sessionFileOf(handle);
    if (!sessionFile) return Promise.resolve([]);
    return this.sessionFiles.readRows(sessionFile);
  }

  /** Process-less counterpart of `AgentSession.readTodos`, for a record with no live session
   * (e.g. after a daemon restart). Reads `handle.nativeHandle` directly; never spawns `pi`. */
  readTodos(handle: PersistenceHandle): Promise<AgentTodoList> {
    const sessionFile = sessionFileOf(handle);
    if (!sessionFile) return Promise.resolve({ tasks: [], truncated: false });
    return this.sessionFiles.readTodos(sessionFile);
  }

  /**
   * Branch the source's session file before the user message `entryId` into a new file next to it
   * (`session-fork.ts`), named `opts.title`; never spawns `pi`, and Pi's `session_before_fork`
   * extension handlers do not run. `handle` is `null` when nothing precedes the message.
   */
  async forkSession(
    source: PersistenceHandle,
    entryId: string,
    opts: ForkSessionOptions,
  ): Promise<ForkSessionResult> {
    const sessionFile = sessionFileOf(source);
    if (!sessionFile) throw new Error("the source session has no session file to fork");
    const { file, text, images } = await this.sessionFiles.forkSession(sessionFile, entryId, opts);
    return { handle: file ? { provider: this.provider, nativeHandle: file } : null, text, images };
  }

  /**
   * Shake the stored session (`session-shake.ts`): appends `context_edit` entries and the
   * `pi-studio-shake` marker to its file; never spawns `pi`. The caller has closed any attached process.
   */
  async shakeSession(
    source: PersistenceHandle,
    opts: ShakeSessionOptions,
  ): Promise<ShakeSessionResult> {
    const sessionFile = sessionFileOf(source);
    if (!sessionFile) throw new ShakeError("not_shakeable", "not_shakeable: no session file yet");
    return this.sessionFiles.shakeSession(sessionFile, opts);
  }

  /** The user messages of the source's active branch, read from its session file; never spawns `pi`. */
  forkMessages(source: PersistenceHandle): Promise<AgentForkMessage[]> {
    const sessionFile = sessionFileOf(source);
    if (!sessionFile) return Promise.resolve([]);
    return this.sessionFiles.readForkMessages(sessionFile);
  }
}

/** The JSONL session file a Pi persistence handle names, if it names one. */
function sessionFileOf(handle: PersistenceHandle): string | undefined {
  return typeof handle.nativeHandle === "string" ? handle.nativeHandle : undefined;
}

/** Factory matching the provider-registry signature. */
export function createPiClient(deps: PiClientDeps = {}): PiAgentClient {
  return new PiAgentClient(deps);
}
