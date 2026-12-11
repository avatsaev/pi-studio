import {
  steerForceRequestSchema,
  steerRetractRequestSchema,
  type ImageAttachment,
} from "@av-pi-studio/protocol";

import type { Logger } from "../logging/logger.js";
import type { HandlerRegistry } from "../ws/router.js";
import type { Session } from "../ws/session.js";
import type { AgentManager } from "./agent-manager.js";
import type { AgentService } from "./agent-service.js";
import { appendStreamEvent } from "./agent-service.js";
import type { AgentStreamSubscriptions } from "./agent-stream-subscriptions.js";
import type { AgentSession } from "./provider-contract.js";
import {
  placeEntries,
  type QueueLists,
  type QueueOwners,
  type QueuedMessage,
  type SteeringQueue,
} from "./steering-queue.js";
import type { AgentTimelineStore } from "./timeline-store.js";

/**
 * Edit and Send now (features/steering-queue-controls.md § Behavior, S1–S3, S8–S11, S14, S16):
 * `steer_retract_request` takes one queued message back, `steer_force_request` cancels the running
 * turn and sends a queued message as a new prompt. Pi's queue can only be emptied as a whole
 * (`clear_queue`), so both clear it and put every other message back, in order, into its own queue.
 * Each runs through the agent's queue copy (`manager.queues`): one change at a time per agent, and
 * Pi's `queue_update` events are held until it ends, so no client sees the queue empty meanwhile.
 */

/** How long a force waits for the canceled turn to release the agent (S10). */
export const FORCE_CANCEL_TIMEOUT_MS = 30_000;

export interface SteeringControlsDeps {
  manager: AgentManager;
  service: AgentService;
  /** Who receives each agent's `agent_stream` frames. */
  streams: AgentStreamSubscriptions;
  /** The existing interrupt (`SessionOperationsService.handleInterrupt`). */
  interrupt: (agentId: string) => Promise<unknown>;
  logger?: Pick<Logger, "warn">;
}

type RetractAnswer =
  | { ok: true; text: string; images?: ImageAttachment[] }
  | { ok: false; reason: "not_queued" };

type ForceAnswer =
  | { ok: true }
  | { ok: false; reason: "not_queued" | "compacting" | "cancel_timeout" }
  | { ok: false; reason: "busy"; text: string; images?: ImageAttachment[] };

/** What a change to one agent's queue works on. */
interface Target {
  agentId: string;
  queue: SteeringQueue;
  timeline: AgentTimelineStore | undefined;
}

const isBusy = (error: unknown): boolean =>
  error instanceof Error && error.message.startsWith("busy:");

class SteeringControls {
  constructor(private readonly deps: SteeringControlsDeps) {}

  /** `steer_retract_request`: § Behavior, Edit. */
  async retract(agentId: string, messageId: string): Promise<RetractAnswer> {
    const target = this.open(agentId);
    return target.queue.run(
      async () => {
        const session = this.liveSession(agentId);
        const entry = target.queue.find(messageId);
        if (!session || !entry) return { ok: false, reason: "not_queued" };

        const { lists, owners } = await this.clear(target, session);
        const queued = isQueued(owners, entry);
        await this.putBack(target, session, lists, owners, queued ? entry : undefined);
        if (!queued) return { ok: false, reason: "not_queued" }; // Pi delivered it meanwhile
        this.retractRow(target, entry);
        return { ok: true, text: entry.text, ...(entry.images ? { images: entry.images } : {}) };
      },
      (update) => this.publish(target, update),
    );
  }

