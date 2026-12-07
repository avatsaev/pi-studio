import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PiStudioClient } from "@av-pi-studio/client";
import { useSessionStore } from "../../stores/session-store.js";
import { EMPTY_WINDOW, type WindowSnapshot } from "../../timeline/window.js";
import {
  OLDER_PAGE_TRIGGER_PX,
  loadOlderPage,
  shouldRequestOlderPage,
  type OlderPageDecisionInput,
} from "./older-pages.js";

const near: OlderPageDecisionInput = {
  scrollTop: 100,
  clientHeight: 800,
  hasOlder: true,
  status: "idle",
};

describe("shouldRequestOlderPage", () => {
  it("requests near the top when there are older rows", () => {
    expect(shouldRequestOlderPage(near)).toBe(true);
    expect(shouldRequestOlderPage({ ...near, scrollTop: 0 })).toBe(true);
    expect(shouldRequestOlderPage({ ...near, scrollTop: OLDER_PAGE_TRIGGER_PX })).toBe(true);
  });

  it("does not request away from the top", () => {
    expect(shouldRequestOlderPage({ ...near, scrollTop: OLDER_PAGE_TRIGGER_PX + 1 })).toBe(false);
    expect(shouldRequestOlderPage({ ...near, scrollTop: 12_000 })).toBe(false);
  });

  it("never requests without older rows", () => {
    expect(shouldRequestOlderPage({ ...near, hasOlder: false })).toBe(false);
  });

  it("never requests twice at once, and does not loop after a failure", () => {
    expect(shouldRequestOlderPage({ ...near, status: "loading" })).toBe(false);
    expect(shouldRequestOlderPage({ ...near, status: "failed" })).toBe(false);
  });

  it("does not request from a hidden tab, whose scroller reads 0 everywhere", () => {
    expect(shouldRequestOlderPage({ ...near, scrollTop: 0, clientHeight: 0 })).toBe(false);
  });
});

// ---------------------------------------------------------------------------

const TIME = "2026-12-07T10:00:00.000Z";
const user = (seq: number, text: string) => ({
  kind: "other" as const,
  sourceSeq: seq,
  timestamp: TIME,
  event: { kind: "user_message" as const, messageId: `u${seq}`, text },
});

function snapshot(overrides: Partial<WindowSnapshot> = {}): WindowSnapshot {
  return {
    timelineId: "tl-1",
    items: [user(4, "four"), user(5, "five")],
    seqStart: 4,
    seqEnd: 5,
    hasOlder: true,
    ...overrides,
  };
}

interface FakeDaemon {
  client: PiStudioClient;
  fetch: ReturnType<typeof vi.fn>;
  subscribe: ReturnType<typeof vi.fn>;
}

/** `fetch` answers with `answer(call)`; `subscribe` answers a snapshot to `onSnapshot`. */
function fakeDaemon(
  answer: () => Promise<unknown>,
  refresh: WindowSnapshot = snapshot({ timelineId: "tl-2" }),
): FakeDaemon {
  const fetch = vi.fn(answer);
  const subscribe = vi.fn(
    (_handler: unknown, opts: { onSnapshot?: (snapshot: WindowSnapshot) => void }) => {
      opts.onSnapshot?.(refresh);
      return { ready: Promise.resolve(), unsubscribe: vi.fn() };
    },
  );
  const client = {
    agent: () => ({ timeline: { fetch, subscribe } }),
  } as unknown as PiStudioClient;
  return { client, fetch, subscribe };
}

function olderPage(overrides: Record<string, unknown> = {}) {
  return {
    timelineId: "tl-1",
    items: [user(2, "two"), user(3, "three")],
    seqStart: 2,
    seqEnd: 3,
    hasOlder: false,
    ...overrides,
  };
}

const texts = () =>
  (useSessionStore.getState().sessions["s1"]?.timeline.rows ?? []).map((r) =>
    r.kind === "user" ? r.text : r.kind,
  );

beforeEach(() => {
  useSessionStore.setState({ sessions: {}, order: [], activeSessionId: null });
  useSessionStore.getState().hydrate({
    id: "s1",
    agentId: "a1",
    title: "Chat",
    status: "idle",
    cwd: "/w",
    timeline: EMPTY_WINDOW,
    hasHistory: true,
  });
  useSessionStore.getState().applySnapshot("s1", snapshot());
});

describe("loadOlderPage", () => {
  it("asks for the 100 items before the window's first row and puts them above it", async () => {
    const daemon = fakeDaemon(() => Promise.resolve(olderPage()));

    await expect(loadOlderPage(daemon.client, "s1")).resolves.toBe("applied");

    expect(daemon.fetch).toHaveBeenCalledWith({ direction: "before", cursor: "4", limit: 100 });
    expect(texts()).toEqual(["two", "three", "four", "five"]);
    expect(useSessionStore.getState().sessions["s1"]?.timeline).toMatchObject({
      seqStart: 2,
      hasOlder: false,
    });
  });

  it("drops a page that arrives after a snapshot replaced the window (a fork, a reconnect)", async () => {
    let answer!: (page: unknown) => void;
    const daemon = fakeDaemon(() => new Promise((resolve) => (answer = resolve)));

    const loading = loadOlderPage(daemon.client, "s1");
    // The window is replaced while the request is out: same timeline, first row elsewhere.
    useSessionStore
      .getState()
      .applySnapshot("s1", snapshot({ items: [user(8, "eight")], seqStart: 8, seqEnd: 8 }));
    answer(olderPage());

    await expect(loading).resolves.toBe("stale");
    expect(texts()).toEqual(["eight"]);
    expect(daemon.subscribe).not.toHaveBeenCalled(); // same timeline: nothing to ask again
  });

  it("drops a page of another timeline and subscribes again for the newest page", async () => {
    const daemon = fakeDaemon(() => Promise.resolve(olderPage({ timelineId: "tl-2" })));

    await expect(loadOlderPage(daemon.client, "s1")).resolves.toBe("stale");

    expect(daemon.subscribe).toHaveBeenCalledTimes(1);
    expect(daemon.subscribe.mock.calls[0]?.[1]).toMatchObject({ limit: 100 });
    expect(useSessionStore.getState().sessions["s1"]?.timeline.timelineId).toBe("tl-2");
    expect(texts()).toEqual(["four", "five"]);
  });

  it("reports a failed request and leaves the window as it was", async () => {
    const daemon = fakeDaemon(() => Promise.reject(new Error("closed")));
    const before = useSessionStore.getState().sessions["s1"]?.timeline;

    await expect(loadOlderPage(daemon.client, "s1")).resolves.toBe("failed");

    expect(useSessionStore.getState().sessions["s1"]?.timeline).toBe(before);
  });

  it("sends nothing for a window with no older rows, no snapshot, or no agent", async () => {
    const daemon = fakeDaemon(() => Promise.resolve(olderPage()));

    useSessionStore
      .getState()
      .applySnapshot("s1", snapshot({ items: [user(0, "zero")], seqStart: 0, hasOlder: false }));
    await expect(loadOlderPage(daemon.client, "s1")).resolves.toBe("none");

    useSessionStore.setState({
      sessions: {
        s1: { ...useSessionStore.getState().sessions["s1"]!, timeline: EMPTY_WINDOW },
      },
    });
    await expect(loadOlderPage(daemon.client, "s1")).resolves.toBe("none");
    await expect(loadOlderPage(daemon.client, "nope")).resolves.toBe("none");

    expect(daemon.fetch).not.toHaveBeenCalled();
  });
});
