import { randomUUID } from "node:crypto";

import { agentShakeRequestSchema } from "@av-pi-studio/protocol";

import type { Logger } from "../logging/logger.js";
import { RpcError, type HandlerRegistry } from "../ws/router.js";
import { BUSY_REASON, type AgentManager, type ManagedAgent } from "./agent-manager.js";
import {
  appendStreamEvent,
  timelineFor,
  type AgentService,
  type McpReloadControl,
} from "./agent-service.js";
import type { AgentStreamSubscriptions } from "./agent-stream-subscriptions.js";
import {
  ShakeError,
  type AgentClient,
  type PersistenceHandle,
  type ShakeSessionResult,
} from "./provider-contract.js";
import type { AgentTimelineStore } from "./timeline-store.js";

/**
 * Manual context shake (`agent_shake_request`; swe/features/context-shake.md § Manual shake): replace
 * heavy old content of an idle agent's history with placeholders, no model call. The provider edits
 * the stored session (`AgentClient.shakeSession`), so the agent's process is closed first and its
 * exit awaited: nothing may append to the file while the daemon writes it. The next prompt resumes
 * the agent from its saved handle, like after an idle close.
 *
 * Refusals are `rpc_error`s: `not_found`, `busy` (running, compacting, starting, shaking, changing
 * session, waiting for a dialog answer, or holding queued messages a close would lose),
 * `unsupported` (the provider cannot shake), `not_shakeable` and `cap_exceeded` (the provider's
 * `ShakeError`). Nothing is closed or written for a refusal the daemon can see up front.
 *
 * The timeline gets one `compaction` row (`method: "shake"`, `completed`, no `summary`) only when
 * something was shaken: a shake that found nothing leaves no row. There is no `started` row, since
 * the outcome is not known until the work ends and a started row nothing closes would stay open;
 * the asking window shows its own "Shaking context…" while the request is pending, and every other
 * request is refused `busy` meanwhile. A failure after the process was closed is recorded as a
 * `failed` row (the agent lost its process, so the conversation shows why).
 */

export interface ShakeHandlerDeps {
  manager: AgentManager;
  resolveClient: (provider: string) => AgentClient;
  /** Flushes what a live session emitted before it is closed (`recorded`). */
  service: AgentService;
  streams: AgentStreamSubscriptions;
  /** The daemon's home (`$PI_STUDIO_HOME`); the originals go to `<home>/shake/<agentId>/`. */
  home: string;
  /** Whether the agent has an `agent_ui` dialog waiting for an answer (a close would drop it). */
  hasPendingUi: (agentId: string) => boolean;
  /** Called once the agent's process is closed: drops the extension UI it left retained. */
  releaseUi?: (agentId: string) => void;
  /** Live-session MCP reloads (`McpReloadControl`, sprint-203/t002): the shake awaits an in-flight
   *  reload before it closes the process. */
  mcpReload?: McpReloadControl;
  logger?: Logger;
  now?: () => string;
}

/** `busy: agent <id> <reason>` when something keeps the agent from being shaken now. */
function busyError(deps: ShakeHandlerDeps, managed: ManagedAgent): RpcError | null {
  const { manager } = deps;
  const id = managed.record.id;
  const kind = manager.claimKind(id);
  const status = managed.record.lastStatus;
  let reason: string | undefined;
  if (kind) reason = BUSY_REASON[kind];
  else if (status === "running") reason = BUSY_REASON.turn;
  else if (status === "initializing" || manager.isSpawning(id)) reason = "is starting";
  else if (deps.hasPendingUi(id)) reason = "is waiting for an answer to a dialog";
  else if (manager.queues.holds(id)) reason = "has queued messages";
  return reason ? new RpcError("busy", `busy: agent ${id} ${reason}`) : null;
}

/** The session file the agent would resume from: its live process's, else the record's. */
function resumeHandle(managed: ManagedAgent): PersistenceHandle | undefined {
  return (
    managed.session?.describePersistence() ??
    (managed.record.persistence as PersistenceHandle | undefined)
  );
}

