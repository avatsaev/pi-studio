import { randomUUID } from "node:crypto";

import type {
  AgentCapabilityFlags,
  AgentSessionConfig,
  AgentStreamEvent,
  AgentTodo,
} from "@av-pi-studio/protocol";

import { capAgentTodos } from "../../agent-todos/todo-limits.js";
import { HeldEvents } from "../../held-events.js";
import {
  invalidForkEntry,
  ShakeError,
  type AgentClient,
  type AgentCommandDefinition,
  type AgentCompactResult,
  type AgentForkMessage,
  type AgentModelDefinition,
  type AgentSession,
  type AgentTodoList,
  type CreateSessionOptions,
  type ForkSessionResult,
  type LaunchContext,
  type PersistenceHandle,
  type ProviderRuntimeInfo,
  type ProviderUiRequest,
  type ProviderUiResponse,
  type ShakeSessionOptions,
  type ShakeSessionResult,
  type StartTurnOptions,
  type SteerResult,
  type Unsubscribe,
} from "../../provider-contract.js";
import type { TimelineRow } from "../../timeline-store.js";
import {
  askDialogPayload,
  askEndEvent,
  askScriptCalls,
  askStartEvent,
  buildAskEnvelope,
  getAskScriptHelpText,
  parseAskScript,
  runAskWalk,
  type AskDialog,
  type AskDialogUi,
  type AskScriptRecipe,
} from "./ask-script.js";
import {
  createFiguresDir,
  figureScriptEvents,
  getFigureScriptHelpText,
  parseFigureScript,
  type FigureScriptRecipe,
} from "./figure-script.js";
import {
  advanceTodos,
  blockedTodos,
  clearTodos,
  doneTodos,
  getTodoScriptHelpText,
  hugeTodos,
  literalTodos,
  manyTodos,
  parseTodoScript,
  planTodos,
  type TodoScriptRecipe,
} from "./todo-script.js";
import {
  EXT_IDLE_PROMPT,
  extCustomMessage,
  extEarlyMessage,
  extIdleMessage,
  extInjectedUserMessage,
  extRecipeMessages,
  getExtScriptHelpText,
  parseExtScript,
  type ExtScriptRecipe,
} from "./ext-script.js";
import {
  getStreamScriptHelpText,
  parseStreamScript,
  STEPPED_STREAM_RECIPES,
  streamScriptEvents,
  type StreamScriptRecipe,
} from "./stream-script.js";
import {
  getToolScriptHelpText,
  parseToolScript,
  toolScriptEvents,
  toolScriptStepMs,
  type ToolScriptRecipe,
} from "./tool-script.js";
import { getUiScriptHelpText, parseUiScript, type UiScriptStep } from "./ui-script.js";

/**
 * In-process `mock` provider (features/agent-providers.md § Provider entry — dev/test only). It
 * implements the `AgentClient`/`AgentSession` contracts in memory and emits a scripted turn. Never
 * user-selectable in production paths.
 */

export const MOCK_CAPABILITIES: AgentCapabilityFlags = {
  supportsStreaming: true,
  supportsSessionPersistence: true,
  supportsReasoningStream: true,
  supportsToolInvocations: true,
  supportsSteering: true,
  supportsExtensionUi: true,
  supportsTodos: true,
};

/** Keyed by `PersistenceHandle.sessionId` (the mock session's own `id`, stable for its whole
 *  lifetime and reused verbatim by `describePersistence`/`importSession`). Lets
 *  `MockAgentClient.readTodos(handle)` answer the process-less path in-process, mirroring how a
 *  real daemon restart would re-read a provider-native file. Entries are replaced on every
 *  `emitTodos` call, never removed on `close()` — a process-less read happens AFTER the session
 *  that produced the data has closed, so clearing on close would defeat the whole point of this
 *  map. Bounded by distinct mock session ids created in the process. */
const mockTodosByHandle = new Map<string, AgentTodoList>();

/** Static thinking-level list for the mock provider (sprint-070/task-001) — small enough to
 * exercise clamping in the dev daemon without mirroring Pi's full 7-level ladder. */
const MOCK_THINKING_LEVELS = ["off", "low", "medium", "high"];
/** Long enough to see the in-progress state in `npm run dev:daemon`. */
const MOCK_COMPACT_DELAY_MS = 1500;
const MOCK_COMPACT_TOKENS_BEFORE = 168_000;
const MOCK_COMPACT_TOKENS_AFTER = 14_000;
/** Default spacing of `#ext idle`'s out-of-turn activity. */
const MOCK_EXT_DELAY_MS = 1000;
/** Default spacing of `#tool slow`'s tool events. */
const MOCK_TOOL_STEP_MS = 1500;
/** Default spacing of `#stream svg`'s text deltas: about 300 characters a second. */
const MOCK_STREAM_STEP_MS = 40;

export interface MockSessionOptions {
  /** Delay before a started turn completes (ms). Small but non-zero so `interrupt` can win. */
  turnDelayMs?: number;
  /** How long a mock `compact()` stays in its `started` phase (ms). */
  compactDelayMs?: number;
  /**
   * Spacing of `#ext idle` (ms): its custom message comes this long after the turn ends, the turn the
   * session starts on its own after twice this, and that turn runs for this long. Defaults to 1 s.
   */
  extDelayMs?: number;
  /** Spacing of `#tool slow`'s tool events (ms). Defaults to 1.5 s. */
  toolStepMs?: number;
  /** Spacing of `#stream svg`'s text deltas (ms). Defaults to 40 ms. */
  streamStepMs?: number;
}

/** One thing a mock session emitted or was asked, with when. */
interface MockHistoryEntry {
  event: AgentStreamEvent;
  timestamp: string;
}

/**
 * What a mock session said and was asked, kept by its native handle so the process-less
 * `hydrateTimeline`, `forkMessages` and `forkSession` can read it, and a resumed session carries on
 * from it (the mock's counterpart of Pi's session file). `history` holds every event the session
 * emitted plus a `user_message` per prompt it was started with, in order.
 */
