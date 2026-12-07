import type { Logger } from "../logging/logger.js";
import type { AgentManager } from "./agent-manager.js";
import type { AgentStreamSubscriptions } from "./agent-stream-subscriptions.js";

/**
 * The idle timeline sweep (features/daemon-performance.md § C3): every minute, the in-memory timeline
 * of an agent nobody holds that sat unused for ten minutes (`TimelineRegistry.evictIdle`) leaves
 * memory. The next fetch or subscribe rebuilds it from the provider's history with a new timeline
 * id, which a client that still holds the old one sees as a different timeline (a page, not
 * `unchanged`).
 */

/** How often the sweep runs. */
export const TIMELINE_SWEEP_PERIOD_MS = 60_000;

export interface TimelineSweepDeps {
  manager: Pick<AgentManager, "get" | "isClaimed" | "isSpawning" | "timelines">;
  streams: Pick<AgentStreamSubscriptions, "count">;
  logger?: Pick<Logger, "debug">;
  /** How often the sweep runs; default {@link TIMELINE_SWEEP_PERIOD_MS}. */
  periodMs?: number;
  /** Runs `fn` every `ms` until the returned function is called. Default: an unref'd interval. */
  schedule?: (fn: () => void, ms: number) => () => void;
}

export interface TimelineSweep {
  /** One pass; returns the agent ids whose store was dropped. */
  sweep(): string[];
  /** Stops the timer. */
  stop(): void;
}

function scheduleInterval(fn: () => void, ms: number): () => void {
  const timer = setInterval(fn, ms);
  timer.unref();
  return () => clearInterval(timer);
}

/**
 * Whether something needs `agentId`'s store: a live session, a stream subscriber, a claim, a spawn
 * in flight — or a record with no persistence handle, whose rows nothing could rebuild (a draft
 * whose first start failed keeps its turn only in this store).
 */
export function timelineIsHeld(
  deps: Pick<TimelineSweepDeps, "manager" | "streams">,
  agentId: string,
): boolean {
  const managed = deps.manager.get(agentId);
  if (!managed) return false;
  return (
    managed.session !== null ||
    managed.record.persistence === undefined ||
    deps.streams.count(agentId) > 0 ||
    deps.manager.isClaimed(agentId) ||
    deps.manager.isSpawning(agentId)
  );
}

/** Start the sweep timer; the caller stops it at shutdown. */
export function startTimelineSweep(deps: TimelineSweepDeps): TimelineSweep {
  const sweep = (): string[] => {
    const evicted = deps.manager.timelines.evictIdle((agentId) => timelineIsHeld(deps, agentId));
    for (const agentId of evicted) deps.logger?.debug({ agentId }, "idle timeline evicted");
    return evicted;
  };
  const stop = (deps.schedule ?? scheduleInterval)(
    sweep,
    deps.periodMs ?? TIMELINE_SWEEP_PERIOD_MS,
  );
  return { sweep, stop };
}
