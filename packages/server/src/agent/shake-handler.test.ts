import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { AgentStreamEvent } from "@av-pi-studio/protocol";
import { describe, expect, it, vi } from "vitest";

import type { AgentRecord } from "../persistence/entity-schemas.js";
import { noStreams } from "../test-support/stream-sink.js";
import { AgentManager } from "./agent-manager.js";
import { AgentService, ensureSession } from "./agent-service.js";
import { PiAgentClient } from "./providers/pi/agent.js";
import type { PiRpcTransport, PiTransportSpawnArgs } from "./providers/pi/rpc-transport.js";
import { ShakeError, type AgentClient } from "./provider-contract.js";
import { handleShake, type ShakeHandlerDeps } from "./shake-handler.js";

/**
 * `agent_shake_request` (sprint-191 task-004): the real Pi client and a real session file over a
 * fake process transport, so what is checked is the order (the process exits before the file is
 * written), the file, the timeline row and the lazy resume.
 */

const NOW = "2026-12-14T12:00:00.000Z";
const USAGE = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/** A Pi session file: `rounds` bash exchanges with a large output, then a short answer. */
function sessionFile(rounds: number): string {
  const sm = SessionManager.create("/work", mkdtempSync(join(tmpdir(), "pi-shake-handler-")));
  sm.appendMessage({ role: "user", content: "run the checks", timestamp: 1 });
  for (let n = 1; n <= rounds; n++) {
    sm.appendMessage({
      role: "assistant",
      content: [
        { type: "toolCall", id: `c${n}`, name: "bash", arguments: { command: `run ${n}` } },
      ],
      api: "x",
      provider: "p",
      model: "m",
      usage: USAGE,
      stopReason: "toolUse",
      timestamp: 2,
    });
    sm.appendMessage({
      role: "toolResult",
      toolCallId: `c${n}`,
      toolName: "bash",
      content: [
        {
          type: "text",
          text: Array.from({ length: 400 }, (_, i) => `run${n} output line ${i} with filler`).join(
            "\n",
          ),
        },
      ],
      isError: false,
      timestamp: 3,
    });
  }
  sm.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "all done" }],
    api: "x",
    provider: "p",
    model: "m",
    usage: USAGE,
    stopReason: "stop",
    timestamp: 4,
  });
  return sm.getSessionFile() as string;
}

/** Only a short exchange: nothing a shake would replace. */
function smallSessionFile(): string {
  const sm = SessionManager.create("/work", mkdtempSync(join(tmpdir(), "pi-shake-handler-")));
  sm.appendMessage({ role: "user", content: "hi", timestamp: 1 });
  sm.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "hello" }],
    api: "x",
    provider: "p",
    model: "m",
    usage: USAGE,
    stopReason: "stop",
    timestamp: 2,
  });
  return sm.getSessionFile() as string;
}

class FakeProcess implements PiRpcTransport {
  closed = false;
  readonly requests: { command: string; params?: Record<string, unknown> }[] = [];

  constructor(
    readonly spawnArgs: PiTransportSpawnArgs,
    private readonly file: string,
    private readonly log: string[],
  ) {}

  request(command: string, params?: Record<string, unknown>): Promise<unknown> {
    this.requests.push({ command, params });
    if (command === "get_state") return Promise.resolve({ sessionFile: this.file });
    return Promise.resolve({ cancelled: false });
  }
  notify(): void {}
  onEvent(): () => void {
    return () => {};
  }
  close(): Promise<void> {
    this.closed = true;
    this.log.push("process closed");
    return Promise.resolve();
  }
}

function record(file: string | undefined): AgentRecord {
  return {
    id: "agent-1",
    provider: "pi",
    cwd: "/work",
    createdAt: NOW,
    updatedAt: NOW,
    labels: {},
    lastStatus: "idle",
    ...(file ? { persistence: { provider: "pi", sessionId: "s", nativeHandle: file } } : {}),
  };
}

interface Setup {
  manager: AgentManager;
  deps: ShakeHandlerDeps;
  processes: FakeProcess[];
  /** What happened, in order: "process closed", "shake (process closed: true)". */
  log: string[];
  home: string;
  file: string;
  hasPendingUi: { current: boolean };
}

