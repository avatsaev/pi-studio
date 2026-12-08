import type { AgentStreamEvent } from "@av-pi-studio/protocol";
import { describe, expect, it, vi } from "vitest";

import type { ProviderUiRequest } from "../../provider-contract.js";
import {
  askScriptCalls,
  getAskScriptHelpText,
  replayAskWalk,
  type AskDialog,
  type AskParams,
} from "./ask-script.js";
import { MockAgentClient, MockAgentSession } from "./mock-provider.js";

/** `#ask` recipes (features/questionnaire-form.md § Mock provider), driven through a mock session. */

async function openSession() {
  const client = new MockAgentClient({ turnDelayMs: 0 });
  const session = (await client.createSession({
    provider: "mock",
    cwd: "/tmp",
  })) as MockAgentSession;
  const events: AgentStreamEvent[] = [];
  const requests: ProviderUiRequest[] = [];
  session.subscribe((event) => events.push(event));
  session.onUiRequest((req) => requests.push(req));
  return { session, events, requests };
}

const kinds = (events: AgentStreamEvent[]): string[] => events.map((e) => e.kind);

/** The dialog of a request, in the shape `replayAskWalk` reports. */
function dialogOf(req: ProviderUiRequest): AskDialog {
  const { title, options, placeholder } = req.payload as {
    title: string;
    options?: string[];
    placeholder?: string;
  };
  return req.method === "select"
    ? { method: "select", title, options }
    : { method: "input", title, placeholder };
}

/** Answers the dialogs `requests` collects, one per entry of `replies`, each only once it is raised. */
async function answerAll(
  session: MockAgentSession,
  requests: ProviderUiRequest[],
  replies: (string | undefined)[],
): Promise<void> {
  for (let i = 0; i < replies.length; i++) {
    await vi.waitFor(() => expect(requests.length).toBeGreaterThan(i));
    const reply = replies[i];
    session.respondToUi(
      requests[i]!.requestId,
      reply === undefined ? { cancelled: true } : { value: reply },
    );
  }
}

/** Lets the promise chains a response resumes run to their end (they are microtasks only). */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

const toolCalls = (events: AgentStreamEvent[]) =>
  events.flatMap((e) => (e.kind === "tool_call" ? [e] : []));