  /** `steer_force_request`: § Behavior, Send now (and Send all now, S16: no `messageId`). */
  async force(
    agentId: string,
    messageId: string | undefined,
    getSessions: () => Iterable<Session>,
  ): Promise<ForceAnswer> {
    const target = this.open(agentId);
    const { manager, service } = this.deps;
    return target.queue.run(
      async () => {
        const session = this.liveSession(agentId);
        const missing =
          messageId === undefined ? target.queue.isEmpty : !target.queue.find(messageId);
        if (!session || missing) return { ok: false, reason: "not_queued" };
        if (manager.claimKind(agentId) === "compaction") return { ok: false, reason: "compacting" };

        const { owned, lists, owners } = await this.clear(target, session);
        // The target is the given message, else the oldest one Pi still holds; never an extension's string.
        const forced = owned.find(
          (e) => (messageId === undefined || e.messageId === messageId) && isQueued(owners, e),
        );
        if (!forced) {
          await this.putBack(target, session, lists, owners);
          return { ok: false, reason: "not_queued" };
        }

        if (service.hasTurn(agentId)) {
          await this.deps.interrupt(agentId);
          if (!(await this.released(agentId))) {
            await this.putBack(target, session, lists, owners);
            return { ok: false, reason: "cancel_timeout" };
          }
        }

        let begin: (() => void) | undefined;
        try {
          await service.handleSendPrompt(
            { agentId, prompt: forced.text, images: forced.images },
            getSessions,
            (fn) => {
              begin = fn;
            },
          );
        } catch (error) {
          if (!isBusy(error)) {
            await this.putBack(target, session, lists, owners);
            throw error;
          }
          // Another client's prompt took the agent: the message is out of the queue, in the user's hands.
          this.retractRow(target, forced);
          await this.putBack(target, session, lists, owners, forced);
          return {
            ok: false,
            reason: "busy",
            text: forced.text,
            ...(forced.images ? { images: forced.images } : {}),
          };
        }
        // The old row goes before the turn's rows begin: the prompt adds a new row at the end (S11).
        this.retractRow(target, forced);
        begin?.();
        await this.putBack(target, session, lists, owners, forced);
        return { ok: true };
      },
      (update) => this.publish(target, update),
    );
  }

  /** The agent's queue and timeline; an unknown or archived agent is refused like a send. */
  private open(agentId: string): Target {
    const record = this.deps.manager.get(agentId)?.record;
    if (!record || record.archivedAt) throw new Error(`unknown agent: ${agentId}`);
    return {
      agentId,
      queue: this.deps.manager.queues.of(agentId),
      timeline: this.deps.manager.timelines.get(agentId),
    };
  }

  private liveSession(agentId: string): AgentSession | null | undefined {
    return this.deps.manager.get(agentId)?.session;
  }

  private publish(target: Target, update: Parameters<typeof appendStreamEvent>[2]): void {
    if (target.timeline) {
      appendStreamEvent(target.agentId, target.timeline, update, this.deps.streams);
    }
  }

  /** The message's row leaves the timeline of every window: the agent never reads it. */
  private retractRow(target: Target, entry: QueuedMessage): void {
    if (!target.timeline) return;
    appendStreamEvent(
      target.agentId,
      target.timeline,
      { kind: "user_message_retracted", messageId: entry.messageId },
      this.deps.streams,
    );
  }

  /**
   * Empty Pi's queue, taking the copy's entries (and their echo expectations) out with it. Returns what
   * Pi held and which string of it is which entry. A failure puts the copy back and is passed on.
   */
  private async clear(target: Target, session: AgentSession) {
    const { service } = this.deps;
    const clearQueue = session.clearQueue;
    if (!clearQueue) throw new Error("this provider cannot take a queued message back");
    const owned = target.queue.takeAll();
    for (const e of owned) service.forgetEcho(target.agentId, e.text, e.messageId);
    let lists: QueueLists;
    try {
      lists = await clearQueue.call(session);
    } catch (error) {
      for (const e of owned) {
        service.expectEcho(target.agentId, e.text, e.messageId);
        target.queue.add(e);
      }
      throw error;
    }
    // Pi's `clear_queue` event is recorded before the copy is changed again.
    await service.recorded(target.agentId);
    return { owned, lists, owners: placeEntries(owned, lists) };
  }

