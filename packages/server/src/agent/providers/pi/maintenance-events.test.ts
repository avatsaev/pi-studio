import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { AgentStreamEvent } from "@av-pi-studio/protocol";
import { describe, expect, it, vi } from "vitest";

import type { AgentRecord } from "../../../persistence/entity-schemas.js";
import { agentCalls } from "../../../test-support/answer-then-run.js";
import { noStreams } from "../../../test-support/stream-sink.js";
import { AgentManager } from "../../agent-manager.js";
import { AgentService } from "../../agent-service.js";
import type { AgentClient, ProviderUiRequest } from "../../provider-contract.js";
import { PiAgentClient } from "./agent.js";
import {
  MAINTENANCE_STATUS_KEY as EXTENSION_STATUS_KEY,
  STATUS_CANCEL as EXTENSION_STATUS_CANCEL,
} from "./builtin-extensions/maintenance.js";
import { createPiEventMapper } from "./event-mapper.js";
import type { PiRpcTransport, PiTransportSpawnArgs } from "./rpc-transport.js";
import { hydrateTimelineFromSessionFile } from "./session-hydration.js";
import {
  createThresholdCompactionGate,
  MAINTENANCE_CANCEL,
  MAINTENANCE_STATUS_KEY,
} from "./threshold-compaction-gate.js";

/**
 * What the automatic-maintenance extension looks like from the daemon's side (swe/features/context-shake.md
 * § Automatic maintenance): the frames below were written by a real Pi (the bundled 1.9.1, started as the daemon
 * starts it, with `maintenance.ts` loaded; the scenarios of `builtin-extensions/maintenance.pi.test.ts`), then
 * trimmed to the fields the daemon reads: message bodies, `agent_end.messages` and the replacement texts of
 * `context_edit` entries are cut; ids, order and every field of a compaction, a marker or a shake entry are as Pi
 * wrote them.
 */

type Frame = Record<string, unknown>;

const marker = (id: string, text: "cancel" | "proceed"): Frame => ({
  type: "extension_ui_request",
  id,
  method: "setStatus",
  statusKey: "pi-studio-maintenance",
  statusText: text,
});

const THRESHOLD_START: Frame = { type: "compaction_start", reason: "threshold" };
const THRESHOLD_CANCELLED_END: Frame = {
  type: "compaction_end",
  reason: "threshold",
  aborted: true,
  willRetry: false,
};
const SETTLED: Frame = { type: "agent_settled", aborted: false };
const AGENT_END: Frame = { type: "agent_end", messages: [] };

/** Auto-Compact off, past Pi's own point: every Pi check announces a threshold compaction the extension cancels. */
const CANCELLED_THRESHOLD: Frame[] = [
  { type: "agent_start" },
  { type: "turn_end" },
  THRESHOLD_START,
  marker("a2094f6f-54b8-4e1a-a669-dc92e24da623", "cancel"),
  THRESHOLD_CANCELLED_END,
  { type: "turn_end" },
  AGENT_END,
  THRESHOLD_START,
  marker("c65b7e52-bb41-4095-892b-0ff544f6ee08", "cancel"),
  THRESHOLD_CANCELLED_END,
  SETTLED,
];

/** The pre-prompt check of the next prompt: after `agent_settled`, before its `agent_start`. */
const CANCELLED_BEFORE_PROMPT: Frame[] = [
  THRESHOLD_START,
  marker("2d5fd1c5-6bf1-4d49-9af5-2e0d3b9f0a41", "cancel"),
  THRESHOLD_CANCELLED_END,
];

const SUMMARY_RESULT = {
  summary: "No prior history.\n\n---\n\n**Turn Context (split turn):**\n\n## Goal\nthe summary",
  firstKeptEntryId: "4ca01d99",
  tokensBefore: 24050,
  estimatedTokensAfter: 7518,
};

/** Default thresholds, nothing to shake: Pi's own compaction goes ahead and the extension says `proceed`. */
const PROCEEDING_THRESHOLD: Frame[] = [
  { type: "agent_start" },
  THRESHOLD_START,
  marker("cb2b9727-f2d9-4062-8575-d23b57efa598", "proceed"),
  {
    type: "compaction_end",
    reason: "threshold",
    result: SUMMARY_RESULT,
    aborted: false,
    willRetry: false,
  },
  AGENT_END,
  SETTLED,
];