export async function handleShake(deps: ShakeHandlerDeps, agentId: string): Promise<unknown> {
  const { manager } = deps;
  const managed = manager.get(agentId);
  if (!managed || managed.record.archivedAt) {
    throw new RpcError("not_found", `unknown agent: ${agentId}`);
  }
  const client = deps.resolveClient(managed.record.provider);
  const shakeSession = client.shakeSession?.bind(client);
  if (!shakeSession) {
    throw new RpcError("unsupported", `agent ${agentId}'s provider does not support 'shake'`);
  }
  const busy = busyError(deps, managed);
  if (busy) throw busy;
  if (!resumeHandle(managed)?.nativeHandle) {
    throw new RpcError("not_shakeable", `not_shakeable: agent ${agentId} has no session file yet`);
  }

  // The claim is taken in the same step as the checks above: nothing can start in between.
  return manager.runExclusive(agentId, "shake", async () => {
    // An in-flight MCP reload is a prompt on the live process: it must have settled before the
    // process is closed (sprint-203/t002).
    const live = manager.get(agentId)?.session;
    if (live) await deps.mcpReload?.awaitReload(live);
    // Seeded before the file changes, so the history it reads cannot already hold this shake's
    // marker (which would show the divider twice).
    const timeline = await timelineFor(deps, agentId);
    const closed = await closeProcess(deps, agentId);
    const handle = manager.get(agentId)?.record.persistence as PersistenceHandle | undefined;
    if (!handle?.nativeHandle) {
      throw new RpcError(
        "not_shakeable",
        `not_shakeable: agent ${agentId} has no session file yet`,
      );
    }

    let result: ShakeSessionResult;
    try {
      result = await shakeSession(handle, { agentId, home: deps.home });
    } catch (err) {
      if (err instanceof ShakeError) throw new RpcError(err.code, err.message);
      if (closed) recordFailure(deps, agentId, timeline, err);
      throw err;
    }

    if (result.outcome === "nothing_to_shake") {
      return {
        type: "agent_shake_response",
        payload: { outcome: "nothing_to_shake", tokensBefore: result.tokensBefore },
      };
    }
    appendStreamEvent(
      agentId,
      timeline,
      {
        kind: "compaction",
        compactionId: result.shakeId,
        phase: "completed",
        method: "shake",
        regions: result.regions,
        tokensBefore: result.tokensBefore,
        estimatedTokensAfter: result.tokensAfter,
      },
      deps.streams,
    );
    return {
      type: "agent_shake_response",
      payload: {
        outcome: "shaken",
        shakeId: result.shakeId,
        tokensBefore: result.tokensBefore,
        estimatedTokensAfter: result.tokensAfter,
        regions: result.regions,
      },
    };
  });
}

/**
 * Detach and close the agent's process, waiting for it to exit; false when it had none. What the
 * session emitted so far is recorded first. A process that will not close fails the shake with
 * nothing written (the agent is left process-less and resumes on its next prompt).
 */
async function closeProcess(deps: ShakeHandlerDeps, agentId: string): Promise<boolean> {
  if (!deps.manager.get(agentId)?.session) return false;
  await deps.service.recorded(agentId);
  await deps.manager.closeSession(agentId);
  deps.releaseUi?.(agentId);
  return true;
}

function recordFailure(
  deps: ShakeHandlerDeps,
  agentId: string,
  timeline: AgentTimelineStore,
  err: unknown,
): void {
  const error = err instanceof Error ? err.message : String(err);
  deps.logger?.warn({ agentId, err: error }, "context shake failed");
  appendStreamEvent(
    agentId,
    timeline,
    {
      kind: "compaction",
      compactionId: randomUUID(),
      phase: "failed",
      method: "shake",
      error,
    },
    deps.streams,
  );
}

export function registerShakeHandlers(registry: HandlerRegistry, deps: ShakeHandlerDeps): void {
  registry.register("agent_shake_request", (ctx) => {
    const parsed = agentShakeRequestSchema.safeParse(ctx.message);
    if (!parsed.success) {
      throw new Error(`invalid agent_shake_request: ${parsed.error.message}`);
    }
    return handleShake(deps, parsed.data.agentId);
  });
}
