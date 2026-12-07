import type { WebSocket } from "ws";

import { AgentStreamSubscriptions } from "../agent/agent-stream-subscriptions.js";
import { Session } from "../ws/session.js";
import { SessionSubscriptions } from "../ws/session-subscriptions.js";

/** An `AgentStreamSubscriptions` nobody is subscribed to: every stream event is only recorded. */
export function noStreams(): AgentStreamSubscriptions {
  return new AgentStreamSubscriptions(new SessionSubscriptions());
}

/** Every agent's subscribers: one session that receives every frame, whichever agent it is for. */
class WatchAllStreams extends AgentStreamSubscriptions {
  constructor(private readonly watcher: Session) {
    super(new SessionSubscriptions());
  }

  override of(): Iterable<Session> {
    return [this.watcher];
  }

  override count(): number {
    return 1;
  }
}

/**
 * Subscribers for a service under test that has no real sessions: one session is subscribed to
 * every agent, including ones not created yet, and each envelope it receives (parsed) goes to
 * `onEnvelope` in send order. Tests only.
 */
export function watchAllStreams(
  onEnvelope: (envelope: unknown) => void = () => {},
): AgentStreamSubscriptions {
  const socket = { send: (text: string) => onEnvelope(JSON.parse(text)) } as unknown as WebSocket;
  const watcher = new Session({
    id: "stream-sink",
    clientId: "stream-sink",
    clientType: "cli",
    capabilities: {},
    socket,
  });
  return new WatchAllStreams(watcher);
}
