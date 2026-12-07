import { beforeEach, describe, expect, it } from "vitest";
import { useSessionStore, type SessionEntry } from "./session-store.js";
import { EMPTY_WINDOW, type OlderPage, type WindowSnapshot } from "../timeline/window.js";

beforeEach(() => {
  useSessionStore.setState({ sessions: {}, order: [], activeSessionId: null });
});

function hydrated(overrides: Partial<SessionEntry> = {}): SessionEntry {
  return {
    id: "s1",
    agentId: "a1",
    title: "Restored",
    status: "idle",
    cwd: "/work",
    timeline: EMPTY_WINDOW,
    hasHistory: false,
    ...overrides,
  };
}

describe("session store — model (sprint-042)", () => {
  it("hydrate carries the model field through unchanged", () => {
    useSessionStore.getState().hydrate(hydrated({ model: "opus" }));
    expect(useSessionStore.getState().sessions["s1"]?.model).toBe("opus");
  });

  it("hydrate without a model leaves it undefined", () => {
    useSessionStore.getState().hydrate(hydrated());
    expect(useSessionStore.getState().sessions["s1"]?.model).toBeUndefined();
  });

  it("setModel updates the session's model in place", () => {
    useSessionStore.getState().hydrate(hydrated());
    useSessionStore.getState().setModel("s1", "sonnet");
    expect(useSessionStore.getState().sessions["s1"]?.model).toBe("sonnet");
  });

  it("setModel also carries the model's own LLM provider (modelProvider)", () => {
    useSessionStore.getState().hydrate(hydrated());
    useSessionStore.getState().setModel("s1", "claude-sonnet-5", "anthropic");
    expect(useSessionStore.getState().sessions["s1"]?.model).toBe("claude-sonnet-5");
    expect(useSessionStore.getState().sessions["s1"]?.modelProvider).toBe("anthropic");
  });

  it("setModel on an unknown sessionId is a no-op", () => {
    useSessionStore.getState().setModel("nope", "sonnet");
    expect(useSessionStore.getState().sessions["nope"]).toBeUndefined();
  });

  it("setModelByAgentId resolves the owning session and updates its model", () => {
    useSessionStore.getState().hydrate(hydrated({ id: "s1", agentId: "a1" }));
    useSessionStore.getState().hydrate(hydrated({ id: "s2", agentId: "a2" }));
    useSessionStore.getState().setModelByAgentId("a2", "opus");
    expect(useSessionStore.getState().sessions["s1"]?.model).toBeUndefined();
    expect(useSessionStore.getState().sessions["s2"]?.model).toBe("opus");
  });

  it("setModelByAgentId on an unknown agentId is a no-op", () => {
    useSessionStore.getState().hydrate(hydrated());
    useSessionStore.getState().setModelByAgentId("no-such-agent", "opus");
    expect(useSessionStore.getState().sessions["s1"]?.model).toBeUndefined();
  });
});
describe("session store — thinking level (sprint-070)", () => {
  it("hydrate carries the thinkingLevel field through unchanged", () => {
    useSessionStore.getState().hydrate(hydrated({ thinkingLevel: "high" }));
    expect(useSessionStore.getState().sessions["s1"]?.thinkingLevel).toBe("high");
  });

  it("hydrate without a thinking level leaves it undefined", () => {
    useSessionStore.getState().hydrate(hydrated());
    expect(useSessionStore.getState().sessions["s1"]?.thinkingLevel).toBeUndefined();
  });

  it("setThinkingLevel updates the session's level in place", () => {
    useSessionStore.getState().hydrate(hydrated());
    useSessionStore.getState().setThinkingLevel("s1", "off");
    expect(useSessionStore.getState().sessions["s1"]?.thinkingLevel).toBe("off");
  });

  it("setThinkingLevelByAgentId resolves the owning session and updates its level", () => {
    useSessionStore.getState().hydrate(hydrated({ id: "s1", agentId: "a1" }));
    useSessionStore.getState().hydrate(hydrated({ id: "s2", agentId: "a2" }));
    useSessionStore.getState().setThinkingLevelByAgentId("a2", "medium");
    expect(useSessionStore.getState().sessions["s1"]?.thinkingLevel).toBeUndefined();
    expect(useSessionStore.getState().sessions["s2"]?.thinkingLevel).toBe("medium");
  });

  it("setThinkingLevel on an unknown sessionId is a no-op", () => {
    useSessionStore.getState().setThinkingLevel("nope", "high");
    expect(useSessionStore.getState().sessions["nope"]).toBeUndefined();
  });
});