describe("#ask", () => {
  it("raises the same dialogs as rpiv's walk, one at a time, and ends the call with its envelope and details", async () => {
    const { session, events, requests } = await openSession();
    const [params] = askScriptCalls("default") as [AskParams];
    const replies = [
      "1,3; mine",
      "2. Go — Go snippet",
      "5. Type something.",
      "",
      "5. Type something.",
      "sfdsf",
    ];
    const expected = await replayAskWalk(params, replies);

    const done = session.run("#ask");
    // The call is running before the first dialog; a dialog waits for its answer before the next.
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    expect(kinds(events)).toEqual(["turn_started", "tool_call"]);
    expect(toolCalls(events)[0]).toMatchObject({
      status: "running",
      tool: { kind: "tool", name: "ask_user_question", arguments: params },
    });
    await flush();
    expect(requests).toHaveLength(1);

    await answerAll(session, requests, replies);
    await done;

    expect(requests.map((r) => ({ method: r.method, expectsResponse: r.expectsResponse }))).toEqual(
      expected.dialogs.map((d) => ({ method: d.method, expectsResponse: true })),
    );
    expect(requests.map(dialogOf)).toEqual(expected.dialogs);
    expect(requests.some((r) => r.timeoutMs !== undefined)).toBe(false);

    expect(kinds(events)).toEqual([
      "turn_started",
      "tool_call",
      "tool_call",
      "assistant_message",
      "turn_completed",
    ]);
    const end = toolCalls(events)[1];
    expect(end).toMatchObject({
      callId: toolCalls(events)[0]!.callId,
      status: "completed",
      tool: { kind: "tool", name: "ask_user_question", output: expected.envelope.text },
    });
    expect(end?.tool).toMatchObject({ details: expected.envelope.details });
    expect(end?.tool).not.toHaveProperty("arguments");
  });

  it("a dismissed dialog ends the call with the decline text and cancelled details", async () => {
    const { session, events, requests } = await openSession();
    const done = session.run("#ask");
    await answerAll(session, requests, ["2", undefined]);
    await done;

    expect(requests).toHaveLength(2);
    expect(toolCalls(events)[1]).toMatchObject({
      status: "completed",
      tool: {
        kind: "tool",
        output: "User declined to answer questions",
        details: {
          answers: [
            {
              questionIndex: 0,
              question: "Which of these tools should we test next?",
              kind: "multi",
              answer: null,
              selected: ["grep"],
            },
          ],
          cancelled: true,
        },
      },
    });
  });

  it("#ask one raises one select and completes", async () => {
    const { session, events, requests } = await openSession();
    const done = session.run("#ask one");
    await answerAll(session, requests, ["1. Staging — Deploy to the staging cluster"]);
    await done;

    expect(requests.map((r) => r.method)).toEqual(["select"]);
    expect(toolCalls(events)[1]).toMatchObject({
      tool: {
        output: expect.stringContaining('"Which environment should we deploy to?"="Staging"'),
        details: { cancelled: false },
      },
    });
  });

  it("#ask cut and #ask big start with argumentsCut; the walk is unaffected", async () => {
    const cut = await openSession();
    const cutDone = cut.session.run("#ask cut");
    await vi.waitFor(() => expect(toolCalls(cut.events)).toHaveLength(1));
    const cutTool = toolCalls(cut.events)[0]!.tool;
    expect(cutTool.kind === "tool" && cutTool.argumentsCut?.map((c) => c.path)).toEqual([
      "/questions/0/options/0/preview",
      "/questions/0/options/1/preview",
    ]);
    await answerAll(cut.session, cut.requests, [undefined]);
    await cutDone;

    const big = await openSession();
    const bigDone = big.session.run("#ask big");
    await vi.waitFor(() => expect(toolCalls(big.events)).toHaveLength(1));
    const bigTool = toolCalls(big.events)[0]!.tool;
    expect(bigTool.kind === "tool" && bigTool.argumentsCut).toEqual([
      { path: "/questions", omittedItems: 1 },
    ]);
    // The extension asks all three questions, though the wire copy of the arguments lost one.
    await answerAll(big.session, big.requests, ["1", "1", "1"]);
    await bigDone;
    expect(big.requests).toHaveLength(3);
  });

  it("#ask two starts two calls at once and interleaves their dialogs", async () => {
    const { session, events, requests } = await openSession();
    const done = session.run("#ask two");

    await vi.waitFor(() => expect(requests).toHaveLength(2));
    // Both rows are running, before either has an end row.
    expect(toolCalls(events).map((e) => e.status)).toEqual(["running", "running"]);
    const [first, second] = toolCalls(events);
    expect(first!.callId).not.toBe(second!.callId);
    expect(requests.map((r) => r.method).toSorted()).toEqual(["input", "select"]);

    // Answer them in reverse: each call ends when its own walk ends.
    const select = requests.find((r) => r.method === "select")!;
    const input = requests.find((r) => r.method === "input")!;
    session.respondToUi(input.requestId, { value: "1,3" });
    await vi.waitFor(() => expect(toolCalls(events)).toHaveLength(3));
    expect(toolCalls(events)[2]).toMatchObject({ callId: second!.callId, status: "completed" });
    session.respondToUi(select.requestId, { value: "2. Production — Deploy to the live cluster" });
    await done;

    expect(toolCalls(events)[3]).toMatchObject({ callId: first!.callId, status: "completed" });
    expect(kinds(events).slice(-2)).toEqual(["assistant_message", "turn_completed"]);
  });

  it("#ask help lists the recipes and raises nothing", async () => {
    const { session, events, requests } = await openSession();
    await session.run("#ask help");
    expect(requests).toHaveLength(0);
    expect(toolCalls(events)).toHaveLength(0);
    const message = events.find((e) => e.kind === "assistant_message");
    expect(message && "text" in message ? message.text : undefined).toBe(getAskScriptHelpText());
  });

  it("an interrupt while a dialog is pending ends the turn without a tool end row or a next dialog", async () => {
    const { session, events, requests } = await openSession();
    void session.startTurn("#ask");
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    await session.interrupt();
    session.respondToUi(requests[0]!.requestId, { value: "1" });
    await flush();

    expect(requests).toHaveLength(1);
    expect(kinds(events)).toEqual(["turn_started", "tool_call", "turn_canceled"]);
  });
});
