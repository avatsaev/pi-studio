import { beforeEach, describe, expect, it } from "vitest";
import { useSessionStore, type SessionEntry } from "./session-store.js";
import { MAX_NOTICES_PER_AGENT, removedAgentIds, useNoticeStore } from "./notice-store.js";

function notice(message: string, createdAt = 1) {
  return { level: "info", message, createdAt };
}

beforeEach(() => {
  useNoticeStore.setState({ byAgent: {} });
});

describe("notice store", () => {
  it("keeps notices per agent, oldest first, with unique ids", () => {
    const { add } = useNoticeStore.getState();
    add("a1", notice("one"));
    add("a2", notice("other"));
    add("a1", notice("two"));
    const { byAgent } = useNoticeStore.getState();
    expect(byAgent["a1"]?.map((n) => n.message)).toEqual(["one", "two"]);
    expect(byAgent["a2"]?.map((n) => n.message)).toEqual(["other"]);
    const ids = Object.values(byAgent).flatMap((list) => list.map((n) => n.id));
    expect(new Set(ids).size).toBe(3);
  });

  it("keeps the newest MAX_NOTICES_PER_AGENT, dropping the oldest", () => {
    const { add } = useNoticeStore.getState();
    for (let i = 0; i < MAX_NOTICES_PER_AGENT + 50; i++) add("a1", notice(`n${i}`, i));
    add("a2", notice("untouched"));
    const { byAgent } = useNoticeStore.getState();
    const list = byAgent["a1"] ?? [];
    expect(list).toHaveLength(MAX_NOTICES_PER_AGENT);
    expect(list[0]?.message).toBe("n50");
    expect(list[list.length - 1]?.message).toBe(`n${MAX_NOTICES_PER_AGENT + 49}`);
    expect(byAgent["a2"]).toHaveLength(1);
  });

  it("removeAgents clears only the named agents", () => {
    const { add, removeAgents } = useNoticeStore.getState();
    add("a1", notice("x"));
    add("a2", notice("y"));
    removeAgents(["a1", "missing"]);
    expect(Object.keys(useNoticeStore.getState().byAgent)).toEqual(["a2"]);
  });

  it("removeAgents leaves the state untouched when nothing matches", () => {
    useNoticeStore.getState().add("a1", notice("x"));
    const before = useNoticeStore.getState().byAgent;
    useNoticeStore.getState().removeAgents(["zzz"]);
    expect(useNoticeStore.getState().byAgent).toBe(before);
  });
});

function session(id: string, agentId: string | null): SessionEntry {
  return { id, agentId } as SessionEntry;
}

describe("removedAgentIds", () => {
  it("reports agents whose last session went away", () => {
    const prev = { s1: session("s1", "a1"), s2: session("s2", "a2"), s3: session("s3", null) };
    const next = { s2: session("s2", "a2") };
    expect(removedAgentIds(prev, next)).toEqual(["a1"]);
  });

  it("ignores an agent that still has a session, and agents appearing", () => {
    const prev = { s1: session("s1", "a1") };
    const next = { s1: session("s1", "a1"), s2: session("s2", "a2") };
    expect(removedAgentIds(prev, next)).toEqual([]);
  });
});

describe("session removal", () => {
  it("drops the removed session's notices", () => {
    useSessionStore.setState({ sessions: { s1: session("s1", "a1"), s2: session("s2", "a2") } });
    useNoticeStore.getState().add("a1", notice("gone"));
    useNoticeStore.getState().add("a2", notice("kept"));
    useSessionStore.getState().remove("s1");
    expect(Object.keys(useNoticeStore.getState().byAgent)).toEqual(["a2"]);
  });
});
