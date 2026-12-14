/**
 * Session store — replaces the POC's `sessions[]`/`activeSessionId` globals
 * (POC_TO_APP_PLAN_UI.md §4.3). Kills the POC's `expectingAgent` race: a session only subscribes
 * to `agent(id).timeline.subscribe` once `agentId` is bound (from the `createAgent` response),
 * so no event can arrive before the session that owns it is known — no guessing required.
 */

import { create } from "zustand";
import type { AgentStatus } from "@av-pi-studio/protocol";
import { nextAgentStatus, type StatusSignal } from "../lib/agent-status.js";
import {
  addOptimisticUserMessage as addOptimisticUserMessageToTimeline,
  markUserMessageFailed as markUserMessageFailedInTimeline,
} from "../timeline/reducer.js";
import {
  EMPTY_WINDOW,
  applyLive,
  fromSnapshot,
  isPendingUserRow,
  prependPage as prependPageToWindow,
  type LiveMeta,
  type OlderPage,
  type TimelineWindow,
  type WindowSnapshot,
} from "../timeline/window.js";
import type { AgentStreamEvent } from "@av-pi-studio/protocol";

export interface SessionEntry {
  id: string;
  agentId: string | null;
  title: string;
  status: AgentStatus | "idle";
  cwd: string;
  /**
   * The newest part of the conversation this client holds (`timeline/window.ts`), not the whole of
   * it: `loaded` is false until a snapshot arrives and `hasOlder` says whether more exists above.
   * NEVER read it as "has this agent ever run": that is `hasHistory`.
   */
  timeline: TimelineWindow;
  /**
   * Whether the agent has a conversation: from the daemon's agent list (`hasHistory`), set locally
   * when a prompt is accepted and when a message arrives. Unlike `timeline.rows` it does not wait
   * for the history to load, so it decides "is this an empty draft" (title fallback, the sidebar's
   * "empty" state, `discardIfEmpty`, the composer's live-session test).
   */
  hasHistory: boolean;
  /** Current model id, shown by the workspace status bar's model segment (sprint-042). Seeded
   * from the preselected default (`materialize.ts` `resolveDefaultModel`) or create-agent config
   * / a restored `list_agents` entry, updated live by an `agent_update({model})` broadcast, and
   * reconciled by the periodic session-stats poll. */
  model?: string;
  /** The current model's own underlying LLM provider (e.g. `"anthropic"`) — travels alongside
   * `model` so a materialized draft can pin `config.modelProvider` for first-spawn replay
   * (`agent-service.ts` `spawnOrResumeSession`) without a second round trip to re-derive it. */
  modelProvider?: string;
  /** Effective thinking level (sprint-070): seeded from `list_agents`' `thinkingLevel` on
   * restore, updated optimistically on pick and authoritatively by `agent_update`
   * (`thinkingLevel`) broadcasts — live-wins-over-pinned, same discipline as `model`. */
  thinkingLevel?: string;
}

interface SessionStoreState {
  sessions: Record<string, SessionEntry>;
  order: string[];
  activeSessionId: string | null;

