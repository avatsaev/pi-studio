import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import type { Logger } from "../logging/logger.js";

/**
 * The daemon's identity file in `$PI_STUDIO_HOME`: `server-id` (the stable id clients see). Losing
 * it is never silent: a file that cannot be used is set aside as `<name>.corrupt-<UTC timestamp>`,
 * one error is logged and a new value is written atomically. A missing file is created quietly.
 *
 * Synchronous, like `startDaemon`, which needs the value before it listens — so this does not use
 * the async helpers of `persistence/atomic-store.ts` (same temp-file-then-rename, same file names).
 */

const SERVER_ID_FILE = "server-id";
/** The secret key of the removed relay pairing; deleted at start. */
const KEYPAIR_FILE = "daemon-keypair.json";

/** `20261125T143012Z`: a UTC timestamp that is a valid file name on every platform. */
function fileTimestamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

/**
 * Write `text` to `path` through a temp file in the same directory (created with `mode`, fsynced),
 * then rename it over `path`: a crash leaves the previous file or the new one, never half of one.
 */
function writeFileAtomicSync(path: string, text: string, mode: number): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    const fd = openSync(tmp, "wx", mode);
    try {
      writeFileSync(fd, text, "utf8");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

/**
 * Rename a damaged `path` to `<name>.corrupt-<UTC timestamp>` (`-1`, `-2`… when that name is taken)
 * and log one error: the path, where it went, why, and what that costs (`consequence`). Returns
 * false, after logging that error instead, when the file cannot be set aside — it must then stay as
 * it is, so the caller writes nothing over it.
 */
function setAsideSync(path: string, reason: string, consequence: string, logger: Logger): boolean {
  const base = `${path}.corrupt-${fileTimestamp(new Date())}`;
  let target = base;
  for (let n = 1; existsSync(target); n++) target = `${base}-${n}`;
  try {
    renameSync(path, target);
  } catch (error) {
    logger.error(
      { path, reason, err: errorText(error) },
      `damaged file could not be set aside and is left as it is; ${consequence}`,
    );
    return false;
  }
  logger.error({ path, quarantinedTo: target, reason }, `damaged file set aside; ${consequence}`);
  return true;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A read failed because nothing is there (also when the home directory itself is not one). */
function isAbsent(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/** Read a stable server id from `<home>/server-id`, generating + persisting one if absent. */
export function resolveServerId(home: string, logger: Logger, override?: string): string {
  if (override) return override;
  if (process.env.PI_STUDIO_SERVER_ID) return process.env.PI_STUDIO_SERVER_ID;
  const path = join(home, SERVER_ID_FILE);

  let damaged: string | undefined;
  try {
    const value = readFileSync(path, "utf8").trim();
    if (value) return value;
    damaged = "empty";
  } catch (error) {
    if (!isAbsent(error)) {
      damaged = `unreadable: ${errorText(error)}`;
    }
  }
  const id = randomUUID();
  if (damaged && !setAsideSync(path, damaged, "a new server id is used", logger)) return id;

  try {
    writeFileAtomicSync(path, id, 0o644);
  } catch (error) {
    logger.error(
      { path, err: errorText(error) },
      "server id could not be written; this run uses an id that changes at the next start",
    );
  }
  return id;
}

/** Delete `<home>/daemon-keypair.json`, a secret nothing uses. A failure is logged, never thrown. */
export function removeDaemonKeypair(home: string, logger: Logger): void {
  const path = join(home, KEYPAIR_FILE);
  try {
    rmSync(path, { force: true });
  } catch (error) {
    logger.warn({ path, err: errorText(error) }, "old daemon key pair could not be deleted");
  }
}