  /**
   * Put every string of `lists` back into its own queue, in order, except `skip`. The copy's entries
   * go back with their images and ids (their echo is expected again, no new row); other strings go
   * back as text. A put-back Pi refuses or handles is logged, and an entry's row is retracted.
   */
  private async putBack(
    target: Target,
    session: AgentSession,
    lists: QueueLists,
    owners: QueueOwners,
    skip?: QueuedMessage,
  ): Promise<void> {
    const { service, logger } = this.deps;
    const requeued: QueuedMessage[] = [];
    for (const kind of ["steer", "followUp"] as const) {
      const strings = kind === "steer" ? lists.steering : lists.followUp;
      const entries = kind === "steer" ? owners.steering : owners.followUp;
      const queue = kind === "steer" ? session.steer : session.followUp;
      for (const [i, string] of strings.entries()) {
        const entry = entries[i] ?? undefined;
        if (entry && entry === skip) continue;
        try {
          if (!queue) throw new Error("this provider cannot queue messages");
          const result = await queue.call(
            session,
            entry ? entry.text : string,
            entry?.images ? { images: entry.images } : undefined,
          );
          if (result.disposition === "handled")
            throw new Error("an input hook handled the message");
          if (entry) {
            service.expectEcho(target.agentId, entry.text, entry.messageId);
            requeued.push(entry);
          }
        } catch (error) {
          logger?.warn(
            {
              agentId: target.agentId,
              queue: kind,
              err: error instanceof Error ? error.message : String(error),
            },
            "steering controls: putting a queued message back failed",
          );
          if (entry) this.retractRow(target, entry);
        }
      }
    }
    // Every `queue_update` of the put-back is recorded before the entries rejoin the copy.
    await service.recorded(target.agentId);
    for (const e of requeued) target.queue.add(e);
  }

  /** Whether the agent's claim was released within {@link FORCE_CANCEL_TIMEOUT_MS} (S10). */
  private async released(agentId: string): Promise<boolean> {
    const { manager } = this.deps;
    if (!manager.isClaimed(agentId)) return true;
    const timeout = Promise.withResolvers<boolean>();
    const timer = setTimeout(() => timeout.resolve(false), FORCE_CANCEL_TIMEOUT_MS);
    try {
      return await Promise.race([manager.whenUnclaimed(agentId).then(() => true), timeout.promise]);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Whether `entry` is one of the strings of Pi's lists (it was not delivered meanwhile). */
function isQueued(owners: QueueOwners, entry: QueuedMessage): boolean {
  return owners.steering.includes(entry) || owners.followUp.includes(entry);
}

/**
 * Register `steer_retract_request` and `steer_force_request` (both bootstraps). Outcomes are answers
 * with a closed `reason`; an unknown or archived agent is an `rpc_error`.
 */
export function registerSteeringControlHandlers(
  registry: HandlerRegistry,
  deps: SteeringControlsDeps,
  getSessions: () => Iterable<Session>,
): void {
  const controls = new SteeringControls(deps);

  registry.register("steer_retract_request", async (ctx) => {
    const parsed = steerRetractRequestSchema.safeParse(ctx.message);
    if (!parsed.success) {
      throw new Error(`invalid steer_retract_request: ${parsed.error.message}`);
    }
    const { agentId, messageId } = parsed.data;
    return {
      type: "steer_retract_response",
      agentId,
      ...(await controls.retract(agentId, messageId)),
    };
  });

  registry.register("steer_force_request", async (ctx) => {
    const parsed = steerForceRequestSchema.safeParse(ctx.message);
    if (!parsed.success) {
      throw new Error(`invalid steer_force_request: ${parsed.error.message}`);
    }
    const { agentId, messageId } = parsed.data;
    return {
      type: "steer_force_response",
      agentId,
      ...(await controls.force(agentId, messageId, getSessions)),
    };
  });
}
