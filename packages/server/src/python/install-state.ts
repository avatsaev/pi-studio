import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import type { Logger } from "../logging/logger.js";
import { atomicWriteJson, loadStore } from "../persistence/atomic-store.js";

/**
 * The decisions that keep a failing managed-Python install from loading the host
 * (swe/features/managed-python.md D9, § Load safety L1 and L11, § Retries): whether an attempt may
 * start, how `python/state.json` and `python/install.lock` are read and written, and whether the host
 * is busy. Every clock and process check is injected (`now`, `isAlive`), so no test needs real time or a
 * real process.
 *
 * - **`state.json`** counts attempts per pinned set (`setId`): the start and end of the last attempt and
 *   its result. It is written *before* the first download, so a crash counts as an attempt; an attempt
 *   that has no result reads as `interrupted`. A file that cannot be read is set aside
 *   (`state.json.corrupt-<timestamp>`) and read as "no attempts". An attempt is one run that reached the
 *   first download: `probe_failed` and `host_busy` end a pass before that, are never recorded, and so
 *   never hold a later pass back (the next daemon start probes again; `host_busy` is {@link hostBusy}).
 * - **`install.lock`** names the pids of a running install (this daemon's, then uv's). It is ignored when
 *   no listed process lives.
 * - **{@link mayAttempt}** is the retry table, row by row.
 */

/**
 * How an attempt can end without an environment: the wire's plain strings. `unsupported_platform` is
 * normally found before an attempt starts (nothing is recorded then); one found during an attempt
 * is final for the set.
 */
export const ATTEMPT_FAILURE_REASONS = [
  "offline",
  "interrupted",
  "install_failed",
  "no_space",
  "checksum_mismatch",
  "unsupported_platform",
] as const;
export type AttemptFailureReason = (typeof ATTEMPT_FAILURE_REASONS)[number];

/** What asked for the attempt: a daemon start, a selection change, or the user's **Try again**. */
export type PassReason = "bootstrap" | "selection" | "manual";

/** How many attempts a set gets in automatic passes after `offline` or `interrupted`. */
export const MAX_AUTOMATIC_ATTEMPTS = 3;
/** The second attempt starts no sooner than this after the first's start. */
export const SECOND_ATTEMPT_WAIT_MS = 60 * 60_000;
/** The third attempt starts no sooner than this after the second's start. */
export const THIRD_ATTEMPT_WAIT_MS = 24 * 60 * 60_000;
/** No automatic attempt starts within this long of the previous attempt's start, whatever the set. */
export const ATTEMPT_FLOOR_MS = 10 * 60_000;
/** A manual attempt starts no sooner than this after the previous attempt ended. */
export const MANUAL_FLOOR_MS = 60_000;
/** L11: a host with less memory available than this is busy. */
export const HOST_MIN_AVAILABLE_BYTES = 1024 ** 3;

/** What the daemon tells the user about an attempt that left no result. */
const INTERRUPTED_MESSAGE =
  "The last attempt did not finish: the daemon or the host stopped during it.";
/** A set that finished, asked about again: the environment is no longer there. */
const MISSING_MESSAGE = "The environment from the last install is no longer there.";

const attemptResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true) }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(ATTEMPT_FAILURE_REASONS),
    message: z.string(),
  }),
]);

/** How the last attempt of a set ended: the environment is ready, or `reason` with its `message`. */
export type AttemptResult = z.infer<typeof attemptResultSchema>;

const setStateSchema = z.object({
  /** Attempts started for this set; at least 1 once a record exists. */
  attempts: z.number().int().min(1),
  /** When the last attempt started, epoch milliseconds. */
  startedAt: z.number().int().nonnegative(),
  /** When the last attempt ended; absent while it has no result. */
  endedAt: z.number().int().nonnegative().optional(),
  /** Absent while the last attempt has no result (it reads as `interrupted`). */
  result: attemptResultSchema.optional(),
});

/** One pinned set's record in `state.json`. */
export type SetState = z.infer<typeof setStateSchema>;

const installStateSchema = z.object({
  version: z.literal(1).default(1),
  /** One record per `setId`: a new pinned set starts its own count. */
  sets: z.record(z.string(), setStateSchema).default({}),
});

/** `python/state.json`. Plain data: the pure functions below take and return it. */
export type InstallState = z.infer<typeof installStateSchema>;

/** The failure a pass that may not attempt answers with. */
export interface RecordedFailure {
  reason: AttemptFailureReason;
  message: string;
  /**
   * Earliest time (epoch ms) an automatic pass may attempt again. Absent when no automatic attempt is
   * pending: it is manual only, never, or already due.
   */
  retryAt?: number;
}

