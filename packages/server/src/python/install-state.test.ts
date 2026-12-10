import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { silentLogger } from "../logging/logger.js";
import { recordingLogger } from "../test-support/recording-logger.js";
import {
  hostBusy,
  installLockPath,
  installStatePath,
  mayAttempt,
  readLock,
  readState,
  recordAttemptStart,
  recordResult,
  removeLock,
  withAttemptStart,
  withResult,
  writeLock,
  type AttemptDecision,
  type AttemptFailureReason,
  type AttemptResult,
  type InstallState,
  type PassReason,
  type RecordedFailure,
} from "./install-state.js";

const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const GIB = 1024 ** 3;

/** The simulated clock starts here; nothing in this file reads the real one. */
const T0 = Date.UTC(2026, 11, 10, 8, 0, 0);
const SET = "set-a";
const OTHER_SET = "set-b";
const EMPTY: InstallState = { version: 1, sets: {} };

const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pi-studio-install-state-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function fail(reason: AttemptFailureReason, message = `${reason}: see the log`): AttemptResult {
  return { ok: false, reason, message };
}

/** One attempt of `setId` starting at `startedAt`; it ends `took` later when `result` is given. */
function attempt(
  state: InstallState,
  setId: string,
  startedAt: number,
  result?: AttemptResult,
  took = 2 * MIN,
): InstallState {
  const started = withAttemptStart(state, setId, startedAt);
  return result === undefined ? started : withResult(started, setId, result, startedAt + took);
}

function denied(decision: AttemptDecision): RecordedFailure {
  if (decision.allowed) throw new Error("expected the attempt to be denied");
  return decision.failure;
}

/** A pass at `now` in a process that has just started: it reads the state file afresh. */
async function pass(
  dir: string,
  now: number,
  reason: PassReason = "bootstrap",
  setId = SET,
): Promise<AttemptDecision> {
  return mayAttempt(await readState(dir, silentLogger()), setId, reason, now);
}

/** One attempt on disk: its start before the download, its end `took` later when it has a result. */
async function runAttempt(
  dir: string,
  startedAt: number,
  result?: AttemptResult,
  setId = SET,
  took = 2 * MIN,
): Promise<void> {
  await recordAttemptStart(dir, setId, startedAt, silentLogger());
  if (result !== undefined)
    await recordResult(dir, setId, result, startedAt + took, silentLogger());
}

