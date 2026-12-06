import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AgentUiResolvedEntry,
  type ConnectionState,
  initialAgentUiState,
} from "@av-pi-studio/client";
import { type SessionMessage } from "@av-pi-studio/protocol";
import { useAgentUiStore } from "../agent-ui/agent-ui-store.js";
import { SCIENCE_AGENT_LABEL } from "./science-agents.js";
import { type ScienceClient, useScienceWorkStore } from "./science-work-store.js";

const COMMAND = { name: "molagent:onboarding", source: "extension" };

interface Fake {
  client: ScienceClient;
  createAgent: ReturnType<typeof vi.fn>;
  listCommands: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  request: ReturnType<typeof vi.fn>;
  emit(message: unknown): void;
  setState(state: ConnectionState): void;
}

function fakeClient(): Fake {
  const messageHandlers = new Set<(message: SessionMessage) => void>();
  const stateHandlers = new Set<(state: ConnectionState) => void>();
  const createAgent = vi.fn(async () => ({ agentId: "a1" }));
  const listCommands = vi.fn(async () => ({ commands: [COMMAND] }));
  const send = vi.fn(async () => ({ agentId: "a1" }));
  const remove = vi.fn(async () => ({}));
  const request = vi.fn(async () => ({ agents: [{ agentId: "a1", status: "running" }] }));
  const client = {
    createAgent,
    agent: () => ({ listCommands, send, delete: remove }),
    connection: {
      onSessionMessage(handler: (message: SessionMessage) => void) {
        messageHandlers.add(handler);
        return () => messageHandlers.delete(handler);
      },
      onStateChange(handler: (state: ConnectionState) => void) {
        stateHandlers.add(handler);
        return () => stateHandlers.delete(handler);
      },
      request,
    },
  } as unknown as ScienceClient;
  return {
    client,
    createAgent,
    listCommands,
    send,
    remove,
    request,
    emit: (message) => {
      for (const handler of messageHandlers) handler(message as SessionMessage);
    },
    setState: (state) => {
      for (const handler of stateHandlers) handler(state);
    },
  };
}

const update = (status: string, agentId = "a1") => ({ type: "agent_update", agentId, status });

function setResolved(entries: Array<Partial<AgentUiResolvedEntry>>): void {
  const resolved: Record<string, AgentUiResolvedEntry> = {};
  entries.forEach((entry, index) => {
    const requestId = `r${index}`;
    resolved[requestId] = {
      requestId,
      agentId: "a1",
      method: "select",
      payload: {},
      createdAt: index,
      reason: "answered",
      answer: { value: "Molecular dynamics" },
      ...entry,
    };
  });
  useAgentUiStore.setState({ uiState: { ...initialAgentUiState, resolved } });
}

const state = () => useScienceWorkStore.getState();

/** Starts a run and waits until the command is running (the step shows its dialogs). */
async function startAsking(fake: Fake): Promise<{ run: Promise<void> }> {
  const run = state().run(fake.client, "/home/me");
  await vi.waitFor(() => expect(state().phase).toBe("asking"));
  return { run };
}

