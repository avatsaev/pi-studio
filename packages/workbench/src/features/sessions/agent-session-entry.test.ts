import { describe, expect, it } from "vitest";
import {
  restoredAgentOfEntry,
  sessionEntryOfAgent,
  sessionIdOfAgent,
} from "./agent-session-entry.js";

describe("sessionEntryOfAgent", () => {
  it("maps a listed agent to a session with an unloaded timeline", () => {
    const entry = sessionEntryOfAgent({
      agentId: "0123456789abcdef",
      status: "running",
      cwd: "/work/proj",
      title: "Fix login",
      model: "opus",
      modelProvider: "anthropic",
      thinkingLevel: "high",
      hasHistory: true,
    });

    expect(entry).toMatchObject({
      id: sessionIdOfAgent("0123456789abcdef"),
      agentId: "0123456789abcdef",
      title: "Fix login",
      status: "running",
      cwd: "/work/proj",
      hasHistory: true,
      model: "opus",
      modelProvider: "anthropic",
      thinkingLevel: "high",
    });
    expect(entry.timeline.loaded).toBe(false);
  });

  it("titles an untitled agent by its workspace folder, or 'New chat' when it never had a conversation", () => {
    expect(sessionEntryOfAgent({ agentId: "a", cwd: "/work/proj", hasHistory: true }).title).toBe(
      "proj",
    );
    expect(sessionEntryOfAgent({ agentId: "a", cwd: "/work/proj", hasHistory: false }).title).toBe(
      "New chat",
    );
  });

  it("defaults a missing status to idle and a missing cwd to home", () => {
    const entry = sessionEntryOfAgent({ agentId: "a", hasHistory: false });
    expect(entry.status).toBe("idle");
    expect(entry.cwd).toBe("~");
  });
});

describe("restoredAgentOfEntry", () => {
  it("reads the list projection's fields", () => {
    expect(
      restoredAgentOfEntry({
        agentId: "agent-1",
        status: "idle",
        cwd: "/w",
        title: "T (Fork 1)",
        lastActivity: 5,
        hasHistory: true,
        model: "m",
        thinkingLevel: "low",
      }),
    ).toMatchObject({
      agentId: "agent-1",
      status: "idle",
      cwd: "/w",
      title: "T (Fork 1)",
      lastActivity: 5,
      hasHistory: true,
      model: "m",
      thinkingLevel: "low",
    });
  });

  it("ignores fields of the wrong type", () => {
    const agent = restoredAgentOfEntry({ agentId: "only-id", cwd: 7, hasHistory: "yes" });
    expect(agent).toMatchObject({ agentId: "only-id", cwd: undefined, hasHistory: false });
  });

  it("is null for an entry with no agent id", () => {
    expect(restoredAgentOfEntry({ agentId: "" })).toBeNull();
  });
});