const OVERFLOW_RESULT = {
  summary: "## Goal\nthe summary",
  firstKeptEntryId: "cf69a8fa",
  tokensBefore: 58091,
  estimatedTokensAfter: 7669,
};

/** The provider rejected a request as too long: Pi's overflow recovery, which the extension never touches. */
const OVERFLOW_RECOVERY: Frame[] = [
  { type: "agent_start" },
  { type: "turn_end" },
  AGENT_END,
  {
    type: "entry_appended",
    entry: {
      type: "context_edit",
      id: "8dae7794",
      parentId: "dff1c0f7",
      timestamp: "2026-12-14T20:06:57.044Z",
      targetId: "dff1c0f7",
      replacement: null,
    },
  },
  { type: "compaction_start", reason: "overflow" },
  {
    type: "compaction_end",
    reason: "overflow",
    result: OVERFLOW_RESULT,
    aborted: false,
    willRetry: true,
  },
  { type: "agent_start" },
  AGENT_END,
  SETTLED,
];

const SUMMARY_START: Frame = { type: "compaction_start", reason: "manual" };
const SUMMARY_END: Frame = {
  type: "compaction_end",
  reason: "manual",
  result: {
    summary: "No prior history.\n\n---\n\n**Turn Context (split turn):**\n\n## Goal\nthe summary",
    firstKeptEntryId: "597fa251",
    tokensBefore: 24275,
    estimatedTokensAfter: 1367,
  },
  aborted: false,
  willRetry: false,
};

/**
 * The summary the extension asks for with `ctx.compact()` as the run settles (P5): `compaction_start` reaches the
 * client before that run's `agent_settled`, and the end after it.
 */
const SETTLE_TIME_SUMMARY_BEFORE_END: Frame[] = [
  { type: "agent_start" },
  { type: "turn_end" },
  AGENT_END,
  SUMMARY_START,
  SETTLED,
];

const SHAKE_ID = "33ebc776-083a-41c8-bddb-e2624d7df97f";
const SHAKE_DATA = {
  shakeId: SHAKE_ID,
  auto: true,
  tokensBefore: 33767,
  tokensAfter: 21487,
  regions: 2,
  spill: `/tmp/maintenance-pi-rmBy3J/shake/agent-1/${SHAKE_ID}.log`,
};

const contextEdit = (id: string, parentId: string, targetId: string): Frame => ({
  type: "entry_appended",
  entry: {
    type: "context_edit",
    id,
    parentId,
    timestamp: "2026-12-14T20:06:56.288Z",
    targetId,
    replacement: { content: [{ type: "text", text: "t1 output line 0 …" }] },
  },
});

const SHAKE_ENTRY: Frame = {
  type: "entry_appended",
  entry: {
    type: "custom",
    customType: "pi-studio-shake",
    data: SHAKE_DATA,
    id: "3edd1cef",
    parentId: "d38e72cd",
    timestamp: "2026-12-14T20:06:56.288Z",
  },
};

/** The turn that crossed the trigger: two `context_edit` drafts and the marker, each its own `entry_appended`, before `turn_end`. */
const AUTO_SHAKE: Frame[] = [
  { type: "agent_start" },
  contextEdit("44967c41", "80c46ad4", "b9c6a362"),
  contextEdit("d38e72cd", "44967c41", "233b3782"),
  SHAKE_ENTRY,
  { type: "turn_end" },
  { type: "turn_end" },
  AGENT_END,
  SETTLED,
];

/** Every frame through the gate and the mapper, as `PiAgentSession` runs them. */
function eventsOf(frames: Frame[]): AgentStreamEvent[] {
  const gate = createThresholdCompactionGate();
  const mapper = createPiEventMapper();
  return frames
    .flatMap((frame) => gate.accept(frame))
    .flatMap((frame) => {
      const event = mapper.map(frame);
      return event ? [event] : [];
    });
}

const kinds = (events: AgentStreamEvent[]): string[] =>
  events.map((event) => (event.kind === "compaction" ? `compaction:${event.phase}` : event.kind));

