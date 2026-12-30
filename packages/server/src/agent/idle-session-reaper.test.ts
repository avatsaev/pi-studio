import { describe, expect, it, vi, type Mock } from "vitest";

import { createBlockingChildProcessCheck } from "./providers/pi/child-processes.js";
import type { Logger } from "../logging/logger.js";
import type { AgentRecord } from "../persistence/entity-schemas.js";
import { AgentManager } from "./agent-manager.js";
import { ensureSession } from "./agent-service.js";
import { startIdleSessionReaper } from "./idle-session-reaper.js";
import type { IdleSessionReaperDeps } from "./idle-session-reaper.js";
import type { AgentSession } from "./provider-contract.js";

const NOW = "2026-12-07T10:00:00.000Z";
const MINUTE = 60_000;

function record(id: string, overrides: Partial<AgentRecord> = {}): AgentRecord {
  return {
    id,
    provider: "mock",
    cwd: "/work",
    createdAt: NOW,
    updatedAt: NOW,
    labels: {},
    lastStatus: "idle",
    ...overrides,
  };
}

interface FakeSession extends AgentSession {
  closeSpy: Mock<() => Promise<void>>;
  childCheck: Mock<() => Promise<boolean>>;
  /** Reports an exit the way a provider does when its runtime ends on its own. */
  exit(reason: string): void;
}

/** A session whose `hasBlockingChildProcesses` answers `children` (or is absent when `null`). */
function fakeSession(
  children: boolean | Promise<boolean> | null = false,
  handle = "file-1",
): FakeSession {
  const closeSpy = vi.fn(() => Promise.resolve());
  const childCheck = vi.fn(() => Promise.resolve(children as boolean));
  const exitListeners: ((reason: string) => void)[] = [];
  return {
    closeSpy,
    childCheck,
    exit: (reason: string) => exitListeners.forEach((cb) => cb(reason)),
    onExit: (cb: (reason: string) => void) => {
      exitListeners.push(cb);
      return () => {};
    },
    close: closeSpy,
    describePersistence: () => ({ provider: "mock", sessionId: "s", nativeHandle: handle }),
    ...(children === null ? {} : { hasBlockingChildProcesses: childCheck }),
  } as unknown as FakeSession;
}

/**
 * A mock-provider session whose `hasBlockingChildProcesses` is the Pi provider's real check
 * (`providers/pi/child-processes.ts`) over an injected process tree, so the reaper tests the
 * matcher end to end: only matching children → closed, one extra child → kept, an unreadable
 * argv → kept.
 */
function sessionWithChildren(children: { pid: number; argv?: string[] }[]): FakeSession {
  const closeSpy = vi.fn(() => Promise.resolve());
  const exitListeners: ((reason: string) => void)[] = [];
  const check = createBlockingChildProcessCheck({
    run: () => Promise.resolve({ status: 0, stdout: children.map((c) => `${c.pid}\n`).join("") }),
    readCmdline: (pid) => {
      const child = children.find((c) => c.pid === pid);
      return child?.argv === undefined
        ? Promise.reject(new Error(`no /proc/${pid}`))
        : Promise.resolve(child.argv);
    },
    enabledStdioEntries: () =>
      Promise.resolve([{ name: "scope", command: "npx", args: ["-y", "@scope/server", "--flag"] }]),
    warned: { done: false },
  });
  return {
    closeSpy,
    childCheck: vi.fn(() => check(4242)),
    exit: (reason: string) => exitListeners.forEach((cb) => cb(reason)),
    onExit: (cb: (reason: string) => void) => {
      exitListeners.push(cb);
      return () => {};
    },
    close: closeSpy,
    describePersistence: () => ({ provider: "pi", sessionId: "s", nativeHandle: "file-1" }),
    hasBlockingChildProcesses: () => check(4242),
  } as unknown as FakeSession;
}

/** A logger that records `info` and `warn` and drops the rest. */
function recordingLogger(): { logger: Logger; info: Mock; warn: Mock } {
  const info = vi.fn();
  const warn = vi.fn();
  const quiet = vi.fn();
  const logger: Logger = {
    trace: quiet,
    debug: quiet,
    info,
    warn,
    error: quiet,
    fatal: quiet,
    child: () => logger,
  };
  return { logger, info, warn };
}

/** `ensureSession` only resolves a client to spawn; a live session never needs one. */
function never(): never {
  throw new Error("no client expected");
}