describe("mayAttempt: the retry table", () => {
  it.each<{ reason: AttemptFailureReason; result: AttemptResult | undefined }>([
    { reason: "offline", result: fail("offline", "Could not reach github.com") },
    // An attempt that began and left no result (the daemon or the host went down) reads as interrupted.
    { reason: "interrupted", result: undefined },
  ])(
    "$reason: three attempts, the second 1 h after the first and the third 24 h after the second, with restarts between",
    async ({ reason, result }) => {
      const dir = await tempDir();
      expect(await pass(dir, T0)).toEqual({ allowed: true });
      await runAttempt(dir, T0, result);

      // Restarts during the first hour wait for the second attempt.
      for (const [offset, passReason] of [
        [5 * SEC, "bootstrap"],
        [11 * MIN, "selection"],
        [HOUR - 1, "bootstrap"],
      ] as const) {
        expect(denied(await pass(dir, T0 + offset, passReason))).toMatchObject({
          reason,
          retryAt: T0 + HOUR,
        });
      }
      expect(await pass(dir, T0 + HOUR, "selection")).toEqual({ allowed: true });
      const second = T0 + HOUR;
      await runAttempt(dir, second, result);
      expect((await readState(dir, silentLogger())).sets[SET]?.attempts).toBe(2);

      // Restarts during the next day wait for the third.
      for (const [offset, passReason] of [
        [5 * SEC, "bootstrap"],
        [HOUR, "selection"],
        [DAY - 1, "bootstrap"],
      ] as const) {
        expect(denied(await pass(dir, second + offset, passReason))).toMatchObject({
          reason,
          retryAt: second + DAY,
        });
      }
      expect(await pass(dir, second + DAY)).toEqual({ allowed: true });
      const third = second + DAY;
      await runAttempt(dir, third, result);
      expect((await readState(dir, silentLogger())).sets[SET]?.attempts).toBe(3);

      // After that, no automatic pass attempts, however long it has been; no retry is pending.
      for (const passReason of ["bootstrap", "selection"] as const) {
        const failure = denied(await pass(dir, third + 365 * DAY, passReason));
        expect(failure.reason).toBe(reason);
        expect(failure).not.toHaveProperty("retryAt");
      }
      // Try again still works.
      expect(await pass(dir, third + 365 * DAY, "manual")).toEqual({ allowed: true });
    },
  );

  it("offline: the denial carries the recorded message verbatim", async () => {
    const dir = await tempDir();
    await runAttempt(dir, T0, fail("offline", "Could not reach github.com"));
    expect(denied(await pass(dir, T0 + MIN))).toEqual({
      reason: "offline",
      message: "Could not reach github.com",
      retryAt: T0 + HOUR,
    });
  });

  it.each<AttemptFailureReason>(["install_failed", "no_space", "checksum_mismatch"])(
    "%s: no automatic attempt, ever; Try again, 60 s after the attempt ended",
    async (reason) => {
      const dir = await tempDir();
      await runAttempt(dir, T0, fail(reason, "uv said no"));
      const ended = T0 + 2 * MIN;

      for (const offset of [5 * SEC, 11 * MIN, HOUR, 25 * HOUR, 365 * DAY]) {
        for (const passReason of ["bootstrap", "selection"] as const) {
          const failure = denied(await pass(dir, T0 + offset, passReason));
          expect(failure).toEqual({ reason, message: "uv said no" });
        }
      }

      expect(denied(await pass(dir, ended + MIN - 1, "manual"))).toMatchObject({ reason });
      expect(await pass(dir, ended + MIN, "manual")).toEqual({ allowed: true });

      // The manual attempt fails the same way: the next one is manual again.
      await runAttempt(dir, ended + MIN, fail(reason, "uv said no again"));
      expect(denied(await pass(dir, T0 + 365 * DAY))).toEqual({
        reason,
        message: "uv said no again",
      });
      expect(await pass(dir, T0 + 365 * DAY, "manual")).toEqual({ allowed: true });
    },
  );

  it("unsupported_platform: never attempted, not even by Try again", async () => {
    const dir = await tempDir();
    await runAttempt(dir, T0, fail("unsupported_platform", "glibc 2.17 is too old"));

    for (const offset of [5 * SEC, HOUR, 365 * DAY]) {
      for (const passReason of ["bootstrap", "selection", "manual"] as const) {
        expect(denied(await pass(dir, T0 + offset, passReason))).toEqual({
          reason: "unsupported_platform",
          message: "glibc 2.17 is too old",
        });
      }
    }
  });

  it("probe_failed and host_busy are not attempts: nothing is recorded, so no pass is held back", async () => {
    const dir = await tempDir();
    // A pass that ends in either one starts no attempt and writes nothing (§ Retries).
    for (const passReason of ["bootstrap", "selection", "manual"] as const) {
      expect(await pass(dir, T0, passReason)).toEqual({ allowed: true });
    }
    expect(await readdir(dir)).toEqual([]);
  });

  it("an attempt that finished and is asked about again is a lost environment: the same bounded tries", async () => {
    const dir = await tempDir();
    await runAttempt(dir, T0, { ok: true });

    const failure = denied(await pass(dir, T0 + 20 * MIN));
    expect(failure).toMatchObject({ reason: "interrupted", retryAt: T0 + HOUR });
    expect(await pass(dir, T0 + HOUR)).toEqual({ allowed: true });
  });
});