describe("the marker constants", () => {
  it("are the ones the extension sets", () => {
    expect(MAINTENANCE_STATUS_KEY).toBe(EXTENSION_STATUS_KEY);
    expect(MAINTENANCE_CANCEL).toBe(EXTENSION_STATUS_CANCEL);
  });
});

describe("an automatic shake's entry", () => {
  it("is one completed shake divider with the shake's id, and the context edits are no rows", () => {
    const events = eventsOf(AUTO_SHAKE);

    expect(events.filter((event) => event.kind === "compaction")).toEqual([
      {
        kind: "compaction",
        phase: "completed",
        compactionId: SHAKE_ID,
        method: "shake",
        reason: "threshold",
        tokensBefore: 33767,
        estimatedTokensAfter: 21487,
        regions: 2,
      },
    ]);
    expect(kinds(events)).toEqual(["turn_started", "compaction:completed", "turn_completed"]);
  });

  it("is the same row hydration builds from the marker in the session file", () => {
    const live = eventsOf(AUTO_SHAKE).find((event) => event.kind === "compaction");
    const manager = SessionManager.create("/work", mkdtempSync(join(tmpdir(), "pi-maintenance-")));
    manager.appendMessage({ role: "user", content: "go", timestamp: 1 });
    manager.appendCustomEntry("pi-studio-shake", SHAKE_DATA);
    const file = manager.getSessionFile() as string;

    const hydrated = hydrateTimelineFromSessionFile(file)
      .map((row) => row.event)
      .filter((event) => event.kind === "compaction");

    expect(hydrated).toEqual([live]);
  });

  it("ignores a custom entry that is not a shake marker", () => {
    const events = eventsOf([
      {
        type: "entry_appended",
        entry: {
          type: "custom",
          customType: "rpiv-todo-state",
          data: {},
          id: "e1",
          parentId: "e0",
        },
      },
    ]);
    expect(events).toEqual([]);
  });
});

describe("a threshold compaction the extension cancelled", () => {
  it("leaves no compaction row, however often Pi repeats it", () => {
    const events = eventsOf([...CANCELLED_THRESHOLD, ...CANCELLED_BEFORE_PROMPT]);
    expect(kinds(events)).toEqual(["turn_started", "turn_completed"]);
  });

  it("is dropped by the gate with its marker and its aborted end, everything else passing in order", () => {
    const gate = createThresholdCompactionGate();
    const passed = [...CANCELLED_THRESHOLD, ...CANCELLED_BEFORE_PROMPT].flatMap((frame) =>
      gate.accept(frame),
    );
    expect(passed.map((frame) => (frame as Frame).type)).toEqual([
      "agent_start",
      "turn_end",
      "turn_end",
      "agent_end",
      "agent_settled",
    ]);
  });

  it("does not let a cancel whose end never came swallow the next compaction's end", () => {
    const events = eventsOf([THRESHOLD_START, marker("m1", "cancel"), SUMMARY_START, SUMMARY_END]);
    expect(kinds(events)).toEqual(["compaction:started", "compaction:completed"]);
    expect(events[0]).toMatchObject({ reason: "manual" });
  });
});

describe("a threshold compaction the extension let go ahead", () => {
  it("shows as usual: started when the marker says proceed, completed with its result", () => {
    const events = eventsOf(PROCEEDING_THRESHOLD);
    expect(kinds(events)).toEqual([
      "turn_started",
      "compaction:started",
      "compaction:completed",
      "turn_completed",
    ]);
    expect(events[1]).toMatchObject({ reason: "threshold" });
    expect(events[2]).toMatchObject({
      reason: "threshold",
      tokensBefore: 24050,
      estimatedTokensAfter: 7518,
    });
  });

  it("holds the start until the marker, and releases it at the next frame when none comes", () => {
    const gate = createThresholdCompactionGate();
    expect(gate.accept(THRESHOLD_START)).toEqual([]);
    const end = { type: "compaction_end", reason: "threshold", result: SUMMARY_RESULT };
    expect(gate.accept(end)).toEqual([THRESHOLD_START, end]);
    // Nothing is held any more: a manual compaction goes through at once.
    expect(gate.accept(SUMMARY_START)).toEqual([SUMMARY_START]);
  });

  it("keeps the canceled row of a compaction the user aborts after the extension said proceed", () => {
    const events = eventsOf([
      THRESHOLD_START,
      marker("m1", "proceed"),
      { type: "compaction_end", reason: "threshold", aborted: true, willRetry: false },
    ]);
    expect(kinds(events)).toEqual(["compaction:started", "compaction:canceled"]);
  });
});

