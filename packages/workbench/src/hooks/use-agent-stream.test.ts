import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";
import type { PiStudioClient } from "@av-pi-studio/client";
import {
  makeFacade,
  type ScriptedFacade,
} from "../../../client/src/test-support/scripted-daemon.js";
import { discardIfEmpty } from "../stores/materialize.js";
import { useSessionStore } from "../stores/session-store.js";
import { attachSessionStream } from "./use-agent-stream.js";
import { runSessionRestore } from "./use-session-restore.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const sentOf = (facade: ScriptedFacade, type: string) =>
  facade.fake.sent.filter((message) => message.type === type);

/** What the workbench is given: the real SDK over a scripted in-memory daemon. */
const sdk = (facade: ScriptedFacade): PiStudioClient => facade.client as unknown as PiStudioClient;

const queryClient = new QueryClient();

beforeEach(() => {
  useSessionStore.setState({ sessions: {}, order: [], activeSessionId: null });
});

/** A daemon with `count` agents; the first `withTurn` of them have run a prompt. */
async function daemonWithAgents(count: number, withTurn: number): Promise<ScriptedFacade> {
  const facade = await makeFacade();
  for (let i = 0; i < count; i++) {
    const { agentId } = await facade.client.createAgent({
      config: { provider: "mock", cwd: "/w" },
      labels: {},
    });
    if (i < withTurn) await facade.client.agent(agentId).send(`question ${i}`);
  }
  await tick();
  facade.fake.sent.length = 0;
  return facade;
}

function sessionOf(agentId: string) {
  const entry = useSessionStore.getState().findByAgentId(agentId);
  if (!entry) throw new Error(`no session for ${agentId}`);
  return entry;
}

const rowKinds = (agentId: string): string[] => sessionOf(agentId).timeline.rows.map((r) => r.kind);

describe("restore costs one agent list", () => {
  it("sends a single list_agents_request for five agents: no timeline fetch, no subscribe", async () => {
    const facade = await daemonWithAgents(5, 2);

    await runSessionRestore(sdk(facade));

    expect(facade.fake.sent.map((m) => m.type)).toEqual(["list_agents_request"]);
    expect(Object.keys(useSessionStore.getState().sessions)).toHaveLength(5);
  });

  it("hydrates each agent unloaded, titled by the list's hasHistory, and not empty", async () => {
    const facade = await daemonWithAgents(3, 1);
    await runSessionRestore(sdk(facade));

    const sessions = Object.values(useSessionStore.getState().sessions);
    const withHistory = sessions.filter((s) => s.hasHistory);
    const drafts = sessions.filter((s) => !s.hasHistory);
    expect(withHistory).toHaveLength(1);
    expect(drafts).toHaveLength(2);
    for (const session of sessions) {
      expect(session.timeline.loaded).toBe(false);
      expect(session.timeline.rows).toEqual([]);
    }
    // The cwd's last segment for a conversation, "New chat" for a draft.
    expect(withHistory[0]?.title).toBe("w");
    expect(drafts.map((s) => s.title)).toEqual(["New chat", "New chat"]);
  });

  it("keeps a restored conversation that was never opened when its tab is closed", async () => {
    const facade = await daemonWithAgents(1, 1);
    await runSessionRestore(sdk(facade));
    const [entry] = Object.values(useSessionStore.getState().sessions);

    const discarded = await discardIfEmpty(sdk(facade), entry!.id);

    expect(discarded).toBe(false);
    expect(useSessionStore.getState().sessions[entry!.id]).toBeDefined();
    expect(sentOf(facade, "delete_agent_request")).toEqual([]);
  });
});

describe("a chat tab loads its newest page", () => {
  it("opening one tab sends one subscribe wanting 100 items, and fills the window", async () => {
    const facade = await daemonWithAgents(5, 5);
    await runSessionRestore(sdk(facade));
    facade.fake.sent.length = 0;
    const agentId = "agent-3";
    const session = sessionOf(agentId);

    attachSessionStream(sdk(facade), queryClient, session.id, agentId);
    await tick();

    const subscribes = sentOf(facade, "agent_stream_subscribe_request");
    expect(subscribes).toHaveLength(1);
    expect(subscribes[0]).toMatchObject({ agentId, limit: 100 });
    expect(subscribes[0]).not.toHaveProperty("known");
    expect(sessionOf(agentId).timeline).toMatchObject({ loaded: true, hasOlder: false });
    expect(rowKinds(agentId)).toEqual(["assistant"]);
    // Nothing was asked for the other four.
    expect(facade.fake.subscribed()).toEqual([agentId]);
  });

  it("a tab closed and opened again on an unchanged agent sends known and keeps its rows", async () => {
    const facade = await daemonWithAgents(1, 1);
    await runSessionRestore(sdk(facade));
    const { id } = sessionOf("agent-1");

    const close = attachSessionStream(sdk(facade), queryClient, id, "agent-1");
    await tick();
    const shown = sessionOf("agent-1").timeline;
    close();
    await tick();
    facade.fake.sent.length = 0;

    attachSessionStream(sdk(facade), queryClient, id, "agent-1");
    await tick();

    const [request] = sentOf(facade, "agent_stream_subscribe_request");
    expect(request).toMatchObject({
      known: { timelineId: shown.timelineId, seqEnd: shown.seqEnd },
    });
    expect(sessionOf("agent-1").timeline).toBe(shown);
  });

  it("a tab opened on an agent that moved on meanwhile shows the new turn", async () => {
    const facade = await daemonWithAgents(1, 1);
    await runSessionRestore(sdk(facade));
    const { id } = sessionOf("agent-1");
    const close = attachSessionStream(sdk(facade), queryClient, id, "agent-1");
    await tick();
    close();
    await tick();
    const before = rowKinds("agent-1");

    // Nobody watches: the daemon records another turn, the window goes stale.
    facade.fake.emit("agent-1", { kind: "user_message", text: "while closed", messageId: "u9" });
    attachSessionStream(sdk(facade), queryClient, id, "agent-1");
    await tick();

    expect(rowKinds("agent-1")).toEqual([...before, "user"]);
  });
});

