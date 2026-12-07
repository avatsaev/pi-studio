import { AGENT_STREAM_SUBSCRIPTIONS_MAX } from "@av-pi-studio/protocol";

import type { Session } from "../ws/session.js";
import type { SessionSubscriptions } from "../ws/session-subscriptions.js";

const KEY_PREFIX = "agent_stream:";

const NO_SESSIONS: readonly Session[] = [];

const keyOf = (agentId: string): string => `${KEY_PREFIX}${agentId}`;

/**
 * Which sessions watch which agent's `agent_stream` frames: an agent's stream goes to its
 * subscribers and nobody else (features/daemon-performance.md § B1, B2). One registry per daemon,
 * shared by the agent service, the session and slash-command operations and the subscribe RPCs.
 *
 * Each subscription is also an entry in the daemon's {@link SessionSubscriptions} under
 * `agent_stream:<agentId>`, so the daemon's per-session cleanup (`disposeSession`, direct and relay
 * sessions alike) removes a closed session from every agent it watched, and the per-session cap
 * counts the entries that registry holds.
 */
export class AgentStreamSubscriptions {
  private readonly byAgent = new Map<string, Set<Session>>();

  constructor(private readonly sessions: SessionSubscriptions) {}

  /** Whether `session` may not watch `agentId`: it holds the cap and is not watching it already. */
  isFull(session: Session, agentId: string): boolean {
    const keys = this.sessions.keysOf(session).filter((key) => key.startsWith(KEY_PREFIX));
    return keys.length >= AGENT_STREAM_SUBSCRIPTIONS_MAX && !keys.includes(keyOf(agentId));
  }

  /**
   * Watch `agentId` from `session`; a repeat leaves one subscription. The caller checks
   * {@link isFull} first.
   */
  subscribe(session: Session, agentId: string): void {
    // `add` disposes the entry it replaces, which takes the session out of the set first.
    this.sessions.add(session, keyOf(agentId), () => this.release(session, agentId));
    let watchers = this.byAgent.get(agentId);
    if (!watchers) {
      watchers = new Set();
      this.byAgent.set(agentId, watchers);
    }
    watchers.add(session);
  }

  /** Stop `session` watching `agentId`. Safe when it was not watching. */
  unsubscribe(session: Session, agentId: string): void {
    this.sessions.remove(session, keyOf(agentId));
  }

  /** The sessions watching `agentId`; empty when none. Not a copy: do not subscribe while iterating. */
  of(agentId: string): Iterable<Session> {
    return this.byAgent.get(agentId) ?? NO_SESSIONS;
  }

  /** How many sessions watch `agentId`. */
  count(agentId: string): number {
    return this.byAgent.get(agentId)?.size ?? 0;
  }

  /** The agent is archived or deleted: every session stops watching it. */
  dropAgent(agentId: string): void {
    const watchers = this.byAgent.get(agentId);
    if (!watchers) return;
    // Each removal takes the session out of `watchers`; deleting the visited entry is safe mid-iteration.
    for (const session of watchers) this.sessions.remove(session, keyOf(agentId));
    this.byAgent.delete(agentId);
  }

  private release(session: Session, agentId: string): void {
    const watchers = this.byAgent.get(agentId);
    if (!watchers) return;
    watchers.delete(session);
    if (watchers.size === 0) this.byAgent.delete(agentId);
  }
}
