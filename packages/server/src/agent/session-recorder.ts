import { randomUUID } from "node:crypto";

import type { AgentStreamEvent } from "@av-pi-studio/protocol";

import type { Logger } from "../logging/logger.js";
import type { AgentManager } from "./agent-manager.js";
import type { AgentSession, Unsubscribe } from "./provider-contract.js";
import type { SteeringQueue } from "./steering-queue.js";
import { createStreamDeltaBatcher, type StreamDeltaBatcher } from "./stream-delta-batcher.js";
import type { AgentTimelineStore } from "./timeline-store.js";

/**
 * One recorder per attached session (features/extension-activity-timeline.md § One recorder per
 * attached session). It subscribes once for the session's life, and that subscription is the only
 * path from a session's events to the agent's timeline and its subscribers: a client's turn, a
 * compaction, a custom message an extension sends while idle and a whole run Pi starts on its own
 * all arrive the same way.
 *
 * What it adds to plain recording:
 *
 * - **Order.** `timelineFor` is async (it seeds from history after a restart), so events go through
 *   one queue per agent and are recorded in the order the session emitted them.
 * - **Echo matching.** Pi echoes every user message it adds, including the client's own prompt,
 *   steers and follow-ups, which the daemon already recorded when it accepted them. An echo is
 *   dropped; any other user message was injected by an extension and becomes a row of its own.
 * - **Queue copy.** Each session has its own `SteeringQueue` (`manager.queues`): a provider
 *   `queue_update` passes through it and goes out with the ids of the messages Pi Studio queued, and a
 *   message still in it keeps its echo expectation past a turn end (Pi delivers it in a later run).
 * - **Turns Pi starts on its own.** A `turn_started` with no client turn in `run()` opens a
 *   provider turn: it takes the agent's claim, so the agent is `running` and a client's send is
 *   refused `busy`, and its terminal event settles the status, with one `agent_update` each way.
 * - **Compactions Pi starts on its own.** A threshold or overflow compaction, or one an extension asks for
 *   with `ctx.compact()` once the run settled, can outlive the turn that was running when it began (Pi
 *   reports `agent_settled` while the summary runs, and refuses a prompt until it ends). The agent stays
 *   claimed as `compacting` from its `started` row to its terminal row: the claim is taken at once when
 *   no turn holds it, or in the turn's place when the turn's claim is released (`holdOpenCompaction`).
 * - **Shake dividers.** The completed row of an automatic shake arrives as one `compaction` event carrying
 *   the shake's id; a store that already holds a row with that id (seeded from a file that had the marker)
 *   does not get a second one.
 */

/** The deliveries the recorder makes; `AgentService` supplies them. */
export interface SessionRecorderDeps {
  manager: AgentManager;
  /** The agent's timeline to append to (`timelineFor`); rejects for an agent that is gone or archived. */
  timelineFor: (agentId: string) => Promise<AgentTimelineStore>;
  /** Record `event` on `timeline` and send it to the agent's subscribers (`appendStreamEvent`). */
  append: (agentId: string, timeline: AgentTimelineStore, event: AgentStreamEvent) => void;
  /** Send `message` to every connected client. */
  announce: (message: Record<string, unknown>) => void;
  logger?: Logger;
}

/** A run Pi started on its own: its claim on the agent, taken now or once the holder releases it. */
interface ProviderTurn {
  /** Settles (never rejects) once the claim is held and `running` is announced. */
  opened: Promise<void>;
  release?: () => void;
}