async function setup(
  file: string | undefined,
  wrap: (client: PiAgentClient) => AgentClient = (client) => client,
): Promise<Setup> {
  const processes: FakeProcess[] = [];
  const log: string[] = [];
  const pi = new PiAgentClient({
    command: ["pi", "--mode", "rpc"],
    binaryResolver: () => true,
    transportFactory: (args) => {
      const process = new FakeProcess(args, file ?? "", log);
      processes.push(process);
      return process;
    },
  });
  const realShake = pi.shakeSession.bind(pi);
  pi.shakeSession = (source, opts) => {
    log.push(`shake (process closed: ${processes.every((p) => p.closed)})`);
    return realShake(source, opts);
  };
  const client = wrap(pi);
  const manager = new AgentManager({
    home: "/unused",
    saveAgent: () => Promise.resolve(),
    loadAllAgents: () => Promise.resolve([]),
    now: () => NOW,
  });
  await manager.add(record(file));
  const streams = noStreams();
  const service = new AgentService({
    manager,
    resolveClient: () => client,
    broadcast: () => {},
    streams,
    now: () => NOW,
  });
  const home = mkdtempSync(join(tmpdir(), "pi-shake-home-"));
  const hasPendingUi = { current: false };
  return {
    manager,
    processes,
    log,
    home,
    file: file ?? "",
    hasPendingUi,
    deps: {
      manager,
      resolveClient: () => client,
      service,
      streams,
      home,
      hasPendingUi: () => hasPendingUi.current,
      now: () => NOW,
    },
  };
}

function compactionRows(manager: AgentManager): AgentStreamEvent[] {
  return (manager.timelines.get("agent-1")?.allRows() ?? [])
    .map((row) => row.event)
    .filter((event) => event.kind === "compaction");
}