describe("mayAttempt: restarts and Try again in a loop", () => {
  it.each<{ name: string; result: AttemptResult | undefined }>([
    { name: "the install is what brings the daemon down", result: undefined },
    { name: "the download fails offline", result: fail("offline") },
  ])(
    "a daemon that restarts every 5 s gets one attempt, then waits: three in all ($name)",
    async ({ result }) => {
      const dir = await tempDir();
      const starts: number[] = [];

      for (let now = T0; now <= T0 + 2 * DAY; now += 5 * SEC) {
        // A restart: a new process reads the file and, if it may, starts the install.
        if ((await pass(dir, now)).allowed) {
          starts.push(now);
          await runAttempt(dir, now, result, SET, SEC);
        }
      }

      expect(starts).toEqual([T0, T0 + HOUR, T0 + HOUR + DAY]);
    },
    60_000,
  );

  it.each<{ name: string; result: AttemptResult | undefined; nextAllowed: number }>([
    { name: "each fails offline within seconds", result: fail("offline"), nextAllowed: 2 * SEC },
    { name: "the first leaves no result", result: undefined, nextAllowed: 0 },
  ])(
    "ten manual retries within a minute start one attempt ($name)",
    async ({ result, nextAllowed }) => {
      const dir = await tempDir();
      const starts: number[] = [];

      for (let attemptNumber = 0; attemptNumber < 10; attemptNumber++) {
        const now = T0 + attemptNumber * 5 * SEC;
        if ((await pass(dir, now, "manual")).allowed) {
          starts.push(now);
          await runAttempt(dir, now, result, SET, 2 * SEC);
        }
      }
      expect(starts).toEqual([T0]);

      // The 60 s count from the end of the attempt, or from its start when it has no end.
      expect(await pass(dir, T0 + nextAllowed + MIN - 1, "manual")).toMatchObject({
        allowed: false,
      });
      expect(await pass(dir, T0 + nextAllowed + MIN, "manual")).toEqual({ allowed: true });
    },
  );

  it("a manual attempt is not held to the 10 minutes between automatic ones", async () => {
    const state = attempt(EMPTY, SET, T0, fail("install_failed"));
    expect(mayAttempt(state, SET, "bootstrap", T0 + 5 * MIN).allowed).toBe(false);
    expect(mayAttempt(state, SET, "manual", T0 + 5 * MIN).allowed).toBe(true);
  });
});

describe("mayAttempt: a new pinned set", () => {
  it("starts its own count, but not within 10 minutes of the previous attempt's start", () => {
    // Set A used all three of its automatic attempts.
    let state = EMPTY;
    for (const at of [T0, T0 + HOUR, T0 + HOUR + DAY]) {
      state = attempt(state, SET, at, fail("offline", "no route"));
    }
    const lastOfA = T0 + HOUR + DAY;
    expect(denied(mayAttempt(state, SET, "bootstrap", lastOfA + 30 * DAY))).not.toHaveProperty(
      "retryAt",
    );

    // A daemon update: set B has no attempts, so it may start, after the floor.
    expect(mayAttempt(state, OTHER_SET, "bootstrap", lastOfA + 10 * MIN - 1)).toEqual({
      allowed: false,
      failure: { reason: "offline", message: "no route", retryAt: lastOfA + 10 * MIN },
    });
    expect(mayAttempt(state, OTHER_SET, "selection", lastOfA + 10 * MIN)).toEqual({
      allowed: true,
    });

    // B counts from one: its second attempt waits 1 h after its first, and A's record is untouched.
    const firstOfB = lastOfA + 10 * MIN;
    state = attempt(state, OTHER_SET, firstOfB, fail("offline"));
    expect(state.sets[OTHER_SET]?.attempts).toBe(1);
    expect(state.sets[SET]?.attempts).toBe(3);
    expect(denied(mayAttempt(state, OTHER_SET, "bootstrap", firstOfB + HOUR - 1))).toMatchObject({
      retryAt: firstOfB + HOUR,
    });
    expect(mayAttempt(state, OTHER_SET, "bootstrap", firstOfB + HOUR)).toEqual({ allowed: true });
  });

  it("holds a manual attempt to 60 s after the previous attempt ended, whatever the set", () => {
    const state = attempt(EMPTY, SET, T0, fail("install_failed"));
    const ended = T0 + 2 * MIN;
    expect(mayAttempt(state, OTHER_SET, "manual", ended + MIN - 1).allowed).toBe(false);
    expect(mayAttempt(state, OTHER_SET, "manual", ended + MIN)).toEqual({ allowed: true });
  });

  it("allows the first attempt anywhere", () => {
    expect(mayAttempt(EMPTY, SET, "bootstrap", T0)).toEqual({ allowed: true });
    expect(mayAttempt(EMPTY, SET, "manual", T0)).toEqual({ allowed: true });
  });
});