interface MockTranscript {
  /** The session id the handle names (`PersistenceHandle.sessionId`). */
  id: string;
  history: MockHistoryEntry[];
  /** Set once `shakeSession` has shaken it, so a second shake finds nothing left. */
  shaken?: boolean;
}

/** Mock token estimate of a tool call's output before a shake, and of the stub left after it. */
const MOCK_TOKENS_PER_TOOL_CALL = 400;
const MOCK_TOKENS_PER_STUB = 30;
const MOCK_TOKENS_PER_MESSAGE = 120;

/** What a mock client shares between the sessions it creates. */
interface MockClientState {
  /** Set by `#ext early`; the next session created sends its message before any subscriber and clears it. */
  earlyArmed: boolean;
  /** The transcript of every session this client created or forked, by native handle. Never pruned:
   *  dev and test only, bounded by the sessions of one process (like `mockTodosByHandle`). */
  transcripts: Map<string, MockTranscript>;
}

function newClientState(): MockClientState {
  return { earlyArmed: false, transcripts: new Map() };
}

function nativeHandleOf(sessionId: string): string {
  return `mock:${sessionId}`;
}

/** A user message's entry id: its position in the transcript, so a fork keeps the ids before it. */
function entryIdAt(index: number): string {
  return `mock-entry-${index}`;
}

/** The timeline rows a transcript replays as: every user message opens an epoch, as in a Pi file. */
function transcriptRows(history: readonly MockHistoryEntry[]): TimelineRow[] {
  let epoch = 0;
  return history.map(({ event, timestamp }, seq) => {
    if (event.kind === "user_message") epoch++;
    return { epoch, seq, seqEnd: seq, timestamp, event };
  });
}

/** Exported so tests (this file's, and downstream sprint-066 task-003/004 daemon-level tests) can
 *  cast a created session to reach `emitUiRequest`/`uiResponses`, which are deliberately not part
 *  of the provider-neutral `AgentSession` contract. */
export class MockAgentSession implements AgentSession {
  readonly provider = "mock";
  readonly id: string;
  readonly capabilities = MOCK_CAPABILITIES;

  private readonly subscribers = new Set<(event: AgentStreamEvent) => void>();
  /** Events emitted before the first subscriber (`HeldEvents`), as the Pi adapter holds them. */
  private readonly heldEvents = new HeldEvents<AgentStreamEvent>(() => {});
  private readonly history: MockHistoryEntry[];
  private readonly turnDelayMs: number;
  private readonly compactDelayMs: number;
  private readonly extDelayMs: number;
  private readonly toolStepMs: number;
  private readonly streamStepMs: number;
  /** Timers of `#ext idle`'s out-of-turn activity; `close()` cancels them. */
  private readonly extTimers = new Set<ReturnType<typeof setTimeout>>();
  private activeTurn: string | null = null;
  /** Temporary folder of `#figure` snapshots, created on first use. */
  private figuresDir: string | null = null;
  private completionTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private readonly exitListeners = new Set<(reason: string) => void>();
  private thinkingLevel = "off";
  /** How often `reloadResources` ran; public for daemon-level tests (sprint-203/task-002). */
  reloadResourcesCalls = 0;

  // Extension UI (features/extension-ui-rpc.md, sprint-066): no `pi` process exists to script this
  // family, so the mock provider exposes a scripted emitter (`emitUiRequest`) plus a recorder for
  // `respondToUi` calls, letting tasks 003-004 drive/assert the whole family without a child process.
  private readonly uiSubscribers = new Set<(req: ProviderUiRequest) => void>();
  readonly uiResponses: { providerRequestId: string; response: ProviderUiResponse }[] = [];

  // #ui script support (sprint-068/task-001): a scripted dialog raised via `startTurn` is tracked
  // here so `respondToUi` can resolve the promise `runUiScript` is awaiting, in addition to (not
  // instead of) its existing `uiResponses` recording used by direct `emitUiRequest`/`respondToUi`
  // callers.
  private readonly pendingScriptedResponses = new Map<
    string,
    (response: ProviderUiResponse) => void
  >();

  // Agent todos (sprint-079/task-005): no `pi` process exists to script this family either, so the
  // mock provider exposes a scripted emitter (`emitTodos`) plus `#todo ...` prompt recipes
  // (`todo-script.ts`), mirroring the `#ui` precedent above.
  private readonly todoSubscribers = new Set<(list: AgentTodoList) => void>();
  private currentTodos: AgentTodoList = { tasks: [], truncated: false };

  /** `resume`: the transcript of the session this one carries on (`MockAgentClient.resumeSession`). */
  constructor(
    private readonly config: AgentSessionConfig,
    options: MockSessionOptions = {},
    private readonly clientState: MockClientState = newClientState(),
    resume?: MockTranscript,
  ) {
    const transcript = resume ?? { id: randomUUID(), history: [] };
    this.id = transcript.id;
    this.history = transcript.history;
    clientState.transcripts.set(nativeHandleOf(this.id), transcript);
    this.turnDelayMs = options.turnDelayMs ?? 5;
    this.compactDelayMs = options.compactDelayMs ?? MOCK_COMPACT_DELAY_MS;
    this.extDelayMs = options.extDelayMs ?? MOCK_EXT_DELAY_MS;
    this.toolStepMs = options.toolStepMs ?? MOCK_TOOL_STEP_MS;
    this.streamStepMs = options.streamStepMs ?? MOCK_STREAM_STEP_MS;
    // `#ext early`: this session was created after one, so it speaks before anything subscribes.
    if (clientState.earlyArmed) {
      clientState.earlyArmed = false;
      this.emit(extEarlyMessage());
    }
  }

  private emit(event: AgentStreamEvent): void {
    // Private script/stats list: ephemeral partial tool snapshots reach subscribers but are not kept.
    if (!(event.kind === "tool_call" && event.partial)) this.record(event);
    if (this.heldEvents.hold(event)) return;
    for (const cb of this.subscribers) cb(event);
  }