describe("agent_shake_request", () => {
  it("closes the idle process before writing the file, answers shaken and resumes the same file on the next use", async () => {
    const file = sessionFile(4);
    const before = readFileSync(file, "utf8");
    const { manager, deps, processes, log, home } = await setup(file);
    await ensureSession(deps, "agent-1");
    expect(processes).toHaveLength(1);
    expect(processes[0]?.closed).toBe(false);

    const response = (await handleShake(deps, "agent-1")) as {
      type: string;
      payload: Record<string, unknown>;
    };

    expect(log).toEqual(["process closed", "shake (process closed: true)"]);
    expect(response.type).toBe("agent_shake_response");
    expect(response.payload).toMatchObject({ outcome: "shaken" });
    const { shakeId, tokensBefore, estimatedTokensAfter, regions } = response.payload as {
      shakeId: string;
      tokensBefore: number;
      estimatedTokensAfter: number;
      regions: number;
    };
    expect(estimatedTokensAfter).toBeLessThan(tokensBefore);
    expect(regions).toBeGreaterThan(0);
    // Every original line is still there; the edits and the marker were appended.
    const after = readFileSync(file, "utf8");
    expect(after.startsWith(before)).toBe(true);
    expect(after.length).toBeGreaterThan(before.length);
    expect(readFileSync(join(home, "shake", "agent-1", `${shakeId}.log`), "utf8")).toContain(
      "run1 output line 399",
    );

    // One completed divider: no summary, no reason.
    expect(compactionRows(manager)).toEqual([
      {
        kind: "compaction",
        compactionId: shakeId,
        phase: "completed",
        method: "shake",
        regions,
        tokensBefore,
        estimatedTokensAfter,
      },
    ]);
    expect(manager.get("agent-1")?.session).toBeNull();
    expect(manager.get("agent-1")?.record.persistence).toMatchObject({ nativeHandle: file });

    // The next use resumes lazily from the same file.
    await ensureSession(deps, "agent-1");
    expect(processes).toHaveLength(2);
    expect(processes[1]?.requests).toContainEqual({
      command: "switch_session",
      params: { sessionPath: file },
    });
    expect(
      SessionManager.open(file)
        .buildSessionContext()
        .messages.map((m) => m.role),
    ).toEqual([
      "user",
      "assistant",
      "toolResult",
      "assistant",
      "toolResult",
      "assistant",
      "toolResult",
      "assistant",
      "toolResult",
      "assistant",
    ]);
  });

  it("shakes an agent that has no process (a record after a daemon restart)", async () => {
    const { deps, processes, log } = await setup(sessionFile(3));

    const response = (await handleShake(deps, "agent-1")) as { payload: { outcome: string } };

    expect(response.payload.outcome).toBe("shaken");
    expect(processes).toHaveLength(0);
    expect(log).toEqual(["shake (process closed: true)"]);
  });

  it("writes no row and no edit when nothing is eligible", async () => {
    const file = smallSessionFile();
    const before = readFileSync(file);
    const { manager, deps, home } = await setup(file);

    const response = (await handleShake(deps, "agent-1")) as { payload: Record<string, unknown> };

    expect(response.payload).toMatchObject({ outcome: "nothing_to_shake" });
    expect(response.payload.shakeId).toBeUndefined();
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(compactionRows(manager)).toEqual([]);
    expect(() => readFileSync(join(home, "shake"))).toThrow();
  });

  describe("refusals", () => {
    async function expectRefusedBusy(s: Setup, pattern: RegExp): Promise<void> {
      const before = readFileSync(s.file);
      await expect(handleShake(s.deps, "agent-1")).rejects.toMatchObject({
        code: "busy",
        message: expect.stringMatching(pattern) as string,
      });
      expect(readFileSync(s.file).equals(before)).toBe(true);
      expect(s.log).toEqual([]);
      expect(compactionRows(s.manager)).toEqual([]);
    }

    it("is busy while a turn runs, and leaves the process alone", async () => {
      const s = await setup(sessionFile(3));
      await ensureSession(s.deps, "agent-1");
      const turn = Promise.withResolvers<void>();
      const running = s.manager.runExclusive("agent-1", "turn", () => turn.promise);

      await expectRefusedBusy(s, /is running/);
      expect(s.processes[0]?.closed).toBe(false);
      turn.resolve();
      await running;
    });

    it("is busy while a compaction runs", async () => {
      const s = await setup(sessionFile(3));
      const compacting = Promise.withResolvers<void>();
      const running = s.manager.runExclusive("agent-1", "compaction", () => compacting.promise);

      await expectRefusedBusy(s, /is compacting/);
      compacting.resolve();
      await running;
    });

    it("is busy with a dialog waiting for an answer: closing the process would drop it", async () => {
      const s = await setup(sessionFile(3));
      await ensureSession(s.deps, "agent-1");
      s.hasPendingUi.current = true;

      await expectRefusedBusy(s, /dialog/);
      expect(s.processes[0]?.closed).toBe(false);
    });

    it("is busy while Pi holds a message Pi Studio queued: the close would lose it", async () => {
      const s = await setup(sessionFile(3));
      await ensureSession(s.deps, "agent-1");
      s.manager.queues
        .of("agent-1")
        .add({ messageId: "m1", kind: "followUp", text: "later", piText: "later" });

      await expectRefusedBusy(s, /queued/);
      expect(s.processes[0]?.closed).toBe(false);
    });

    it("refuses a second shake while one runs, and the first still completes", async () => {
      const file = sessionFile(3);
      const s = await setup(file);
      const first = handleShake(s.deps, "agent-1");
      await expect(handleShake(s.deps, "agent-1")).rejects.toMatchObject({ code: "busy" });
      const answer = (await first) as { payload: { outcome: string } };
      expect(answer.payload.outcome).toBe("shaken");
      expect(compactionRows(s.manager)).toHaveLength(1);
    });

    it("is not_found for an unknown agent", async () => {
      const s = await setup(sessionFile(3));
      await expect(handleShake(s.deps, "nope")).rejects.toMatchObject({ code: "not_found" });
    });

    it("is unsupported for a provider that cannot shake", async () => {
      const s = await setup(sessionFile(3), (pi) =>
        Object.assign(Object.create(pi) as AgentClient, { shakeSession: undefined }),
      );
      await expect(handleShake(s.deps, "agent-1")).rejects.toMatchObject({ code: "unsupported" });
    });

    it("is not_shakeable before closing anything when the agent has no session file yet", async () => {
      const s = await setup(undefined);
      await expect(handleShake(s.deps, "agent-1")).rejects.toMatchObject({ code: "not_shakeable" });
      expect(s.processes).toHaveLength(0);
    });

    it("maps the provider's ShakeError to its code and records no row", async () => {
      const s = await setup(sessionFile(3), (pi) =>
        Object.assign(Object.create(pi) as AgentClient, {
          shakeSession: () => Promise.reject(new ShakeError("cap_exceeded", "cap_exceeded: full")),
        }),
      );
      await expect(handleShake(s.deps, "agent-1")).rejects.toMatchObject({
        code: "cap_exceeded",
        message: "cap_exceeded: full",
      });
      expect(compactionRows(s.manager)).toEqual([]);
    });
  });

  it("records a failed row when the shake fails after the process was closed", async () => {
    const s = await setup(sessionFile(3), (pi) =>
      Object.assign(Object.create(pi) as AgentClient, {
        shakeSession: vi.fn().mockRejectedValue(new Error("the session file is damaged")),
      }),
    );
    await ensureSession(s.deps, "agent-1");

    await expect(handleShake(s.deps, "agent-1")).rejects.toThrow("the session file is damaged");

    expect(compactionRows(s.manager)).toEqual([
      expect.objectContaining({
        kind: "compaction",
        phase: "failed",
        method: "shake",
        error: "the session file is damaged",
      }),
    ]);
    expect(s.manager.isClaimed("agent-1")).toBe(false);
  });
});