describe("a connection that opens again", () => {
  it("with nothing new keeps the open tab's rows as the same objects", async () => {
    const facade = await daemonWithAgents(1, 1);
    await runSessionRestore(sdk(facade));
    attachSessionStream(sdk(facade), queryClient, sessionOf("agent-1").id, "agent-1");
    await tick();
    const shown = sessionOf("agent-1").timeline;

    facade.fake.drop();
    await facade.daemon.connect();
    await tick();

    expect(sentOf(facade, "agent_stream_subscribe_request").at(-1)).toHaveProperty("known");
    expect(sessionOf("agent-1").timeline).toBe(shown);
  });

  it("with a turn recorded meanwhile shows it", async () => {
    const facade = await daemonWithAgents(1, 1);
    await runSessionRestore(sdk(facade));
    attachSessionStream(sdk(facade), queryClient, sessionOf("agent-1").id, "agent-1");
    await tick();
    const before = rowKinds("agent-1");

    facade.fake.drop();
    facade.fake.emit("agent-1", { kind: "user_message", text: "from a phone", messageId: "u7" });
    await facade.daemon.connect();
    await tick();

    expect(rowKinds("agent-1")).toEqual([...before, "user"]);
    expect(sessionOf("agent-1").timeline.rows.at(-1)).toMatchObject({ text: "from a phone" });
  });
});

describe("a fork from another window", () => {
  it("replaces the open tab's window by the forked conversation", async () => {
    const facade = await daemonWithAgents(1, 1);
    await runSessionRestore(sdk(facade));
    attachSessionStream(sdk(facade), queryClient, sessionOf("agent-1").id, "agent-1");
    await tick();
    const oldId = sessionOf("agent-1").timeline.timelineId;

    facade.fake.resetTimeline("agent-1");
    facade.fake.emit("agent-1", { kind: "user_message", text: "forked branch", messageId: "f1" });
    await tick();

    const { timeline } = sessionOf("agent-1");
    expect(timeline.timelineId).not.toBe(oldId);
    expect(timeline.rows.map((r) => (r.kind === "user" ? r.text : r.kind))).toEqual([
      "forked branch",
    ]);
    // Asked again without `known`: the daemon's old id means nothing any more.
    expect(sentOf(facade, "agent_stream_subscribe_request").at(-1)).not.toHaveProperty("known");
  });
});

describe("a prompt sent while the first snapshot is pending", () => {
  it("appears once when the daemon's page does not hold it yet", async () => {
    const facade = await daemonWithAgents(1, 1);
    await runSessionRestore(sdk(facade));
    const { id } = sessionOf("agent-1");

    attachSessionStream(sdk(facade), queryClient, id, "agent-1");
    useSessionStore.getState().addOptimisticUserMessage(id, "cm1", "hello");
    facade.fake.emit("agent-1", { kind: "user_message", text: "hello", messageId: "cm1" });
    await tick();

    const users = sessionOf("agent-1").timeline.rows.filter((r) => r.kind === "user");
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ text: "hello", pending: false });
  });

  it("appears once when the daemon's page already holds it", async () => {
    const facade = await daemonWithAgents(1, 1);
    await runSessionRestore(sdk(facade));
    const { id } = sessionOf("agent-1");
    facade.fake.emit("agent-1", { kind: "user_message", text: "hello", messageId: "cm1" });

    attachSessionStream(sdk(facade), queryClient, id, "agent-1");
    useSessionStore.getState().addOptimisticUserMessage(id, "cm1", "hello");
    await tick();

    const users = sessionOf("agent-1").timeline.rows.filter((r) => r.kind === "user");
    expect(users).toHaveLength(1);
    expect(users[0]).not.toHaveProperty("pending", true);
  });
});
