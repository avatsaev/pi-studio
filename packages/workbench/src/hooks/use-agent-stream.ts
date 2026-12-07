/**
 * Live timeline subscription for a chat session. Subscribes to
 * `client.agent(agentId).timeline.subscribe` whenever both the connection's `client` and the
 * session's `agentId` are available (POC_TO_APP_PLAN_UI.md §4.3), and asks for the newest page of
 * the conversation with it (`swe/features/daemon-performance.md` § C5): the answer replaces the
 * session's window (`applySnapshot`), every later event goes through `applyAgentStreamEvent` and
 * the window's own rules (`applyLive`). `turn_started` also marks the session `running`, so the
 * Composer's Stop button and the session-list status dot stay live; the turn's end is the
 * daemon's `agent_update`, applied by `use-session-restore.ts` (`lib/agent-status.ts`).
 *
 * What the session already holds goes along as `known`: a tab closed and opened again, on an
 * agent nothing happened to meanwhile, gets `unchanged` and keeps its rows as they are. That is
 * also what brings a session up to date that had no mounted tab: nothing is subscribed for it, its
 * window goes stale and the next mount's `known` no longer matches. After a reconnect or a fork
 * (`agent_timeline_reset`) the SDK subscribes again by itself, with `known` or without, and the
 * answer reaches the same `onSnapshot`.
 *
 * By design, a deferred draft's `agentId` is bound before any turn can start (at tab-open time
 * via `ensureMaterialized` in the Composer), so this subscription attaches before streaming
 * begins. There is no raw-broadcast first-turn workaround — every event is captured by the live
 * subscription, including the first turn. A prompt sent before the first snapshot lands keeps its
 * optimistic row (`fromSnapshot`).
 */

import { useEffect } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { PiStudioClient } from "@av-pi-studio/client";
import { useConnectionStore } from "../lib/connection/connection-store.js";
import { useSessionStore } from "../stores/session-store.js";
import { TIMELINE_PAGE_LIMIT } from "../timeline/window.js";
import { applyAgentStreamEvent, streamTimestamp } from "./agent-stream-events.js";

/**
 * Subscribes `sessionId` to `agentId`'s stream and returns the function that ends it. Exported for
 * direct unit testing (this project's vitest config has no DOM, so the hook itself is verified
 * live while this is driven directly).
 */
export function attachSessionStream(
  client: PiStudioClient,
  queryClient: QueryClient,
  sessionId: string,
  agentId: string,
): () => void {
  const held = useSessionStore.getState().sessions[sessionId]?.timeline;
  const known =
    held && held.timelineId !== null
      ? { timelineId: held.timelineId, seqEnd: held.seqEnd }
      : undefined;

  const subscription = client.agent(agentId).timeline.subscribe(
    (event, meta) => {
      const timestamp = streamTimestamp(meta.timestamp);
      applyAgentStreamEvent({ sessionId, event, timestamp, seq: meta.seq, client, queryClient });
    },
    {
      limit: TIMELINE_PAGE_LIMIT,
      known,
      onSnapshot: (snapshot) => useSessionStore.getState().applySnapshot(sessionId, snapshot),
    },
  );
  return subscription.unsubscribe;
}

export function useAgentStream(sessionId: string): void {
  const client = useConnectionStore((s) => s.client);
  const agentId = useSessionStore((s) => s.sessions[sessionId]?.agentId ?? null);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!client || !agentId) return;
    return attachSessionStream(client, queryClient, sessionId, agentId);
  }, [client, agentId, sessionId, queryClient]);
}