  private record(event: AgentStreamEvent): void {
    this.history.push({ event, timestamp: new Date().toISOString() });
  }

  subscribe(cb: (event: AgentStreamEvent) => void): Unsubscribe {
    this.subscribers.add(cb);
    for (const event of this.heldEvents.takeAll()) cb(event);
    return () => this.subscribers.delete(cb);
  }

  startTurn(prompt: string, opts?: StartTurnOptions): Promise<{ turnId: string }> {
    // The daemon records the user's row itself and nothing is emitted for it, so the transcript
    // keeps the prompt (and its images) here: forking from this message needs both.
    this.record({
      kind: "user_message",
      text: prompt,
      ...(opts?.images?.length ? { images: opts.images } : {}),
    });

    const figureRecipe = parseFigureScript(prompt);
    if (figureRecipe !== null) return this.startFigureScriptTurn(figureRecipe);

    const script = parseUiScript(prompt);
    if (script !== null) return this.startUiScriptTurn(script);

    const todoRecipe = parseTodoScript(prompt);
    if (todoRecipe !== null) return this.startTodoScriptTurn(todoRecipe);

    const toolRecipe = parseToolScript(prompt);
    if (toolRecipe !== null) return this.startToolScriptTurn(toolRecipe);

    const streamRecipe = parseStreamScript(prompt);
    if (streamRecipe !== null) return this.startStreamScriptTurn(streamRecipe);

    const extRecipe = parseExtScript(prompt);
    if (extRecipe !== null) return this.startExtScriptTurn(extRecipe);

    const askRecipe = parseAskScript(prompt);
    if (askRecipe !== null) return this.startAskScriptTurn(askRecipe);

    const turnId = randomUUID();
    this.activeTurn = turnId;
    this.emit({ kind: "turn_started", turnId });

    this.completionTimer = setTimeout(() => {
      if (this.activeTurn !== turnId) return;
      this.emit({
        kind: "assistant_message",
        messageId: randomUUID(),
        text: `echo: ${prompt}`,
        final: true,
      });
      this.emit({ kind: "turn_completed", turnId });
      this.activeTurn = null;
      this.completionTimer = null;
    }, this.turnDelayMs);

    return Promise.resolve({ turnId });
  }

  /** `#ui ...` prompt (task-001): raise the scripted dialog(s) through the same `uiSubscribers`
   *  channel `emitUiRequest` uses, instead of the normal echoed turn. Resolves immediately with the
   *  turn id, exactly like the normal path — the dialog(s) and the eventual echo/`turn_completed`
   *  happen asynchronously as `runUiScript` progresses. */
  private startUiScriptTurn(steps: UiScriptStep[]): Promise<{ turnId: string }> {
    const turnId = randomUUID();
    this.activeTurn = turnId;
    this.emit({ kind: "turn_started", turnId });

    if (steps.length === 0) {
      // `#ui help` — no dialog, just the recipe list as assistant text.
      setTimeout(() => {
        if (this.activeTurn !== turnId) return;
        this.emit({
          kind: "assistant_message",
          messageId: randomUUID(),
          text: getUiScriptHelpText(),
          final: true,
        });
        this.emit({ kind: "turn_completed", turnId });
        this.activeTurn = null;
      }, this.turnDelayMs);
      return Promise.resolve({ turnId });
    }

    void this.runUiScript(turnId, steps);
    return Promise.resolve({ turnId });
  }

  /** `#todo ...` prompt (sprint-079/task-005): run a recipe through `emitTodos`, then end the turn
   *  with a short assistant text confirming what was emitted (or, for `help`, the recipe list)
   *  instead of the normal echoed turn. Mirrors `startUiScriptTurn`'s shape: resolves immediately
   *  with the turn id, the emission and the echo happen after `turnDelayMs`. */
  private startTodoScriptTurn(recipe: TodoScriptRecipe): Promise<{ turnId: string }> {
    const turnId = randomUUID();
    this.activeTurn = turnId;
    this.emit({ kind: "turn_started", turnId });

    setTimeout(() => {
      if (this.activeTurn !== turnId) return;
      let text: string;
      if (recipe === "help") {
        text = getTodoScriptHelpText();
      } else {
        const list = this.emitTodos(this.buildTodoRecipe(recipe));
        text = `todo ${recipe}: ${list.tasks.length} task(s)${list.truncated ? " (truncated)" : ""}`;
      }
      this.emit({ kind: "assistant_message", messageId: randomUUID(), text, final: true });
      this.emit({ kind: "turn_completed", turnId });
      this.activeTurn = null;
    }, this.turnDelayMs);

    return Promise.resolve({ turnId });
  }

  /** `#tool ...` prompt (sprint-058/task-004): after `turnDelayMs`, emit the scripted tool-call
   *  lifecycle (start, 3 partials, end) in one go, then the usual echo and `turn_completed`. `slow`
   *  and `burst` emit one tool event per step instead (`toolScriptStepMs`), so the call stays
   *  `running` long enough to look at. `help` emits the recipe list and no tool events. */
  private startToolScriptTurn(recipe: ToolScriptRecipe): Promise<{ turnId: string }> {
    const turnId = randomUUID();
    this.activeTurn = turnId;
    this.emit({ kind: "turn_started", turnId });

    const events = recipe === "help" ? [] : toolScriptEvents(recipe, randomUUID());
    const stepMs = toolScriptStepMs(recipe, this.toolStepMs);
    let next = 0;
    const step = (): void => {
      if (this.activeTurn !== turnId) return;
      this.completionTimer = null;
      const end = stepMs === 0 ? events.length : Math.min(next + 1, events.length);
      while (next < end) this.emit(events[next++]!);
      if (next < events.length) {
        this.completionTimer = setTimeout(step, stepMs);
        return;
      }
      const text = recipe === "help" ? getToolScriptHelpText() : `echo: #tool ${recipe}`;
      this.emit({ kind: "assistant_message", messageId: randomUUID(), text, final: true });
      this.emit({ kind: "turn_completed", turnId });
      this.activeTurn = null;
    };
    this.completionTimer = setTimeout(step, this.turnDelayMs);

    return Promise.resolve({ turnId });
  }