function setup(extra: Partial<IdleSessionReaperDeps> = {}) {
  const clock = { now: 1_000_000 };
  const saves: AgentRecord[] = [];
  const events: unknown[] = [];
  const { logger, info, warn } = recordingLogger();
  const manager = new AgentManager({
    home: "/unused",
    logger,
    saveAgent: (saved) => {
      saves.push(saved);
      return Promise.resolve();
    },
    loadAllAgents: () => Promise.resolve([]),
    now: () => NOW,
    clock: () => clock.now,
  });
  manager.subscribe((event) => events.push(event));
  const reaper = startIdleSessionReaper({
    manager,
    idleTimeoutMinutes: 20,
    hasPendingUi: () => false,
    logger,
    now: () => clock.now,
    schedule: () => () => {},
    ...extra,
  });
  if (!reaper) throw new Error("the reaper did not start");
  return { clock, manager, reaper, saves, events, info, warn };
}

async function agentWith(
  manager: AgentManager,
  id: string,
  session: AgentSession,
  overrides: Partial<AgentRecord> = {},
): Promise<void> {
  await manager.add(record(id, overrides));
  manager.attachSession(id, session);
}

describe("idle session reaper — what is closed", () => {
  it("closes an agent idle for the period: detached, handle saved, status unchanged, nothing broadcast", async () => {
    const { clock, manager, reaper, saves, events, info } = setup();
    const session = fakeSession(false, "file-7");
    await agentWith(manager, "a", session);
    events.length = 0;
    saves.length = 0;

    clock.now += 20 * MINUTE;
    await reaper.sweep();

    expect(session.closeSpy).toHaveBeenCalledOnce();
    const managed = manager.get("a");
    expect(managed?.session).toBeNull();
    expect(managed?.record.lastStatus).toBe("idle");
    expect(managed?.record.persistence?.nativeHandle).toBe("file-7");
    expect(managed?.record.updatedAt).toBe(NOW);
    expect(saves.at(-1)?.persistence?.nativeHandle).toBe("file-7");
    expect(events).toEqual([]);
    expect(info).toHaveBeenCalledWith(
      { agentId: "a", idleMinutes: 20 },
      expect.stringContaining("idle"),
    );
  });

  it("leaves an agent that has been idle for less than the period", async () => {
    const { clock, manager, reaper } = setup();
    const session = fakeSession();
    await agentWith(manager, "a", session);

    clock.now += 20 * MINUTE - 1;
    await reaper.sweep();

    expect(session.closeSpy).not.toHaveBeenCalled();
    expect(manager.get("a")?.session).toBe(session);
  });

  it("restarts the clock on touch, on a released claim and on a re-attach", async () => {
    const { clock, manager, reaper } = setup();
    const touched = fakeSession();
    const claimed = fakeSession();
    await agentWith(manager, "touched", touched);
    await agentWith(manager, "claimed", claimed);
    clock.now += 15 * MINUTE;
    manager.touch("touched");
    await manager.runExclusive("claimed", "session", () => Promise.resolve());

    clock.now += 10 * MINUTE;
    await reaper.sweep();

    expect(touched.closeSpy).not.toHaveBeenCalled();
    expect(claimed.closeSpy).not.toHaveBeenCalled();

    clock.now += 10 * MINUTE;
    await reaper.sweep();

    expect(touched.closeSpy).toHaveBeenCalledOnce();
    expect(claimed.closeSpy).toHaveBeenCalledOnce();
  });

  it("restarts the clock when ensureSession hands out the live session", async () => {
    const { clock, manager, reaper } = setup();
    const session = fakeSession();
    await agentWith(manager, "a", session);
    clock.now += 15 * MINUTE;

    expect(await ensureSession({ manager, resolveClient: () => never() }, "a")).toBe(session);
    clock.now += 10 * MINUTE;
    await reaper.sweep();

    expect(session.closeSpy).not.toHaveBeenCalled();
  });

  it("does not close an agent with a claim held, a running status or a spawn in flight", async () => {
    const { clock, manager, reaper } = setup();
    const claimed = fakeSession();
    const running = fakeSession();
    const spawning = fakeSession();
    await agentWith(manager, "claimed", claimed);
    await agentWith(manager, "running", running);
    await agentWith(manager, "spawning", spawning);
    manager.claim("claimed", "compaction");
    await manager.setStatus("running", "running");
    const release = Promise.withResolvers<AgentSession>();
    void manager.spawnOnce("spawning", () => release.promise);

    clock.now += 60 * MINUTE;
    await reaper.sweep();

    expect(claimed.closeSpy).not.toHaveBeenCalled();
    expect(running.closeSpy).not.toHaveBeenCalled();
    expect(spawning.closeSpy).not.toHaveBeenCalled();
    release.resolve(spawning);
  });

  it("does not close an agent with a pending dialog", async () => {
    const pending = new Set(["a"]);
    const { clock, manager, reaper } = setup({ hasPendingUi: (id) => pending.has(id) });
    const session = fakeSession();
    await agentWith(manager, "a", session);

    clock.now += 60 * MINUTE;
    await reaper.sweep();
    expect(session.closeSpy).not.toHaveBeenCalled();

    pending.clear();
    await reaper.sweep();
    expect(session.closeSpy).toHaveBeenCalledOnce();
  });

  it("does not close an agent that holds a message Pi Studio queued, until Pi delivers it", async () => {
    const { clock, manager, reaper } = setup();
    const session = fakeSession();
    await agentWith(manager, "a", session);
    // After a Stop the agent is idle and Pi still holds the queue.
    const queue = manager.queues.of("a");
    queue.add({ messageId: "m1", kind: "steer", text: "keep going", piText: "keep going" });

    clock.now += 60 * MINUTE;
    await reaper.sweep();
    expect(session.closeSpy).not.toHaveBeenCalled();
    expect(manager.get("a")?.session).toBe(session);

    queue.reconcile([], []);
    await reaper.sweep();
    expect(session.closeSpy).toHaveBeenCalledOnce();
  });

  it("does not close a process with child processes, or a session that cannot say", async () => {
    const { clock, manager, reaper } = setup();
    const withChildren = fakeSession(true);
    const silent = fakeSession(null);
    await agentWith(manager, "children", withChildren);
    await agentWith(manager, "silent", silent);

    clock.now += 60 * MINUTE;
    await reaper.sweep();

    expect(withChildren.childCheck).toHaveBeenCalled();
    expect(withChildren.closeSpy).not.toHaveBeenCalled();
    expect(silent.closeSpy).not.toHaveBeenCalled();
    expect(manager.get("children")?.session).toBe(withChildren);
    expect(manager.get("silent")?.session).toBe(silent);
  });

  it("does not close an agent that was touched while the child check was pending", async () => {
    const answer = Promise.withResolvers<boolean>();
    const { clock, manager, reaper } = setup();
    const session = fakeSession(answer.promise);
    await agentWith(manager, "a", session);
    clock.now += 30 * MINUTE;

    const sweeping = reaper.sweep();
    manager.touch("a");
    answer.resolve(false);
    await sweeping;

    expect(session.closeSpy).not.toHaveBeenCalled();
    expect(manager.get("a")?.session).toBe(session);
  });

  it("does not close a session that was replaced while the child check was pending", async () => {
    const answer = Promise.withResolvers<boolean>();
    const { clock, manager, reaper } = setup();
    const first = fakeSession(answer.promise);
    const second = fakeSession(false);
    await agentWith(manager, "a", first);
    clock.now += 30 * MINUTE;

    const sweeping = reaper.sweep();
    manager.attachSession("a", second);
    answer.resolve(false);
    await sweeping;

    expect(second.closeSpy).not.toHaveBeenCalled();
    expect(manager.get("a")?.session).toBe(second);
  });

  it("logs a close that fails and goes on with the next agent", async () => {
    const { clock, manager, reaper, warn } = setup();
    const broken = fakeSession();
    broken.closeSpy.mockRejectedValue(new Error("kill failed"));
    const healthy = fakeSession();
    await agentWith(manager, "broken", broken);
    await agentWith(manager, "healthy", healthy);

    clock.now += 30 * MINUTE;
    await reaper.sweep();
    await Promise.resolve();

    expect(broken.closeSpy).toHaveBeenCalled();
    expect(healthy.closeSpy).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: "broken", err: "kill failed" }),
      expect.any(String),
    );
  });

  it("goes on with the next agent when asking about child processes rejects", async () => {
    const { clock, manager, reaper, warn } = setup();
    const failing = fakeSession();
    failing.childCheck.mockRejectedValue(new Error("pgrep exploded"));
    const healthy = fakeSession();
    await agentWith(manager, "failing", failing);
    await agentWith(manager, "healthy", healthy);

    clock.now += 30 * MINUTE;
    await reaper.sweep();

    expect(failing.closeSpy).not.toHaveBeenCalled();
    expect(healthy.closeSpy).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: "failing", err: "pgrep exploded" }),
      expect.any(String),
    );
  });

  it("closes an idle agent whose only children are its enabled stdio MCP servers (D16)", async () => {
    const { clock, manager, reaper } = setup();
    const session = sessionWithChildren([
      {
        pid: 501,
        argv: ["node", "/usr/lib/node_modules/npm/bin/npx-cli.js", "-y", "@scope/server", "--flag"],
      },
    ]);
    await agentWith(manager, "a", session);

    clock.now += 60 * MINUTE;
    await reaper.sweep();

    expect(session.closeSpy).toHaveBeenCalledOnce();
    expect(manager.get("a")?.session).toBeNull();
  });

  it("keeps an idle agent with one child that matches no enabled stdio entry (D16)", async () => {
    const { clock, manager, reaper } = setup();
    const session = sessionWithChildren([
      {
        pid: 501,
        argv: ["node", "/usr/lib/node_modules/npm/bin/npx-cli.js", "-y", "@scope/server", "--flag"],
      },
      { pid: 502, argv: ["bash", "-c", "sleep 100"] },
    ]);
    await agentWith(manager, "a", session);

    clock.now += 60 * MINUTE;
    await reaper.sweep();

    expect(session.closeSpy).not.toHaveBeenCalled();
    expect(manager.get("a")?.session).toBe(session);
  });

  it("keeps an idle agent when a child's argv cannot be read (fail closed)", async () => {
    const { clock, manager, reaper } = setup();
    const session = sessionWithChildren([
      {
        pid: 501,
        argv: ["node", "/usr/lib/node_modules/npm/bin/npx-cli.js", "-y", "@scope/server", "--flag"],
      },
      { pid: 999 },
    ]);
    await agentWith(manager, "a", session);

    clock.now += 60 * MINUTE;
    await reaper.sweep();

    expect(session.closeSpy).not.toHaveBeenCalled();
    expect(manager.get("a")?.session).toBe(session);
  });

  it("releases the closed agent's extension UI, once, for that agent only", async () => {
    const releaseUi = vi.fn();
    const { clock, manager, reaper } = setup({ releaseUi });
    await agentWith(manager, "a", fakeSession());
    await agentWith(manager, "busy", fakeSession());
    manager.claim("busy", "turn");

    clock.now += 30 * MINUTE;
    await reaper.sweep();
    await reaper.sweep();

    expect(releaseUi).toHaveBeenCalledOnce();
    expect(releaseUi).toHaveBeenCalledWith("a");
  });
});