describe("state.json", () => {
  it("records the attempt before it has a result, then its end and result, per set", async () => {
    const dir = await tempDir();
    const logger = silentLogger();

    expect(await recordAttemptStart(dir, SET, T0, logger)).toEqual({
      version: 1,
      sets: { [SET]: { attempts: 1, startedAt: T0 } },
    });
    // The write came first: a new process sees the attempt with no result.
    expect((await readState(dir, logger)).sets[SET]).toEqual({ attempts: 1, startedAt: T0 });

    await recordResult(dir, SET, fail("offline", "no route"), T0 + 90 * SEC, logger);
    await recordAttemptStart(dir, OTHER_SET, T0 + 5 * MIN, logger);
    expect(await readState(dir, logger)).toEqual({
      version: 1,
      sets: {
        [SET]: {
          attempts: 1,
          startedAt: T0,
          endedAt: T0 + 90 * SEC,
          result: { ok: false, reason: "offline", message: "no route" },
        },
        [OTHER_SET]: { attempts: 1, startedAt: T0 + 5 * MIN },
      },
    });
  });

  it("a later attempt of a set counts up and clears the earlier end and result", async () => {
    const dir = await tempDir();
    const logger = silentLogger();
    await runAttempt(dir, T0, fail("offline"));

    await recordAttemptStart(dir, SET, T0 + HOUR, logger);
    expect((await readState(dir, logger)).sets[SET]).toEqual({ attempts: 2, startedAt: T0 + HOUR });

    await recordResult(dir, SET, { ok: true }, T0 + HOUR + MIN, logger);
    expect((await readState(dir, logger)).sets[SET]).toEqual({
      attempts: 2,
      startedAt: T0 + HOUR,
      endedAt: T0 + HOUR + MIN,
      result: { ok: true },
    });
  });

  it("writes atomically: only state.json is left in the directory", async () => {
    const dir = await tempDir();
    await runAttempt(dir, T0, fail("offline"));
    expect(await readdir(dir)).toEqual(["state.json"]);
  });

  it("refuses a result for a set with no attempt", async () => {
    const dir = await tempDir();
    await expect(recordResult(dir, SET, { ok: true }, T0, silentLogger())).rejects.toThrow(
      /no attempt/,
    );
    expect(existsSync(installStatePath(dir))).toBe(false);
  });

  it("reads as no attempts, and writes nothing, when there is no file or folder", async () => {
    const dir = join(await tempDir(), "python");
    const { logger, lines } = recordingLogger();

    expect(await readState(dir, logger)).toEqual(EMPTY);
    expect(lines).toEqual([]);
    expect(existsSync(dir)).toBe(false);
  });

  it.each([
    ["not JSON", "{ half a file"],
    [
      "an attempt count of zero",
      JSON.stringify({ version: 1, sets: { x: { attempts: 0, startedAt: 1 } } }),
    ],
    [
      "an unknown reason",
      JSON.stringify({
        version: 1,
        sets: {
          x: {
            attempts: 1,
            startedAt: 1,
            endedAt: 2,
            result: { ok: false, reason: "boom", message: "" },
          },
        },
      }),
    ],
  ])(
    "%s: the file is set aside, logged as an error, and reads as no attempts",
    async (_name, original) => {
      const dir = await tempDir();
      await writeFile(installStatePath(dir), original);
      const { logger, lines } = recordingLogger();

      const state = await readState(dir, logger);

      expect(state).toEqual(EMPTY);
      expect(existsSync(installStatePath(dir))).toBe(false);
      const aside = (await readdir(dir)).filter((name) => name.startsWith("state.json.corrupt-"));
      expect(aside).toHaveLength(1);
      expect(await readFile(join(dir, aside[0] ?? ""), "utf8")).toBe(original);
      expect(lines.map((line) => line.level)).toEqual(["error"]);
      // An attempt may start, and the next write leaves the damaged bytes where they are.
      expect(mayAttempt(state, SET, "bootstrap", T0)).toEqual({ allowed: true });
      await recordAttemptStart(dir, SET, T0, logger);
      expect((await readState(dir, logger)).sets[SET]?.attempts).toBe(1);
      expect(await readFile(join(dir, aside[0] ?? ""), "utf8")).toBe(original);
    },
  );

  it("throws, and keeps the file, when it cannot be read: that is not known to be damaged", async () => {
    const dir = await tempDir();
    await mkdir(installStatePath(dir));

    await expect(readState(dir, silentLogger())).rejects.toThrow();
    expect(await readdir(dir)).toEqual(["state.json"]);
  });
});

