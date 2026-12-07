import { afterEach, describe, expect, it, vi } from "vitest";

import { MockAgentClient } from "../mock/mock-provider.js";
import { PiAgentClient } from "./agent.js";
import { createChildProcessCheck } from "./child-processes.js";
import { createProcessTransport } from "./rpc-transport.js";

import type { PgrepRunner } from "./child-processes.js";
import type { PiRpcTransport } from "./rpc-transport.js";

function warnings() {
  const calls: unknown[][] = [];
  return { calls, logger: { warn: (...args: unknown[]) => void calls.push(args) } };
}

describe("createChildProcessCheck", () => {
  it("answers true for exit 0, false for exit 1, true for any other status or a runner that cannot start", async () => {
    const outcomes: Record<number, number | Error> = {
      10: 0,
      11: 1,
      12: 2,
      13: new Error("spawn pgrep ENOENT"),
    };
    const run: PgrepRunner = (pid) => {
      const outcome = outcomes[pid] as number | Error;
      return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome);
    };
    const { logger } = warnings();
    const check = createChildProcessCheck({ run, logger, warned: { done: false } });

    expect(await check(10)).toBe(true);
    expect(await check(11)).toBe(false);
    expect(await check(12)).toBe(true);
    expect(await check(13)).toBe(true);
  });

  it("warns once, naming the reason, however many checks cannot be made", async () => {
    const { calls, logger } = warnings();
    const check = createChildProcessCheck({
      run: () => Promise.resolve(2),
      logger,
      warned: { done: false },
    });

    await check(1);
    await check(2);
    await check(undefined);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toEqual({ reason: "pgrep exited with status 2" });
  });

  it("never warns for a definite answer", async () => {
    const { calls, logger } = warnings();
    const answers = [0, 1];
    const check = createChildProcessCheck({
      run: () => Promise.resolve(answers.shift() as number),
      logger,
      warned: { done: false },
    });

    await check(1);
    await check(1);

    expect(calls).toHaveLength(0);
  });

  it("answers true without running pgrep when there is no pid or on Windows", async () => {
    const run = vi.fn<PgrepRunner>(() => Promise.resolve(1));
    const { calls, logger } = warnings();
    const noPid = createChildProcessCheck({ run, logger, warned: { done: false } });
    const windows = createChildProcessCheck({
      run,
      logger,
      platform: "win32",
      warned: { done: false },
    });

    expect(await noPid(undefined)).toBe(true);
    expect(await windows(123)).toBe(true);

    expect(run).not.toHaveBeenCalled();
    expect(calls).toHaveLength(2);
  });
});

describe.skipIf(process.platform === "win32")("createChildProcessCheck — a real process", () => {
  // A stand-in for Pi: starts `sleep` and stops it when a line arrives on stdin.
  const PARENT =
    "const sleeper = require('child_process').spawn('sleep', ['60']);" +
    "process.stdin.on('data', () => sleeper.kill());" +
    "setInterval(() => {}, 1000);";

  let transport: PiRpcTransport | undefined;
  afterEach(async () => {
    await transport?.close();
    transport = undefined;
  });

  it("answers true while the process has a child and false once the child has exited", async () => {
    transport = createProcessTransport({
      args: [process.execPath, "-e", PARENT],
      cwd: ".",
      env: {},
    });
    const check = createChildProcessCheck({ warned: { done: false } });

    await vi.waitFor(async () => expect(await check(transport?.pid)).toBe(true));
    transport.notify("stop");
    await vi.waitFor(async () => expect(await check(transport?.pid)).toBe(false));
  });
});

describe("hasChildProcesses on a session", () => {
  it("asks about the process the transport spawned", async () => {
    const asked: number[] = [];
    const client = new PiAgentClient({
      command: ["pi"],
      binaryResolver: () => true,
      pgrep: (pid) => {
        asked.push(pid);
        return Promise.resolve(0);
      },
      transportFactory: () => ({
        pid: 4242,
        request: () => Promise.resolve({}),
        notify: () => {},
        onEvent: () => () => {},
        close: () => Promise.resolve(),
      }),
    });
    const session = await client.createSession({ provider: "pi", cwd: "." });

    expect(await session.hasChildProcesses?.()).toBe(true);
    expect(asked).toEqual([4242]);
  });

  it("is false for a mock session", async () => {
    const session = await new MockAgentClient().createSession({ provider: "mock", cwd: "." });

    expect(await session.hasChildProcesses?.()).toBe(false);
  });
});