export type AttemptDecision = { allowed: true } | { allowed: false; failure: RecordedFailure };

/** `<dir>/state.json`; `dir` is `$PI_STUDIO_HOME/python`. */
export function installStatePath(dir: string): string {
  return join(dir, "state.json");
}

/** `<dir>/install.lock`; `dir` is `$PI_STUDIO_HOME/python`. */
export function installLockPath(dir: string): string {
  return join(dir, "install.lock");
}

/**
 * Read `state.json`. Absent → no attempts, and nothing is created. A file that is not JSON or fails the
 * schema is set aside (`atomic-store.ts`'s `quarantineFile`, logged as an error) and reads as no attempts;
 * a file that cannot be read at all throws.
 */
export function readState(dir: string, logger: Logger): Promise<InstallState> {
  return loadStore(installStatePath(dir), installStateSchema, { version: 1, sets: {} }, logger);
}

/** Write `state.json` atomically (temp file, fsync, rename). */
export function writeState(dir: string, state: InstallState): Promise<void> {
  return atomicWriteJson(installStatePath(dir), state, installStateSchema);
}

/**
 * `state` after an attempt of `setId` starts at `now`: its count goes up by one and the attempt has no
 * result yet, so if nothing ever records one it reads as `interrupted`.
 */
export function withAttemptStart(state: InstallState, setId: string, now: number): InstallState {
  const attempts = (state.sets[setId]?.attempts ?? 0) + 1;
  return { ...state, sets: { ...state.sets, [setId]: { attempts, startedAt: now } } };
}

/** `state` after the last attempt of `setId` ended at `now`. Throws when no attempt of it was recorded. */
export function withResult(
  state: InstallState,
  setId: string,
  result: AttemptResult,
  now: number,
): InstallState {
  const record = state.sets[setId];
  if (record === undefined) throw new Error(`no attempt of set ${setId} to record a result for`);
  return { ...state, sets: { ...state.sets, [setId]: { ...record, endedAt: now, result } } };
}

/** Record that an attempt of `setId` starts at `now`; call it before the first download. */
export async function recordAttemptStart(
  dir: string,
  setId: string,
  now: number,
  logger: Logger,
): Promise<InstallState> {
  const next = withAttemptStart(await readState(dir, logger), setId, now);
  await writeState(dir, next);
  return next;
}

/** Record how the last attempt of `setId` ended, at `now`. */
export async function recordResult(
  dir: string,
  setId: string,
  result: AttemptResult,
  now: number,
  logger: Logger,
): Promise<InstallState> {
  const next = withResult(await readState(dir, logger), setId, result, now);
  await writeState(dir, next);
  return next;
}

/**
 * What the retry table lets an automatic pass (`bootstrap`, `selection`) do after each result.
 * `waits`: another attempt, within {@link MAX_AUTOMATIC_ATTEMPTS} and the waits. `manual_only`: none.
 * `never`: none, and not even **Try again** (the platform will not change).
 */
const AUTOMATIC_RETRY: Record<AttemptFailureReason, "waits" | "manual_only" | "never"> = {
  offline: "waits",
  interrupted: "waits",
  install_failed: "manual_only",
  no_space: "manual_only",
  checksum_mismatch: "manual_only",
  unsupported_platform: "never",
};

/**
 * The failure a record stands for. An attempt without a result is `interrupted`. A set that finished
 * counts as `interrupted` too: a caller only asks again when its environment is not ready, so that
 * environment was lost, and it gets the same three bounded tries rather than a rebuild at every pass.
 */
function failureOf(record: SetState): RecordedFailure {
  const { result } = record;
  if (result === undefined) return { reason: "interrupted", message: INTERRUPTED_MESSAGE };
  if (result.ok) return { reason: "interrupted", message: MISSING_MESSAGE };
  return { reason: result.reason, message: result.message };
}

/** The attempt that started last, over every set. */
function latestAttempt(state: InstallState): SetState | undefined {
  let latest: SetState | undefined;
  for (const record of Object.values(state.sets)) {
    if (latest === undefined || record.startedAt > latest.startedAt) latest = record;
  }
  return latest;
}

/** The earliest start the retry table gives an automatic pass; `undefined`: none, ever. */
function tableEarliest(record: SetState | undefined): number | undefined {
  if (record === undefined) return 0;
  if (AUTOMATIC_RETRY[failureOf(record).reason] !== "waits") return undefined;
  if (record.attempts >= MAX_AUTOMATIC_ATTEMPTS) return undefined;
  return (
    record.startedAt + (record.attempts === 1 ? SECOND_ATTEMPT_WAIT_MS : THIRD_ATTEMPT_WAIT_MS)
  );
}