/** A fake process table: no process is started or signalled. */
function aliveAmong(...pids: number[]): (pid: number) => boolean {
  return (pid) => pids.includes(pid);
}

describe("install.lock", () => {
  it("is no lock when there is no file", async () => {
    const dir = await tempDir();
    const isAlive = vi.fn(aliveAmong());
    expect(await readLock(dir, isAlive)).toBeNull();
    expect(isAlive).not.toHaveBeenCalled();
  });

  it("is no lock when every pid it names is dead", async () => {
    const dir = await tempDir();
    await writeLock(dir, [4242, 4343]);
    expect(await readLock(dir, aliveAmong(1, 2, 3))).toBeNull();
  });

  it("is held, with its live pids, when one lives", async () => {
    const dir = await tempDir();
    await writeLock(dir, [4242, 4343]);
    expect(await readLock(dir, aliveAmong(4242, 4343))).toEqual([4242, 4343]);
    // The daemon that took it is gone and uv lives on: still held, by uv.
    expect(await readLock(dir, aliveAmong(4343))).toEqual([4343]);
  });

  it("asks about each pid the file names, and no other", async () => {
    const dir = await tempDir();
    await writeLock(dir, [4242, 4343]);
    const isAlive = vi.fn(aliveAmong());
    await readLock(dir, isAlive);
    expect(isAlive.mock.calls.map(([pid]) => pid).toSorted()).toEqual([4242, 4343]);
  });

  it("replaces the pids when the lock is written again, and is gone once removed", async () => {
    const dir = await tempDir();
    await writeLock(dir, [4242]);
    await writeLock(dir, [4242, 4343]);
    expect(await readLock(dir, aliveAmong(4242, 4343))).toEqual([4242, 4343]);

    await removeLock(dir);
    expect(existsSync(installLockPath(dir))).toBe(false);
    expect(await readLock(dir, aliveAmong(4242, 4343))).toBeNull();
    await expect(removeLock(dir)).resolves.toBeUndefined();
  });

  it.each([
    ["not JSON", "4242\n"],
    ["not a lock", JSON.stringify({ pid: 4242 })],
    // Signal 0 to pid 0 or a negative pid reaches a whole process group: never asked.
    ["pids that are not positive integers", JSON.stringify({ pids: [4242, 0, -1] })],
  ])("%s reads as no lock, and no pid is asked about", async (_name, content) => {
    const dir = await tempDir();
    await writeFile(installLockPath(dir), content);
    const isAlive = vi.fn(aliveAmong(0, -1, 4242));
    expect(await readLock(dir, isAlive)).toBeNull();
    expect(isAlive).not.toHaveBeenCalled();
  });
});

describe("hostBusy", () => {
  it.each([
    { name: "idle", load1: 0.2, cpus: 4, availableBytes: 8 * GIB, busy: false },
    { name: "load at the CPU count", load1: 4, cpus: 4, availableBytes: 8 * GIB, busy: false },
    { name: "load above the CPU count", load1: 4.01, cpus: 4, availableBytes: 8 * GIB, busy: true },
    { name: "exactly 1 GiB available", load1: 0.2, cpus: 4, availableBytes: GIB, busy: false },
    {
      name: "just under 1 GiB available",
      load1: 0.2,
      cpus: 4,
      availableBytes: GIB - 1,
      busy: true,
    },
    { name: "both", load1: 9, cpus: 1, availableBytes: 100 * 1024 * 1024, busy: true },
  ])("$name: busy is $busy", ({ busy, ...figures }) => {
    expect(hostBusy(figures)).toBe(busy);
  });
});