  /** `#figure ...` prompt (sprint-179/task-005): after `turnDelayMs`, emit every scripted
   *  `show_figure` call (running, then completed) in one go, then the echo and `turn_completed`.
   *  `help` emits the recipe list and no tool events. */
  private startFigureScriptTurn(recipe: FigureScriptRecipe): Promise<{ turnId: string }> {
    const turnId = randomUUID();
    this.activeTurn = turnId;
    this.emit({ kind: "turn_started", turnId });

    this.completionTimer = setTimeout(() => {
      this.completionTimer = null;
      if (this.activeTurn !== turnId) return;
      let text: string;
      if (recipe === "help") {
        text = getFigureScriptHelpText();
      } else {
        this.figuresDir ??= createFiguresDir();
        for (const event of figureScriptEvents(recipe, this.figuresDir, randomUUID)) {
          this.emit(event);
        }
        text = `echo: #figure ${recipe}`;
      }
      this.emit({ kind: "assistant_message", messageId: randomUUID(), text, final: true });
      this.emit({ kind: "turn_completed", turnId });
      this.activeTurn = null;
    }, this.turnDelayMs);

    return Promise.resolve({ turnId });
  }

  /** `#ask ...` prompt: after `turnDelayMs`, play `ask_user_question` the way rpiv-ask-user-question
   *  does in RPC mode (`runAskWalk`): a running tool call, one dialog per question each awaited
   *  before the next, then the completed call with rpiv's envelope and `details`. `help` emits the
   *  recipe list and no tool events. */
  private startAskScriptTurn(recipe: AskScriptRecipe): Promise<{ turnId: string }> {
    const turnId = randomUUID();
    this.activeTurn = turnId;
    this.emit({ kind: "turn_started", turnId });

    this.completionTimer = setTimeout(() => {
      this.completionTimer = null;
      if (this.activeTurn !== turnId) return;
      if (recipe === "help") {
        this.emit({
          kind: "assistant_message",
          messageId: randomUUID(),
          text: getAskScriptHelpText(),
          final: true,
        });
        this.emit({ kind: "turn_completed", turnId });
        this.activeTurn = null;
        return;
      }
      void this.runAskScript(turnId, recipe);
    }, this.turnDelayMs);

    return Promise.resolve({ turnId });
  }

  /** Starts every call of the recipe at once (`#ask two` has two running tool rows), walks each
   *  one's questions through scripted dialogs, ends each call when its own walk ends, then the turn. */
  private async runAskScript(
    turnId: string,
    recipe: Exclude<AskScriptRecipe, "help">,
  ): Promise<void> {
    const calls = askScriptCalls(recipe).map((params) => ({ callId: randomUUID(), params }));
    for (const { callId, params } of calls) this.emit(askStartEvent(callId, params));
    // Pi's tool rows are recorded before the tool raises its first dialog; yield so the recorder's
    // asynchronous stamp of the rows cannot land after the first dialog's own stamp.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (this.activeTurn !== turnId) return;

    const ui = this.askDialogUi(turnId);
    await Promise.all(
      calls.map(async ({ callId, params }) => {
        const result = await runAskWalk(ui, params);
        if (this.activeTurn !== turnId) return; // interrupted while a dialog was pending
        this.emit(askEndEvent(callId, buildAskEnvelope(result, params)));
      }),
    );
    if (this.activeTurn !== turnId) return;

    this.emit({
      kind: "assistant_message",
      messageId: randomUUID(),
      text: `echo: #ask ${recipe}`,
      final: true,
    });
    this.emit({ kind: "turn_completed", turnId });
    this.activeTurn = null;
  }

  /** rpiv's dialog primitives over the mock's scripted-dialog path: each call raises a dialog and
   *  resolves with its answer (`undefined` when dismissed). Once the turn is no longer active it
   *  raises nothing and dismisses, so an interrupted walk ends. */
  private askDialogUi(turnId: string): AskDialogUi {
    const raise = async (dialog: AskDialog): Promise<string | undefined> => {
      if (this.activeTurn !== turnId) return undefined;
      const response = await this.raiseScriptedDialog({
        method: dialog.method,
        payload: askDialogPayload(dialog),
        expectsResponse: true,
        await: true,
      });
      if (this.activeTurn !== turnId || response === null || response.cancelled) return undefined;
      return response.value;
    };
    return {
      select: (title, options) => raise({ method: "select", title, options }),
      input: (title, placeholder) =>
        raise({ method: "input", title, ...(placeholder !== undefined ? { placeholder } : {}) }),
    };
  }

  /** `#ext ...` prompt: after `turnDelayMs`, do what the recipe says an extension does (a custom
   *  message or an injected user message inside the turn, a message and a whole turn outside it
   *  after the turn ends, or arm the next session's early message), then end the turn with a short
   *  assistant text, as the other recipes do. */
  private startExtScriptTurn(recipe: ExtScriptRecipe): Promise<{ turnId: string }> {
    const turnId = randomUUID();
    this.activeTurn = turnId;
    this.emit({ kind: "turn_started", turnId });

    this.completionTimer = setTimeout(() => {
      if (this.activeTurn !== turnId) return;
      let text = `echo: #ext ${recipe}`;
      switch (recipe) {
        case "help":
          text = getExtScriptHelpText();
          break;
        case "custom":
          this.emit(extCustomMessage());
          break;
        case "details":
        case "details:big":
        case "markup":
        case "stack":
          for (const message of extRecipeMessages(recipe)) this.emit(message);
          break;
        case "inject": {
          const injected = extInjectedUserMessage();
          this.emit(injected);
          text = `echo: ${injected.kind === "user_message" ? injected.text : ""}`;
          break;
        }
        case "early":
          this.clientState.earlyArmed = true;
          break;
        case "idle":
          break;
      }
      this.emit({ kind: "assistant_message", messageId: randomUUID(), text, final: true });
      this.emit({ kind: "turn_completed", turnId });
      this.activeTurn = null;
      this.completionTimer = null;
      if (recipe === "idle") this.scheduleIdleActivity();
    }, this.turnDelayMs);

    return Promise.resolve({ turnId });
  }

