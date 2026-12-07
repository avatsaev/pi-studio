import { describe, expect, it } from "vitest";

import type { AgentStreamEvent } from "@av-pi-studio/protocol";

import { TIMELINE_IDLE_EVICT_MS, TimelineRegistry } from "./timeline-registry.js";
import type { TimelineRow } from "./timeline-store.js";

const NOW = "2026-06-11T12:00:00.000Z";

function row(seq: number, epoch = 1): TimelineRow {
  return {
    epoch,
    seq,
    seqEnd: seq,
    timestamp: NOW,
    event: { kind: "turn_started" } as AgentStreamEvent,
  };
}

describe("TimelineRegistry.reset (fork resync)", () => {
  it("replaces rows on an agent that already has a populated in-memory store, unlike seed", () => {
    const timelines = new TimelineRegistry();
    const agentId = "reset-populated";
    timelines.seed(agentId, [row(0), row(1)]);
    expect(timelines.get(agentId)?.rowCount()).toBe(2);

    // seed is a no-op once a store exists — demonstrating the contrast reset exists to fix.
    timelines.seed(agentId, [row(0), row(1), row(2)]);
    expect(timelines.get(agentId)?.rowCount()).toBe(2);

    // reset unconditionally replaces it.
    timelines.reset(agentId, [row(9)]);
    expect(timelines.get(agentId)?.rowCount()).toBe(1);
    expect(timelines.get(agentId)?.allRows()).toEqual([row(9)]);
  });

  it("empties the store without throwing when given an empty rows array", () => {
    const timelines = new TimelineRegistry();
    timelines.seed("reset-empty", [row(0)]);
    expect(() => timelines.reset("reset-empty", [])).not.toThrow();
    expect(timelines.get("reset-empty")?.rowCount()).toBe(0);
  });

  it("creates a store if none exists yet", () => {
    const timelines = new TimelineRegistry();
    expect(timelines.get("reset-fresh")).toBeUndefined();
    timelines.reset("reset-fresh", [row(0)]);
    expect(timelines.get("reset-fresh")?.rowCount()).toBe(1);
  });

  it("next epoch/seq numbering continues from the installed rows' maximum", () => {
    const timelines = new TimelineRegistry();
    timelines.reset("reset-continuation", [row(0, 2), row(1, 2)]);
    const timeline = timelines.get("reset-continuation");
    timeline?.startEpoch();
    const appended = timeline?.append({ kind: "turn_completed" } as AgentStreamEvent);
    expect(appended?.epoch).toBe(3);
    expect(appended?.seq).toBe(2);
  });
});

describe("TimelineRegistry.evict", () => {
  it("drops only the named agent's store", () => {
    const timelines = new TimelineRegistry();
    timelines.seed("a", [row(0)]);
    timelines.seed("b", [row(0)]);

    timelines.evict("a");

    expect(timelines.get("a")).toBeUndefined();
    expect(timelines.get("b")?.rowCount()).toBe(1);
    expect(timelines.size).toBe(1);
  });

  it("is a no-op for an agent with no store", () => {
    const timelines = new TimelineRegistry();
    expect(() => timelines.evict("never-had-one")).not.toThrow();
    expect(timelines.size).toBe(0);
  });
});

/** A load the test finishes by hand. */
function gatedLoad(): {
  load: () => Promise<TimelineRow[]>;
  calls: () => number;
  finish: (rows: TimelineRow[]) => void;
  fail: (error: Error) => void;
} {
  let calls = 0;
  const gate = Promise.withResolvers<TimelineRow[]>();
  return {
    load: () => {
      calls++;
      return gate.promise;
    },
    calls: () => calls,
    finish: gate.resolve,
    fail: gate.reject,
  };
}