describe("overflow and manual compactions", () => {
  it("are not held and not dropped", () => {
    const gate = createThresholdCompactionGate();
    expect(gate.accept({ type: "compaction_start", reason: "overflow" })).toHaveLength(1);
    expect(gate.accept(SUMMARY_START)).toEqual([SUMMARY_START]);

    const events = eventsOf(OVERFLOW_RECOVERY);
    expect(kinds(events)).toEqual([
      "turn_started",
      "compaction:started",
      "compaction:completed",
      "turn_started",
      "turn_completed",
    ]);
    expect(events[2]).toMatchObject({ reason: "overflow", willRetry: true, tokensBefore: 58091 });
  });

  it("keeps a manual compaction's aborted end", () => {
    const events = eventsOf([
      SUMMARY_START,
      { type: "compaction_end", reason: "manual", aborted: true, willRetry: false },
    ]);
    expect(kinds(events)).toEqual(["compaction:started", "compaction:canceled"]);
  });
});

/** A transport the test drives by hand. */
class FrameTransport implements PiRpcTransport {
  readonly notifyCalls: { command: string; params?: Record<string, unknown> }[] = [];
  private readonly eventCbs = new Set<(event: unknown) => void>();

  constructor(readonly spawnArgs: PiTransportSpawnArgs) {}

