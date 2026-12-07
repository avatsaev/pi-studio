/**
 * Older pages of a conversation, loaded when the user scrolls to the top of what the chat tab holds
 * (`swe/features/daemon-performance.md` § C6). The decision is pure; `loadOlderPage` is the request
 * and the store update, with no DOM: `use-older-pages.ts` wires both to the scroller.
 *
 * Keeping the text the user reads where it is on screen is not done here: rows the window already
 * holds keep their ids (`timeline/window.ts`), the virtualizer's items are keyed by row id, and its
 * `anchorTo: "end"` re-anchors on the first visible item when keys appear above it — inside its own
 * measurement path, before paint (`Timeline.tsx`).
 */

import type { PiStudioClient } from "@av-pi-studio/client";
import { useSessionStore } from "../../stores/session-store.js";
import { TIMELINE_PAGE_LIMIT } from "../../timeline/window.js";

/** Where the request for the page before the window is made: this close to the top, in px. About
 * four rows, so the page is usually there before the user reaches the first one. */
export const OLDER_PAGE_TRIGGER_PX = 600;

/** `loading`: a request is in flight; `failed`: the last one failed — a retry is the user's call. */
export type OlderPageStatus = "idle" | "loading" | "failed";

export interface OlderPageDecisionInput {
  scrollTop: number;
  /** 0 while the tab is hidden (`display:none`): nothing is scrolled and nothing is read. */
  clientHeight: number;
  hasOlder: boolean;
  status: OlderPageStatus;
}

/** Whether to request the page before the window: near the top, with older rows, and no request
 * in flight or failed (a failure waits for an explicit retry instead of looping). */
export function shouldRequestOlderPage({
  scrollTop,
  clientHeight,
  hasOlder,
  status,
}: OlderPageDecisionInput): boolean {
  return hasOlder && status === "idle" && clientHeight > 0 && scrollTop <= OLDER_PAGE_TRIGGER_PX;
}

/**
 * - `applied`: the page is above the window now.
 * - `stale`: it did not continue the window (a fork or a reconnect replaced it meanwhile) and was
 *   dropped.
 * - `failed`: the request failed; the window is as it was.
 * - `none`: nothing to load (no agent, not loaded, no older rows).
 */
export type OlderPageOutcome = "applied" | "stale" | "failed" | "none";

/**
 * Asks the daemon again for the newest page, through a subscription that wants a snapshot, and
 * lets it go: the tab's own subscription stays. For a window that turned out to belong to another
 * timeline than the daemon's.
 */
async function refreshWindow(
  client: PiStudioClient,
  sessionId: string,
  agentId: string,
): Promise<void> {
  const refresh = client.agent(agentId).timeline.subscribe(() => {}, {
    limit: TIMELINE_PAGE_LIMIT,
    onSnapshot: (snapshot) => useSessionStore.getState().applySnapshot(sessionId, snapshot),
  });
  try {
    await refresh.ready;
  } catch {
    // The agent is gone or the connection dropped: the SDK's own resubscription covers the latter.
  } finally {
    refresh.unsubscribe();
  }
}

/** Fetches the page before the session's window and puts it above it. One request; the caller
 * keeps it to one at a time. */
export async function loadOlderPage(
  client: PiStudioClient,
  sessionId: string,
): Promise<OlderPageOutcome> {
  const entry = useSessionStore.getState().sessions[sessionId];
  const { agentId, timeline } = entry ?? {};
  if (!agentId || !timeline?.loaded || !timeline.hasOlder) return "none";

  const before = timeline.seqStart;
  let page;
  try {
    page = await client.agent(agentId).timeline.fetch({
      direction: "before",
      cursor: String(before),
      limit: TIMELINE_PAGE_LIMIT,
    });
  } catch {
    return "failed";
  }

  const outcome = useSessionStore.getState().prependPage(
    sessionId,
    {
      timelineId: page.timelineId,
      items: page.items,
      seqStart: page.seqStart,
      seqEnd: page.seqEnd,
      hasOlder: page.hasOlder,
    },
    before,
  );
  if (outcome === "applied") return "applied";

  // The window and the daemon number different timelines: ask again for the newest page.
  const held = useSessionStore.getState().sessions[sessionId]?.timeline;
  if (held && held.timelineId !== page.timelineId) await refreshWindow(client, sessionId, agentId);
  return "stale";
}
