import type { AgentStreamEvent } from "@av-pi-studio/protocol";
import { describe, expect, it, vi } from "vitest";

import type { AgentClient, PersistenceHandle } from "../../provider-contract.js";
import type { TimelineRow } from "../../timeline-store.js";
import { MOCK_CAPABILITIES, MockAgentClient, MockAgentSession } from "./mock-provider.js";

function collect(session: { subscribe: (cb: (e: AgentStreamEvent) => void) => void }): {
  events: AgentStreamEvent[];
} {
  const events: AgentStreamEvent[] = [];
  session.subscribe((e) => events.push(e));
  return { events };
}

/** Resolves once `predicate` matches an emitted event — deterministic in place of a wall-clock
 *  sleep after triggering an async response (sprint-068/task-001's scripted-turn tests). */
function waitForEvent(
  session: { subscribe: (cb: (e: AgentStreamEvent) => void) => () => void },
  predicate: (e: AgentStreamEvent) => boolean,
): Promise<AgentStreamEvent> {
  const { promise, resolve } = Promise.withResolvers<AgentStreamEvent>();
  const unsub = session.subscribe((e) => {
    if (predicate(e)) {
      unsub();
      resolve(e);
    }
  });
  return promise;
}

async function makeMockSession(): Promise<MockAgentSession> {
  const client = new MockAgentClient();
  return (await client.createSession({ provider: "mock", cwd: "/tmp" })) as MockAgentSession;
}

