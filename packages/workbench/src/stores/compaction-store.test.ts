import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PiStudioClient } from "@av-pi-studio/client";
import { useConnectionStore } from "../lib/connection/connection-store.js";
import { useSessionStore, type SessionEntry } from "./session-store.js";
import { useStatsStore } from "./stats-store.js";
import { applyLive, EMPTY_WINDOW } from "../timeline/window.js";
import { useCompactionStore } from "./compaction-store.js";

interface Fake {
  compact: ReturnType<typeof vi.fn>;
  interrupt: ReturnType<typeof vi.fn>;
  shake: ReturnType<typeof vi.fn>;
}

function install(opts: {
  compactionEvents: boolean;
  compact?: Fake["compact"];
  shake?: Fake["shake"];
}): Fake {
  const fake: Fake = {
    compact:
      opts.compact ??
      vi
        .fn()
        .mockResolvedValue({ summary: "s", tokensBefore: 168_000, estimatedTokensAfter: 14_000 }),
    interrupt: vi.fn().mockResolvedValue(undefined),
    shake: opts.shake ?? vi.fn().mockResolvedValue({ outcome: "shaken", regions: 12 }),
  };
  useConnectionStore.setState({
    status: "open",
    client: { agent: () => fake } as unknown as PiStudioClient,
    serverInfo: { features: opts.compactionEvents ? { compactionEvents: true } : {} } as never,
  });
  return fake;
}

function session(over: Partial<SessionEntry> = {}): SessionEntry {
  return {
    id: "s1",
    agentId: "a1",
    title: "t",
    status: "idle",
    cwd: "/w",
    timeline: EMPTY_WINDOW,
    hasHistory: false,
    ...over,
  };
}

beforeEach(() => {
  useCompactionStore.setState({
    pendingBySession: {},
    shakingBySession: {},
    lastErrorBySession: {},
  });
  useStatsStore.setState({ bySession: {} });
  useSessionStore.setState({ sessions: { s1: session() }, order: ["s1"], activeSessionId: "s1" });
});

describe("compactSession preconditions", () => {
  it("refuses without sending when disconnected, agentless, running, or already compacting", async () => {
    const fake = install({ compactionEvents: true });
    const store = useCompactionStore.getState();

    useConnectionStore.setState({ status: "closed" });
    expect(await store.compactSession("s1")).toEqual({ ok: false, reason: "disconnected" });
    useConnectionStore.setState({ status: "open" });

    useSessionStore.setState({ sessions: { s1: session({ agentId: null }) } });
    expect(await store.compactSession("s1")).toEqual({ ok: false, reason: "no-agent" });

    useSessionStore.setState({ sessions: { s1: session({ status: "running" }) } });
    expect(await store.compactSession("s1")).toEqual({ ok: false, reason: "running" });

    const started = applyLive(EMPTY_WINDOW, {
      kind: "compaction",
      compactionId: "c1",
      phase: "started",
    });
    useSessionStore.setState({ sessions: { s1: session({ timeline: started }) } });
    expect(await store.compactSession("s1")).toEqual({ ok: false, reason: "compacting" });

    expect(fake.compact).not.toHaveBeenCalled();
  });

  it("a second call while the first RPC is in flight is refused; only one request is sent", async () => {
    let release!: (v: unknown) => void;
    const fake = install({
      compactionEvents: true,
      compact: vi.fn().mockReturnValue(new Promise((r) => (release = r))),
    });
    const first = useCompactionStore.getState().compactSession("s1", "focus");
    expect(useCompactionStore.getState().pendingBySession["s1"]).toBe(true);
    expect(await useCompactionStore.getState().compactSession("s1")).toEqual({
      ok: false,
      reason: "compacting",
    });
    release({ summary: "s", tokensBefore: 1 });
    expect(await first).toEqual({ ok: true });
    expect(fake.compact).toHaveBeenCalledTimes(1);
    expect(fake.compact).toHaveBeenCalledWith("focus");
  });
});

