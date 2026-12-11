import type { AgentStreamEvent, ImageAttachment } from "@av-pi-studio/protocol";

/**
 * The daemon's copy of each agent's steering / follow-up queue (features/steering-queue-controls.md
 * § The daemon's queue copy). Pi's queue holds plain strings; the copy knows which of them are
 * messages Pi Studio queued and under which `messageId`, so every window can tell by id which timeline
 * rows are still queued, and a later request can take one back.
 *
 * One {@link SteeringQueue} lives as long as one attached session: it is created when the session is
 * attached and dropped when it is gone (`SessionRecorder`). Pure state plus one serial runner; the
 * callers (`SessionRecorder`, `SessionOperationsService`, the subscribe handler) do the sending.
 */

/** Which of Pi's two queues a message went into. */
export type QueueKind = "steer" | "followUp";

/** The `queue_update` stream event: Pi's two lists, and for the daemon's own entries their ids. */
export type QueueUpdate = Extract<AgentStreamEvent, { kind: "queue_update" }>;

/** A message Pi Studio queued and Pi still holds. */
export interface QueuedMessage {
  messageId: string;
  kind: QueueKind;
  /** The text as the user typed it. */
  text: string;
  images?: ImageAttachment[];
  /** The text as Pi holds it in its queue (Pi expands `/skill:` commands and prompt templates). */
  piText: string;
}

/** The id of each entry of Pi's lists that Pi Studio queued, `null` for any other string. */
export interface QueueIds {
  steeringIds: (string | null)[];
  followUpIds: (string | null)[];
}

const NO_UPDATE: QueueUpdate = {
  kind: "queue_update",
  steering: [],
  followUp: [],
  steeringIds: [],
  followUpIds: [],
};

function isShown(update: QueueUpdate | undefined): update is QueueUpdate {
  return (update?.steering?.length ?? 0) + (update?.followUp?.length ?? 0) > 0;
}

/**
 * Place `entries` (one kind, oldest first) in Pi's `list`: the entries that are still queued, in
 * order, each at the latest position of its `piText` that leaves room for the entries after it.
 * Pi delivers from the front, so when two entries read alike it is the earlier one that has gone.
 * An entry Pi no longer holds was delivered and is not kept.
 */
function align(
  entries: readonly QueuedMessage[],
  list: readonly string[],
): { ids: (string | null)[]; kept: Set<QueuedMessage> } {
  const ids: (string | null)[] = list.map(() => null);
  const kept = new Set<QueuedMessage>();
  let end = list.length;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i] as QueuedMessage;
    let at = end - 1;
    while (at >= 0 && list[at] !== entry.piText) at--;
    if (at < 0) continue;
    ids[at] = entry.messageId;
    kept.add(entry);
    end = at;
  }
  return { ids, kept };
}

/** Pi's two lists, as `clear_queue` returns them. */
export interface QueueLists {
  steering: readonly string[];
  followUp: readonly string[];
}

/** Per string of each list of `lists`: the copy's entry it is, `null` for a string Pi Studio did not queue. */
export interface QueueOwners {
  steering: (QueuedMessage | null)[];
  followUp: (QueuedMessage | null)[];
}

/** Which entry of `entries` each string of `lists` is (matched like {@link SteeringQueue.reconcile}). */
export function placeEntries(entries: readonly QueuedMessage[], lists: QueueLists): QueueOwners {
  const owners = (kind: QueueKind, list: readonly string[]): (QueuedMessage | null)[] => {
    const own = entries.filter((e) => e.kind === kind);
    const { ids } = align(own, list);
    return ids.map((id) => (id === null ? null : (own.find((e) => e.messageId === id) ?? null)));
  };
  return {
    steering: owners("steer", lists.steering),
    followUp: owners("followUp", lists.followUp),
  };
}

/** One agent's queue copy and the serial runner every change to its queue goes through. */
export class SteeringQueue {
  private entries: QueuedMessage[] = [];
  /** Pi's lists in the last `queue_update` seen, held back or not. */
  private pi: { steering: readonly string[]; followUp: readonly string[] } = {
    steering: [],
    followUp: [],
  };
  /** `queue_update` events seen so far. */
  private seen = 0;
  /** What the clients were last sent. */
  private sent: QueueUpdate | undefined;
  private tail: Promise<void> = Promise.resolve();
  private holding = false;
  private changed = false;
  private over = false;

  /** `queue_update` events seen so far; see {@link expandedSince}. */
  get updatesSeen(): number {
    return this.seen;
  }

  /** The messages Pi Studio queued that Pi still holds, oldest first. */
  messages(): readonly QueuedMessage[] {
    return this.entries;
  }

  /** The entry queued under `messageId`, if the copy holds it. */
  find(messageId: string): QueuedMessage | undefined {
    return this.entries.find((e) => e.messageId === messageId);
  }

  /**
   * Take every entry out of the copy, oldest first: a change that clears Pi's queue and puts it back
   * holds them meanwhile and adds the ones Pi accepted again ({@link add}). Call inside {@link run}.
   */
  takeAll(): QueuedMessage[] {
    const taken = this.entries;
    this.entries = [];
    this.changed = true;
    return taken;
  }

