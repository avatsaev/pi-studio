import {
  agentStreamSubscribeRequestSchema,
  agentStreamUnsubscribeRequestSchema,
  type AgentStreamSubscribeRefusal,
} from "@av-pi-studio/protocol";

import type { HandlerRegistry } from "../ws/router.js";
import type { AgentManager } from "./agent-manager.js";
import { sendEphemeralStreamEvent, timelineFor } from "./agent-service.js";
import type { AgentStreamSubscriptions } from "./agent-stream-subscriptions.js";
import type { AgentClient } from "./provider-contract.js";
import type { AgentTimelineStore } from "./timeline-store.js";

export interface AgentStreamHandlerDeps {
  manager: AgentManager;
  resolveClient: (provider: string) => AgentClient;
  streams: AgentStreamSubscriptions;
  now?: () => string;
}

/**
 * The subscribe answer for `store`: `unchanged` when `known` names this store and its last
 * sequence number, otherwise the newest `limit` projected items. `seqEnd` is the store's last
 * sequence number either way (`null` with no row). A page of no row (limit 0, or an empty store)
 * starts at the sequence number after the last row, so a `before` fetch from `seqStart` reads the
 * tail.
 */
function subscribeAnswer(
  agentId: string,
  store: AgentTimelineStore,
  limit: number,
  known: { timelineId: string; seqEnd: number | null } | undefined,
): Record<string, unknown> {
  const seqEnd = store.lastSeq();
  const head = { type: "agent_stream_subscribe_response", ok: true, agentId, timelineId: store.id };
  if (known && known.timelineId === store.id && known.seqEnd === seqEnd) {
    return { ...head, seqEnd, unchanged: true };
  }
  const page = limit > 0 ? store.page({ direction: "before", limit }) : undefined;
  if (page && page.items.length > 0) {
    return {
      ...head,
      items: page.items,
      seqStart: page.seqStart,
      seqEnd,
      hasOlder: page.hasOlder,
    };
  }
  return {
    ...head,
    items: [],
    seqStart: seqEnd === null ? 0 : seqEnd + 1,
    seqEnd,
    hasOlder: seqEnd !== null,
  };
}

/** No record, or an archived one: nothing to subscribe to. */
function isGone(manager: AgentManager, agentId: string): boolean {
  const record = manager.get(agentId)?.record;
  return !record || Boolean(record.archivedAt);
}

const refusal = (error: AgentStreamSubscribeRefusal): Record<string, unknown> => ({
  type: "agent_stream_subscribe_response",
  ok: false,
  error,
});

/**
 * `agent_stream_subscribe_request` / `agent_stream_unsubscribe_request` (features/daemon-performance.md
 * § B2). A session receives an agent's `agent_stream` frames only while it is subscribed to it.
 *
 * Subscribing seeds the agent's timeline store from the provider's history (an empty store for a
 * live agent that has none; the read is asynchronous), then — in one synchronous step, checks
 * repeated — sends the answer and registers the session. The handler sends the answer itself rather than returning it: the router would send it a
 * turn of the microtask queue later, and a frame recorded in between would reach the session first.
 * So the answer is on the wire before any frame of the subscription, and the page plus the frames
 * after it hold every recorded row exactly once. A refusal (`not_found`: no record or an archived
 * agent; `too_many_subscriptions`) is a domain answer, never an `rpc_error`, and registers nothing.
 * When the agent's queue shows a message (`manager.queues`), the new subscriber gets that one
 * `queue_update`, ids included, right after the answer: the queue is not part of the page.
 */
export function registerAgentStreamHandlers(
  registry: HandlerRegistry,
  deps: AgentStreamHandlerDeps,
): void {
  registry.register("agent_stream_subscribe_request", async (ctx) => {
    const parsed = agentStreamSubscribeRequestSchema.safeParse(ctx.message);
    if (!parsed.success) {
      throw new Error(`invalid agent_stream_subscribe_request: ${parsed.error.message}`);
    }
    const { agentId, limit = 0, known } = parsed.data;
    if (isGone(deps.manager, agentId)) return refusal("not_found");
    if (deps.streams.isFull(ctx.session, agentId)) return refusal("too_many_subscriptions");

    let store: AgentTimelineStore;
    try {
      store = await timelineFor(deps, agentId);
    } catch (error) {
      if (isGone(deps.manager, agentId)) return refusal("not_found");
      throw error;
    }
    // The seed yielded: the agent may be archived, the session closed or full meanwhile. From here
    // to the registration nothing yields.
    if (isGone(deps.manager, agentId)) return refusal("not_found");
    if (!ctx.session.isOpen) return undefined;
    if (deps.streams.isFull(ctx.session, agentId)) return refusal("too_many_subscriptions");
    const answer = {
      ...subscribeAnswer(agentId, store, limit, known),
      ...(ctx.requestId !== undefined ? { requestId: ctx.requestId } : {}),
    };
    ctx.session.send({ type: "session", message: answer });
    deps.streams.subscribe(ctx.session, agentId);
    // The queue is not part of the page: a connection that joins while messages are queued is told.
    const queued = deps.manager.queues.peek(agentId)?.shown();
    if (queued) sendEphemeralStreamEvent(ctx.session, agentId, queued);
    return undefined;
  });

  registry.register("agent_stream_unsubscribe_request", (ctx) => {
    const parsed = agentStreamUnsubscribeRequestSchema.safeParse(ctx.message);
    if (!parsed.success) {
      throw new Error(`invalid agent_stream_unsubscribe_request: ${parsed.error.message}`);
    }
    deps.streams.unsubscribe(ctx.session, parsed.data.agentId);
    return { type: "agent_stream_unsubscribe_response", ok: true };
  });
}
