import { AgentTimelineStore, type TimelineRow } from "./timeline-store.js";

/**
 * The in-memory timeline store of every agent a daemon holds history for, keyed by agent id. One
 * registry per `AgentManager` (`manager.timelines`): the manager evicts an agent's store when the
 * agent is archived or deleted, so a store never outlives the agent's usefulness. A fetch for an
 * archived agent rebuilds its store from the provider's durable history (`ensureTimelineSeeded`).
 */
/** A store unused for this long, of an agent nobody holds, leaves memory (`evictIdle`). */
export const TIMELINE_IDLE_EVICT_MS = 10 * 60_000;

export class TimelineRegistry {
  private readonly clock: () => number;
  private readonly stores = new Map<string, AgentTimelineStore>();
  /** Seeds in flight, one per agent: the entry is its own marker, so an eviction can cancel it. */
  private readonly seeding = new Map<string, Promise<void>>();

  /** `clock`: milliseconds; stores stamp their use with it and `evictIdle` compares against it. */
  constructor(opts: { clock?: () => number } = {}) {
    this.clock = opts.clock ?? Date.now;
  }

  /** Stores currently held. */
  get size(): number {
    return this.stores.size;
  }

  get(agentId: string): AgentTimelineStore | undefined {
    return this.stores.get(agentId);
  }

  /** The existing store, or a new empty one. */
  getOrCreate(agentId: string, now?: () => string): AgentTimelineStore {
    let store = this.stores.get(agentId);
    if (!store) {
      store = new AgentTimelineStore({ now, clock: this.clock });
      this.stores.set(agentId, store);
    }
    return store;
  }

  /** Install a store holding `rows` for an agent that has none; never overwrites an existing one. */
  seed(agentId: string, rows: TimelineRow[], now?: () => string): void {
    if (this.stores.has(agentId)) return;
    this.stores.set(agentId, new AgentTimelineStore({ initialRows: rows, now, clock: this.clock }));
  }

  /** Whether a seed for `agentId` is in flight. */
  isSeeding(agentId: string): boolean {
    return this.seeding.has(agentId);
  }

  /**
   * Seed `agentId`'s store from `load` when it has none: one load per agent at a time, so a caller
   * that arrives while one is in flight waits for it instead of reading the history again. Nothing
   * is installed for no rows, or when the agent was evicted or reset meanwhile (an archive or delete
   * is not undone by a read that finishes afterwards; `seed` never overwrites a store). A rejected
   * `load` rejects every waiter and leaves no store, so the next call reads again.
   */
  seedOnce(agentId: string, load: () => Promise<TimelineRow[]>, now?: () => string): Promise<void> {
    if (this.stores.has(agentId)) return Promise.resolve();
    const inFlight = this.seeding.get(agentId);
    if (inFlight) return inFlight;
    const seeding: Promise<void> = load().then(
      (rows) => {
        const current = this.seeding.get(agentId) === seeding;
        if (current) this.seeding.delete(agentId);
        if (current && rows.length > 0) this.seed(agentId, rows, now);
      },
      (error: unknown) => {
        if (this.seeding.get(agentId) === seeding) this.seeding.delete(agentId);
        throw error;
      },
    );
    this.seeding.set(agentId, seeding);
    return seeding;
  }

  /**
   * Replace `agentId`'s rows with `rows` (fork resync), creating the store if there is none. `rows`
   * may be empty (a fork to before the first user message).
   */
  reset(agentId: string, rows: TimelineRow[]): void {
    this.getOrCreate(agentId).replaceRows(rows);
  }

  /**
   * Drop the store of every agent that nobody holds and that has not been seeded, paged, appended
   * to or touched for {@link TIMELINE_IDLE_EVICT_MS}; returns their ids. `isHeld` says whether
   * something needs the agent's store (a live session, a stream subscriber, a claim, a spawn):
   * a held agent is never dropped, and its store counts as used now, so the idle time of a
   * conversation that was watched starts when the last holder left. A later seed rebuilds an
   * evicted store from the provider's history with a new id (`AgentTimelineStore.id`), which a
   * client that holds the old id sees as a different timeline.
   */
  evictIdle(isHeld: (agentId: string) => boolean, now: number = this.clock()): string[] {
    const evicted: string[] = [];
    for (const [agentId, store] of this.stores) {
      if (this.seeding.has(agentId) || isHeld(agentId)) {
        store.touch(now);
        continue;
      }
      if (now - store.lastUsedAt < TIMELINE_IDLE_EVICT_MS) continue;
      this.evict(agentId);
      evicted.push(agentId);
    }
    return evicted;
  }

  /**
   * Drop `agentId`'s store. A holder of the store object (a turn still ending) keeps appending to
   * that object, but nothing registers it again.
   */
  evict(agentId: string): void {
    this.stores.delete(agentId);
    this.seeding.delete(agentId);
  }
}