/** The earliest start for an automatic pass: the table's, and the floor after the previous attempt. */
function automaticEarliest(record: SetState | undefined, last: SetState): number | undefined {
  const fromTable = tableEarliest(record);
  if (fromTable === undefined) return undefined;
  return Math.max(fromTable, last.startedAt + ATTEMPT_FLOOR_MS);
}

/**
 * Whether an attempt of `setId` may start now, for a pass of kind `reason` (§ Retries).
 *
 * | Last result of the set | `bootstrap` / `selection` | `manual` |
 * |---|---|---|
 * | none yet | yes | yes |
 * | `offline`, `interrupted` (or no result) | three attempts: the second 1 h after the first's start, the third 24 h after the second's; then no | yes |
 * | `install_failed`, `no_space`, `checksum_mismatch` | no | yes |
 * | `unsupported_platform` | no | no |
 *
 * On top of that table, whatever the set: no automatic attempt starts within 10 minutes of the previous
 * attempt's start, and a manual one not within 60 s of the previous attempt's end (of its start when it
 * left no end). The previous attempt is the latest of every set; the count is the set's own, so a new
 * `setId` starts at none.
 *
 * Denied: the set's recorded failure (the latest attempt's when the set has none) with `retryAt`, the
 * earliest an automatic pass could try again, when one is due. Pure: reads `state` and `now` only.
 */
export function mayAttempt(
  state: InstallState,
  setId: string,
  reason: PassReason,
  now: number,
): AttemptDecision {
  const record = state.sets[setId];
  const last = latestAttempt(state);
  // A set with a record implies an attempt exists; none anywhere: nothing to wait for.
  if (last === undefined) return { allowed: true };

  const retryAt = automaticEarliest(record, last);
  const final = record !== undefined && AUTOMATIC_RETRY[failureOf(record).reason] === "never";
  const allowed =
    reason === "manual"
      ? !final && now >= (last.endedAt ?? last.startedAt) + MANUAL_FLOOR_MS
      : retryAt !== undefined && now >= retryAt;
  if (allowed) return { allowed: true };

  const failure = failureOf(record ?? last);
  return {
    allowed: false,
    failure: retryAt !== undefined && retryAt > now ? { ...failure, retryAt } : failure,
  };
}

const installLockSchema = z.object({
  /** Positive: signal 0 to pid 0 or a negative pid would reach a whole process group. */
  pids: z.array(z.number().int().positive()),
});

/** Write `install.lock`, replacing any earlier one: this daemon's pid, then uv's once it runs. */
export function writeLock(dir: string, pids: readonly number[]): Promise<void> {
  return atomicWriteJson(installLockPath(dir), { pids: [...pids] }, installLockSchema);
}

/** Remove `install.lock` when an install ends. Absent is fine. */
export function removeLock(dir: string): Promise<void> {
  return rm(installLockPath(dir), { force: true });
}

/**
 * The pids `install.lock` names that `isAlive`, or `null` when it names none that lives (no file, a file
 * that is not a lock, or only dead processes): the install it records is over. Read-only; a stale file is
 * left for the next install to replace.
 *
 * `isAlive` is injected so tests start no process. In production it must also answer `false` for this
 * daemon's own pid: a lock left by an earlier daemon can carry a pid the new one has (a container's
 * pid 1), and an install this daemon runs is already covered by its single flight.
 */
export async function readLock(
  dir: string,
  isAlive: (pid: number) => boolean,
): Promise<readonly number[] | null> {
  let text: string;
  try {
    text = await readFile(installLockPath(dir), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = installLockSchema.safeParse(raw);
  if (!parsed.success) return null;

  const alive = parsed.data.pids.filter(isAlive);
  return alive.length > 0 ? alive : null;
}

/** What {@link hostBusy} looks at; the daemon reads them from `os` (`loadavg()[0]`, `availableParallelism()`, free memory). */
export interface HostFigures {
  /** The 1-minute load average. */
  load1: number;
  /** The number of CPUs. */
  cpus: number;
  /** Memory available without swapping, in bytes. */
  availableBytes: number;
}

/** L11: the host is busy while its 1-minute load average is above its CPU count or under 1 GiB is available. */
export function hostBusy({ load1, cpus, availableBytes }: HostFigures): boolean {
  return load1 > cpus || availableBytes < HOST_MIN_AVAILABLE_BYTES;
}
