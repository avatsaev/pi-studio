import { randomUUID } from "node:crypto";

import type { AgentStreamEvent } from "@av-pi-studio/protocol";
import { describe, expect, it, vi } from "vitest";

import type { AgentRecord } from "../persistence/entity-schemas.js";
import { agentCalls } from "../test-support/answer-then-run.js";
import { noStreams } from "../test-support/stream-sink.js";
import { AgentManager } from "./agent-manager.js";
import { AgentService } from "./agent-service.js";
import { MOCK_CAPABILITIES } from "./providers/mock/mock-provider.js";
import type { AgentClient, AgentSession, SteerResult, Unsubscribe } from "./provider-contract.js";
import { SessionOperationsService } from "./session-operations.js";

/**
 * The session recorder with a stub session that echoes user messages the way Pi does
 * (features/extension-activity-timeline.md § Echo matching, § A turn Pi starts on its own): the
 * client's own prompt and steers show once, an extension's injected message shows once, and a run
 * Pi starts while a client turn is still settling is recorded at once and claimed after.
 */

const NOW = "2026-12-08T12:00:00.000Z";

/** A session scripted by the test: `run()` calls `script`, which may emit and wait. */
class StubSession implements AgentSession {
  readonly provider = "mock";
  readonly id = randomUUID();
  readonly capabilities = MOCK_CAPABILITIES;
  readonly subscribers = new Set<(event: AgentStreamEvent) => void>();
  script: (prompt: string, emit: (event: AgentStreamEvent) => void) => Promise<void> = () =>
    Promise.resolve();
  readonly steered: string[] = [];
  /** What Pi does while it takes a steer, before it answers (a `queue_update`). */
  onSteer: (message: string, emit: (event: AgentStreamEvent) => void) => void = () => {};

  subscribe(cb: (event: AgentStreamEvent) => void): Unsubscribe {
    this.subscribers.add(cb);
    return () => this.subscribers.delete(cb);
  }
  startTurn(): Promise<{ turnId: string }> {
    return Promise.resolve({ turnId: "t1" });
  }
  run(prompt: string): Promise<void> {
    return this.script(prompt, (event) => this.emit(event));
  }
  steer(message: string): Promise<SteerResult> {
    this.steered.push(message);
    this.onSteer(message, (event) => this.emit(event));
    return Promise.resolve({ disposition: "queued" });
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
  emit(event: AgentStreamEvent): void {
    for (const cb of this.subscribers) cb(event);
  }
}

async function setup() {
  const rec: AgentRecord = {
    id: randomUUID(),
    provider: "mock",
    cwd: "/work",
    createdAt: NOW,
    updatedAt: NOW,
    labels: {},
    lastStatus: "idle",
  };
  /** While set, persisting a record waits: a turn's settle is held with its claim. */
  let saveGate: PromiseWithResolvers<void> | undefined;
  let saveWaiting = false;
  const manager = new AgentManager({
    home: "/unused",
    saveAgent: () => {
      if (!saveGate) return Promise.resolve();
      saveWaiting = true;
      return saveGate.promise;
    },
    loadAllAgents: () => Promise.resolve([rec]),
    deleteAgent: () => Promise.resolve(true),
    now: () => NOW,
  });
  await manager.recover();
  const session = new StubSession();
  manager.attachSession(rec.id, session);
  const frames: Record<string, unknown>[] = [];
  const client = {
    resumeSession: () => Promise.reject(new Error("no resume")),
  } as unknown as AgentClient;
  const service = new AgentService({
    manager,
    resolveClient: () => client,
    broadcast: (_, message) => frames.push(message as Record<string, unknown>),
    streams: noStreams(),
    now: () => NOW,
  });
  const ops = new SessionOperationsService({
    manager,
    resolveClient: () => client,
    service,
    broadcast: () => {},
    streams: noStreams(),
    now: () => NOW,
  });
  const rows = (): AgentStreamEvent[] =>
    (manager.timelines.get(rec.id)?.allRows() ?? []).map((row) => row.event);
  const userTexts = (): (string | undefined)[] =>
    rows().flatMap((e) => (e.kind === "user_message" ? [e.text] : []));
  const statuses = (): unknown[] =>
    frames.filter((f) => f.type === "agent_update" && f.status !== undefined).map((f) => f.status);
  return {
    agentId: rec.id,
    manager,
    session,
    service,
    ops,
    calls: agentCalls(service),
    rows,
    userTexts,
    statuses,
    holdSaves: () => {
      saveGate = Promise.withResolvers<void>();
      return saveGate;
    },
    /** True once a persist is waiting on the gate. */
    savesWaiting: () => saveWaiting,
    releaseSaves: () => {
      saveGate?.resolve();
      saveGate = undefined;
      saveWaiting = false;
    },
  };
}

const user = (text: string): AgentStreamEvent => ({ kind: "user_message", text });

describe("echo matching", () => {
  it("shows the client's own prompt once when Pi echoes it", async () => {
    const { agentId, session, calls, userTexts } = await setup();
    session.script = (prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user(prompt));
      emit({ kind: "assistant_message", text: "ok", final: true });
      emit({ kind: "turn_completed" });
      return Promise.resolve();
    };
    await calls.sendSettled({ agentId, prompt: "hello" });
    expect(userTexts()).toEqual(["hello"]);
  });

  it("shows each steer once when Pi echoes it as it delivers it", async () => {
    const { agentId, session, service, calls, ops, userTexts } = await setup();
    const gate = Promise.withResolvers<void>();
    session.script = async (prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user(prompt));
      await gate.promise;
      emit(user("steer one"));
      emit(user("steer two"));
      emit({ kind: "turn_completed" });
    };
    await calls.send({ agentId, prompt: "go" });
    await ops.handleSteer({ agentId, message: "steer one" }, "steer");
    await ops.handleSteer({ agentId, message: "steer two" }, "steer");
    gate.resolve();
    await service.turnSettled(agentId);

    expect(userTexts()).toEqual(["go", "steer one", "steer two"]);
  });