describe("shakeSession", () => {
  it("refuses with the compact preconditions and sends nothing", async () => {
    const fake = install({ compactionEvents: true });
    const store = useCompactionStore.getState();

    useConnectionStore.setState({ status: "closed" });
    expect(await store.shakeSession("s1")).toEqual({ ok: false, reason: "disconnected" });
    useConnectionStore.setState({ status: "open" });
    useSessionStore.setState({ sessions: { s1: session({ agentId: null }) } });
    expect(await store.shakeSession("s1")).toEqual({ ok: false, reason: "no-agent" });
    useSessionStore.setState({ sessions: { s1: session({ status: "running" }) } });
    expect(await store.shakeSession("s1")).toEqual({ ok: false, reason: "running" });
    useSessionStore.setState({ sessions: { s1: session() } });
    useCompactionStore.setState({ pendingBySession: { s1: true } });
    expect(await store.shakeSession("s1")).toEqual({ ok: false, reason: "compacting" });

    expect(fake.shake).not.toHaveBeenCalled();
  });

  it("marks the session pending and shaking while the RPC runs, refuses a compact meanwhile, and clears both", async () => {
    let release!: (v: unknown) => void;
    const fake = install({
      compactionEvents: true,
      shake: vi.fn().mockReturnValue(new Promise((r) => (release = r))),
    });
    const pending = useCompactionStore.getState().shakeSession("s1");
    expect(useCompactionStore.getState().pendingBySession["s1"]).toBe(true);
    expect(useCompactionStore.getState().shakingBySession["s1"]).toBe(true);
    expect(await useCompactionStore.getState().compactSession("s1")).toEqual({
      ok: false,
      reason: "compacting",
    });
    release({ outcome: "nothing_to_shake", tokensBefore: 1000 });
    expect(await pending).toEqual({ ok: true, outcome: "nothing_to_shake" });
    expect(useCompactionStore.getState().pendingBySession).toEqual({});
    expect(useCompactionStore.getState().shakingBySession).toEqual({});
    expect(fake.shake).toHaveBeenCalledTimes(1);
  });

  it("a failure stores the daemon's message and clears the flags", async () => {
    install({ compactionEvents: true, shake: vi.fn().mockRejectedValue(new Error("busy")) });
    expect(await useCompactionStore.getState().shakeSession("s1")).toEqual({
      ok: false,
      reason: "failed",
      message: "busy",
    });
    expect(useCompactionStore.getState().lastErrorBySession["s1"]).toBe("busy");
    expect(useCompactionStore.getState().pendingBySession).toEqual({});
  });
});

describe("compactSession outcome", () => {
  it("clears pending on success", async () => {
    install({ compactionEvents: true });
    await useCompactionStore.getState().compactSession("s1");
    expect(useCompactionStore.getState().pendingBySession).toEqual({});
  });

  it("clears pending on failure and stores the daemon's message verbatim", async () => {
    install({
      compactionEvents: true,
      compact: vi.fn().mockRejectedValue(new Error("Nothing to compact (session too small)")),
    });
    const result = await useCompactionStore.getState().compactSession("s1");
    expect(result).toEqual({
      ok: false,
      reason: "failed",
      message: "Nothing to compact (session too small)",
    });
    expect(useCompactionStore.getState().pendingBySession).toEqual({});
    expect(useCompactionStore.getState().lastErrorBySession["s1"]).toBe(
      "Nothing to compact (session too small)",
    );
  });

  it("a new attempt clears the previous error", async () => {
    useCompactionStore.setState({ lastErrorBySession: { s1: "old" } });
    install({ compactionEvents: true });
    await useCompactionStore.getState().compactSession("s1");
    expect(useCompactionStore.getState().lastErrorBySession).toEqual({});
  });

  it("without compactionEvents, the response's estimate is written to stats", async () => {
    useStatsStore.getState().setStats("s1", { contextWindow: 200_000, contextPercent: 84 });
    install({ compactionEvents: false });
    await useCompactionStore.getState().compactSession("s1");
    expect(useStatsStore.getState().bySession["s1"]).toMatchObject({
      contextTokens: 14_000,
      contextPercent: 7,
      contextEstimated: true,
    });
  });

  it("with compactionEvents, the response does not write stats (the live event already did)", async () => {
    install({ compactionEvents: true });
    await useCompactionStore.getState().compactSession("s1");
    expect(useStatsStore.getState().bySession["s1"]).toBeUndefined();
  });
});

describe("cancelCompaction", () => {
  it("interrupts the session's agent", async () => {
    const fake = install({ compactionEvents: true });
    await useCompactionStore.getState().cancelCompaction("s1");
    expect(fake.interrupt).toHaveBeenCalledTimes(1);
  });

  it("turns the rejection Pi raises after an abort into `canceled`, with no inline error", async () => {
    let reject!: (e: Error) => void;
    const fake = install({
      compactionEvents: true,
      compact: vi.fn().mockReturnValue(new Promise((_, r) => (reject = r))),
    });
    const running = useCompactionStore.getState().compactSession("s1");
    await useCompactionStore.getState().cancelCompaction("s1");
    expect(fake.interrupt).toHaveBeenCalledTimes(1);
    reject(new Error("Turn prefix summarization failed: This operation was aborted"));
    expect(await running).toEqual({ ok: false, reason: "canceled" });
    expect(useCompactionStore.getState().lastErrorBySession).toEqual({});
    expect(useCompactionStore.getState().pendingBySession).toEqual({});
  });

  it("does not let a cancel with nothing in flight reclassify the next real failure", async () => {
    install({ compactionEvents: true, compact: vi.fn().mockRejectedValue(new Error("boom")) });
    await useCompactionStore.getState().cancelCompaction("s1");
    expect(await useCompactionStore.getState().compactSession("s1")).toEqual({
      ok: false,
      reason: "failed",
      message: "boom",
    });
  });
});
