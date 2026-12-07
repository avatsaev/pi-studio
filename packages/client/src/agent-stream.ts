import type { AgentStreamEvent, AgentStreamSubscribeResponse } from "@av-pi-studio/protocol";

import { randomId, type DaemonClient } from "./daemon-client.js";
import type { AgentStreamEventMeta, PiStudioAgentStreamHandler } from "./pistudio-client.js";

/**
 * One daemon subscription per agent for `timeline.subscribe` (`swe/features/daemon-performance.md`
 * § B3, B7). The daemon sends an agent's `agent_stream` frames only to the sessions that asked for
 * them, so this module asks, shares the answer between local subscribers, asks again after a
 * reconnect (a new daemon session) and after an `agent_timeline_reset`, and drops a frame the
 * caller already holds.
 */

/** What the daemon refuses a subscription for (`agent_stream_subscribe_response`'s `error`). */
export type AgentStreamRefusal = "not_found" | "too_many_subscriptions";

/**
 * A subscription the daemon refused (`{ok:false, error}` in `agent_stream_subscribe_response`),
 * not an `rpc_error` — same hazard `AgentTodosError` guards against. `code` is the daemon's reason.
 */
export class AgentStreamError extends Error {
  constructor(readonly code: AgentStreamRefusal) {
    super(`agent stream subscription refused: ${code}`);
    this.name = "AgentStreamError";
  }
}

/** Where a timeline stands: its id and the last sequence number held (`null`: no row). */
export interface AgentStreamPosition {
  timelineId: string;
  seqEnd: number | null;
}

/** The newest rows of an agent's timeline, answered with a subscription. */
export interface AgentStreamSnapshot {
  timelineId: string;
  /** Projected items, oldest first. */
  items: unknown[];
  seqStart: number;
  seqEnd: number | null;
  /** Whether the timeline holds a row before `items[0]`. */
  hasOlder: boolean;
}

export interface AgentStreamSubscribeOptions {
  /** Rows wanted in snapshots. Default 0 (live frames only). Up to 500. */
  limit?: number;
  /** What the caller already holds; a matching timeline answers `unchanged`: no snapshot. */
  known?: AgentStreamPosition;
  /**
   * Called with each page the daemon answers for this subscriber: its own request, and a
   * request made again after a reconnect or a reset. When another local subscriber asked for
   * more rows, the snapshot holds that many. Never called for an `unchanged` answer.
   */
  onSnapshot?: (snapshot: AgentStreamSnapshot) => void;
}

export interface AgentStreamSubscription {
  /**
   * Settles when the daemon answered this subscriber's first request. Rejects with
   * `AgentStreamError` for a refusal (the handler never fires; the subscription is gone) or with
   * the `RpcError`/`RpcTimeoutError` of a failed request.
   */
  ready: Promise<void>;
  /** The agent's daemon subscription ends with its last local subscriber. */
  unsubscribe(): void;
}

interface Subscriber {
  readonly handler: PiStudioAgentStreamHandler;
  readonly onSnapshot: ((snapshot: AgentStreamSnapshot) => void) | undefined;
  readonly limit: number;
  readonly known: AgentStreamPosition | undefined;
  active: boolean;
  /** `own`: waits for its own request's answer; `entry`: for the agent's first answer; `null`: ready. */
  awaiting: "own" | "entry" | null;
  settle(error?: Error): void;
}

interface Entry {
  readonly subscribers: Set<Subscriber>;
  /** The id and last sequence number seen (answers and frames); `null` until the first answer. */
  position: AgentStreamPosition | null;
  /** True from a reset to its answer: frames in between are covered by the answer's page. */
  dropFrames: boolean;
  /** Subscribers whose request waits for the connection to open. */
  unsent: Subscriber[];
}

interface InFlight {
  readonly agentId: string;
  readonly entry: Entry;
  readonly targets: Subscriber[];
}

const hubs = new WeakMap<DaemonClient, AgentStreamHub>();

export class AgentStreamHub {
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Map<string, InFlight>();