describe("mock provider", () => {
  it("creates a session and streams a scripted turn", async () => {
    const client = new MockAgentClient();
    const session = await client.createSession({ provider: "mock", cwd: "/tmp" });
    const { events } = collect(session);
    await session.run("hello");
    expect(events.map((e) => e.kind)).toEqual([
      "turn_started",
      "assistant_message",
      "turn_completed",
    ]);
    const assistant = events.find((e) => e.kind === "assistant_message");
    expect(assistant && "text" in assistant ? assistant.text : "").toContain("hello");
  });

  it("exposes capability flags", async () => {
    const client = new MockAgentClient();
    expect(client.capabilities).toEqual(MOCK_CAPABILITIES);
    expect(client.capabilities.supportsStreaming).toBe(true);
    const session = await client.createSession({ provider: "mock", cwd: "/tmp" });
    expect(session.capabilities).toEqual(MOCK_CAPABILITIES);
  });

  it("interrupt cancels the active turn (turn_canceled, no completion)", async () => {
    const client = new MockAgentClient();
    const session = await client.createSession({ provider: "mock", cwd: "/tmp" });
    const { events } = collect(session);
    await session.startTurn("long task");
    await session.interrupt();
    // Give any stray timer a chance to (incorrectly) fire.
    await new Promise((r) => setTimeout(r, 15));
    const kinds = events.map((e) => e.kind);
    expect(kinds).toContain("turn_started");
    expect(kinds).toContain("turn_canceled");
    expect(kinds).not.toContain("turn_completed");
  });

  it("reports availability, models, runtime info and a persistence handle", async () => {
    const client = new MockAgentClient();
    expect(client.isAvailable()).toBe(true);
    expect(await client.listModels()).toEqual([
      {
        id: "mock-model",
        label: "Mock Model",
        reasoning: true,
        thinkingLevels: ["off", "low", "medium", "high"],
      },
    ]);
    const session = await client.createSession({ provider: "mock", cwd: "/tmp", model: "m1" });
    expect(session.getRuntimeInfo().model).toBe("m1");
    expect(session.describePersistence()?.provider).toBe("mock");
  });

  it("satisfies the provider-neutral AgentClient type", () => {
    const client: AgentClient = new MockAgentClient();
    expect(client.provider).toBe("mock");
  });

  it("implements slash-command operations (sprint-037) deterministically", async () => {
    const client = new MockAgentClient({ compactDelayMs: 0 });
    const session = await client.createSession({ provider: "mock", cwd: "/tmp" });
    // Subscribed first: events emitted before the first subscriber are held for it, not dropped.
    const { events } = collect(session);

    expect(await session.getSessionStats?.()).toEqual({
      sessionId: session.id,
      totalMessages: 0,
      tokens: { total: 0 },
    });
    expect(await session.compact?.()).toEqual({
      summary: "mock compaction summary",
      firstKeptEntryId: "mock-entry-0",
      tokensBefore: 168_000,
      estimatedTokensAfter: 14_000,
    });

    // The mock compaction is observable: a started → completed pair under one id.
    events.length = 0;
    await session.compact?.();
    const compactions = events.filter((e) => e.kind === "compaction");
    expect(compactions.map((e) => e.phase)).toEqual(["started", "completed"]);
    expect(compactions[0]?.compactionId).toBe(compactions[1]?.compactionId);
    expect(await session.newSession?.()).toEqual({ cancelled: false });
    expect(await session.switchSession?.("/tmp/other.jsonl")).toEqual({ cancelled: false });
    expect(await session.clone?.()).toEqual({ cancelled: false });
    await session.setSessionName?.("my-feature-work");
    expect(await session.cycleModel?.()).toEqual({
      model: { id: "mock-model" },
      thinkingLevel: "off",
    });
    expect(await session.getLastAssistantText?.()).toBeNull();

    // Deliberately omitted so callers can exercise the unsupported-provider-method path.
    expect(session.exportHtml).toBeUndefined();
  });

  it("reloadResources resolves true and counts its calls (sprint-203/task-001)", async () => {
    const client = new MockAgentClient();
    const session = (await client.createSession({
      provider: "mock",
      cwd: "/tmp",
    })) as MockAgentSession;
    // Subscribed first: events emitted before the first subscriber are held for it, not dropped.
    const { events } = collect(session);
    expect(await session.reloadResources?.()).toBe(true);
    expect(await session.reloadResources?.()).toBe(true);
    expect(session.reloadResourcesCalls).toBe(2);
    // A mock reload is invisible: no rows, no turn, nothing emitted.
    expect(events).toEqual([]);
  });

  it("implements the thinking-level surface with a static clamped list (sprint-070)", async () => {
    const client = new MockAgentClient();
    const session = await client.createSession({ provider: "mock", cwd: "/tmp" });
    expect(await session.listThinkingLevels?.()).toEqual(["off", "low", "medium", "high"]);
    expect(session.getRuntimeInfo().thinkingLevel).toBe("off");
    await session.setThinkingOption?.("high");
    expect(session.getRuntimeInfo().thinkingLevel).toBe("high");
    // Unknown level clamps to `off`, mirroring Pi's silent clamping.
    await session.setThinkingOption?.("max");
    expect(session.getRuntimeInfo().thinkingLevel).toBe("off");
  });

  it("getLastAssistantText returns the most recent assistant message after a turn", async () => {
    const client = new MockAgentClient();
    const session = await client.createSession({ provider: "mock", cwd: "/tmp" });
    await session.run("hello");
    expect(await session.getLastAssistantText?.()).toContain("hello");
  });

  it("listCommands returns a deterministic multi-source list (sprint-040)", async () => {
    const client = new MockAgentClient();
    const session = await client.createSession({ provider: "mock", cwd: "/tmp" });
    expect(await session.listCommands?.()).toEqual([
      {
        id: "session-name",
        name: "session-name",
        description: "Set or clear session name",
        source: "extension",
        scope: "project",
        path: ".pi/agent/extensions/session.ts",
      },
      {
        id: "fix-tests",
        name: "fix-tests",
        description: "Fix failing tests",
        source: "prompt",
        scope: "project",
        path: ".pi/agent/prompts/fix-tests.md",
      },
      {
        id: "skill:brave-search",
        name: "skill:brave-search",
        description: "Web search via Brave API",
        source: "skill",
        scope: "user",
        path: "~/.pi/agent/skills/brave-search/SKILL.md",
      },
    ]);
    // exportHtml stays deliberately omitted (see the sprint-037 test above) so the
    // unsupported-provider-method → rpc_error path remains covered now that listCommands exists.
    expect(session.exportHtml).toBeUndefined();
  });
});