describe("idle session reaper — start and stop", () => {
  it("starts no timer when the period is 0", () => {
    const schedule = vi.fn(() => () => {});
    const reaper = startIdleSessionReaper({
      manager: new AgentManager({
        home: "/unused",
        loadAllAgents: () => Promise.resolve([]),
      }),
      idleTimeoutMinutes: 0,
      hasPendingUi: () => false,
      schedule,
    });

    expect(reaper).toBeNull();
    expect(schedule).not.toHaveBeenCalled();
  });

  it("sweeps on every tick of the timer until stopped", async () => {
    let tick: (() => void) | undefined;
    const cancel = vi.fn();
    const { clock, manager, reaper } = setup({
      schedule: (fn, ms) => {
        expect(ms).toBe(60_000);
        tick = fn;
        return cancel;
      },
    });
    const session = fakeSession();
    await agentWith(manager, "a", session);

    clock.now += 25 * MINUTE;
    tick?.();
    await vi.waitFor(() => expect(session.closeSpy).toHaveBeenCalledOnce());

    reaper.stop();
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe("AgentManager — a closed idle session", () => {
  it("is free to be claimed while the old process is still closing, so a prompt is not refused with busy", async () => {
    const { clock, manager, reaper } = setup();
    const session = fakeSession();
    const closing = Promise.withResolvers<void>();
    session.closeSpy.mockReturnValue(closing.promise);
    await agentWith(manager, "a", session);

    clock.now += 30 * MINUTE;
    await reaper.sweep();

    // The old process is still closing; the agent is already free to claim and to spawn anew.
    expect(manager.isClaimed("a")).toBe(false);
    expect(() => manager.claim("a", "turn")).not.toThrow();
    closing.resolve();
  });

  it("a closed session's own exit does not mark the agent as error", async () => {
    const { clock, manager, reaper, events } = setup();
    const session = fakeSession();
    await agentWith(manager, "a", session);
    events.length = 0;

    clock.now += 30 * MINUTE;
    await reaper.sweep();
    session.exit("killed by the reaper");
    await Promise.resolve();

    expect(manager.get("a")?.record.lastStatus).toBe("idle");
    expect(events).toEqual([]);
  });
});