  createSession(cwd: string): string;
  bindAgent(sessionId: string, agentId: string): void;
  setStatus(sessionId: string, status: AgentStatus | "idle"): void;
  setStatusByAgentId(agentId: string, status: AgentStatus | "idle"): void;
  /**
   * Moves a session's status by one report on it — a `turn_started` stream event, an
   * `agent_update`'s status (the only thing that ends a turn), or the daemon's answer to an
   * accepted send — through the one rule in `lib/agent-status.ts`. Writes only when the status
   * changes, so the stream's many other events cost no extra update. `setStatus` stays for a
   * status the daemon states outright (restore and
   * resync, from the agent list).
   */
  applyStatusSignal(sessionId: string, signal: StatusSignal): void;
  applyStatusSignalByAgentId(agentId: string, signal: StatusSignal): void;
  setModel(sessionId: string, model: string | undefined, modelProvider?: string): void;
  setModelByAgentId(agentId: string, model: string | undefined, modelProvider?: string): void;
  setThinkingLevel(sessionId: string, level: string | undefined): void;
  setThinkingLevelByAgentId(agentId: string, level: string | undefined): void;
  setTitle(sessionId: string, title: string): void;
  /** Applies a daemon-authoritative title broadcast (`agent_update({title})` —
   *  `use-session-restore.ts`'s listener). Supersedes the pre-sprint client-side heuristic that
   *  used to guess a title from the first assistant reply on `turn_completed`: that guess was
   *  per-client (never persisted, never seen by a second window) and often landed before the
   *  daemon's own title, producing two different labels across tabs. The daemon now always wins. */
  setTitleByAgentId(agentId: string, title: string): void;
  setCwd(sessionId: string, cwd: string): void;
  /** One live event of the session's agent, through the window's rules (`applyLive`). */
  applyStreamEvent(sessionId: string, event: AgentStreamEvent, meta?: LiveMeta): void;
  /**
   * Replaces the session's window by the newest page a subscription answered. A pending optimistic
   * user row survives unless the snapshot holds that message. A snapshot with rows also settles
   * `hasHistory`.
   */
  applySnapshot(sessionId: string, snapshot: WindowSnapshot): void;
  /**
   * Adds the page before the session's window (requested with cursor `before`, the window's
   * `seqStart` then). `"stale"`: the page does not continue the window as it is now (another
   * timeline, a window replaced or moved meanwhile, no such session) and was dropped.
   */
  prependPage(sessionId: string, page: OlderPage, before: number): "applied" | "stale";
  /** The agent accepted a prompt: from now on it has a conversation, loaded or not. */
  markHasHistory(sessionId: string): void;
  addOptimisticUserMessage(
    sessionId: string,
    clientMessageId: string,
    text: string,
    images?: Array<{ mimeType?: string; data?: string }>,
    queued?: boolean,
  ): void;
  markUserMessageFailed(sessionId: string, clientMessageId: string): void;
  activate(sessionId: string): void;
  remove(sessionId: string): void;
  /**
   * Register a restored session (session restore on connect, §4.3 "Session restore"). It joins the
   * end of the recency order, unless `first`: a session created now (a fork's new session) sorts
   * above the older ones, like `createSession`'s.
   */
  hydrate(entry: SessionEntry, position?: "first" | "last"): void;
  findByAgentId(agentId: string): SessionEntry | undefined;
}

let sessionSeq = 0;
function newSessionId(): string {
  sessionSeq += 1;
  return `s-${Date.now().toString(36)}-${sessionSeq}`;
}