  /** The one hub of a connection: every `PiStudioClient` over it shares the subscriptions. */
  static of(daemon: DaemonClient): AgentStreamHub {
    let hub = hubs.get(daemon);
    if (!hub) {
      hub = new AgentStreamHub(daemon);
      hubs.set(daemon, hub);
    }
    return hub;
  }

  private constructor(private readonly daemon: DaemonClient) {
    daemon.onSessionMessage((message) => this.onMessage(message));
    daemon.onStateChange((state) => {
      if (state === "open") this.onOpen();
    });
  }

  subscribe(
    agentId: string,
    handler: PiStudioAgentStreamHandler,
    opts: AgentStreamSubscribeOptions = {},
  ): AgentStreamSubscription {
    // The target library predates `Promise.withResolvers`.
    let settle!: (error?: Error) => void;
    const ready = new Promise<void>((resolve, reject) => {
      settle = (error) => (error ? reject(error) : resolve());
    });
    // A caller that never reads `ready` must not turn a refusal into an unhandled rejection.
    ready.catch(() => {});

    const subscriber: Subscriber = {
      handler,
      onSnapshot: opts.onSnapshot,
      limit: opts.limit ?? 0,
      known: opts.known,
      active: true,
      awaiting: "entry",
      settle,
    };

    let entry = this.entries.get(agentId);
    const fresh = entry === undefined;
    if (!entry) {
      entry = { subscribers: new Set(), position: null, dropFrames: false, unsent: [] };
      this.entries.set(agentId, entry);
    }
    entry.subscribers.add(subscriber);

    if (fresh || subscriber.onSnapshot) {
      subscriber.awaiting = "own";
      this.request(agentId, entry, [subscriber], subscriber.known);
    } else if (entry.position) {
      subscriber.awaiting = null;
      settle();
    }

    return { ready, unsubscribe: () => this.unsubscribe(agentId, entry, subscriber) };
  }

  private unsubscribe(agentId: string, entry: Entry, subscriber: Subscriber): void {
    if (!subscriber.active) return;
    subscriber.active = false;
    entry.subscribers.delete(subscriber);
    entry.unsent = entry.unsent.filter((s) => s !== subscriber);
    if (subscriber.awaiting) {
      subscriber.awaiting = null;
      subscriber.settle();
    }
    if (entry.subscribers.size > 0) return;
    this.entries.delete(agentId);
    // A request that never left needs no undoing; a best-effort one cannot fail the caller.
    if (this.daemon.state === "open") {
      this.daemon.request("agent_stream_unsubscribe_request", { agentId }).catch(() => {});
    }
  }

  /** Sends one subscribe request for `targets` (or queues it until the connection is open). */
  private request(
    agentId: string,
    entry: Entry,
    targets: Subscriber[],
    known: AgentStreamPosition | undefined,
  ): void {
    if (this.daemon.state !== "open") {
      for (const target of targets) {
        if (target.awaiting && !entry.unsent.includes(target)) entry.unsent.push(target);
      }
      return;
    }
    let limit = 0;
    for (const subscriber of entry.subscribers) limit = Math.max(limit, subscriber.limit);
    const requestId = randomId();
    this.inFlight.set(requestId, { agentId, entry, targets });
    this.daemon
      .request("agent_stream_subscribe_request", { agentId, limit, known, requestId })
      .catch((error: unknown) => this.onFailure(requestId, error));
  }

  private onOpen(): void {
    for (const [agentId, entry] of this.entries) {
      if (entry.position)
        this.request(agentId, entry, settledSnapshotTargets(entry), entry.position);
      const unsent = entry.unsent;
      entry.unsent = [];
      for (const subscriber of unsent) {
        if (subscriber.active) this.request(agentId, entry, [subscriber], subscriber.known);
      }
    }
  }

  private onMessage(message: { type: string }): void {
    const m = message as Record<string, unknown>;
    switch (m.type) {
      case "agent_stream_subscribe_response":
        this.onAnswer(message as unknown as AgentStreamSubscribeResponse);
        return;
      case "agent_stream":
        this.onFrame(m);
        return;
      case "agent_timeline_reset":
        this.onReset(m.agentId);
        return;
      default:
        return;
    }
  }

