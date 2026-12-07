import { describe, expect, it, vi } from "vitest";

import type { AgentRecord } from "../persistence/entity-schemas.js";
import { SessionSubscriptions } from "../ws/session-subscriptions.js";
import { AgentManager } from "./agent-manager.js";
import { AgentStreamSubscriptions } from "./agent-stream-subscriptions.js";
import type { AgentSession } from "./provider-contract.js";
import { TIMELINE_IDLE_EVICT_MS } from "./timeline-registry.js";
import {
  startTimelineSweep,
  TIMELINE_SWEEP_PERIOD_MS,
  timelineIsHeld,
} from "./timeline-eviction-sweep.js";
import type { TimelineRow } from "./timeline-store.js";
import type { Session } from "../ws/session.js";

const NOW = "2026-12-07T10:00:00.000Z";

const ROWS: TimelineRow[] = [
  { epoch: 1, seq: 0, seqEnd: 0, timestamp: NOW, event: { kind: "user_message", text: "hi" } },
];

function record(id: string, persistence = true): AgentRecord {
  return {
    id,
    provider: "mock",
    cwd: "/w",
    createdAt: NOW,
    updatedAt: NOW,
    labels: {},
    lastStatus: "idle",
    ...(persistence
      ? { persistence: { provider: "mock", sessionId: id, nativeHandle: `/f/${id}.jsonl` } }
      : {}),
  };
}

async function rig(records: AgentRecord[]) {
  const at = { ms: 5_000_000 };
  const manager = new AgentManager({
    home: "/unused",
    saveAgent: () => Promise.resolve(),
    loadAllAgents: () => Promise.resolve(records),
    now: () => NOW,
    clock: () => at.ms,
  });
  await manager.recover();
  for (const r of records) manager.timelines.seed(r.id, ROWS);
  const streams = new AgentStreamSubscriptions(new SessionSubscriptions());
  const debug = vi.fn();
  const timers: { fn: () => void; ms: number; stopped: boolean }[] = [];
  const sweep = startTimelineSweep({
    manager,
    streams,
    logger: { debug },
    schedule: (fn, ms) => {
      const timer = { fn, ms, stopped: false };
      timers.push(timer);
      return () => {
        timer.stopped = true;
      };
    },
  });
  /** Moves the clock past the idle period, then runs one pass. */
  const idleThenSweep = (): string[] => {
    at.ms += TIMELINE_IDLE_EVICT_MS;
    return sweep.sweep();
  };
  return { manager, streams, sweep, debug, timers, idleThenSweep };
}

describe("the idle timeline sweep", () => {
  it("runs every minute on a timer it hands back to stop, and logs one debug line per eviction", async () => {
    const { timers, sweep, debug, idleThenSweep } = await rig([record("a"), record("b")]);

    expect(timers).toHaveLength(1);
    expect(timers[0]!.ms).toBe(TIMELINE_SWEEP_PERIOD_MS);
    expect(idleThenSweep().toSorted()).toEqual(["a", "b"]);
    expect(debug).toHaveBeenCalledTimes(2);
    expect(debug).toHaveBeenCalledWith({ agentId: "a" }, "idle timeline evicted");
    sweep.stop();
    expect(timers[0]!.stopped).toBe(true);
  });

  it("drops the store of an agent with no session, subscriber or claim", async () => {
    const { manager, idleThenSweep } = await rig([record("a")]);
    const before = manager.timelines.get("a")!.id;

    expect(idleThenSweep()).toEqual(["a"]);

    expect(manager.timelines.get("a")).toBeUndefined();
    manager.timelines.seed("a", ROWS);
    expect(manager.timelines.get("a")!.id).not.toBe(before);
  });

  it("keeps the store of an agent with a stream subscriber", async () => {
    const { manager, streams, idleThenSweep } = await rig([record("a")]);
    const watcher = { id: "w" } as unknown as Session;
    streams.subscribe(watcher, "a");

    expect(idleThenSweep()).toEqual([]);
    expect(manager.timelines.get("a")).toBeDefined();

    streams.unsubscribe(watcher, "a");
    expect(idleThenSweep()).toEqual(["a"]);
  });

  it("keeps the store of an agent with a live session", async () => {
    const { manager, idleThenSweep } = await rig([record("a")]);
    manager.attachSession("a", {
      onExit: () => {},
      close: () => Promise.resolve(),
    } as unknown as AgentSession);

    expect(idleThenSweep()).toEqual([]);
  });

  it("keeps the store of an agent that holds a claim, and of one whose session is spawning", async () => {
    const { manager, idleThenSweep } = await rig([record("claimed"), record("spawning")]);
    const release = manager.claim("claimed", "turn");
    void manager.spawnOnce("spawning", () => new Promise<AgentSession>(() => {}));

    expect(idleThenSweep()).toEqual([]);

    release();
    expect(idleThenSweep()).toEqual(["claimed"]);
  });

  it("keeps the store of an agent with no persistence handle: nothing could rebuild it", async () => {
    const { manager, idleThenSweep } = await rig([record("draft", false)]);

    expect(idleThenSweep()).toEqual([]);
    expect(manager.timelines.get("draft")).toBeDefined();
  });

  it("holds nothing for an agent the manager does not know", async () => {
    const { manager, streams } = await rig([]);
    expect(timelineIsHeld({ manager, streams }, "gone")).toBe(false);
  });
});