describe("extension UI (sprint-066, task-002)", () => {
  it("advertises supportsExtensionUi: true", async () => {
    const client = new MockAgentClient();
    expect(client.capabilities.supportsExtensionUi).toBe(true);
    const session = await client.createSession({ provider: "mock", cwd: "/tmp" });
    expect(session.capabilities.supportsExtensionUi).toBe(true);
  });

  it("emitUiRequest pushes a scripted request to every subscriber, filling sensible defaults", async () => {
    const client = new MockAgentClient();
    const session = (await client.createSession({
      provider: "mock",
      cwd: "/tmp",
    })) as MockAgentSession;
    const received: unknown[] = [];
    session.onUiRequest((req) => received.push(req));

    const emitted = session.emitUiRequest({ method: "confirm", payload: { message: "Proceed?" } });

    expect(received).toEqual([emitted]);
    expect(emitted.method).toBe("confirm");
    expect(emitted.expectsResponse).toBe(true);
    expect(emitted.payload).toEqual({ message: "Proceed?" });
    expect(typeof emitted.requestId).toBe("string");
  });

  it("respondToUi records the answer so a test can assert what the provider received", async () => {
    const client = new MockAgentClient();
    const session = (await client.createSession({
      provider: "mock",
      cwd: "/tmp",
    })) as MockAgentSession;

    const req = session.emitUiRequest({ method: "select" });
    session.respondToUi(req.requestId, { value: "Allow" });

    expect(session.uiResponses).toEqual([
      { providerRequestId: req.requestId, response: { value: "Allow" } },
    ]);
  });

  it("onUiRequest's Unsubscribe detaches the callback", async () => {
    const client = new MockAgentClient();
    const session = (await client.createSession({
      provider: "mock",
      cwd: "/tmp",
    })) as MockAgentSession;
    const received: unknown[] = [];
    const unsub = session.onUiRequest((req) => received.push(req));

    session.emitUiRequest({ method: "notify" });
    unsub();
    session.emitUiRequest({ method: "notify" });

    expect(received.length).toBe(1);
  });
});

describe("#ui script trigger (sprint-068, task-001)", () => {
  it("a scripted prompt raises the dialog instead of the normal echoed turn", async () => {
    const session = await makeMockSession();
    const { events } = collect(session);
    const uiRequests: unknown[] = [];
    session.onUiRequest((req) => uiRequests.push(req));

    await session.startTurn("#ui select");

    expect(uiRequests).toHaveLength(1);
    expect(events.some((e) => e.kind === "assistant_message")).toBe(false);
    expect(events.some((e) => e.kind === "turn_completed")).toBe(false);
  });

  it("answering the scripted dialog completes the turn and echoes the answer received", async () => {
    const session = await makeMockSession();
    const { events } = collect(session);
    let raised: { requestId: string } | undefined;
    session.onUiRequest((req) => (raised = req));

    await session.startTurn("#ui select");
    expect(raised).toBeDefined();
    const completed = waitForEvent(session, (e) => e.kind === "turn_completed");
    session.respondToUi(raised!.requestId, { value: "Allow" });
    await completed;

    const message = events.find((e) => e.kind === "assistant_message");
    expect(message && "text" in message ? message.text : undefined).toContain('value: "Allow"');
    expect(events.some((e) => e.kind === "turn_completed")).toBe(true);
  });

  it("cancelling a scripted dialog produces text showing the cancellation", async () => {
    const session = await makeMockSession();
    const { events } = collect(session);
    let raised: { requestId: string } | undefined;
    session.onUiRequest((req) => (raised = req));

    await session.startTurn("#ui confirm");
    const completed = waitForEvent(session, (e) => e.kind === "turn_completed");
    session.respondToUi(raised!.requestId, { cancelled: true });
    await completed;

    const message = events.find((e) => e.kind === "assistant_message");
    expect(message && "text" in message ? message.text : undefined).toContain("cancelled: true");
  });

  it("#ui multi 3 raises three dialogs that are all pending simultaneously", async () => {
    const session = await makeMockSession();
    const raised: { requestId: string }[] = [];
    session.onUiRequest((req) => raised.push(req));

    await session.startTurn("#ui multi 3");

    expect(raised).toHaveLength(3);
    expect(new Set(raised.map((r) => r.requestId)).size).toBe(3);
  });

  it("#ui help lists every recipe as assistant text and raises no dialog", async () => {
    const session = await makeMockSession();
    const { events } = collect(session);
    const uiRequests: unknown[] = [];
    session.onUiRequest((req) => uiRequests.push(req));

    const completed = waitForEvent(session, (e) => e.kind === "turn_completed");
    await session.startTurn("#ui help");
    await completed;

    expect(uiRequests).toHaveLength(0);
    const message = events.find((e) => e.kind === "assistant_message");
    expect(message && "text" in message ? message.text : undefined).toContain("#ui select");
    expect(events.some((e) => e.kind === "turn_completed")).toBe(true);
  });

  it("#ui notify raises a fire-and-forget request and completes without an echo (sprint-069/task-006)", async () => {
    const session = await makeMockSession();
    const { events } = collect(session);
    const uiRequests: { requestId: string; method: string; expectsResponse: boolean }[] = [];
    session.onUiRequest((req) => uiRequests.push(req));

    const completed = waitForEvent(session, (e) => e.kind === "turn_completed");
    await session.startTurn("#ui notify");
    await completed;

    expect(uiRequests).toHaveLength(1);
    expect(uiRequests[0]?.method).toBe("notify");
    expect(uiRequests[0]?.expectsResponse).toBe(false);
    // Fire-and-forget: never answered via respondToUi, yet the turn still completed (this is
    // exactly the hang this task fixed — `raiseScriptedDialog` no longer waits on a response for
    // an `expectsResponse: false` step), and nothing is echoed as assistant text for it.
    expect(events.some((e) => e.kind === "assistant_message")).toBe(false);
    expect(events.some((e) => e.kind === "turn_completed")).toBe(true);
  });

  it("#ui status and #ui widget raise retained-surface requests with their surface keys, then clear them", async () => {
    const session = await makeMockSession();
    const uiRequests: { method: string; surfaceKey?: string; removed?: boolean }[] = [];
    session.onUiRequest((req) => uiRequests.push(req));

    for (const prompt of [
      "#ui status hi",
      "#ui widget:below",
      "#ui status:clear",
      "#ui widget:clear",
    ]) {
      const completed = waitForEvent(session, (e) => e.kind === "turn_completed");
      await session.startTurn(prompt);
      await completed;
    }

    expect(uiRequests.map((r) => [r.method, r.surfaceKey, r.removed === true])).toEqual([
      ["setStatus", "status:mock", false],
      ["setWidget", "widget:mock-widget-below", false],
      ["setStatus", "status:mock", true],
      ["setWidget", "widget:mock-widget", true],
      ["setWidget", "widget:mock-widget-below", true],
    ]);
  });

  it("#ui notify:warning and #ui notify:error select the warning/error payloads", async () => {
    for (const [variant, level] of [
      ["warning", "warning"],
      ["error", "error"],
    ] as const) {
      const session = await makeMockSession();
      const raised: { payload: Record<string, unknown> }[] = [];
      session.onUiRequest((req) => raised.push(req));
      await session.startTurn(`#ui notify:${variant}`);
      expect(raised[0]?.payload.level).toBe(level);
    }
  });

  it("#ui set_editor_text raises a fire-and-forget request carrying only text and completes without an echo (sprint-069/task-007)", async () => {
    const session = await makeMockSession();
    const { events } = collect(session);
    const uiRequests: {
      requestId: string;
      method: string;
      expectsResponse: boolean;
      payload: Record<string, unknown>;
    }[] = [];
    session.onUiRequest((req) => uiRequests.push(req));

    const completed = waitForEvent(session, (e) => e.kind === "turn_completed");
    await session.startTurn("#ui set_editor_text");
    await completed;

    expect(uiRequests).toHaveLength(1);
    expect(uiRequests[0]?.method).toBe("set_editor_text");
    expect(uiRequests[0]?.expectsResponse).toBe(false);
    expect(uiRequests[0]?.payload).toEqual({ text: "retry the dns lookups with a 2s backoff" });
    expect(events.some((e) => e.kind === "assistant_message")).toBe(false);
    expect(events.some((e) => e.kind === "turn_completed")).toBe(true);
  });

  it("an ordinary prompt is unaffected and still echoes normally", async () => {
    const session = await makeMockSession();
    const { events } = collect(session);
    await session.run("hello there");
    const message = events.find((e) => e.kind === "assistant_message");
    expect(message && "text" in message ? message.text : undefined).toBe("echo: hello there");
  });
});