interface Recorder {
  session: AgentSession;
  unsubscribe: Unsubscribe;
  batcher: StreamDeltaBatcher;
  /** The store last recorded into; the batcher's timer delivers to it. */
  timeline?: AgentTimelineStore;
  /** Tail of the ordered chain every event and every operation on the recorder runs through. */
  queue: Promise<void>;
  /** The daemon's copy of the session's steering / follow-up queue; created at attach, dropped at detach. */
  steering: SteeringQueue;
  /** Texts of user messages the daemon recorded itself and Pi will echo (`consumeEcho`). */
  expectedEchoes: string[];
  /** Ids of those messages: a provider that echoes one back with its id adds no second row. */
  recordedMessageIds: Set<string>;
  /** Client turns inside `session.run()`: a `turn_started` that arrives meanwhile is theirs. */
  clientRuns: number;
  /** Terminal turn events recorded so far. */
  turnEnds: number;
  providerTurn?: ProviderTurn;
  /** The compaction between its `started` and terminal rows, if any. */
  openCompactionId?: string;
  /** Releases the `compaction` claim this recorder holds for that compaction, if it took one (`holdCompaction`). */
  releaseCompactionClaim?: () => void;
}

/** A provider event that ends a turn. */
export function isTurnEnd(event: AgentStreamEvent): boolean {
  return (
    event.kind === "turn_completed" ||
    event.kind === "turn_failed" ||
    event.kind === "turn_canceled"
  );
}

/**
 * Whether `text` is the echo of a message the daemon already recorded: the first pending entry equal
 * to it, else the first entry that starts with `/` (Pi expands a prompt template or skill command
 * before echoing it, so the echo is not the text the client sent). Removes the entry it matched.
 */
function consumeEcho(expected: string[], text: string): boolean {
  let index = expected.indexOf(text);
  if (index < 0) index = expected.findIndex((entry) => entry.startsWith("/"));
  if (index < 0) return false;
  expected.splice(index, 1);
  return true;
}

export class SessionRecorder {
  private readonly recorders = new Map<string, Recorder>();

  constructor(private readonly deps: SessionRecorderDeps) {}

  /**
   * Record everything `session` emits from now on, starting with the events it held for its first
   * subscriber. A session the recorder already follows is left alone; one that replaces another
   * agent's session is the manager's `detach` of the old one, which comes first.
   */
  attach(agentId: string, session: AgentSession): void {
    const existing = this.recorders.get(agentId);
    if (existing?.session === session) return;
    if (existing) this.detach(agentId, existing.session);
    const recorder: Recorder = {
      session,
      unsubscribe: () => {},
      batcher: createStreamDeltaBatcher({
        deliver: (event) => {
          if (recorder.timeline) this.deps.append(agentId, recorder.timeline, event);
        },
      }),
      queue: Promise.resolve(),
      steering: this.deps.manager.queues.begin(agentId),
      expectedEchoes: [],
      recordedMessageIds: new Set(),
      clientRuns: 0,
      turnEnds: 0,
    };
    this.recorders.set(agentId, recorder);
    // The session's held events arrive during this call, through the same path.
    recorder.unsubscribe = session.subscribe((event) => this.enqueue(agentId, recorder, event));
  }

  /**
   * `session` is gone (replaced, closed, archived, deleted): stop listening, deliver what the batcher
   * holds once the events already queued are recorded, and settle a provider turn still open as for
   * an exit. A turn of a closed agent only releases its claim.
   */
  detach(agentId: string, session: AgentSession): void {
    const recorder = this.recorders.get(agentId);
    if (!recorder || recorder.session !== session) return;
    this.recorders.delete(agentId);
    this.deps.manager.queues.release(agentId, recorder.steering);
    recorder.unsubscribe();
    this.chain(agentId, recorder, () => {
      recorder.batcher.flush();
      // A compaction the session was running ends with it.
      this.releaseCompaction(recorder);
      // Clients were shown a queue this session held: it is gone with the session.
      const cleared = recorder.steering.end();
      if (cleared && recorder.timeline) this.deps.append(agentId, recorder.timeline, cleared);
      const turn = recorder.providerTurn;
      if (!turn) return;
      recorder.providerTurn = undefined;
      if (this.isClosed(agentId)) {
        this.finishProviderTurn(agentId, turn, undefined);
        return;
      }
      const error = "agent session ended during a run";
      if (recorder.timeline) {
        this.deps.append(agentId, recorder.timeline, { kind: "turn_failed", error });
      }
      this.finishProviderTurn(agentId, turn, "error");
    });
  }