  it("shows a /command prompt once although Pi echoes the expanded text", async () => {
    const { agentId, session, calls, userTexts } = await setup();
    session.script = (_prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user("Use the x skill to do the thing: the skill's whole body"));
      emit({ kind: "turn_completed" });
      return Promise.resolve();
    };
    await calls.sendSettled({ agentId, prompt: "/skill:x do the thing" });
    expect(userTexts()).toEqual(["/skill:x do the thing"]);
  });

  it("shows a message an extension injected as a row of its own, once, with the prompt's row intact", async () => {
    const { agentId, session, calls, rows, userTexts } = await setup();
    session.script = (prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user(prompt));
      emit(user("injected follow-up"));
      emit({ kind: "turn_completed" });
      return Promise.resolve();
    };
    await calls.sendSettled({ agentId, prompt: "go" });

    expect(userTexts()).toEqual(["go", "injected follow-up"]);
    const injected = rows().filter((e) => e.kind === "user_message")[1];
    expect(injected?.kind === "user_message" && injected.messageId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("does not record the echo of a steer still queued when a turn ends as a second row (Stop, then Send)", async () => {
    const { agentId, session, service, calls, ops, userTexts } = await setup();
    const gate = Promise.withResolvers<void>();
    session.script = async (prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user(prompt));
      await gate.promise;
      emit({ kind: "turn_canceled" }); // Stop: Pi aborts the turn and keeps its queue
    };
    await calls.send({ agentId, prompt: "first" });
    await ops.handleSteer({ agentId, message: "same words" }, "steer");
    gate.resolve();
    await service.turnSettled(agentId);

    session.script = (prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user(prompt));
      emit(user("same words")); // the next run takes the leftover steer
      emit({ kind: "turn_completed" });
      return Promise.resolve();
    };
    await calls.sendSettled({ agentId, prompt: "second" });

    expect(userTexts()).toEqual(["first", "same words", "second"]);
  });

  it("does not let a steer Pi no longer holds swallow a later injected message of the same text", async () => {
    const { agentId, session, service, calls, ops, userTexts } = await setup();
    const gate = Promise.withResolvers<void>();
    session.script = async (prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user(prompt));
      await gate.promise;
      emit({ kind: "queue_update", steering: [], followUp: [] }); // the queue was emptied: never delivered
      emit({ kind: "turn_canceled" });
    };
    await calls.send({ agentId, prompt: "first" });
    await ops.handleSteer({ agentId, message: "same words" }, "steer");
    gate.resolve();
    await service.turnSettled(agentId);

    session.script = (prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user(prompt));
      emit(user("same words"));
      emit({ kind: "turn_completed" });
      return Promise.resolve();
    };
    await calls.sendSettled({ agentId, prompt: "second" });

    expect(userTexts()).toEqual(["first", "same words", "second", "same words"]);
  });

  it("does not let an inline-handled /command swallow the echo of the run it starts", async () => {
    const { agentId, session, calls, userTexts } = await setup();
    // The extension command is answered `handled`: no turn, no echo for the command itself.
    await calls.sendSettled({ agentId, prompt: "/probe-run" });

    session.emit({ kind: "turn_started" });
    session.emit(user("prompt sent by a command handler"));
    session.emit({ kind: "turn_completed" });
    await vi.waitFor(() => expect(userTexts()).toContain("prompt sent by a command handler"));
    expect(userTexts()).toEqual(["/probe-run", "prompt sent by a command handler"]);
  });
});

