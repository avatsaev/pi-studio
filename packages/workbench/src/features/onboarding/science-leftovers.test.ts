import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SCIENCE_AGENT_LABEL } from "./science-agents.js";
import { type LeftoverClient, deleteScienceLeftovers } from "./science-leftovers.js";
import { useScienceWorkStore } from "./science-work-store.js";

const SCIENCE = { [SCIENCE_AGENT_LABEL.key]: SCIENCE_AGENT_LABEL.value };

function fakeClient(agents: unknown): {
  client: LeftoverClient;
  remove: ReturnType<typeof vi.fn>;
  deleted: string[];
} {
  const deleted: string[] = [];
  const remove = vi.fn(async () => ({}));
  const client = {
    connection: {
      request: async () => {
        if (agents instanceof Error) throw agents;
        return { agents };
      },
    },
    agent: (agentId: string) => ({
      delete: async () => {
        deleted.push(agentId);
        return remove(agentId);
      },
    }),
  } as unknown as LeftoverClient;
  return { client, remove, deleted };
}

const listed = [
  { agentId: "chat", labels: { title: "A chat" } },
  { agentId: "stale-1", labels: SCIENCE },
  { agentId: "mine", labels: SCIENCE },
  { agentId: "stale-2", labels: SCIENCE },
];

beforeEach(() => {
  useScienceWorkStore.getState().reset();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  useScienceWorkStore.getState().reset();
});

describe("deleteScienceLeftovers", () => {
  it("deletes every labelled agent when no step runs, and no other agent", async () => {
    const { client, deleted } = fakeClient(listed);
    await deleteScienceLeftovers(client);
    expect(deleted).toEqual(["stale-1", "mine", "stale-2"]);
  });

  it("spares the agent a running step owns", async () => {
    useScienceWorkStore.setState({ phase: "asking", agentId: "mine" });
    const { client, deleted } = fakeClient(listed);
    await deleteScienceLeftovers(client);
    expect(deleted).toEqual(["stale-1", "stale-2"]);
  });

  it("deletes nothing while a step is creating its agent", async () => {
    useScienceWorkStore.setState({ phase: "starting", agentId: null });
    const { client, deleted } = fakeClient(listed);
    await deleteScienceLeftovers(client);
    expect(deleted).toEqual([]);
  });

  it("goes on with the others when one delete fails", async () => {
    const { client, remove, deleted } = fakeClient(listed);
    remove.mockRejectedValueOnce(new Error("busy"));
    await deleteScienceLeftovers(client);
    expect(deleted).toEqual(["stale-1", "mine", "stale-2"]);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("deletes nothing when the list cannot be read", async () => {
    const { client, deleted } = fakeClient(new Error("socket closed"));
    await deleteScienceLeftovers(client);
    expect(deleted).toEqual([]);
  });

  it("deletes nothing from an answer with no agents", async () => {
    const { client, deleted } = fakeClient(undefined);
    await deleteScienceLeftovers(client);
    expect(deleted).toEqual([]);
  });
});