beforeEach(() => {
  state().reset();
  useAgentUiStore.setState({ uiState: initialAgentUiState });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the science run", () => {
  it("creates a labelled pi agent in the home folder, lists, sends the command and answers", async () => {
    const fake = fakeClient();
    const { run } = await startAsking(fake);
    expect(fake.createAgent).toHaveBeenCalledWith({
      config: { provider: "pi", cwd: "/home/me" },
      labels: { [SCIENCE_AGENT_LABEL.key]: SCIENCE_AGENT_LABEL.value },
    });
    expect(fake.send).toHaveBeenCalledWith("/molagent:onboarding");
    expect(state()).toMatchObject({ phase: "asking", agentId: "a1", outcome: null });

    setResolved([{}, { answer: { value: "Done" } }]);
    fake.emit(update("idle"));
    await run;

    expect(state()).toMatchObject({ phase: "ended", agentId: "a1", outcome: "answered" });
    expect(fake.remove).toHaveBeenCalledTimes(1);
  });

  it("is dismissed when a dialog of the run was cancelled", async () => {
    const fake = fakeClient();
    const { run } = await startAsking(fake);
    setResolved([{ answer: {} }]);
    fake.emit(update("idle"));
    await run;
    expect(state().outcome).toBe("dismissed");
    expect(fake.remove).toHaveBeenCalledTimes(1);
  });

  it("is dismissed when a dialog expired", async () => {
    const fake = fakeClient();
    const { run } = await startAsking(fake);
    setResolved([{ reason: "timeout", answer: undefined }]);
    fake.emit(update("idle"));
    await run;
    expect(state().outcome).toBe("dismissed");
  });

  it("ignores the dialogs of other agents", async () => {
    const fake = fakeClient();
    const { run } = await startAsking(fake);
    setResolved([{ agentId: "elsewhere", answer: {} }]);
    fake.emit(update("idle"));
    await run;
    expect(state().outcome).toBe("answered");
  });

  it("ignores another agent's end and waits for its own", async () => {
    const fake = fakeClient();
    const { run } = await startAsking(fake);
    fake.emit(update("idle", "elsewhere"));
    fake.emit(update("running"));
    expect(state().phase).toBe("asking");
    fake.emit(update("idle"));
    await run;
    expect(state().phase).toBe("ended");
  });

  it("is unavailable when the agent has no such command, sends nothing and deletes the agent", async () => {
    const fake = fakeClient();
    fake.listCommands.mockResolvedValue({ commands: [{ name: "other", source: "extension" }] });
    await state().run(fake.client, "/home/me");
    expect(state()).toMatchObject({ phase: "ended", outcome: "unavailable" });
    expect(fake.send).not.toHaveBeenCalled();
    expect(fake.remove).toHaveBeenCalledTimes(1);
  });

  it("fails when the agent cannot be created, with nothing to delete", async () => {
    const fake = fakeClient();
    fake.createAgent.mockRejectedValue(new Error("no pi"));
    await state().run(fake.client, "/home/me");
    expect(state()).toMatchObject({ phase: "ended", agentId: null, outcome: "failed" });
    expect(fake.remove).not.toHaveBeenCalled();
  });

  it("fails when the commands cannot be listed and deletes the agent", async () => {
    const fake = fakeClient();
    fake.listCommands.mockRejectedValue(new Error("spawn failed"));
    await state().run(fake.client, "/home/me");
    expect(state().outcome).toBe("failed");
    expect(fake.send).not.toHaveBeenCalled();
    expect(fake.remove).toHaveBeenCalledTimes(1);
  });

  it("fails when the send is refused and deletes the agent", async () => {
    const fake = fakeClient();
    fake.send.mockRejectedValue(new Error("busy"));
    await state().run(fake.client, "/home/me");
    expect(state().outcome).toBe("failed");
    expect(fake.remove).toHaveBeenCalledTimes(1);
  });

  it("fails when the agent reports an error and deletes it", async () => {
    const fake = fakeClient();
    const { run } = await startAsking(fake);
    fake.emit(update("error"));
    await run;
    expect(state().outcome).toBe("failed");
    expect(fake.remove).toHaveBeenCalledTimes(1);
  });

  it("fails when the agent is deleted elsewhere mid-run", async () => {
    const fake = fakeClient();
    const { run } = await startAsking(fake);
    fake.emit({ type: "agent_deleted", agentId: "a1" });
    await run;
    expect(state().outcome).toBe("failed");
  });

  it("keeps the outcome and logs when the delete fails", async () => {
    const fake = fakeClient();
    fake.remove.mockRejectedValue(new Error("gone"));
    const { run } = await startAsking(fake);
    fake.emit(update("idle"));
    await run;
    expect(state()).toMatchObject({ phase: "ended", outcome: "answered" });
    expect(console.warn).toHaveBeenCalled();
  });

  it("shows the phase `ending` while the agent is being deleted", async () => {
    const fake = fakeClient();
    const deleting = Promise.withResolvers<object>();
    fake.remove.mockReturnValue(deleting.promise);
    const { run } = await startAsking(fake);
    fake.emit(update("idle"));
    await vi.waitFor(() => expect(state().phase).toBe("ending"));
    deleting.resolve({});
    await run;
    expect(state().phase).toBe("ended");
  });

  it("runs one at a time", async () => {
    const fake = fakeClient();
    const { run } = await startAsking(fake);
    await state().run(fake.client, "/home/me");
    expect(fake.createAgent).toHaveBeenCalledTimes(1);
    fake.emit(update("idle"));
    await run;
  });

  it("starts a new run after one ended, with the earlier outcome forgotten", async () => {
    const first = fakeClient();
    first.createAgent.mockRejectedValue(new Error("no pi"));
    await state().run(first.client, "/home/me");
    expect(state().outcome).toBe("failed");

    const second = fakeClient();
    const run = state().run(second.client, "/home/me");
    expect(state()).toMatchObject({ phase: "starting", outcome: null, agentId: null });
    await vi.waitFor(() => expect(state().phase).toBe("asking"));
    second.emit(update("idle"));
    await run;
    expect(state().outcome).toBe("answered");
  });
});