describe("the queue copy through the recorder", () => {
  it("keeps the typed text as Pi's form when no queue_update came before Pi answered", async () => {
    const { agentId, session, service, calls, ops, manager } = await setup();
    const gate = Promise.withResolvers<void>();
    session.script = async (prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user(prompt));
      await gate.promise;
      emit({ kind: "turn_completed" });
    };
    await calls.send({ agentId, prompt: "go" });
    await ops.handleSteer({ agentId, message: "keep going", clientMessageId: "m1" }, "steer");

    expect(manager.queues.of(agentId).messages()).toEqual([
      { messageId: "m1", kind: "steer", text: "keep going", piText: "keep going" },
    ]);
    gate.resolve();
    await service.turnSettled(agentId);
  });

  it("learns the form Pi queued a /skill steer under, shows its row once and drops it when Pi delivers it", async () => {
    const { agentId, session, service, calls, ops, manager, userTexts } = await setup();
    const gate = Promise.withResolvers<void>();
    session.script = async (prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user(prompt));
      await gate.promise;
      emit({ kind: "queue_update", steering: [], followUp: [] }); // delivered
      emit(user("Use the x skill to do it"));
      emit({ kind: "turn_completed" });
    };
    // Pi expands the command before it queues it, and tells the daemon before it answers.
    session.onSteer = (_message, emit) =>
      emit({ kind: "queue_update", steering: ["Use the x skill to do it"], followUp: [] });
    await calls.send({ agentId, prompt: "go" });
    await ops.handleSteer({ agentId, message: "/skill:x do it", clientMessageId: "m1" }, "steer");

    expect(manager.queues.of(agentId).messages()).toMatchObject([
      { messageId: "m1", text: "/skill:x do it", piText: "Use the x skill to do it" },
    ]);
    gate.resolve();
    await service.turnSettled(agentId);

    expect(manager.queues.holds(agentId)).toBe(false);
    expect(userTexts()).toEqual(["go", "/skill:x do it"]);
  });

  it("keeps a steer's echo expectation by id as well: a provider's copy with the id adds no row after a Stop", async () => {
    const { agentId, session, service, calls, ops, userTexts } = await setup();
    const gate = Promise.withResolvers<void>();
    session.script = async (prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user(prompt));
      await gate.promise;
      emit({ kind: "turn_canceled" });
    };
    await calls.send({ agentId, prompt: "first" });
    await ops.handleSteer({ agentId, message: "same words", clientMessageId: "m1" }, "steer");
    gate.resolve();
    await service.turnSettled(agentId);

    session.script = (prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user(prompt));
      emit({ kind: "user_message", messageId: "m1", text: "same words" });
      emit({ kind: "turn_completed" });
      return Promise.resolve();
    };
    await calls.sendSettled({ agentId, prompt: "second" });

    expect(userTexts()).toEqual(["first", "same words", "second"]);
  });
});