  request(command: string): Promise<unknown> {
    return Promise.resolve(
      command === "get_state" ? { sessionFile: "/tmp/maintenance.jsonl" } : {},
    );
  }
  notify(command: string, params?: Record<string, unknown>): void {
    this.notifyCalls.push({ command, params });
  }
  onEvent(cb: (event: unknown) => void): () => void {
    this.eventCbs.add(cb);
    return () => this.eventCbs.delete(cb);
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
  fire(...frames: Frame[]): void {
    for (const frame of frames) for (const cb of this.eventCbs) cb(frame);
  }
}

const NOW = "2026-12-14T12:00:00.000Z";

/** A real Pi session (fake transport) attached to a real manager and service: frames in, timeline and claims out. */
async function openAgent() {
  const rec: AgentRecord = {
    id: "agent-1",
    provider: "pi",
    cwd: "/work",
    createdAt: NOW,
    updatedAt: NOW,
    labels: {},
    lastStatus: "idle",
  };
  const manager = new AgentManager({
    home: "/unused",
    saveAgent: () => Promise.resolve(),
    loadAllAgents: () => Promise.resolve([rec]),
    deleteAgent: () => Promise.resolve(true),
    now: () => NOW,
  });
  await manager.recover();
  const spawns: FrameTransport[] = [];
  const piClient = new PiAgentClient({
    command: ["pi", "--mode", "rpc"],
    transportFactory: (args) => {
      const transport = new FrameTransport(args);
      spawns.push(transport);
      return transport;
    },
    binaryResolver: () => true,
  });
  const session = await piClient.createSession({ provider: "pi", cwd: "/work" });
  manager.attachSession(rec.id, session);
  const requests: ProviderUiRequest[] = [];
  session.onUiRequest?.((request) => requests.push(request));
  const frames: Record<string, unknown>[] = [];
  const service = new AgentService({
    manager,
    resolveClient: () => ({}) as unknown as AgentClient,
    broadcast: (_, message) => frames.push(message as Record<string, unknown>),
    streams: noStreams(),
    now: () => NOW,
  });
  const transport = spawns[0] as FrameTransport;
  const calls = agentCalls(service);
  return {
    agentId: rec.id,
    manager,
    service,
    transport,
    requests,
    calls,
    rows: (): AgentStreamEvent[] =>
      (manager.timelines.get(rec.id)?.allRows() ?? []).map((row) => row.event),
    /** Sends a prompt and waits until Pi has it. */
    async startTurn(prompt = "go"): Promise<void> {
      const before = transport.notifyCalls.length;
      await calls.send({ agentId: rec.id, prompt });
      await vi.waitFor(() => expect(transport.notifyCalls.length).toBeGreaterThan(before));
    },
  };
}

describe("a real Pi session recorded by the daemon", () => {
  it("shows an automatic shake once, live, with no busy state and no status change", async () => {
    const { agentId, manager, service, transport, requests, startTurn, rows } = await openAgent();
    await startTurn();
    transport.fire(...AUTO_SHAKE);
    await service.turnSettled(agentId);

    const shakes = rows().filter((event) => event.kind === "compaction");
    expect(shakes).toHaveLength(1);
    expect(shakes[0]).toMatchObject({
      compactionId: SHAKE_ID,
      method: "shake",
      reason: "threshold",
    });
    expect(manager.isClaimed(agentId)).toBe(false);
    expect(manager.get(agentId)?.record.lastStatus).toBe("idle");
    expect(requests).toEqual([]);
  });

  it("records nothing for cancelled threshold compactions and never shows the marker as an extension status", async () => {
    const { agentId, manager, service, transport, requests, startTurn, rows } = await openAgent();
    await startTurn();
    transport.fire(...CANCELLED_THRESHOLD);
    await service.turnSettled(agentId);
    transport.fire(...CANCELLED_BEFORE_PROMPT);
    await service.recorded(agentId);

    expect(rows().filter((event) => event.kind === "compaction")).toEqual([]);
    expect(requests).toEqual([]);
    expect(manager.isClaimed(agentId)).toBe(false);
  });

  it("still passes another extension's status to the UI channel", async () => {
    const { transport, requests } = await openAgent();
    transport.fire(marker("m1", "cancel"), {
      type: "extension_ui_request",
      id: "s1",
      method: "setStatus",
      statusKey: "other-extension",
      statusText: "busy",
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ surfaceKey: "status:other-extension" });
  });

  it("shows a threshold compaction that went ahead as started and completed", async () => {
    const { agentId, service, transport, requests, startTurn, rows } = await openAgent();
    await startTurn();
    transport.fire(...PROCEEDING_THRESHOLD);
    await service.turnSettled(agentId);

    expect(kinds(rows().filter((event) => event.kind === "compaction"))).toEqual([
      "compaction:started",
      "compaction:completed",
    ]);
    expect(requests).toEqual([]);
  });

  it("keeps the agent busy from compaction_start to compaction_end when the run settles in between (P5)", async () => {
    const { agentId, manager, service, transport, calls, startTurn, rows } = await openAgent();
    await startTurn();
    transport.fire(...SETTLE_TIME_SUMMARY_BEFORE_END);
    await service.turnSettled(agentId);

    // `agent_settled` ended the turn, but the summary is still running: the agent is not free.
    expect(manager.claimKind(agentId)).toBe("compaction");
    expect(manager.get(agentId)?.record.lastStatus).toBe("idle");
    await expect(calls.send({ agentId, prompt: "again" })).rejects.toThrow("is compacting");

    transport.fire(SUMMARY_END);
    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(false));
    expect(kinds(rows().filter((event) => event.kind !== "user_message"))).toEqual([
      "turn_started",
      "compaction:started",
      "turn_completed",
      "compaction:completed",
    ]);
    // Free again: the next prompt is accepted.
    await startTurn("again");
    transport.fire({ type: "agent_start" }, AGENT_END, SETTLED);
    await service.turnSettled(agentId);
  });

  it("claims the agent for a compaction that starts after the run settled", async () => {
    const { agentId, manager, service, transport, startTurn } = await openAgent();
    await startTurn();
    transport.fire({ type: "agent_start" }, AGENT_END, SETTLED);
    await service.turnSettled(agentId);
    expect(manager.isClaimed(agentId)).toBe(false);

    transport.fire(SUMMARY_START);
    await vi.waitFor(() => expect(manager.claimKind(agentId)).toBe("compaction"));
    transport.fire(SUMMARY_END);
    await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(false));
  });
});
