import { beforeEach, describe, expect, it } from "vitest";
import type { PiStudioClient } from "@av-pi-studio/client";
import { runSessionResync } from "./use-session-resync.js";
import { useSessionStore, type SessionEntry } from "../stores/session-store.js";
import { EMPTY_WINDOW } from "../timeline/window.js";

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

interface FakeDaemon {
  client: PiStudioClient;
  /** Every request type sent, in order. */
  requests: string[];
}

function makeFakeDaemon(
  agents: Array<{ agentId: string; status?: string }> | "unreadable",
): FakeDaemon {
  const fake: FakeDaemon = { client: null as unknown as PiStudioClient, requests: [] };
  fake.client = {
    connection: {
      request(type: string): Promise<unknown> {
        fake.requests.push(type);
        return agents === "unreadable"
          ? Promise.reject(new Error("closed"))
          : Promise.resolve({ agents });
      },
    },
  } as unknown as PiStudioClient;
  return fake;
}

describe("runSessionResync (the connection opened again)", () => {
  it("takes each session's status from the daemon, so a turn that ended meanwhile stops showing as running", async () => {
    useSessionStore.getState().hydrate(hydrated({ status: "running" }));
    useSessionStore.getState().hydrate(hydrated({ id: "s2", agentId: "a2", status: "idle" }));
    const daemon = makeFakeDaemon([
      { agentId: "a1", status: "idle" },
      { agentId: "a2", status: "running" },
      { agentId: "unknown-here", status: "running" },
    ]);

    await runSessionResync(daemon.client);

    const { sessions } = useSessionStore.getState();
    expect(sessions["s1"]?.status).toBe("idle");
    expect(sessions["s2"]?.status).toBe("running");
    expect(Object.keys(sessions).toSorted()).toEqual(["s1", "s2"]);
  });

  it("asks for the agent list and nothing else: no timeline is fetched again", async () => {
    useSessionStore.getState().hydrate(hydrated({ hasHistory: true }));
    const daemon = makeFakeDaemon([{ agentId: "a1", status: "idle" }]);

    await runSessionResync(daemon.client);

    expect(daemon.requests).toEqual(["list_agents_request"]);
  });

  it("keeps the shown rows and statuses when the list cannot be read", async () => {
    useSessionStore.getState().hydrate(hydrated({ status: "running" }));
    const daemon = makeFakeDaemon("unreadable");

    await runSessionResync(daemon.client);

    expect(useSessionStore.getState().sessions["s1"]?.status).toBe("running");
  });

  it("asks the daemon nothing when no session has an agent yet", async () => {
    useSessionStore.getState().hydrate(hydrated({ agentId: null }));
    const daemon = makeFakeDaemon([]);

    await runSessionResync(daemon.client);

    expect(daemon.requests).toEqual([]);
  });
});
