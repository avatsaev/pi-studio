import { randomUUID } from "node:crypto";

import type { AgentStreamEvent } from "@av-pi-studio/protocol";
import { describe, expect, it } from "vitest";

import type { AgentRecord } from "../persistence/entity-schemas.js";
import { agentCalls } from "../test-support/answer-then-run.js";
import { watchAllStreams } from "../test-support/stream-sink.js";
import { AgentManager } from "./agent-manager.js";
import { AgentService } from "./agent-service.js";
import type { AgentClient, AgentSession, Unsubscribe } from "./provider-contract.js";
import { MOCK_CAPABILITIES } from "./providers/mock/mock-provider.js";

/**
 * Streamed text is joined for 40 ms before it is recorded and sent (features/daemon-performance.md
 * § B6), and the held text is delivered before the turn's own end row and its status.
 */

const NOW = "2026-06-11T12:00:00.000Z";

/** A session whose turn is the script: it emits through the turn's subscription, then may reject. */
class ScriptedSession implements AgentSession {
  readonly provider = "mock";
  readonly id = randomUUID();
  readonly capabilities = MOCK_CAPABILITIES;
  private readonly subscribers = new Set<(event: AgentStreamEvent) => void>();

  constructor(
    private readonly script: (emit: (event: AgentStreamEvent) => void) => Promise<void>,
  ) {}

  subscribe(cb: (event: AgentStreamEvent) => void): Unsubscribe {
    this.subscribers.add(cb);
    return () => this.subscribers.delete(cb);
  }
  startTurn(): Promise<{ turnId: string }> {
    return Promise.resolve({ turnId: "t1" });
  }
  run(): Promise<void> {
    return this.script((event) => {
      for (const cb of this.subscribers) cb(event);
    });
  }
  interrupt(): Promise<void> {
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
  getRuntimeInfo() {
    return { provider: "mock" };
  }
  describePersistence() {
    return null;
  }
}

async function setup(script: ConstructorParameters<typeof ScriptedSession>[0]) {
  const wire: unknown[] = [];
  const record: AgentRecord = {
    id: randomUUID(),
    provider: "mock",
    cwd: "/work",
    createdAt: NOW,
    updatedAt: NOW,
    labels: {},
    lastStatus: "idle",
  };
  const manager = new AgentManager({
    home: "/unused",
    saveAgent: () => Promise.resolve(),
    loadAllAgents: () => Promise.resolve([record]),
    now: () => NOW,
  });
  await manager.recover();
  manager.attachSession(record.id, new ScriptedSession(script));
  const service = new AgentService({
    manager,
    resolveClient: () => ({}) as AgentClient,
    broadcast: (_, message) => wire.push(message),
    streams: watchAllStreams((envelope) => wire.push(envelope)),
    now: () => NOW,
  });
  const run = () => agentCalls(service).sendSettled({ agentId: record.id, prompt: "go" });
  const rows = () => manager.timelines.get(record.id)?.allRows() ?? [];
  /** What the wire carried, as short labels: `stream:<kind>[:<seq>]` and `update:<status>`. */
  const labels = (): string[] =>
    wire.flatMap((envelope) => {
      const wrapped = envelope as { message?: Record<string, unknown> };
      const message = wrapped.message ?? (envelope as Record<string, unknown>);
      if (message.type === "agent_stream") {
        return [`stream:${(message.event as AgentStreamEvent).kind}:${String(message.seq)}`];
      }
      return message.type === "agent_update" ? [`update:${String(message.status)}`] : [];
    });
  return { run, rows, labels, record, manager };
}

const delta = (text: string, messageId = "m1"): AgentStreamEvent => ({
  kind: "assistant_message",
  messageId,
  text,
});

describe("turn delta batching", () => {
  it("stores an assistant row whose text is the concatenation of the provider's deltas, in few frames", async () => {
    const deltas = Array.from({ length: 100 }, (_, i) => `w${i} `);
    const { run, rows, labels } = await setup(async (emit) => {
      emit({ kind: "turn_started" });
      for (const text of deltas) emit(delta(text));
      emit({ kind: "assistant_message", messageId: "m1", final: true });
      emit({ kind: "turn_completed" });
    });

    await run();

    const assistant = rows().filter((r) => r.event.kind === "assistant_message");
    expect(assistant).toHaveLength(1);
    expect(assistant[0]!.event).toMatchObject({ text: deltas.join(""), final: true });
    // 100 deltas arrived in one tick: they are one frame, not a hundred.
    expect(labels().filter((l) => l.startsWith("stream:assistant_message"))).toHaveLength(1);
  });

  it("delivers held text before the tool call that follows it", async () => {
    const { run, rows } = await setup(async (emit) => {
      emit({ kind: "turn_started" });
      emit(delta("let me look. "));
      emit(delta("one moment"));
      emit({ kind: "tool_call", callId: "c1", tool: { kind: "shell" }, status: "running" });
      emit({ kind: "turn_completed" });
    });

    await run();

    expect(rows().map((r) => r.event.kind)).toEqual([
      "user_message",
      "turn_started",
      "assistant_message",
      "tool_call",
      "turn_completed",
    ]);
    expect(rows()[2]!.event).toMatchObject({ text: "let me look. one moment" });
  });

  it("records the held text, then the turn's failure row, then settles, when run rejects", async () => {
    const { run, rows, labels } = await setup(async (emit) => {
      emit({ kind: "turn_started" });
      emit(delta("half an ans"));
      throw new Error("provider died");
    });

    await run();

    expect(rows().map((r) => r.event.kind)).toEqual([
      "user_message",
      "turn_started",
      "assistant_message",
      "turn_failed",
    ]);
    expect(rows()[2]!.event).toMatchObject({ text: "half an ans" });
    const wire = labels();
    const lastStream = wire.findLastIndex((l) => l.startsWith("stream:"));
    expect(wire.indexOf("update:error")).toBeGreaterThan(lastStream);
    expect(wire.findIndex((l) => l.startsWith("stream:assistant_message"))).toBeLessThan(
      wire.findIndex((l) => l.startsWith("stream:turn_failed")),
    );
  });

  it("delivers the held text when run ends with no terminal event, before the status settles", async () => {
    const { run, rows, labels } = await setup(async (emit) => {
      emit(delta("an inline slash command's reply"));
    });

    await run();

    expect(rows().map((r) => r.event.kind)).toEqual(["user_message", "assistant_message"]);
    const wire = labels();
    expect(wire.at(-1)).toBe("update:idle");
    expect(wire.findIndex((l) => l.startsWith("stream:assistant_message"))).toBeLessThan(
      wire.indexOf("update:idle", wire.indexOf("update:running")),
    );
  });

  it("flushes into the store the turn holds when the agent is archived mid-turn", async () => {
    let held: ReturnType<AgentManager["timelines"]["get"]>;
    const { run, manager, record } = await setup(async (emit) => {
      emit({ kind: "turn_started" });
      emit(delta("late words"));
      held = manager.timelines.get(record.id);
      await manager.archiveAgent(record.id);
    });

    await run();

    // The archive evicted the registry's store; the turn still wrote the held text into its own.
    expect(manager.timelines.get(record.id)).toBeUndefined();
    expect(held!.allRows().map((r) => r.event)).toContainEqual(
      expect.objectContaining({ kind: "assistant_message", text: "late words" }),
    );
  });
});
