import type { Logger } from "../logging/logger.js";
import type { AgentManager, ManagedAgent } from "./agent-manager.js";

/**
 * The idle sweep (features/daemon-performance.md § Behavior Part A): every minute, an agent whose Pi
 * process did nothing for the idle period loses it, unless it is busy, has a dialog open, holds a
 * message Pi Studio queued (`manager.queues`: after a Stop the queue survives, and a closed process
 * would lose it) or its process has child processes of its own — `hasBlockingChildProcesses`
 * ignores the session's own enabled stdio MCP servers (features/mcp-servers.md § Reaper, D16/D26).
 * Nothing is broadcast and the agent's status
 * does not change; the next prompt resumes it from the handle (`AgentManager.closeIdleSession`).
 */

/** How often the sweep runs. */
export const IDLE_SWEEP_PERIOD_MS = 60_000;

const MS_PER_MINUTE = 60_000;

export interface IdleSessionReaperDeps {
  manager: Pick<
    AgentManager,
    | "closeIdleSession"
    | "get"
    | "isClaimed"
    | "isSpawning"
    | "lastActivityAt"
    | "listAll"
    | "queues"
  >;
  /** Idle period in minutes; the reaper does not exist for a value that is not above 0. */
  idleTimeoutMinutes: number;
  /** Whether the agent has an `agent_ui` dialog waiting for an answer. */
  hasPendingUi: (agentId: string) => boolean;
  /** Called for an agent whose process was just closed: drops the extension UI it left retained. */
  releaseUi?: (agentId: string) => void;
  logger?: Pick<Logger, "info" | "warn">;
  /** How often the sweep runs; default {@link IDLE_SWEEP_PERIOD_MS}. */
  periodMs?: number;
  /** Test seams. */
  now?: () => number;
  /** Runs `fn` every `ms` until the returned function is called. Default: an unref'd interval. */
  schedule?: (fn: () => void, ms: number) => () => void;
}

export interface IdleSessionReaper {
  /** One pass over every agent with a live session; never overlaps itself and never rejects. */
  sweep(): Promise<void>;
  /** Stops the timer; a pass already running finishes. */
  stop(): void;
}

function scheduleInterval(fn: () => void, ms: number): () => void {
  const timer = setInterval(fn, ms);
  timer.unref();
  return () => clearInterval(timer);
}

/**
 * Start the sweep timer. Returns `null`, starting nothing, when the idle period is 0 (closing is
 * off) or otherwise not above 0.
 */
export function startIdleSessionReaper(deps: IdleSessionReaperDeps): IdleSessionReaper | null {
  if (!(deps.idleTimeoutMinutes > 0)) return null;
  const idleTimeoutMs = deps.idleTimeoutMinutes * MS_PER_MINUTE;
  const now = deps.now ?? Date.now;
  const { manager, logger } = deps;

  const eligible = (managed: ManagedAgent | undefined): boolean => {
    if (!managed?.session) return false;
    const id = managed.record.id;
    const lastActive = manager.lastActivityAt(id);
    return (
      lastActive !== undefined &&
      now() - lastActive >= idleTimeoutMs &&
      !manager.isClaimed(id) &&
      !manager.isSpawning(id) &&
      managed.record.lastStatus !== "running" &&
      managed.record.lastStatus !== "initializing" &&
      !deps.hasPendingUi(id) &&
      !manager.queues.holds(id)
    );
  };

  const considerAgent = async (candidate: ManagedAgent): Promise<void> => {
    if (!eligible(candidate)) return;
    const session = candidate.session;
    const id = candidate.record.id;
    // A session that cannot say is never closed.
    if (!session?.hasBlockingChildProcesses) return;
    if (await session.hasBlockingChildProcesses()) return;
    // A prompt, a claim or a dialog may have come while the child check ran, or the session may be another one.
    const current = manager.get(id);
    if (current?.session !== session || !eligible(current)) return;

    const idleMinutes = Math.round((now() - (manager.lastActivityAt(id) ?? now())) / MS_PER_MINUTE);
    // The call detaches the session before its first await: nothing can start on the closing process.
    const closing = manager.closeIdleSession(id);
    deps.releaseUi?.(id);
    logger?.info({ agentId: id, idleMinutes }, "closed the idle agent's pi process");
    await closing;
  };

  let sweeping: Promise<void> | null = null;
  const runSweep = async (): Promise<void> => {
    for (const managed of manager.listAll()) {
      if (!managed.session) continue;
      try {
        await considerAgent(managed);
      } catch (err) {
        logger?.warn(
          { agentId: managed.record.id, err: err instanceof Error ? err.message : String(err) },
          "idle sweep: closing the agent's process failed",
        );
      }
    }
  };
  const sweep = (): Promise<void> => (sweeping ??= runSweep().finally(() => (sweeping = null)));

  const cancel = (deps.schedule ?? scheduleInterval)(
    () => void sweep(),
    deps.periodMs ?? IDLE_SWEEP_PERIOD_MS,
  );
  return { sweep, stop: cancel };
}