  /** Whether Pi still holds a message Pi Studio queued. */
  get isEmpty(): boolean {
    return this.entries.length === 0;
  }

  /**
   * Pi's `queue_update`: entries Pi no longer lists were delivered and leave the copy. Returns the id
   * of each string of Pi's lists (`null` for one the copy does not own). Remembers the lists.
   */
  reconcile(steering: readonly string[], followUp: readonly string[]): QueueIds {
    this.pi = { steering, followUp };
    this.seen++;
    const steers = align(
      this.entries.filter((e) => e.kind === "steer"),
      steering,
    );
    const followUps = align(
      this.entries.filter((e) => e.kind === "followUp"),
      followUp,
    );
    this.entries = this.entries.filter((e) => steers.kept.has(e) || followUps.kept.has(e));
    return { steeringIds: steers.ids, followUpIds: followUps.ids };
  }

  /**
   * A `queue_update` from the provider, in the order it was emitted. Returns the event to send to the
   * clients, carrying the ids; none while a change runs ({@link run}): one update follows its end.
   */
  observe(event: QueueUpdate): QueueUpdate | undefined {
    if (this.over) return undefined;
    this.reconcile(event.steering ?? [], event.followUp ?? []);
    if (this.holding) {
      this.changed = true;
      return undefined;
    }
    return this.publish();
  }

  /** Pi's form of the message just queued: the last string of its list, if an update arrived since `seen`. */
  expandedSince(seen: number, kind: QueueKind): string | undefined {
    if (this.seen <= seen) return undefined;
    return (kind === "steer" ? this.pi.steering : this.pi.followUp).at(-1);
  }

  /** A message Pi Studio queued and Pi accepted. Call inside {@link run}. */
  add(message: QueuedMessage): void {
    if (this.over) return;
    this.entries.push(message);
    this.changed = true;
  }

  /**
   * Run one change to the queue (a steer, a follow-up; a retract, a force) after every earlier
   * one has ended: one at a time per agent. While it runs the provider's `queue_update` events are held
   * back, so no client sees the queue in between; when it ends, one update with the final state goes to
   * `send` if anything changed. A failure of `work` still releases the hold and is passed on.
   */
  run<T>(work: () => Promise<T>, send: (update: QueueUpdate) => void): Promise<T> {
    const result = this.tail.then(async () => {
      this.holding = true;
      try {
        return await work();
      } finally {
        this.holding = false;
        if (this.changed && !this.over) send(this.publish());
        this.changed = false;
      }
    });
    this.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  /** The update the clients were last sent, when it shows a queued string: what a late subscriber needs. */
  shown(): QueueUpdate | undefined {
    return isShown(this.sent) ? this.sent : undefined;
  }

  /**
   * The session is gone: forget everything. Returns the update that tells the clients the queue is empty,
   * when they were shown one or the copy held entries.
   */
  end(): QueueUpdate | undefined {
    if (this.over) return undefined;
    this.over = true;
    const hadQueue = this.entries.length > 0 || this.shown() !== undefined;
    this.entries = [];
    this.pi = { steering: [], followUp: [] };
    this.sent = undefined;
    return hadQueue ? NO_UPDATE : undefined;
  }

  /** Pi's lists as last seen, with the ids the copy gives them. */
  private publish(): QueueUpdate {
    const steering = this.pi.steering.slice();
    const followUp = this.pi.followUp.slice();
    const update: QueueUpdate = {
      kind: "queue_update",
      steering,
      followUp,
      steeringIds: align(
        this.entries.filter((e) => e.kind === "steer"),
        steering,
      ).ids,
      followUpIds: align(
        this.entries.filter((e) => e.kind === "followUp"),
        followUp,
      ).ids,
    };
    this.sent = update;
    return update;
  }
}

/** Every agent's queue copy. Lives on the `AgentManager` (`manager.queues`), like the timelines. */
export class SteeringQueues {
  private readonly byAgent = new Map<string, SteeringQueue>();

  /** The agent's queue copy, created empty on first use. */
  of(agentId: string): SteeringQueue {
    let queue = this.byAgent.get(agentId);
    if (!queue) {
      queue = new SteeringQueue();
      this.byAgent.set(agentId, queue);
    }
    return queue;
  }

  /** A session is attached: it starts with a copy of its own. */
  begin(agentId: string): SteeringQueue {
    const queue = new SteeringQueue();
    this.byAgent.set(agentId, queue);
    return queue;
  }

  /** The session `queue` belonged to is gone: the copy leaves, unless a newer session already has its own. */
  release(agentId: string, queue: SteeringQueue): void {
    if (this.byAgent.get(agentId) === queue) this.byAgent.delete(agentId);
  }

  /** The agent's queue copy, if it has one. */
  peek(agentId: string): SteeringQueue | undefined {
    return this.byAgent.get(agentId);
  }

  /** Whether Pi holds a message Pi Studio queued for the agent. */
  holds(agentId: string): boolean {
    return this.byAgent.get(agentId)?.isEmpty === false;
  }
}