  private schedule(delayMs: number, fire: () => void): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      this.extTimers.delete(timer);
      fire();
    }, delayMs);
    this.extTimers.add(timer);
    return timer;
  }

  /** What `#ext idle` leaves behind once its turn has ended: a custom message with no turn
   *  running, then a whole turn nobody asked for (no `run()` is in flight: the session started it). */
  private scheduleIdleActivity(): void {
    this.schedule(this.extDelayMs, () => this.emit(extIdleMessage()));
    this.schedule(2 * this.extDelayMs, () => {
      const turnId = randomUUID();
      this.activeTurn = turnId;
      this.emit({ kind: "turn_started", turnId });
      this.emit({ kind: "user_message", text: EXT_IDLE_PROMPT });
      this.completionTimer = this.schedule(this.extDelayMs, () => {
        if (this.activeTurn !== turnId) return;
        this.emit({
          kind: "assistant_message",
          messageId: randomUUID(),
          text: `echo: ${EXT_IDLE_PROMPT}`,
          final: true,
        });
        this.emit({ kind: "turn_completed", turnId });
        this.activeTurn = null;
        this.completionTimer = null;
      });
    });
  }

  /** `#stream ...` prompt (sprint-083/task-002): after `turnDelayMs`, emit the event kinds the
   *  normal mock turn never produces (`reasoning`, `turn_failed`, `error`) through the same
   *  `emit` path, ending on a terminal turn event. `STEPPED_STREAM_RECIPES` emit one event per `streamStepMs` instead,
   *  so its message grows the way a model writes one, and an interrupt stops the rest. `help` emits
   *  the recipe list as assistant text. */
  private startStreamScriptTurn(recipe: StreamScriptRecipe): Promise<{ turnId: string }> {
    const turnId = randomUUID();
    this.activeTurn = turnId;
    this.emit({ kind: "turn_started", turnId });

    const events: AgentStreamEvent[] =
      recipe === "help"
        ? [
            {
              kind: "assistant_message",
              messageId: randomUUID(),
              text: getStreamScriptHelpText(),
              final: true,
            },
            { kind: "turn_completed", turnId },
          ]
        : streamScriptEvents(recipe, turnId, randomUUID());
    const stepMs = STEPPED_STREAM_RECIPES.has(recipe) ? this.streamStepMs : 0;
    let next = 0;
    const step = (): void => {
      if (this.activeTurn !== turnId) return;
      this.completionTimer = null;
      const end = stepMs === 0 ? events.length : next + 1;
      while (next < end) this.emit(events[next++]!);
      if (next < events.length) {
        this.completionTimer = setTimeout(step, stepMs);
        return;
      }
      this.activeTurn = null;
    };
    this.completionTimer = setTimeout(step, this.turnDelayMs);

    return Promise.resolve({ turnId });
  }

  /** Builds the raw (uncapped) task list for every recipe except `help`, which `startTodoScriptTurn`
   *  handles itself. `advance` reads `currentTodos` — the only recipe whose result depends on
   *  session state — everything else is a pure `todo-script.ts` builder. */
  private buildTodoRecipe(recipe: Exclude<TodoScriptRecipe, "help">): AgentTodo[] {
    switch (recipe) {
      case "plan":
        return planTodos();
      case "advance":
        return advanceTodos(this.currentTodos.tasks);
      case "done":
        return doneTodos();
      case "many":
        return manyTodos();
      case "blocked":
        return blockedTodos();
      case "literal":
        return literalTodos();
      case "huge":
        return hugeTodos();
      case "clear":
        return clearTodos();
    }
  }

  private async runUiScript(turnId: string, steps: UiScriptStep[]): Promise<void> {
    const responses = await Promise.all(steps.map((step) => this.raiseScriptedDialog(step)));
    if (this.activeTurn !== turnId) return; // interrupted while dialogs were pending

    for (let i = 0; i < steps.length; i++) {
      const response = responses[i];
      // `null`: a transient step (e.g. `notify`) — fire-and-forget, never resolved, nothing to
      // echo. Only a real answered dialog gets an "ui X resolved: …" line.
      if (response === null || response === undefined) continue;
      this.emit({
        kind: "assistant_message",
        messageId: randomUUID(),
        text: `ui ${steps[i]!.method} resolved: ${describeUiResponse(response)}`,
        final: true,
      });
    }
    this.emit({ kind: "turn_completed", turnId });
    this.activeTurn = null;
  }

  /** Raises one scripted step. A dialog (`expectsResponse: true`) returns a promise that resolves
   *  once `respondToUi` is called for its (mock-minted) `requestId`. A transient
   *  (`expectsResponse: false`, e.g. `notify`) resolves immediately with `null` — it is never
   *  answered, so waiting on `pendingScriptedResponses` for one would hang `runUiScript`'s
   *  `Promise.all` forever. Deliberately separate from the public `emitUiRequest` — that method
   *  fills defaults for ad-hoc test use and tracks nothing. */
  private raiseScriptedDialog(step: UiScriptStep): Promise<ProviderUiResponse | null> {
    const req: ProviderUiRequest = {
      requestId: randomUUID(),
      method: step.method,
      expectsResponse: step.expectsResponse,
      payload: step.payload,
      ...(step.timeoutMs !== undefined ? { timeoutMs: step.timeoutMs } : {}),
      ...(step.surfaceKey !== undefined ? { surfaceKey: step.surfaceKey } : {}),
      ...(step.removed ? { removed: true } : {}),
    };
    for (const cb of this.uiSubscribers) cb(req);
    if (!step.expectsResponse) return Promise.resolve(null);
    const { promise, resolve } = Promise.withResolvers<ProviderUiResponse>();
    this.pendingScriptedResponses.set(req.requestId, resolve);
    return promise;
  }

  /** Convenience: start a turn and resolve when it reaches a terminal event. */
  run(prompt: string, opts?: StartTurnOptions): Promise<void> {
    return new Promise<void>((resolve) => {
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

  interrupt(): Promise<void> {
    if (this.activeTurn) {
      if (this.completionTimer) clearTimeout(this.completionTimer);
      const turnId = this.activeTurn;
      this.activeTurn = null;
      this.completionTimer = null;
      this.emit({ kind: "turn_canceled", turnId });
    }
    return Promise.resolve();
  }

  // Steering: queue the message and emit a `queue_update` reflecting the pending queue, mirroring
  // Pi's behavior deterministically for tests. No delivery timing is simulated.
  private readonly steeringQueue: string[] = [];
  private readonly followUpQueue: string[] = [];

  steer(message: string): Promise<SteerResult> {
    return Promise.resolve(this.enqueue(this.steeringQueue, message));
  }

  followUp(message: string): Promise<SteerResult> {
    return Promise.resolve(this.enqueue(this.followUpQueue, message));
  }

  clearQueue(): Promise<{ steering: string[]; followUp: string[] }> {
    const steering = this.steeringQueue.splice(0);
    const followUp = this.followUpQueue.splice(0);
    this.emit({ kind: "queue_update", steering: [], followUp: [] });
    return Promise.resolve({ steering, followUp });
  }

  /** `#handled` messages are consumed at once (queue untouched); everything else is queued. */
  private enqueue(queue: string[], message: string): SteerResult {
    if (message.startsWith("#handled")) return { disposition: "handled" };
    queue.push(message);
    this.emit({
      kind: "queue_update",
      steering: [...this.steeringQueue],
      followUp: [...this.followUpQueue],
    });
    return { disposition: "queued" };
  }

  getRuntimeInfo(): ProviderRuntimeInfo {
    return {
      provider: this.provider,
      sessionId: this.id,
      model: this.config.model ?? "mock-model",
      thinkingLevel: this.thinkingLevel,
      extra: { cwd: this.config.cwd },
    };
  }

  /** Sprint-070/task-001: store the level clamped to the mock's static list, mirroring Pi's
   * silent clamping so the dev daemon exercises the same effective-level semantics. */
  setThinkingOption(id: string): Promise<void> {
    this.thinkingLevel = MOCK_THINKING_LEVELS.includes(id) ? id : "off";
    return Promise.resolve();
  }

  listThinkingLevels(): Promise<string[]> {
    return Promise.resolve([...MOCK_THINKING_LEVELS]);
  }

  onUiRequest(cb: (req: ProviderUiRequest) => void): Unsubscribe {
    this.uiSubscribers.add(cb);
    return () => this.uiSubscribers.delete(cb);
  }

  respondToUi(providerRequestId: string, response: ProviderUiResponse): void {
    this.uiResponses.push({ providerRequestId, response });
    const resolve = this.pendingScriptedResponses.get(providerRequestId);
    if (resolve) {
      this.pendingScriptedResponses.delete(providerRequestId);
      resolve(response);
    }
  }

  /** Test-only: push a scripted UI request to every subscriber, with sensible defaults for any
   *  field the caller omits. Returns the request actually emitted (its `requestId` in particular),
   *  so a test can answer it via `respondToUi` or assert against it directly. */
  emitUiRequest(partial: Partial<ProviderUiRequest> = {}): ProviderUiRequest {
    const req: ProviderUiRequest = {
      requestId: partial.requestId ?? randomUUID(),
      method: partial.method ?? "confirm",
      expectsResponse: partial.expectsResponse ?? true,
      payload: partial.payload ?? {},
      ...(partial.surfaceKey !== undefined ? { surfaceKey: partial.surfaceKey } : {}),
      ...(partial.removed !== undefined ? { removed: partial.removed } : {}),
      ...(partial.timeoutMs !== undefined ? { timeoutMs: partial.timeoutMs } : {}),
    };
    for (const cb of this.uiSubscribers) cb(req);
    return req;
  }

  // Agent todos (features/agent-todos.md § Provider contract): `supportsTodos` members. The mock
  // caps through `capAgentTodos` directly — never through `providers/pi/todos.ts`, which is a
  // different provider's recognition logic for a different wire shape.

  onTodos(cb: (list: AgentTodoList) => void): Unsubscribe {
    this.todoSubscribers.add(cb);
    return () => this.todoSubscribers.delete(cb);
  }

  readTodos(): Promise<AgentTodoList> {
    return Promise.resolve(this.currentTodos);
  }

  /** Test/dev hook (sprint-079/task-005): cap `tasks` through `capAgentTodos`, store it as the
   *  session's current list, publish it to `onTodos` subscribers and the process-less
   *  `mockTodosByHandle` map, and return what was actually emitted. */
  emitTodos(tasks: readonly AgentTodo[]): AgentTodoList {
    const capped = capAgentTodos(tasks);
    this.currentTodos = capped;
    mockTodosByHandle.set(this.id, capped);
    for (const cb of this.todoSubscribers) cb(capped);
    return capped;
  }

  describePersistence(): PersistenceHandle | null {
    return {
      provider: this.provider,
      sessionId: this.id,
      nativeHandle: nativeHandleOf(this.id),
    };
  }

  // Slash-command operations (sprint-037) + command discovery (sprint-040): deterministic,
  // dependency-free implementations for tests. `exportHtml` is deliberately omitted so callers
  // can exercise the unsupported-provider-method → rpc_error path (see slash-command-ops.test.ts);
  // `listCommands` is implemented (below) so that path stays proven by `exportHtml` alone.

  private sessionName: string | undefined;

  getSessionStats(): Promise<{
    sessionId: string;
    totalMessages: number;
    tokens: { total: number };
  }> {
    return Promise.resolve({
      sessionId: this.id,
      totalMessages: this.history.length,
      tokens: { total: 0 },
    });
  }

  async compact(): Promise<AgentCompactResult> {
    const compactionId = randomUUID();
    this.emit({ kind: "compaction", compactionId, phase: "started", reason: "manual" });
    const delay = Promise.withResolvers<void>();
    setTimeout(delay.resolve, this.compactDelayMs);
    await delay.promise;
    const result = {
      summary: "mock compaction summary",
      firstKeptEntryId: "mock-entry-0",
      tokensBefore: MOCK_COMPACT_TOKENS_BEFORE,
      estimatedTokensAfter: MOCK_COMPACT_TOKENS_AFTER,
    };
    this.emit({
      kind: "compaction",
      compactionId,
      phase: "completed",
      reason: "manual",
      tokensBefore: result.tokensBefore,
      estimatedTokensAfter: result.estimatedTokensAfter,
      summary: result.summary,
    });
    return result;
  }

  newSession(): Promise<{ cancelled: boolean }> {
    return Promise.resolve({ cancelled: false });
  }

  switchSession(): Promise<{ cancelled: boolean }> {
    return Promise.resolve({ cancelled: false });
  }

  clone(): Promise<{ cancelled: boolean }> {
    return Promise.resolve({ cancelled: false });
  }

  setSessionName(name: string): Promise<void> {
    this.sessionName = name;
    return Promise.resolve();
  }

  cycleModel(): Promise<{ model: { id: string }; thinkingLevel: string }> {
    return Promise.resolve({ model: { id: "mock-model" }, thinkingLevel: this.thinkingLevel });
  }

  getLastAssistantText(): Promise<string | null> {
    const last = this.history.findLast(({ event }) => event.kind === "assistant_message")?.event;
    return Promise.resolve(last && "text" in last ? (last.text as string) : null);
  }

  /**
   * A mock session always reloads: nothing to re-read, so the answer is `true` — the shape a
   * caller that treats `false` as "cannot" expects. The count is public so daemon-level tests
   * (sprint-203/task-002's `reloadIfChanged`) can assert how often they asked.
   */
  reloadResources(): Promise<boolean> {
    this.reloadResourcesCalls++;
    return Promise.resolve(true);
  }

  /** Command discovery (sprint-040): a deterministic, dependency-free multi-source list — one
   * each of extension/prompt/skill — covering `agent_list_commands_request` without needing a
   * real `pi` binary. */
  listCommands(): Promise<AgentCommandDefinition[]> {
    return Promise.resolve([
      {
        id: "session-name",
        name: "session-name",
        description: "Set or clear session name",
        source: "extension",
        scope: "project",
        path: ".pi/agent/extensions/session.ts",
      },
      {
        id: "fix-tests",
        name: "fix-tests",
        description: "Fix failing tests",
        source: "prompt",
        scope: "project",
        path: ".pi/agent/prompts/fix-tests.md",
      },
      {
        id: "skill:brave-search",
        name: "skill:brave-search",
        description: "Web search via Brave API",
        source: "skill",
        scope: "user",
        path: "~/.pi/agent/skills/brave-search/SKILL.md",
      },
    ]);
  }

  onExit(cb: (reason: string) => void): Unsubscribe {
    this.exitListeners.add(cb);
    return () => this.exitListeners.delete(cb);
  }

  /** Test hook: the runtime dies on its own. A turn in progress ends as `turn_failed` with
   *  `reason`, then every `onExit` listener runs — what a killed `pi` process does. */
  crash(reason: string): void {
    if (this.closed) return;
    clearTimeout(this.completionTimer ?? undefined);
    this.completionTimer = null;
    for (const timer of this.extTimers) clearTimeout(timer);
    this.extTimers.clear();
    if (this.activeTurn !== null) {
      this.activeTurn = null;
      this.emit({ kind: "turn_failed", error: reason });
    }
    this.closed = true;
    const listeners = [...this.exitListeners];
    this.exitListeners.clear();
    for (const cb of listeners) cb(reason);
  }

  /** A mock session has no runtime to hold child processes. */
  hasBlockingChildProcesses(): Promise<boolean> {
    return Promise.resolve(false);
  }

  close(): Promise<void> {
    // A turn still running ends as `turn_canceled`, so a `run()` waiting on it resolves.
    if (this.activeTurn) {
      const turnId = this.activeTurn;
      this.activeTurn = null;
      this.emit({ kind: "turn_canceled", turnId });
    }
    this.closed = true;
    if (this.completionTimer) clearTimeout(this.completionTimer);
    this.completionTimer = null;
    this.activeTurn = null;
    for (const timer of this.extTimers) clearTimeout(timer);
    this.extTimers.clear();
    this.subscribers.clear();
    this.exitListeners.clear();
    return Promise.resolve();
  }

  isClosed(): boolean {
    return this.closed;
  }
}

export class MockAgentClient implements AgentClient {
  readonly provider = "mock";
  readonly capabilities = MOCK_CAPABILITIES;

  /** Shared by the sessions this client creates (`#ext early`, transcripts). */
  private readonly state: MockClientState = newClientState();

  constructor(private readonly options: MockSessionOptions = {}) {}

  createSession(
    config: AgentSessionConfig,
    _launchContext?: LaunchContext,
    _options?: CreateSessionOptions,
  ): Promise<AgentSession> {
    return Promise.resolve(new MockAgentSession(config, this.options, this.state));
  }

  /** A handle this client made (a session of its own, or a fork) is resumed with that session's
   *  history and id; any other handle starts a fresh session, as before. */
  resumeSession(
    handle: PersistenceHandle,
    overrides?: Partial<AgentSessionConfig>,
    launchContext?: LaunchContext,
  ): Promise<AgentSession> {
    const cwd = launchContext?.cwd ?? overrides?.cwd ?? ".";
    return Promise.resolve(
      new MockAgentSession(
        { provider: "mock", cwd, model: "mock-model" },
        this.options,
        this.state,
        this.transcriptOf(handle),
      ),
    );
  }

  private transcriptOf(handle: PersistenceHandle): MockTranscript | undefined {
    return typeof handle.nativeHandle === "string"
      ? this.state.transcripts.get(handle.nativeHandle)
      : undefined;
  }

  /** Process-less counterpart of resuming: the rows of the handle's transcript, user messages
   *  included, so a forked mock agent shows the history it was forked with. */
  hydrateTimeline(handle: PersistenceHandle): Promise<TimelineRow[]> {
    const transcript = this.transcriptOf(handle);
    return Promise.resolve(transcript ? transcriptRows(transcript.history) : []);
  }

  /** The transcript's user messages, ids by position (`entryIdAt`). */
  forkMessages(source: PersistenceHandle): Promise<AgentForkMessage[]> {
    const messages: AgentForkMessage[] = [];
    this.transcriptOf(source)?.history.forEach(({ event }, index) => {
      if (event.kind === "user_message") {
        messages.push({ entryId: entryIdAt(index), text: event.text ?? "" });
      }
    });
    return Promise.resolve(messages);
  }

  /**
   * A new transcript holding the source's history before the user message `entryId`, under a new
   * session id; the source is not changed. No handle when no user or assistant message comes
   * first (forking the first message), like Pi's branch without a conversation.
   */
  forkSession(source: PersistenceHandle, entryId: string): Promise<ForkSessionResult> {
    const transcript = this.transcriptOf(source);
    const index = transcript?.history.findIndex((_, i) => entryIdAt(i) === entryId) ?? -1;
    const selected = transcript?.history[index]?.event;
    if (!transcript || selected?.kind !== "user_message") {
      return Promise.reject(invalidForkEntry(entryId));
    }
    const text = selected.text ?? "";
    const images = (selected.images ?? []).filter(
      (image): image is { mimeType: string; data: string } =>
        typeof image.mimeType === "string" && typeof image.data === "string",
    );
    const before = transcript.history.slice(0, index);
    const hasConversation = before.some(
      ({ event }) => event.kind === "user_message" || event.kind === "assistant_message",
    );
    if (!hasConversation) return Promise.resolve({ handle: null, text, images });
    const id = randomUUID();
    const nativeHandle = nativeHandleOf(id);
    this.state.transcripts.set(nativeHandle, { id, history: before });
    return Promise.resolve({
      handle: { provider: this.provider, sessionId: id, nativeHandle },
      text,
      images,
    });
  }

  /**
   * A scripted shake: a transcript with tool calls (`#stream long`) reports them as shaken regions
   * once, with plausible token counts; anything else (a fresh agent, an already shaken one) has
   * nothing to shake. The history, and so the resumed timeline, is not changed.
   */
  shakeSession(source: PersistenceHandle, _opts: ShakeSessionOptions): Promise<ShakeSessionResult> {
    const transcript = this.transcriptOf(source);
    if (!transcript) {
      return Promise.reject(new ShakeError("not_shakeable", "not_shakeable: no session to shake"));
    }
    const toolCalls = transcript.history.filter(({ event }) => event.kind === "tool_call").length;
    const messages = transcript.history.length - toolCalls;
    const tokensBefore = toolCalls * MOCK_TOKENS_PER_TOOL_CALL + messages * MOCK_TOKENS_PER_MESSAGE;
    if (transcript.shaken || toolCalls === 0) {
      return Promise.resolve({ outcome: "nothing_to_shake", tokensBefore });
    }
    transcript.shaken = true;
    return Promise.resolve({
      outcome: "shaken",
      shakeId: randomUUID(),
      tokensBefore,
      tokensAfter: toolCalls * MOCK_TOKENS_PER_STUB + messages * MOCK_TOKENS_PER_MESSAGE,
      regions: toolCalls,
    });
  }

  listModels(): Promise<AgentModelDefinition[]> {
    return Promise.resolve([
      {
        id: "mock-model",
        label: "Mock Model",
        reasoning: true,
        thinkingLevels: [...MOCK_THINKING_LEVELS],
      },
    ]);
  }

  resolveDefaultModel(): Promise<{
    provider?: string;
    model?: string;
    thinkingLevel?: string;
  } | null> {
    return Promise.resolve({ provider: "mock", model: "mock-model", thinkingLevel: "off" });
  }

  isAvailable(): boolean {
    return true;
  }

  /** Process-less counterpart of `MockAgentSession.readTodos` (features/agent-todos.md § Provider
   *  contract): the last list `emitTodos` published for this handle's session, from the
   *  module-level `mockTodosByHandle` map (keyed by `sessionId`) — no session is spawned. An
   *  unknown handle (never emitted, or no `sessionId`) answers an empty list, matching the
   *  "missing file is an empty list" convention the real adapter uses. */
  readTodos(handle: PersistenceHandle): Promise<AgentTodoList> {
    const key = handle.sessionId;
    return Promise.resolve(
      (key !== undefined ? mockTodosByHandle.get(key) : undefined) ?? {
        tasks: [],
        truncated: false,
      },
    );
  }

  async importSession(args: { providerHandleId: string; cwd: string }): Promise<{
    session: import("../../provider-contract.js").AgentSession;
    persistence: import("../../provider-contract.js").PersistenceHandle;
  }> {
    const session = new MockAgentSession(
      { provider: "mock", cwd: args.cwd },
      this.options,
      this.state,
    );
    return {
      session,
      persistence: {
        provider: "mock",
        sessionId: session.id,
        nativeHandle: nativeHandleOf(session.id),
      },
    };
  }
}

/** Factory matching the provider-registry signature `(logger, runtimeSettings, options)`. */
export function createMockClient(options?: MockSessionOptions): MockAgentClient {
  return new MockAgentClient(options);
}

/** Renders a scripted dialog's answer as short, human-readable assistant text (task-001: "the mock
 *  echoes what it received"). Dev/test-only tooling — unlike the workbench's presentation rules
 *  (sprint-068/task-004), this deliberately may name a typed value, since it exists to prove the
 *  round trip during manual verification. */
function describeUiResponse(response: ProviderUiResponse): string {
  if (response.cancelled) return "cancelled: true";
  if (response.confirmed !== undefined) return `confirmed: ${response.confirmed}`;
  if (response.value !== undefined) return `value: ${JSON.stringify(response.value)}`;
  return "no answer";
}