describe("agent todos (sprint-079, task-005)", () => {
  it("MOCK_CAPABILITIES advertises supportsTodos", () => {
    expect(MOCK_CAPABILITIES.supportsTodos).toBe(true);
  });

  it("emitTodos caps through capAgentTodos, reaches onTodos subscribers, and readTodos returns the latest list", async () => {
    const session = await makeMockSession();
    const received: unknown[] = [];
    session.onTodos((list) => received.push(list));

    const huge = Array.from({ length: 250 }, (_, i) => ({
      id: i + 1,
      subject: "x".repeat(600),
      status: "pending" as const,
    }));
    const emitted = session.emitTodos(huge);

    expect(emitted.tasks).toHaveLength(200);
    expect(emitted.truncated).toBe(true);
    expect(emitted.tasks[0]!.subject.length).toBeLessThanOrEqual(500);
    expect(received).toEqual([emitted]);
    expect(await session.readTodos()).toEqual(emitted);
  });

  it("client.readTodos(handle) returns the list last emitted under that handle", async () => {
    const client = new MockAgentClient();
    const session = (await client.createSession({
      provider: "mock",
      cwd: "/tmp",
    })) as MockAgentSession;
    const handle = session.describePersistence()!;

    expect(await client.readTodos!(handle)).toEqual({ tasks: [], truncated: false });

    const emitted = session.emitTodos([{ id: 1, subject: "one task", status: "pending" }]);
    expect(await client.readTodos!(handle)).toEqual(emitted);

    const replaced = session.emitTodos([{ id: 2, subject: "replaced", status: "completed" }]);
    expect(await client.readTodos!(handle)).toEqual(replaced);
  });

  it("client.readTodos(handle) for an unknown handle answers an empty list", async () => {
    const client = new MockAgentClient();
    expect(await client.readTodos!({ provider: "mock", sessionId: "never-emitted" })).toEqual({
      tasks: [],
      truncated: false,
    });
  });

  it("#todo plan then #todo advance on one session yields two snapshots in order", async () => {
    const session = await makeMockSession();
    const snapshots: unknown[] = [];
    session.onTodos((list) => snapshots.push(list));

    await session.run("#todo plan");
    await session.run("#todo advance");

    expect(snapshots).toHaveLength(2);
    const [plan, advanced] = snapshots as {
      tasks: { id: number; status: string }[];
    }[];
    expect(plan!.tasks[0]!.status).toBe("in_progress");
    expect(advanced!.tasks[0]!.status).toBe("completed");
    expect(advanced!.tasks[1]!.status).toBe("in_progress");
  });

  it("#todo help lists the recipes as assistant text and emits no snapshot", async () => {
    const session = await makeMockSession();
    const { events } = collect(session);
    const snapshots: unknown[] = [];
    session.onTodos((list) => snapshots.push(list));

    await session.run("#todo help");

    expect(snapshots).toHaveLength(0);
    const message = events.find((e) => e.kind === "assistant_message");
    expect(message && "text" in message ? message.text : undefined).toContain("#todo plan");
    expect(events.some((e) => e.kind === "turn_completed")).toBe(true);
  });

  it("an unrecognised #todo recipe falls back to help text and emits no snapshot", async () => {
    const session = await makeMockSession();
    const { events } = collect(session);
    const snapshots: unknown[] = [];
    session.onTodos((list) => snapshots.push(list));

    await session.run("#todo banana");

    expect(snapshots).toHaveLength(0);
    const message = events.find((e) => e.kind === "assistant_message");
    expect(message && "text" in message ? message.text : undefined).toContain(
      "#todo script recipes",
    );
  });

  it("#todo clear emits an empty list", async () => {
    const session = await makeMockSession();
    await session.run("#todo plan");
    const snapshots: unknown[] = [];
    session.onTodos((list) => snapshots.push(list));

    await session.run("#todo clear");

    expect(snapshots).toEqual([{ tasks: [], truncated: false }]);
  });

  it("an ordinary prompt is unaffected by #todo wiring", async () => {
    const session = await makeMockSession();
    const { events } = collect(session);
    await session.run("hello again");
    const message = events.find((e) => e.kind === "assistant_message");
    expect(message && "text" in message ? message.text : undefined).toBe("echo: hello again");
  });
});

