/**
 * Notice store — extension `notify` calls kept as transcript notices (swe/features/
 * extension-surfaces.md, D7), per agent and in memory only: nothing is fetched, nothing survives a
 * reload. The timeline renders them as notice rows placed by `createdAt`
 * (`features/agent-ui/ask-placement.ts`); `agent-ui-store.ts`'s `notify` effect appends them.
 *
 * At most `MAX_NOTICES_PER_AGENT` are kept per agent, the oldest dropped first. An agent's notices
 * go when its session is removed from the session store.
 */

import { create } from "zustand";
import { useSessionStore, type SessionEntry } from "./session-store.js";

export const MAX_NOTICES_PER_AGENT = 100;

export interface Notice {
  id: string;
  /** The extension's own level, verbatim (`info`, `warning`, `error`; anything else is info). */
  level: string;
  message: string;
  /** The request's own `createdAt` (epoch ms or ISO string). */
  createdAt: number | string;
}

export type NoticeInput = Omit<Notice, "id">;

interface NoticeStoreState {
  byAgent: Record<string, readonly Notice[]>;
  add(agentId: string, notice: NoticeInput): void;
  removeAgents(agentIds: readonly string[]): void;
}

const NO_NOTICES: readonly Notice[] = [];

let noticeSeq = 0;

export const useNoticeStore = create<NoticeStoreState>()((set) => ({
  byAgent: {},

  add(agentId, notice) {
    noticeSeq += 1;
    const added: Notice = { ...notice, id: `notice-${noticeSeq}` };
    set((s) => {
      const next = [...(s.byAgent[agentId] ?? NO_NOTICES), added];
      return {
        byAgent: {
          ...s.byAgent,
          [agentId]:
            next.length > MAX_NOTICES_PER_AGENT ? next.slice(-MAX_NOTICES_PER_AGENT) : next,
        },
      };
    });
  },

  removeAgents(agentIds) {
    set((s) => {
      if (!agentIds.some((id) => id in s.byAgent)) return s;
      const byAgent = { ...s.byAgent };
      for (const id of agentIds) delete byAgent[id];
      return { byAgent };
    });
  },
}));

/** One agent's notices, oldest first; the same empty array while it has none. */
export function useNotices(agentId: string | null): readonly Notice[] {
  return useNoticeStore((s) =>
    agentId === null ? NO_NOTICES : (s.byAgent[agentId] ?? NO_NOTICES),
  );
}

/** Agent ids that had a session in `prev` and have none in `next`. */
export function removedAgentIds(
  prev: Readonly<Record<string, SessionEntry>>,
  next: Readonly<Record<string, SessionEntry>>,
): string[] {
  if (prev === next) return [];
  const live = new Set<string>();
  for (const session of Object.values(next))
    if (session.agentId !== null) live.add(session.agentId);
  const removed = new Set<string>();
  for (const session of Object.values(prev)) {
    if (session.agentId !== null && !live.has(session.agentId)) removed.add(session.agentId);
  }
  return [...removed];
}

useSessionStore.subscribe((state, prev) => {
  const removed = removedAgentIds(prev.sessions, state.sessions);
  if (removed.length > 0) useNoticeStore.getState().removeAgents(removed);
});