describe("TimelineRegistry.seedOnce", () => {
  it("reads once for callers that arrive while a read is in flight, and installs one store", async () => {
    const timelines = new TimelineRegistry();
    const gated = gatedLoad();

    const first = timelines.seedOnce("a", gated.load);
    const second = timelines.seedOnce("a", gated.load);
    expect(timelines.isSeeding("a")).toBe(true);
    gated.finish([row(0), row(1)]);
    await Promise.all([first, second]);

    expect(gated.calls()).toBe(1);
    expect(timelines.get("a")?.rowCount()).toBe(2);
    expect(timelines.isSeeding("a")).toBe(false);
  });

  it("does not read for an agent that has a store", async () => {
    const timelines = new TimelineRegistry();
    timelines.seed("a", [row(0)]);
    const gated = gatedLoad();

    await timelines.seedOnce("a", gated.load);

    expect(gated.calls()).toBe(0);
  });

  it("installs no store for no rows", async () => {
    const timelines = new TimelineRegistry();
    await timelines.seedOnce("a", () => Promise.resolve([]));
    expect(timelines.get("a")).toBeUndefined();
  });

  it("leaves no store when the read fails, rejects every waiter and reads again next time", async () => {
    const timelines = new TimelineRegistry();
    const gated = gatedLoad();
    const first = timelines.seedOnce("a", gated.load);
    const second = timelines.seedOnce("a", gated.load);
    gated.fail(new Error("worker died"));

    await expect(first).rejects.toThrow("worker died");
    await expect(second).rejects.toThrow("worker died");
    expect(timelines.get("a")).toBeUndefined();
    expect(timelines.isSeeding("a")).toBe(false);

    await timelines.seedOnce("a", () => Promise.resolve([row(0)]));
    expect(timelines.get("a")?.rowCount()).toBe(1);
  });

  it("installs nothing when the agent was evicted while the read ran", async () => {
    const timelines = new TimelineRegistry();
    const gated = gatedLoad();
    const seeding = timelines.seedOnce("a", gated.load);

    timelines.evict("a");
    gated.finish([row(0)]);
    await seeding;

    expect(timelines.get("a")).toBeUndefined();
    expect(timelines.size).toBe(0);
  });

  it("keeps a store a fork reset installed while the read ran", async () => {
    const timelines = new TimelineRegistry();
    const gated = gatedLoad();
    const seeding = timelines.seedOnce("a", gated.load);

    timelines.reset("a", [row(9)]);
    gated.finish([row(0), row(1), row(2)]);
    await seeding;

    expect(timelines.get("a")?.allRows()).toEqual([row(9)]);
  });
});

/** A registry on a clock the test moves. */
function timed(): { timelines: TimelineRegistry; at: { ms: number } } {
  const at = { ms: 1_000_000 };
  return { timelines: new TimelineRegistry({ clock: () => at.ms }), at };
}
const nobody = (): boolean => false;

describe("TimelineRegistry.evictIdle", () => {
  it("drops a store unused for 10 minutes, and not one second before", () => {
    const { timelines, at } = timed();
    timelines.seed("a", [row(0)]);

    at.ms += TIMELINE_IDLE_EVICT_MS - 1;
    expect(timelines.evictIdle(nobody)).toEqual([]);
    expect(timelines.get("a")).toBeDefined();

    at.ms += 1;
    expect(timelines.evictIdle(nobody)).toEqual(["a"]);
    expect(timelines.get("a")).toBeUndefined();
  });

  it("counts a page, an append and a fork reset as use", () => {
    const { timelines, at } = timed();
    timelines.seed("paged", [row(0)]);
    timelines.seed("appended", [row(0)]);
    timelines.seed("reset", [row(0)]);
    timelines.seed("idle", [row(0)]);

    at.ms += TIMELINE_IDLE_EVICT_MS - 1000;
    timelines.get("paged")!.page({ direction: "before", limit: 10 });
    timelines.get("appended")!.append({ kind: "turn_started" } as AgentStreamEvent);
    timelines.reset("reset", [row(5)]);
    at.ms += 1000;

    expect(timelines.evictIdle(nobody)).toEqual(["idle"]);
    expect(timelines.size).toBe(3);
  });

  it("never drops a held agent's store, and starts its idle time when the holder leaves", () => {
    const { timelines, at } = timed();
    timelines.seed("a", [row(0)]);
    let held = true;

    at.ms += 3 * TIMELINE_IDLE_EVICT_MS;
    expect(timelines.evictIdle(() => held)).toEqual([]);

    held = false;
    at.ms += TIMELINE_IDLE_EVICT_MS - 1;
    expect(timelines.evictIdle(() => held)).toEqual([]);
    at.ms += 1;
    expect(timelines.evictIdle(() => held)).toEqual(["a"]);
  });

  it("leaves the store of an agent whose seed is in flight", async () => {
    const { timelines, at } = timed();
    const gate = Promise.withResolvers<TimelineRow[]>();
    const seeding = timelines.seedOnce("a", () => gate.promise);
    timelines.reset("a", [row(2)]); // a fork's store exists while the seed is still running
    expect(timelines.isSeeding("a")).toBe(true);

    at.ms += 2 * TIMELINE_IDLE_EVICT_MS;
    expect(timelines.evictIdle(nobody)).toEqual([]);

    gate.resolve([]);
    await seeding;
  });

  it("gives a rebuilt store a new id", () => {
    const { timelines, at } = timed();
    timelines.seed("a", [row(0)]);
    const before = timelines.get("a")!.id;

    at.ms += TIMELINE_IDLE_EVICT_MS;
    timelines.evictIdle(nobody);
    timelines.seed("a", [row(0)]);

    expect(timelines.get("a")!.id).not.toBe(before);
  });
});