describe("a run Pi starts while a client turn is still settling (P6)", () => {
  it("records its rows at once, claims the agent after the client turn's release, and settles it", async () => {
    const {
      agentId,
      manager,
      session,
      service,
      calls,
      rows,
      statuses,
      holdSaves,
      savesWaiting,
      releaseSaves,
    } = await setup();
    // The command is `handled`: its turn ends at once, and the persisted status that settles it
    // waits, so the turn's claim is still held when Pi starts the run.
    session.script = () => {
      holdSaves();
      return Promise.resolve();
    };
    await calls.send({ agentId, prompt: "/probe-run" });
    // The turn's settle is waiting to persist: its run is over and its claim is still held.
    await vi.waitFor(() => expect(savesWaiting()).toBe(true));

    session.emit({ kind: "turn_started" });
    session.emit(user("prompt sent by a command handler"));
    session.emit({ kind: "assistant_message", text: "done", final: true });
    session.emit({ kind: "turn_completed" });

    // Recorded now, whilst the claim is still the client turn's.
    await vi.waitFor(() => expect(rows().map((e) => e.kind)).toContain("turn_completed"));
    expect(manager.isClaimed(agentId)).toBe(true);
    expect(statuses()).toEqual(["running"]);

    releaseSaves();
    await service.turnSettled(agentId);
    await vi.waitFor(() => expect(statuses()).toEqual(["running", "idle", "running", "idle"]));
    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(false));
  });
});

describe("a run Pi starts on its own", () => {
  it("makes the agent running under a claim until its terminal event, with one agent_update each way", async () => {
    const { agentId, manager, session, service, rows, statuses } = await setup();

    session.emit({ kind: "turn_started" });
    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(true));
    expect(service.hasTurn(agentId)).toBe(true);
    expect(manager.get(agentId)?.record.lastStatus).toBe("running");
    session.emit(user("extension prompt"));
    session.emit({ kind: "turn_completed" });

    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(false));
    expect(statuses()).toEqual(["running", "idle"]);
    expect(rows().map((e) => e.kind)).toEqual(["turn_started", "user_message", "turn_completed"]);
    expect(service.hasTurn(agentId)).toBe(false);
  });

  it("settles to error when the run fails", async () => {
    const { agentId, manager, session, statuses } = await setup();
    session.emit({ kind: "turn_started" });
    session.emit({ kind: "turn_failed", error: "boom" });
    await vi.waitFor(() => expect(statuses()).toEqual(["running", "error"]));
    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(false));
  });

  it("refuses a send as busy while it runs", async () => {
    const { agentId, manager, session, calls } = await setup();
    session.emit({ kind: "turn_started" });
    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(true));
    await expect(calls.send({ agentId, prompt: "x" })).rejects.toThrow("busy");
  });

  it("records a custom message sent while idle without touching the status or the claim", async () => {
    const { agentId, manager, session, rows, statuses } = await setup();
    session.emit({ kind: "custom_message", customType: "note", text: "hi" });

    await vi.waitFor(() => expect(rows()).toHaveLength(1));
    expect(statuses()).toEqual([]);
    expect(manager.isClaimed(agentId)).toBe(false);
    expect(manager.get(agentId)?.record.lastStatus).toBe("idle");
  });

  it("releases the claim and sends no agent_update when the agent is archived during the run", async () => {
    const { agentId, manager, session, statuses } = await setup();
    session.emit({ kind: "turn_started" });
    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(true));
    const before = statuses().length;

    await manager.archiveAgent(agentId);

    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(false));
    expect(statuses().slice(before)).toEqual([]);
  });

  it("records, in order, events the session emitted before the first subscriber", async () => {
    const { agentId, manager, rows, userTexts } = await setup();
    const early = new StubSession();
    // A session that held an event for its first subscriber hands it over inside `subscribe`.
    const held = [user("held one"), user("held two")];
    early.subscribe = (cb) => {
      for (const event of held) cb(event);
      early.subscribers.add(cb);
      return () => early.subscribers.delete(cb);
    };
    manager.attachSession(agentId, early);

    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    expect(userTexts()).toEqual(["held one", "held two"]);
  });
});