  private onFrame(m: Record<string, unknown>): void {
    const entry = typeof m.agentId === "string" ? this.entries.get(m.agentId) : undefined;
    const event = m.event as AgentStreamEvent | undefined;
    if (!entry || entry.dropFrames || !event) return;
    const seq = typeof m.seq === "number" ? m.seq : undefined;
    // Frames are in order per connection, so one at or below what is held is one that is held.
    if (seq !== undefined && entry.position) {
      if (entry.position.seqEnd !== null && seq <= entry.position.seqEnd) return;
      entry.position.seqEnd = seq;
    }
    const meta: AgentStreamEventMeta = {
      timestamp: m.timestamp as string | number | undefined,
      seq,
    };
    for (const subscriber of Array.from(entry.subscribers)) {
      if (subscriber.active) subscriber.handler(event, meta);
    }
  }

  private onReset(agentId: unknown): void {
    const entry = typeof agentId === "string" ? this.entries.get(agentId) : undefined;
    if (!entry || this.daemon.state !== "open") return;
    entry.position = null;
    entry.dropFrames = true;
    this.request(agentId as string, entry, settledSnapshotTargets(entry), undefined);
  }

  private onAnswer(response: AgentStreamSubscribeResponse): void {
    const requestId = response.requestId;
    const flight = requestId === undefined ? undefined : this.inFlight.get(requestId);
    if (!flight || requestId === undefined) return;
    this.inFlight.delete(requestId);
    const { agentId, entry, targets } = flight;
    if (this.entries.get(agentId) !== entry) return; // every subscriber left meanwhile
    entry.dropFrames = false;

    if (!response.ok) {
      this.fail(flight, new AgentStreamError(response.error));
      return;
    }
    entry.position = { timelineId: response.timelineId, seqEnd: response.seqEnd };
    const snapshot: AgentStreamSnapshot | null =
      "unchanged" in response
        ? null
        : {
            timelineId: response.timelineId,
            items: response.items,
            seqStart: response.seqStart,
            seqEnd: response.seqEnd,
            hasOlder: response.hasOlder,
          };
    // The snapshot goes out before this call returns: the frames after the answer follow it.
    for (const target of targets) {
      if (snapshot && target.active) target.onSnapshot?.(snapshot);
    }
    for (const subscriber of Array.from(entry.subscribers)) {
      if (subscriber.awaiting === "entry" || targets.includes(subscriber)) {
        subscriber.awaiting = null;
        subscriber.settle();
      }
    }
  }

  private onFailure(requestId: string, error: unknown): void {
    const flight = this.inFlight.get(requestId);
    if (!flight) return;
    this.inFlight.delete(requestId);
    const { agentId, entry, targets } = flight;
    if (this.entries.get(agentId) !== entry) return;
    entry.dropFrames = false;
    if (this.daemon.state !== "open") {
      // The socket died with the request in flight: ask again when it opens.
      for (const target of targets) {
        if (target.active && target.awaiting && !entry.unsent.includes(target)) {
          entry.unsent.push(target);
        }
      }
      return;
    }
    this.fail(flight, error instanceof Error ? error : new Error(String(error)));
  }

  /** The request failed: the subscribers waiting on it are rejected and gone. */
  private fail({ agentId, entry, targets }: InFlight, error: Error): void {
    for (const subscriber of Array.from(entry.subscribers)) {
      if (
        subscriber.awaiting === "entry" ||
        (subscriber.awaiting && targets.includes(subscriber))
      ) {
        subscriber.active = false;
        subscriber.awaiting = null;
        entry.subscribers.delete(subscriber);
        subscriber.settle(error);
      }
    }
    if (entry.subscribers.size === 0) this.entries.delete(agentId);
  }
}

/** The subscribers that asked for snapshots and hold a settled subscription. */
function settledSnapshotTargets(entry: Entry): Subscriber[] {
  return Array.from(entry.subscribers).filter((s) => s.onSnapshot && s.awaiting === null);
}