  /** Whether a run Pi started on its own is open for `agentId` (its claim is held, or about to be). */
  hasProviderTurn(agentId: string): boolean {
    return this.recorders.get(agentId)?.providerTurn !== undefined;
  }

  /**
   * A turn's claim on `agentId` was just released: when the session is still compacting on its own
   * account (a `started` row with no terminal row), claim the agent as `compacting` in the same step, so
   * it is never free while Pi would refuse a prompt. Nothing when no compaction is open, or another claim
   * (a compaction the daemon runs, a session operation) holds the agent.
   */
  holdOpenCompaction(agentId: string): void {
    const recorder = this.recorders.get(agentId);
    if (recorder) this.holdCompaction(agentId, recorder);
  }

  /**
   * A client turn's `session.run()` starts: a `turn_started` that arrives until it ends is the turn's
   * own, and Pi will echo `prompt` (recorded by the daemon as `messageId`, on `timeline`, the store the
   * turn holds: it stays valid if an archive or delete evicts it mid-turn). Returns the function that
   * ends it once `run()` has settled: it waits until every event the session emitted is recorded and
   * says whether one of them ended the turn. A session the recorder does not follow yet is attached first.
   */
  beginClientRun(
    agentId: string,
    session: AgentSession,
    turn: { prompt: string; messageId: string; timeline: AgentTimelineStore },
  ): () => Promise<boolean> {
    this.attach(agentId, session);
    const recorder = this.recorders.get(agentId) as Recorder;
    recorder.clientRuns++;
    recorder.timeline ??= turn.timeline;
    this.expectEcho(agentId, turn.prompt, turn.messageId);
    const endsBefore = recorder.turnEnds;
    return async () => {
      recorder.clientRuns--;
      await this.drain(recorder);
      // A prompt Pi handled inline (an extension command) is never echoed.
      this.rearmEchoes(recorder);
      return recorder.turnEnds > endsBefore;
    };
  }

  /** The daemon recorded a user message itself (a prompt, a steer or a follow-up): Pi will echo it. */
  expectEcho(agentId: string, text: string, messageId?: string): void {
    const recorder = this.recorders.get(agentId);
    if (!recorder) return;
    recorder.expectedEchoes.push(text);
    if (messageId !== undefined) recorder.recordedMessageIds.add(messageId);
  }

  /** Undo one `expectEcho`: the message left Pi's queue without being delivered. */
  forgetEcho(agentId: string, text: string, messageId?: string): void {
    const recorder = this.recorders.get(agentId);
    if (!recorder) return;
    const index = recorder.expectedEchoes.indexOf(text);
    if (index >= 0) recorder.expectedEchoes.splice(index, 1);
    if (messageId !== undefined) recorder.recordedMessageIds.delete(messageId);
  }

  /** Resolves once every event the session emitted so far is recorded and the batcher is flushed. */
  async drained(agentId: string): Promise<void> {
    const recorder = this.recorders.get(agentId);
    if (recorder) await this.drain(recorder);
  }