describe("a dropped connection", () => {
  it("keeps waiting after a reopen that finds the agent still running", async () => {
    const fake = fakeClient();
    const { run } = await startAsking(fake);
    fake.setState("closed");
    fake.setState("open");
    await vi.waitFor(() => expect(fake.request).toHaveBeenCalled());
    await Promise.resolve();
    expect(state().phase).toBe("asking");
    fake.emit(update("idle"));
    await run;
    expect(state().outcome).toBe("answered");
  });

  it("ends the run when the reopened daemon lists the agent as idle", async () => {
    const fake = fakeClient();
    fake.request.mockResolvedValue({ agents: [{ agentId: "a1", status: "idle" }] });
    const { run } = await startAsking(fake);
    fake.setState("open");
    await run;
    expect(state().outcome).toBe("answered");
  });

  it("fails when the reopened daemon no longer lists the agent", async () => {
    const fake = fakeClient();
    fake.request.mockResolvedValue({ agents: [] });
    const { run } = await startAsking(fake);
    fake.setState("open");
    await run;
    expect(state().outcome).toBe("failed");
  });

  it("keeps waiting when the list cannot be read after a reopen", async () => {
    const fake = fakeClient();
    fake.request.mockRejectedValue(new Error("down"));
    const { run } = await startAsking(fake);
    fake.setState("open");
    await vi.waitFor(() => expect(fake.request).toHaveBeenCalled());
    expect(state().phase).toBe("asking");
    fake.emit(update("idle"));
    await run;
  });
});

describe("reset", () => {
  it("deletes the agent of a run still going and reports nothing", async () => {
    const fake = fakeClient();
    const { run } = await startAsking(fake);
    state().reset();
    await run;
    expect(fake.remove).toHaveBeenCalledTimes(1);
    expect(state()).toMatchObject({ phase: "idle", agentId: null, outcome: null });
  });

  it("deletes the agent of a run reset while it was being set up", async () => {
    const fake = fakeClient();
    const listing = Promise.withResolvers<{ commands: Array<typeof COMMAND> }>();
    fake.listCommands.mockReturnValue(listing.promise);
    const run = state().run(fake.client, "/home/me");
    await vi.waitFor(() => expect(fake.listCommands).toHaveBeenCalled());
    state().reset();
    listing.resolve({ commands: [COMMAND] });
    await run;
    expect(fake.send).not.toHaveBeenCalled();
    expect(fake.remove).toHaveBeenCalledTimes(1);
    expect(state().phase).toBe("idle");
  });
});