describe("#tool scenario (sprint-058, task-004)", () => {
  async function toolEvents(prompt: string) {
    const session = await makeMockSession();
    const { events } = collect(session);
    await session.run(prompt);
    return { events };
  }

  it("#tool shell emits start, 3 growing partials, end, then the echo", async () => {
    const { events } = await toolEvents("#tool shell");
    expect(events.map((e) => e.kind)).toEqual([
      "turn_started",
      "tool_call",
      "tool_call",
      "tool_call",
      "tool_call",
      "tool_call",
      "assistant_message",
      "turn_completed",
    ]);
    const tools = events.filter((e) => e.kind === "tool_call");
    expect(tools.map((e) => e.status)).toEqual([
      "running",
      "running",
      "running",
      "running",
      "completed",
    ]);
    expect(tools.map((e) => e.partial === true)).toEqual([false, true, true, true, false]);
    expect(new Set(tools.map((e) => e.callId)).size).toBe(1);

    const partialOutputs = tools.filter((e) => e.partial).map((e) => e.tool.output ?? "");
    expect(partialOutputs).toHaveLength(3);
    expect(partialOutputs[1]!.startsWith(partialOutputs[0]!)).toBe(true);
    expect(partialOutputs[2]!.startsWith(partialOutputs[1]!)).toBe(true);
    expect(partialOutputs[2]!.length).toBeGreaterThan(partialOutputs[0]!.length);
    expect(tools[4]!.tool.output?.startsWith(partialOutputs[2]!)).toBe(true);
  });

  it("a bare #tool runs the shell recipe", async () => {
    const { events } = await toolEvents("#tool");
    expect(events.filter((e) => e.kind === "tool_call")).toHaveLength(5);
  });

  it("#tool empty ends with an empty final output", async () => {
    const { events } = await toolEvents("#tool empty");
    const tools = events.filter((e) => e.kind === "tool_call");
    expect(tools.filter((e) => e.partial)).toHaveLength(3);
    const end = tools.at(-1)!;
    expect(end.status).toBe("completed");
    expect(end.tool).toMatchObject({ kind: "shell", output: "" });
  });

  it("#tool help lists the recipes and emits no tool events", async () => {
    const { events } = await toolEvents("#tool help");
    expect(events.some((e) => e.kind === "tool_call")).toBe(false);
    const message = events.find((e) => e.kind === "assistant_message");
    expect(message && "text" in message ? message.text : "").toContain("#tool shell");
  });

  it("an unrecognised #tool recipe shows help", async () => {
    const { events } = await toolEvents("#tool banana");
    expect(events.some((e) => e.kind === "tool_call")).toBe(false);
  });

  it("#tool fail ends in an error row", async () => {
    const { events } = await toolEvents("#tool fail");
    const tools = events.filter((e) => e.kind === "tool_call");
    expect(tools).toHaveLength(5);
    expect(tools.at(-1)!.status).toBe("error");
    expect(events.at(-1)!.kind).toBe("turn_completed");
  });

  it("#tool slow emits the same events one step at a time, running until its end", async () => {
    const client = new MockAgentClient({ toolStepMs: 15 });
    const session = (await client.createSession({
      provider: "mock",
      cwd: "/tmp",
    })) as MockAgentSession;
    const { events } = collect(session);
    const firstPartial = waitForEvent(session, (e) => e.kind === "tool_call" && e.partial === true);
    const done = session.run("#tool slow");

    await firstPartial;
    // The call has started and streamed once; its end is still at least one step away.
    expect(events.filter((e) => e.kind === "tool_call")).toHaveLength(2);

    await done;
    const tools = events.filter((e) => e.kind === "tool_call");
    expect(tools.map((e) => e.status)).toEqual([
      "running",
      "running",
      "running",
      "running",
      "completed",
    ]);
    expect(events.at(-1)!.kind).toBe("turn_completed");
  });

  it("interrupting #tool slow stops its remaining events", async () => {
    vi.useFakeTimers();
    try {
      const client = new MockAgentClient({ toolStepMs: 15 });
      const session = (await client.createSession({
        provider: "mock",
        cwd: "/tmp",
      })) as MockAgentSession;
      const { events } = collect(session);
      const done = session.run("#tool slow");
      await vi.advanceTimersByTimeAsync(25); // the start row at 5 ms, the first partial at 20 ms
      expect(events.filter((e) => e.kind === "tool_call")).toHaveLength(2);

      await session.interrupt();
      await done;
      await vi.advanceTimersByTimeAsync(1000);
      expect(events.filter((e) => e.kind === "tool_call")).toHaveLength(2);
      expect(events.at(-1)!.kind).toBe("turn_canceled");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("mock provider — #stream recipes (sprint-083/task-002)", () => {
  async function streamKinds(prompt: string): Promise<AgentStreamEvent[]> {
    const session = await makeMockSession();
    const { events } = collect(session);
    await session.run(prompt);
    return events;
  }

  it("#stream reasoning emits a reasoning event and completes", async () => {
    const events = await streamKinds("#stream reasoning");
    expect(events.map((e) => e.kind)).toEqual([
      "turn_started",
      "reasoning",
      "reasoning",
      "assistant_message",
      "turn_completed",
    ]);
  });

  it("#stream fail ends in turn_failed", async () => {
    const events = await streamKinds("#stream fail");
    expect(events.map((e) => e.kind)).toEqual(["turn_started", "turn_failed"]);
  });

  it("#stream error emits error then turn_failed", async () => {
    const events = await streamKinds("#stream error");
    expect(events.map((e) => e.kind)).toEqual(["turn_started", "error", "turn_failed"]);
  });

  it("#stream help lists the recipes", async () => {
    const events = await streamKinds("#stream help");
    const message = events.find((e) => e.kind === "assistant_message");
    expect(message && "text" in message ? message.text : "").toContain("#stream reasoning");
  });

  it("#stream svg writes its message one delta per step; an interrupt stops the rest", async () => {
    vi.useFakeTimers();
    try {
      const client = new MockAgentClient({ streamStepMs: 15 });
      const session = (await client.createSession({
        provider: "mock",
        cwd: "/tmp",
      })) as MockAgentSession;
      const { events } = collect(session);
      const done = session.run("#stream svg");
      await vi.advanceTimersByTimeAsync(40); // deltas at 5, 20 and 35 ms
      expect(events.filter((e) => e.kind === "assistant_message")).toHaveLength(3);

      await session.interrupt();
      await done;
      await vi.advanceTimersByTimeAsync(1000);
      expect(events.filter((e) => e.kind === "assistant_message")).toHaveLength(3);
      expect(events.at(-1)!.kind).toBe("turn_canceled");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("MockAgentSession exit", () => {
  it("crash() ends a running turn as turn_failed, then reports the reason to onExit", async () => {
    const session = await makeMockSession();
    const order: string[] = [];
    session.subscribe((e) => order.push(e.kind === "turn_failed" ? `failed:${e.error}` : e.kind));
    session.onExit((reason) => order.push(`exit:${reason}`));

    await session.startTurn("hello");
    session.crash("killed");

    expect(order.slice(-2)).toEqual(["failed:killed", "exit:killed"]);
  });

  it("crash() between turns only reports to onExit, and close() reports nothing", async () => {
    const idle = await makeMockSession();
    const events = collect(idle).events;
    const reasons: string[] = [];
    idle.onExit((reason) => reasons.push(reason));
    idle.crash("killed");
    expect(reasons).toEqual(["killed"]);
    expect(events).toEqual([]);

    const closed = await makeMockSession();
    closed.onExit((reason) => reasons.push(reason));
    await closed.close();
    closed.crash("late");
    expect(reasons).toEqual(["killed"]);
  });
});

describe("mock provider — queue requests", () => {
  it("clearQueue returns queued texts in order, empties both queues and emits one empty queue_update", async () => {
    const session = await makeMockSession();
    const { events } = collect(session);
    await session.steer("s1");
    await session.followUp("f1");
    await session.steer("s2");
    events.length = 0;
    expect(await session.clearQueue()).toEqual({ steering: ["s1", "s2"], followUp: ["f1"] });
    expect(events).toEqual([{ kind: "queue_update", steering: [], followUp: [] }]);
    expect(await session.clearQueue()).toEqual({ steering: [], followUp: [] });
  });

  it("#handled answers handled and queues nothing", async () => {
    const session = await makeMockSession();
    const { events } = collect(session);
    expect(await session.steer("#handled now")).toEqual({ disposition: "handled" });
    expect(await session.followUp("#handled later")).toEqual({ disposition: "handled" });
    expect(await session.steer("plain")).toEqual({ disposition: "queued" });
    expect(events).toHaveLength(1);
    expect(await session.clearQueue()).toEqual({ steering: ["plain"], followUp: [] });
  });
});

function userTexts(rows: TimelineRow[]): (string | undefined)[] {
  return rows.flatMap((row) => (row.event.kind === "user_message" ? [row.event.text] : []));
}

describe("mock provider — fork from the transcript", () => {
  const PICTURE = { mimeType: "image/png", data: "Zm9v" };

  /** Three prompts run to the end; the third carries an image. */
  async function conversation(): Promise<{
    client: MockAgentClient;
    session: MockAgentSession;
    source: PersistenceHandle;
  }> {
    const client = new MockAgentClient({ turnDelayMs: 0 });
    const session = (await client.createSession({
      provider: "mock",
      cwd: "/tmp",
    })) as MockAgentSession;
    await session.run("one");
    await session.run("two");
    await session.run("three", { images: [PICTURE] });
    return { client, session, source: session.describePersistence() as PersistenceHandle };
  }

  it("shakes a #stream long session once, leaving its timeline unchanged", async () => {
    const client = new MockAgentClient({ turnDelayMs: 0 });
    const session = (await client.createSession({
      provider: "mock",
      cwd: "/tmp",
    })) as MockAgentSession;
    await session.run("#stream long");
    const source = session.describePersistence() as PersistenceHandle;
    const rows = (await client.hydrateTimeline?.(source)) ?? [];
    const opts = { agentId: "a", home: "/tmp/unused" };

    const first = await client.shakeSession?.(source, opts);
    expect(first).toMatchObject({ outcome: "shaken" });
    if (first?.outcome !== "shaken") throw new Error("expected shaken");
    expect(first.regions).toBeGreaterThan(0);
    expect(first.tokensAfter).toBeLessThan(first.tokensBefore);
    expect(await client.hydrateTimeline?.(source)).toEqual(rows);

    expect(await client.shakeSession?.(source, opts)).toMatchObject({
      outcome: "nothing_to_shake",
    });
  });

  it("has nothing to shake in a fresh agent", async () => {
    const client = new MockAgentClient({ turnDelayMs: 0 });
    const session = (await client.createSession({
      provider: "mock",
      cwd: "/tmp",
    })) as MockAgentSession;
    const source = session.describePersistence() as PersistenceHandle;
    expect(await client.shakeSession?.(source, { agentId: "a", home: "/tmp/unused" })).toEqual({
      outcome: "nothing_to_shake",
      tokensBefore: 0,
    });
  });

  it("lists the user messages in order", async () => {
    const { client, source } = await conversation();
    const messages = (await client.forkMessages?.(source)) ?? [];
    expect(messages.map((m) => m.text)).toEqual(["one", "two", "three"]);
    expect(new Set(messages.map((m) => m.entryId)).size).toBe(3);
  });

  it("forks before the 3rd message: a new handle whose resumed history is the first two exchanges", async () => {
    const { client, session, source } = await conversation();
    const sourceRows = (await client.hydrateTimeline?.(source)) ?? [];
    const third = (await client.forkMessages?.(source))?.[2];

    const forked = await client.forkSession?.(source, third!.entryId, {
      cwd: "/tmp",
      title: "T (Fork 1)",
    });

    expect(forked?.text).toBe("three");
    expect(forked?.images).toEqual([PICTURE]);
    expect(forked?.handle).toMatchObject({ provider: "mock" });
    expect(forked?.handle?.nativeHandle).not.toBe(source.nativeHandle);

    const rows = (await client.hydrateTimeline?.(forked!.handle!)) ?? [];
    expect(rows.map((row) => row.event.kind)).toEqual([
      "user_message",
      "turn_started",
      "assistant_message",
      "turn_completed",
      "user_message",
      "turn_started",
      "assistant_message",
      "turn_completed",
    ]);
    expect(userTexts(rows)).toEqual(["one", "two"]);
    expect(rows.map((row) => row.seq)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(rows.map((row) => row.epoch)).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);

    // The source is not changed, and the fork keeps the ids of the messages it kept.
    expect(await client.hydrateTimeline?.(source)).toEqual(sourceRows);
    expect(userTexts(sourceRows)).toEqual(["one", "two", "three"]);
    expect((await client.forkMessages?.(forked!.handle!))?.map((m) => m.entryId)).toEqual(
      (await client.forkMessages?.(source))?.slice(0, 2).map((m) => m.entryId),
    );
    expect(session.describePersistence()).toEqual(source);
  });

  it("resuming the fork carries on from its history, under the handle it was given", async () => {
    const { client, source } = await conversation();
    const second = (await client.forkMessages?.(source))?.[1];
    const forked = await client.forkSession?.(source, second!.entryId, {
      cwd: "/tmp",
      title: "T (Fork 1)",
    });

    const resumed = await client.resumeSession(forked!.handle!, {}, { cwd: "/tmp" });
    expect(resumed.describePersistence()).toMatchObject({
      nativeHandle: forked!.handle!.nativeHandle,
    });
    await resumed.run("fresh");

    const rows = (await client.hydrateTimeline?.(forked!.handle!)) ?? [];
    expect(userTexts(rows)).toEqual(["one", "fresh"]);
    expect(userTexts((await client.hydrateTimeline?.(source)) ?? [])).toEqual([
      "one",
      "two",
      "three",
    ]);
  });

  it("gives no handle for the first message", async () => {
    const { client, source } = await conversation();
    const first = (await client.forkMessages?.(source))?.[0];
    expect(
      await client.forkSession?.(source, first!.entryId, { cwd: "/tmp", title: "T (Fork 1)" }),
    ).toEqual({ handle: null, text: "one", images: [] });
  });

  it("refuses an entry that is not a user message, with code invalid_entry", async () => {
    const { client, source } = await conversation();
    const opts = { cwd: "/tmp", title: "T (Fork 1)" };
    // Entry 1 is the first turn's `turn_started`; the last entry is the last turn's `turn_completed`.
    for (const entryId of ["mock-entry-1", "mock-entry-999", "nope"]) {
      await expect(client.forkSession?.(source, entryId, opts)).rejects.toMatchObject({
        name: "ForkError",
        code: "invalid_entry",
      });
    }
    await expect(
      client.forkSession?.(
        { provider: "mock", nativeHandle: "mock:unknown" },
        "mock-entry-0",
        opts,
      ),
    ).rejects.toMatchObject({ code: "invalid_entry" });
  });
});