describe("compaction through the recorder", () => {
  it("closes a started row with a failed one when compact throws", async () => {
    const { agentId, session, service, rows } = await setup();
    session.emit({ kind: "compaction", compactionId: "c1", phase: "started" });
    await service.recorded(agentId);

    await service.failOpenCompaction(agentId, new Error("process crashed"));

    expect(rows().map((e) => (e.kind === "compaction" ? e.phase : e.kind))).toEqual([
      "started",
      "failed",
    ]);
  });

  it("adds nothing when the compaction already ended", async () => {
    const { agentId, session, service, rows } = await setup();
    session.emit({ kind: "compaction", compactionId: "c1", phase: "started" });
    session.emit({ kind: "compaction", compactionId: "c1", phase: "failed", error: "x" });
    await service.recorded(agentId);

    await service.failOpenCompaction(agentId, new Error("again"));
    expect(rows()).toHaveLength(2);
  });
});

describe("an automatic shake's divider", () => {
  const shaken: AgentStreamEvent = {
    kind: "compaction",
    compactionId: "shake-1",
    phase: "completed",
    method: "shake",
    reason: "threshold",
    tokensBefore: 33767,
    estimatedTokensAfter: 21487,
    regions: 2,
  };

  it("is one completed row, and the agent is neither claimed nor given a new status", async () => {
    const { agentId, manager, session, service, rows, statuses } = await setup();
    session.emit(shaken);
    await service.recorded(agentId);

    expect(rows()).toEqual([shaken]);
    expect(manager.isClaimed(agentId)).toBe(false);
    expect(statuses()).toEqual([]);
    expect(manager.get(agentId)?.record.lastStatus).toBe("idle");
  });

  it("adds no second row when the store already holds that shake (it was seeded from the file)", async () => {
    const { agentId, manager, session, service, rows } = await setup();
    // What hydration of the session file puts in a store: the same row, the same id.
    manager.timelines.getOrCreate(agentId).append(shaken);
    session.emit(shaken);
    await service.recorded(agentId);

    expect(rows()).toEqual([shaken]);
  });

  it("gives each shake its own row", async () => {
    const { agentId, session, service, rows } = await setup();
    session.emit(shaken);
    session.emit({ ...shaken, compactionId: "shake-2" });
    await service.recorded(agentId);

    expect(rows().map((e) => (e.kind === "compaction" ? e.compactionId : e.kind))).toEqual([
      "shake-1",
      "shake-2",
    ]);
  });

  it("does not close a compaction that is open", async () => {
    const { agentId, manager, session, service } = await setup();
    session.emit({ kind: "compaction", compactionId: "c1", phase: "started", reason: "manual" });
    session.emit(shaken);
    await service.recorded(agentId);

    expect(manager.claimKind(agentId)).toBe("compaction");
  });
});