function userItem(sourceSeq: number, messageId: string, text: string) {
  return {
    kind: "other" as const,
    sourceSeq,
    timestamp: "2026-12-07T10:00:00.000Z",
    event: { kind: "user_message" as const, messageId, text },
  };
}

function snapshot(overrides: Partial<WindowSnapshot> = {}): WindowSnapshot {
  return {
    timelineId: "tl-1",
    items: [userItem(4, "u5", "five"), userItem(5, "u6", "six")],
    seqStart: 4,
    seqEnd: 5,
    hasOlder: true,
    ...overrides,
  };
}

describe("session store — the timeline window", () => {
  it("applySnapshot loads the window, settles hasHistory and keeps a pending optimistic row", () => {
    useSessionStore.getState().hydrate(hydrated());
    useSessionStore.getState().addOptimisticUserMessage("s1", "cm-1", "just sent");

    useSessionStore.getState().applySnapshot("s1", snapshot());

    const entry = useSessionStore.getState().sessions["s1"];
    expect(entry?.hasHistory).toBe(true);
    expect(entry?.timeline).toMatchObject({ loaded: true, timelineId: "tl-1", hasOlder: true });
    expect(entry?.timeline.rows.map((r) => (r.kind === "user" ? r.text : r.kind))).toEqual([
      "five",
      "six",
      "just sent",
    ]);
  });

  it("applySnapshot of an empty timeline leaves a draft without history", () => {
    useSessionStore.getState().hydrate(hydrated());
    useSessionStore
      .getState()
      .applySnapshot("s1", snapshot({ items: [], seqStart: 0, seqEnd: null, hasOlder: false }));
    const entry = useSessionStore.getState().sessions["s1"];
    expect(entry).toMatchObject({ hasHistory: false });
    expect(entry?.timeline).toMatchObject({ loaded: true, seqEnd: null });
  });

  it("applyStreamEvent applies a newer event once and ignores one the window holds", () => {
    useSessionStore.getState().hydrate(hydrated());
    useSessionStore.getState().applySnapshot("s1", snapshot());
    const user = { kind: "user_message" as const, messageId: "u7", text: "seven" };

    useSessionStore.getState().applyStreamEvent("s1", user, { seq: 6 });
    useSessionStore.getState().applyStreamEvent("s1", user, { seq: 6 });

    const entry = useSessionStore.getState().sessions["s1"];
    expect(entry?.timeline.rows).toHaveLength(3);
    expect(entry?.timeline.seqEnd).toBe(6);
  });

  it("a message arriving live makes an agent without history a conversation", () => {
    useSessionStore.getState().hydrate(hydrated());
    useSessionStore.getState().applyStreamEvent("s1", {
      kind: "user_message",
      messageId: "u1",
      text: "from another window",
    });
    expect(useSessionStore.getState().sessions["s1"]?.hasHistory).toBe(true);
  });

  it("prependPage grows the window upwards and drops a page of another timeline", () => {
    useSessionStore.getState().hydrate(hydrated());
    useSessionStore.getState().applySnapshot("s1", snapshot());
    const page: OlderPage = {
      timelineId: "tl-1",
      items: [userItem(2, "u3", "three"), userItem(3, "u4", "four")],
      seqStart: 2,
      seqEnd: 3,
      hasOlder: false,
    };

    expect(useSessionStore.getState().prependPage("s1", { ...page, timelineId: "tl-2" }, 4)).toBe(
      "stale",
    );
    expect(useSessionStore.getState().sessions["s1"]?.timeline.rows).toHaveLength(2);

    expect(useSessionStore.getState().prependPage("s1", page, 4)).toBe("applied");
    const timeline = useSessionStore.getState().sessions["s1"]?.timeline;
    expect(timeline?.rows.map((r) => (r.kind === "user" ? r.text : r.kind))).toEqual([
      "three",
      "four",
      "five",
      "six",
    ]);
    expect(timeline).toMatchObject({ seqStart: 2, hasOlder: false });
  });

  it("prependPage for an unknown session is stale", () => {
    expect(
      useSessionStore
        .getState()
        .prependPage(
          "nope",
          { timelineId: "t", items: [], seqStart: 0, seqEnd: 0, hasOlder: false },
          0,
        ),
    ).toBe("stale");
  });

  it("markHasHistory is idempotent", () => {
    useSessionStore.getState().hydrate(hydrated());
    useSessionStore.getState().markHasHistory("s1");
    const after = useSessionStore.getState().sessions;
    useSessionStore.getState().markHasHistory("s1");
    expect(useSessionStore.getState().sessions).toBe(after);
    expect(after["s1"]?.hasHistory).toBe(true);
  });
});