export const useSessionStore = create<SessionStoreState>()((set, get) => ({
  sessions: {},
  order: [],
  activeSessionId: null,

  createSession(cwd) {
    const id = newSessionId();
    const entry: SessionEntry = {
      id,
      agentId: null,
      title: "New chat",
      status: "idle",
      cwd,
      timeline: EMPTY_WINDOW,
      hasHistory: false,
    };
    set((s) => ({
      sessions: { ...s.sessions, [id]: entry },
      order: [id, ...s.order],
      activeSessionId: id,
    }));
    return id;
  },

  hydrate(entry, position = "last") {
    set((s) => {
      if (s.sessions[entry.id]) return s; // already known — don't clobber live state
      return {
        sessions: { ...s.sessions, [entry.id]: entry },
        order: position === "first" ? [entry.id, ...s.order] : [...s.order, entry.id],
      };
    });
  },

  bindAgent(sessionId, agentId) {
    set((s) => {
      const entry = s.sessions[sessionId];
      if (!entry) return s;
      return { sessions: { ...s.sessions, [sessionId]: { ...entry, agentId } } };
    });
  },

  setStatus(sessionId, status) {
    set((s) => {
      const entry = s.sessions[sessionId];
      if (!entry) return s;
      return { sessions: { ...s.sessions, [sessionId]: { ...entry, status } } };
    });
  },

  setStatusByAgentId(agentId, status) {
    const entry = get().findByAgentId(agentId);
    if (entry) get().setStatus(entry.id, status);
  },

  applyStatusSignal(sessionId, signal) {
    set((s) => {
      const entry = s.sessions[sessionId];
      if (!entry) return s;
      const status = nextAgentStatus(entry.status, signal);
      if (status === entry.status) return s;
      return { sessions: { ...s.sessions, [sessionId]: { ...entry, status } } };
    });
  },

  applyStatusSignalByAgentId(agentId, signal) {
    const entry = get().findByAgentId(agentId);
    if (entry) get().applyStatusSignal(entry.id, signal);
  },

  setModel(sessionId, model, modelProvider) {
    set((s) => {
      const entry = s.sessions[sessionId];
      if (!entry) return s;
      return { sessions: { ...s.sessions, [sessionId]: { ...entry, model, modelProvider } } };
    });
  },

  setModelByAgentId(agentId, model, modelProvider) {
    const entry = get().findByAgentId(agentId);
    if (entry) get().setModel(entry.id, model, modelProvider);
  },

  setThinkingLevel(sessionId, level) {
    set((s) => {
      const entry = s.sessions[sessionId];
      if (!entry) return s;
      return { sessions: { ...s.sessions, [sessionId]: { ...entry, thinkingLevel: level } } };
    });
  },

  setThinkingLevelByAgentId(agentId, level) {
    const entry = get().findByAgentId(agentId);
    if (entry) get().setThinkingLevel(entry.id, level);
  },

  setTitle(sessionId, title) {
    set((s) => {
      const entry = s.sessions[sessionId];
      if (!entry) return s;
      return { sessions: { ...s.sessions, [sessionId]: { ...entry, title } } };
    });
  },

  setCwd(sessionId, cwd) {
    set((s) => {
      const entry = s.sessions[sessionId];
      if (!entry) return s;
      return { sessions: { ...s.sessions, [sessionId]: { ...entry, cwd } } };
    });
  },

  applyStreamEvent(sessionId, event, meta) {
    set((s) => {
      const entry = s.sessions[sessionId];
      if (!entry) return s;
      const timeline = applyLive(entry.timeline, event, meta);
      if (timeline === entry.timeline) return s; // an event the window already holds
      const hasHistory = entry.hasHistory || event.kind === "user_message";
      return { sessions: { ...s.sessions, [sessionId]: { ...entry, timeline, hasHistory } } };
    });
  },

  applySnapshot(sessionId, snapshot) {
    set((s) => {
      const entry = s.sessions[sessionId];
      if (!entry) return s;
      const timeline = fromSnapshot(snapshot, entry.timeline.rows.filter(isPendingUserRow));
      const hasHistory = entry.hasHistory || snapshot.items.length > 0;
      return { sessions: { ...s.sessions, [sessionId]: { ...entry, timeline, hasHistory } } };
    });
  },

  prependPage(sessionId, page, before) {
    const entry = get().sessions[sessionId];
    if (!entry) return "stale";
    const result = prependPageToWindow(entry.timeline, page, before);
    if (result.stale) return "stale";
    set((s) => ({
      sessions: { ...s.sessions, [sessionId]: { ...entry, timeline: result.window } },
    }));
    return "applied";
  },

  markHasHistory(sessionId) {
    set((s) => {
      const entry = s.sessions[sessionId];
      if (!entry || entry.hasHistory) return s;
      return { sessions: { ...s.sessions, [sessionId]: { ...entry, hasHistory: true } } };
    });
  },

  setTitleByAgentId(agentId, title) {
    const entry = get().findByAgentId(agentId);
    if (entry) get().setTitle(entry.id, title);
  },

  addOptimisticUserMessage(sessionId, clientMessageId, text, images, queued) {
    set((s) => {
      const entry = s.sessions[sessionId];
      if (!entry) return s;
      const timeline = addOptimisticUserMessageToTimeline(
        entry.timeline,
        clientMessageId,
        text,
        images,
        queued,
        new Date().toISOString(),
      );
      return { sessions: { ...s.sessions, [sessionId]: { ...entry, timeline } } };
    });
  },

  markUserMessageFailed(sessionId, clientMessageId) {
    set((s) => {
      const entry = s.sessions[sessionId];
      if (!entry) return s;
      const timeline = markUserMessageFailedInTimeline(entry.timeline, clientMessageId);
      return { sessions: { ...s.sessions, [sessionId]: { ...entry, timeline } } };
    });
  },

  activate(sessionId) {
    set({ activeSessionId: sessionId });
  },

  remove(sessionId) {
    set((s) => {
      const { [sessionId]: _removed, ...rest } = s.sessions;
      const order = s.order.filter((id) => id !== sessionId);
      const activeSessionId =
        s.activeSessionId === sessionId ? (order[0] ?? null) : s.activeSessionId;
      return { sessions: rest, order, activeSessionId };
    });
  },

  findByAgentId(agentId) {
    return Object.values(get().sessions).find((s) => s.agentId === agentId);
  },
}));
