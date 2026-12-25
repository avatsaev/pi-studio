import type { Logger } from "../logging/logger.js";
import type { AgentSession } from "../agent/provider-contract.js";
import { createLimiter } from "../util/concurrency.js";
import { fingerprint, fingerprintSync } from "./mcp-config.js";

/**
 * Per-session MCP reload tracking (sprint-203/t002; swe/features/mcp-servers.md
 * § Applying changes to agents, D15/P3): after a change to `mcp.json` — a daemon write or a hand
 * edit — each live agent reloads once, by fingerprint (`ino:mtimeMs:size`, exactly what
 * `ModelCatalogue` does for the model files): idle ones right away (`reloadIdleAgents`, the MCP
 * service's `afterWrite`), busy ones before their next prompt (`AgentService` awaits
 * `reloadIfChanged` between `startSession` and `executeTurn`); compaction, shake and fork on a
 * live session await an in-flight reload first (`awaitReload`).
 *
 * The tracker takes sessions through the provider contract only (`AgentSession.reloadResources` —
 * Pi sends its hidden `/pi-studio-reload` command): it never imports `agent/` beyond the contract
 * type, and the daemon bootstrap injects it into the agent services as the
 * `McpReloadControl` interface `agent/agent-service.ts` declares. Reloads run at most 2 at a time
 * (spec § Limits), across callers: the idle sweep fans out over every idle session, the prompt
 * path reloads its own session, one shared limiter caps them all.
 */

/** Reloads running at once, across every caller (spec § Limits: "at most 2 at a time"). */
export const MCP_RELOAD_CONCURRENCY = 2;

/** What a live session last applied, and its in-flight reload. */
interface SessionMcpState {
  /** The `mcp.json` fingerprint the session's runtime last applied: read just before its
   *  spawn/attach (`markApplied`), then after every reload attempt, whatever its outcome. */
  fingerprint?: string;
  /** The reload in flight, if any: concurrent callers wait for it instead of starting another. */
  reloading?: Promise<void>;
}

export interface McpReloadTrackerDeps {
  /** `<agentDir>/mcp.json` — the file whose fingerprint decides (P3). Must be the same file the
   *  MCP service writes and the provider processes read. */
  configPath: string;
  /**
   * The live sessions `reloadIdleAgents()` may reload: every managed agent with a live session
   * that is not claimed or spawning. Injected as a getter (the daemon reads it fresh per write)
   * so this module deals in sessions only, never in the agent manager. Absent: the sweep does
   * nothing (a minimal harness without it still reloads on the prompt path).
   */
  idleSessions?: () => Iterable<AgentSession>;
  logger?: Pick<Logger, "warn">;
}

export class McpReloadTracker {
  private readonly sessions = new WeakMap<AgentSession, SessionMcpState>();
  private readonly limiter = createLimiter(MCP_RELOAD_CONCURRENCY);

  constructor(private readonly deps: McpReloadTrackerDeps) {}

  /**
   * `mcp.json`'s fingerprint, read NOW. A spawn path calls this just before it starts the process
   * and hands the value to {@link markApplied} with the session it produced: the runtime reads the
   * file once at start, so a write that lands while the process starts is still caught at the next
   * {@link reloadIfChanged} (a fingerprint recorded after the start could swallow it).
   *
   * The read is synchronous under the resolved promise on purpose: the spawn path runs inside the
   * prompt's after-reply hook, and a thread-pool round trip here would let the prompt's answer
   * overtake the session's attach (a live session the shutdown's `closeAll` never saw).
   */
  beforeSpawn(): Promise<string> {
    return Promise.resolve(fingerprintSync(this.deps.configPath));
  }

  /** `session` was just spawned/resumed/attached: the fingerprint its runtime read at start. */
  markApplied(session: AgentSession, fp: string): void {
    const state = this.stateOf(session);
    if (state.reloading) return; // an in-flight reload owns the fingerprint
    state.fingerprint = fp;
  }

  /**
   * Reload `session`'s runtime when `mcp.json`'s fingerprint differs from the one it last applied
   * (P3). One reload per session at a time — a caller that arrives while one is in flight waits
   * for it, so a prompt accepted mid-reload runs only after the reload settled. A session never
   * {@link markApplied} is assumed to have read the file as it is now. Whatever the attempt's
   * outcome the fingerprint counts as applied (the spec's `finally`): a failure is not retried at
   * every prompt, the agent keeps its old MCP set, and the next spawn — or the next fingerprint
   * change — reads the file again. Never throws.
   */
  async reloadIfChanged(session: AgentSession): Promise<void> {
    const state = this.stateOf(session);
    if (state.reloading) return state.reloading;
    const fp = await fingerprint(this.deps.configPath);
    // A caller that arrived while the fingerprint was being read waits for the reload it started.
    if (state.reloading) return state.reloading;
    if (state.fingerprint === fp) return;
    if (state.fingerprint === undefined) {
      // The daemon never saw this session start (an imported session, or one attached outside the
      // marked spawn paths): its runtime read the file at its own start, so what is on disk now is
      // what it applied.
      state.fingerprint = fp;
      return;
    }
    const reload = session.reloadResources?.bind(session);
    if (!reload) {
      this.log(session, "the runtime cannot reload its MCP configuration", "mcp reload skipped");
      state.fingerprint = fp;
      return;
    }
    const current = state;
    current.reloading = (async () => {
      try {
        const ok = await this.limiter(() => reload());
        if (ok !== true) {
          this.log(
            session,
            "the runtime did not reload its MCP configuration (no command, or refused)",
            "mcp reload not applied",
          );
        }
      } catch (error) {
        this.log(session, errorText(error), "mcp reload failed");
      } finally {
        // A failure counts as applied; logged once per attempt above.
        current.fingerprint = fp;
        current.reloading = undefined;
      }
    })();
    return current.reloading;
  }

  /** Resolves once an in-flight reload of `session` has settled; at once when none is. */
  awaitReload(session: AgentSession): Promise<void> {
    return this.sessions.get(session)?.reloading ?? Promise.resolve();
  }

  /**
   * After a daemon write of `mcp.json` (the MCP service's `afterWrite`): every live, unclaimed,
   * non-spawning session the `idleSessions` getter offers reloads if its fingerprint differs.
   * Claimed agents are left to the prompt path (their next prompt awaits the reload; a reload
   * during a turn would be refused by Pi anyway and the ack could not tell). Never throws.
   */
  async reloadIdleAgents(): Promise<void> {
    const sessions = [...(this.deps.idleSessions?.() ?? [])];
    // The shared limiter, not the fan-out, caps the reloads: at most 2 at a time (spec § Limits),
    // even when several prompts reload their own sessions while the sweep runs.
    await Promise.all(sessions.map((session) => this.reloadIfChanged(session)));
  }

  private stateOf(session: AgentSession): SessionMcpState {
    let state = this.sessions.get(session);
    if (!state) {
      state = {};
      this.sessions.set(session, state);
    }
    return state;
  }

  /** One warn per failed or skipped attempt; values, paths and file contents never enter it. */
  private log(session: AgentSession, err: string, message: string): void {
    this.deps.logger?.warn({ sessionId: session.id, provider: session.provider, err }, message);
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
