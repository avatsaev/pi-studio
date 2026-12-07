/**
 * Session resync: brings the statuses of the sessions this client already shows up to date each
 * time the connection opens again (a reconnect in place after sleep or a network drop, or a
 * Retry). The first open is `use-session-restore.ts`'s; that restore runs once per page and skips
 * an agent it already has, so without this a session whose turn ended meanwhile stayed "running"
 * until a reload.
 *
 * Only statuses, from `list_agents_request`. Timelines are not fetched here: a mounted chat tab's
 * subscription is made again by the SDK itself after a reconnect, with what the tab holds as
 * `known`, and answers with the newest page only when something changed (`use-agent-stream.ts`);
 * a session with no mounted tab learns of a change at its next mount. Agents created elsewhere
 * while the connection was down are not added.
 */

import { useEffect, useRef } from "react";
import type { PiStudioClient } from "@av-pi-studio/client";
import type { AgentStatus } from "@av-pi-studio/protocol";
import { useConnectionStore } from "../lib/connection/connection-store.js";
import { useSessionStore } from "../stores/session-store.js";

interface ListedAgent {
  agentId: string;
  status?: string;
}

/** Sets each known session's status from the daemon's list. Best-effort: on a failed request the
 *  statuses stay as they are and the next turn event corrects them. */
async function resyncStatuses(client: PiStudioClient): Promise<void> {
  let agents: ListedAgent[] = [];
  try {
    const result = await client.connection.request<{ agents?: ListedAgent[] }>(
      "list_agents_request",
      { all: false },
    );
    agents = result.agents ?? [];
  } catch {
    return;
  }
  // Applied in the same turn the response arrives in: a turn event broadcast after the daemon
  // answered is delivered after it, so it is never overwritten by this older status.
  const sessionStore = useSessionStore.getState();
  for (const agent of agents) {
    if (agent.status) sessionStore.setStatusByAgentId(agent.agentId, agent.status as AgentStatus);
  }
}

/**
 * Exported for direct unit testing: this project's vitest config runs `.test.ts` under a plain Node
 * environment (no DOM), so the hook itself is verified live while this is driven directly.
 */
export async function runSessionResync(client: PiStudioClient): Promise<void> {
  const { order, sessions } = useSessionStore.getState();
  if (!order.some((id) => sessions[id]?.agentId)) return;

  await resyncStatuses(client);
}

export function useSessionResync(): void {
  const client = useConnectionStore((s) => s.client);
  const status = useConnectionStore((s) => s.status);
  const openedBeforeRef = useRef(false);

  useEffect(() => {
    if (status !== "open" || !client) return;
    if (!openedBeforeRef.current) {
      // The first open: `useSessionRestore` hydrates every session from scratch.
      openedBeforeRef.current = true;
      return;
    }
    void runSessionResync(client);
  }, [status, client]);
}