describe("a compaction Pi runs on its own account", () => {
  const started: AgentStreamEvent = {
    kind: "compaction",
    compactionId: "c1",
    phase: "started",
    reason: "manual",
  };
  const completed: AgentStreamEvent = {
    kind: "compaction",
    compactionId: "c1",
    phase: "completed",
    reason: "manual",
    tokensBefore: 24275,
    estimatedTokensAfter: 1367,
  };

  it("claims an agent nothing holds, from its started row to its terminal row", async () => {
    const { agentId, manager, session, calls } = await setup();
    session.emit(started);
    await vi.waitFor(() => expect(manager.claimKind(agentId)).toBe("compaction"));
    await expect(calls.send({ agentId, prompt: "x" })).rejects.toThrow("is compacting");

    session.emit(completed);
    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(false));
  });

  it.each([
    ["fails", { kind: "compaction", compactionId: "c1", phase: "failed", error: "x" }],
    ["is canceled", { kind: "compaction", compactionId: "c1", phase: "canceled" }],
  ] as const)("frees the agent when it %s", async (_, terminal) => {
    const { agentId, manager, session } = await setup();
    session.emit(started);
    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(true));
    session.emit(terminal);
    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(false));
  });

  it("keeps the agent claimed after the client turn it began in has settled (Pi settles while the summary runs)", async () => {
    const { agentId, manager, session, service, calls, rows, statuses } = await setup();
    session.script = (prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user(prompt));
      emit(started);
      emit({ kind: "turn_completed" });
      return Promise.resolve();
    };
    await calls.sendSettled({ agentId, prompt: "go" });

    // The turn is over and its claim is released in favour of the compaction's, with no gap.
    expect(service.hasTurn(agentId)).toBe(false);
    expect(manager.claimKind(agentId)).toBe("compaction");
    expect(manager.get(agentId)?.record.lastStatus).toBe("idle");
    await expect(calls.send({ agentId, prompt: "again" })).rejects.toThrow("is compacting");

    session.emit(completed);
    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(false));
    expect(rows().map((e) => (e.kind === "compaction" ? `compaction:${e.phase}` : e.kind))).toEqual(
      [
        "user_message",
        "turn_started",
        "compaction:started",
        "turn_completed",
        "compaction:completed",
      ],
    );
    expect(statuses()).toEqual(["running", "idle"]);

    session.script = (_prompt, emit) => {
      emit({ kind: "turn_started" });
      emit({ kind: "turn_completed" });
      return Promise.resolve();
    };
    await calls.sendSettled({ agentId, prompt: "again" });
  });

  it("keeps the agent claimed after a run Pi started on its own settled while it still runs", async () => {
    const { agentId, manager, session } = await setup();
    session.emit({ kind: "turn_started" });
    await vi.waitFor(() => expect(manager.claimKind(agentId)).toBe("turn"));
    session.emit(started);
    session.emit({ kind: "turn_completed" });

    await vi.waitFor(() => expect(manager.get(agentId)?.record.lastStatus).toBe("idle"));
    await vi.waitFor(() => expect(manager.claimKind(agentId)).toBe("compaction"));
    session.emit(completed);
    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(false));
  });

  it("leaves a compaction that ended inside its turn to the turn", async () => {
    const { agentId, manager, session, calls } = await setup();
    session.script = (prompt, emit) => {
      emit({ kind: "turn_started" });
      emit(user(prompt));
      emit(started);
      emit(completed);
      emit({ kind: "turn_completed" });
      return Promise.resolve();
    };
    await calls.sendSettled({ agentId, prompt: "go" });
    expect(manager.isClaimed(agentId)).toBe(false);
  });

  it("leaves a compaction the daemon runs under that claim, and is not claimed twice", async () => {
    const { agentId, manager, session, service } = await setup();
    await manager.runExclusive(agentId, "compaction", async () => {
      session.emit(started);
      session.emit(completed);
      await service.recorded(agentId);
      expect(manager.claimKind(agentId)).toBe("compaction");
    });
    expect(manager.isClaimed(agentId)).toBe(false);
  });

  it("is released when the session goes away mid-compaction", async () => {
    const { agentId, manager, session } = await setup();
    session.emit(started);
    await vi.waitFor(() => expect(manager.claimKind(agentId)).toBe("compaction"));

    manager.attachSession(agentId, new StubSession());
    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(false));
  });
});