  /**
   * A compaction call failed: a `started` row must never be left without its terminal row (process
   * crash, transport failure). Pi's own failures emit `failed` before throwing, so then nothing is open.
   */
  async failOpenCompaction(agentId: string, error: unknown): Promise<void> {
    const recorder = this.recorders.get(agentId);
    if (!recorder) return;
    await this.chain(agentId, recorder, () => {
      const compactionId = recorder.openCompactionId;
      recorder.openCompactionId = undefined;
      this.releaseCompaction(recorder);
      if (compactionId === undefined || !recorder.timeline) return;
      this.deps.append(agentId, recorder.timeline, {
        kind: "compaction",
        compactionId,
        phase: "failed",
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  /**
   * A turn ended (or a run settled without a terminal event): forget the expectations Pi will not meet.
   * What is still in the queue copy keeps its expectation, text and id: Pi holds it past the end (after
   * a Stop the queue survives) and echoes it when it delivers it in a later run.
   */
  private rearmEchoes(recorder: Recorder): void {
    const queued = recorder.steering.messages();
    recorder.expectedEchoes = queued.map((message) => message.text);
    recorder.recordedMessageIds = new Set(queued.map((message) => message.messageId));
  }

  private async drain(recorder: Recorder): Promise<void> {
    await recorder.queue;
    recorder.batcher.flush();
  }

  /** Claim `agentId` as compacting while the compaction Pi runs on its own is open and nothing else holds it. */
  private holdCompaction(agentId: string, recorder: Recorder): void {
    if (
      recorder.openCompactionId === undefined ||
      recorder.releaseCompactionClaim ||
      this.deps.manager.isClaimed(agentId) ||
      this.isClosed(agentId)
    ) {
      return;
    }
    recorder.releaseCompactionClaim = this.deps.manager.claim(agentId, "compaction");
  }

  private releaseCompaction(recorder: Recorder): void {
    const release = recorder.releaseCompactionClaim;
    recorder.releaseCompactionClaim = undefined;
    release?.();
  }

  private isClosed(agentId: string): boolean {
    const record = this.deps.manager.get(agentId)?.record;
    return !record || record.lastStatus === "closed" || record.archivedAt !== undefined;
  }

  /** Runs `work` after everything queued so far; a failure is logged, never breaks the chain. */
  private chain(
    agentId: string,
    recorder: Recorder,
    work: () => void | Promise<void>,
  ): Promise<void> {
    const next = recorder.queue.then(work).catch((err: unknown) => {
      this.deps.logger?.warn(
        { agentId, err: err instanceof Error ? err.message : String(err) },
        "session recorder: recording an event failed",
      );
    });
    recorder.queue = next;
    return next;
  }

  private enqueue(agentId: string, recorder: Recorder, event: AgentStreamEvent): void {
    // Whether a client turn owns this event is decided when it arrives: its run may settle before the
    // queue reaches it.
    const clientOwned = recorder.clientRuns > 0;
    void this.chain(agentId, recorder, () => this.record(agentId, recorder, event, clientOwned));
  }

  private async record(
    agentId: string,
    recorder: Recorder,
    event: AgentStreamEvent,
    clientOwned: boolean,
  ): Promise<void> {
    let timeline: AgentTimelineStore | undefined;
    try {
      timeline = await this.deps.timelineFor(agentId);
      recorder.timeline = timeline;
    } catch (err) {
      // Gone or archived: the registry refuses it a store. What the recorder already holds takes the
      // event (a turn still ending keeps writing to its own store, as it always did); with none the
      // event is dropped, and the claim of a provider turn is released when the recorder detaches.
      // Anything else (the seed failed) is logged, and the turn still settles.
      if (this.isClosed(agentId)) {
        if (!recorder.timeline) return;
        timeline = recorder.timeline;
      } else {
        this.deps.logger?.warn(
          { agentId, err: err instanceof Error ? err.message : String(err) },
          "session recorder: no timeline to record into",
        );
      }
    }

    let recorded = event;
    if (event.kind === "user_message") {
      if (event.messageId === undefined) {
        if (consumeEcho(recorder.expectedEchoes, event.text ?? "")) return;
        // An extension injected it: a row of its own.
        recorded = { ...event, messageId: randomUUID() };
      } else if (recorder.recordedMessageIds.delete(event.messageId)) {
        return; // the provider's own copy of a message the daemon recorded
      }
    }
    if (event.kind === "queue_update") {
      // Out with the ids of the messages Pi Studio queued; held back while a change to the queue runs.
      const update = recorder.steering.observe(event);
      if (!update) return;
      recorded = update;
    }
    if (event.kind === "compaction" && event.method === "shake") {
      // A shake is one completed row inside a turn, never an open compaction. Hydration of the marker
      // carries the same id: a store seeded from a file that already had it keeps that row.
      const id = event.compactionId;
      const known = timeline
        ?.allRows()
        .some((row) => row.event.kind === "compaction" && row.event.compactionId === id);
      if (known) return;
    } else if (event.kind === "compaction") {
      recorder.openCompactionId = event.phase === "started" ? event.compactionId : undefined;
      if (event.phase === "started") this.holdCompaction(agentId, recorder);
      else this.releaseCompaction(recorder);
    }
    if (event.kind === "turn_started" && !clientOwned && !this.isClosed(agentId)) {
      await this.openProviderTurn(agentId, recorder, timeline);
    }

    if (timeline) recorder.batcher.accept(recorded);
    if (!isTurnEnd(event)) return;
    recorder.batcher.flush();
    recorder.turnEnds++;
    this.rearmEchoes(recorder);
    const turn = recorder.providerTurn;
    if (!turn) return; // a client turn settles itself
    recorder.providerTurn = undefined;
    const last = timeline?.allRows().at(-1)?.event;
    const failed =
      event.kind === "turn_failed" || last?.kind === "turn_failed" || last?.kind === "error";
    this.finishProviderTurn(agentId, turn, failed ? "error" : "idle");
  }

  /**
   * Pi started a run no client prompt asked for: record it from its first row (a new epoch) and
   * make the agent `running` under a claim, like a client's turn. With the claim free it is taken
   * now and `running` is announced before the run's rows; with it held (a client turn still settling,
   * a compaction or a session operation: Pi answers a command `handled`, then starts the run) the
   * rows are recorded at once and the claim follows its release.
   */
  private async openProviderTurn(
    agentId: string,
    recorder: Recorder,
    timeline: AgentTimelineStore | undefined,
  ): Promise<void> {
    if (recorder.providerTurn) return; // Pi started another run inside the open turn
    timeline?.startEpoch();
    const turn: ProviderTurn = { opened: Promise.resolve() };
    recorder.providerTurn = turn;
    if (!this.deps.manager.isClaimed(agentId)) {
      turn.opened = this.claimProviderTurn(agentId, turn);
      await turn.opened;
      return;
    }
    turn.opened = this.claimWhenFree(agentId, turn);
  }

  private async claimWhenFree(agentId: string, turn: ProviderTurn): Promise<void> {
    while (this.deps.manager.isClaimed(agentId)) await this.deps.manager.whenUnclaimed(agentId);
    await this.claimProviderTurn(agentId, turn);
  }

  private async claimProviderTurn(agentId: string, turn: ProviderTurn): Promise<void> {
    turn.release = this.deps.manager.claim(agentId, "turn");
    if (this.isClosed(agentId)) return; // archived or deleted meanwhile: only the claim is held
    try {
      await this.deps.manager.setStatus(agentId, "running");
      this.deps.announce({ type: "agent_update", agentId, status: "running" });
    } catch (err) {
      this.deps.logger?.warn(
        { agentId, err: err instanceof Error ? err.message : String(err) },
        "session recorder: marking the agent running for a run Pi started failed",
      );
    }
  }

  /**
   * End a provider turn: once its claim is held, the status settles to `idle` or `error` with one
   * `agent_update`, and the claim is released. An agent archived or deleted meanwhile only releases
   * (`status` undefined, or a closed agent). Runs beside the queue: a claim that is still pending
   * must not hold up the events behind it.
   */
  private finishProviderTurn(
    agentId: string,
    turn: ProviderTurn,
    status: "idle" | "error" | undefined,
  ): void {
    void (async () => {
      await turn.opened;
      try {
        if (status && !this.isClosed(agentId)) {
          await this.deps.manager.setStatus(agentId, status);
          this.deps.announce({ type: "agent_update", agentId, status });
        }
      } catch (err) {
        this.deps.logger?.warn(
          { agentId, err: err instanceof Error ? err.message : String(err) },
          "session recorder: settling the agent after a run Pi started failed",
        );
      } finally {
        turn.release?.();
        this.holdOpenCompaction(agentId);
      }
    })();
  }
}
