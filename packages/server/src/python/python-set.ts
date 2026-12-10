import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { currentRuntime, type SelfRuntime } from "../runtime/self.js";
import { binaryTarget } from "../update/binary-manifest.js";

/**
 * The pinned set the managed Python is built from (swe/features/managed-python.md P4, P6, P7): everything the
 * daemon downloads or installs, committed, so an install is reproducible and a changed download is refused.
 *
 * - **uv**: `UV_VERSION` and the SHA-256 of its archive per target. The Linux archives are the statically linked
 *   `musl` builds, which need no libc of their own, so uv starts on glibc 2.17 hosts too; the Python and the wheels
 *   it then installs are glibc ones (uv's platform policy; to be proven by the live check).
 * - **Python**: `PYTHON_VERSION`, an exact CPython that `UV_VERSION` knows for all four targets (uv's
 *   `download-metadata.json` of that release); `uv` downloads it with its own pinned checksum.
 * - **Requirements**: `requirements.lock`, numpy, pandas and Matplotlib with their dependencies, every file
 *   hash-locked, no RDKit (D8). One lock covers the four targets: resolved separately for each with the pinned uv
 *   they come out byte-identical. The command is in the lock's header; to regenerate it, run that command with the
 *   uv of `UV_VERSION` (`uv pip compile - --python-version 3.13 --python-platform <platform> --generate-hashes
 *   --no-annotate --no-header --no-build`, for `x86_64-manylinux_2_28`, `aarch64-manylinux_2_28`,
 *   `aarch64-apple-darwin` and `x86_64-apple-darwin`), check the four outputs are identical and paste one below the
 *   header. If they ever differ, this module needs one lock per target.
 *
 * Changing any of these changes `setId`, so the new set builds beside the old environment (P4). uv's own
 * minimum macOS is 13 (its platform policy, 2026-12-10), the same as the Bun-built daemon's.
 */

/** The four targets the managed Python is installed for, named like the daemon binary's release targets. */
export type PythonTarget = "linux-x64" | "linux-arm64" | "darwin-arm64" | "darwin-x64";

/** One uv release archive. */
export interface UvArchive {
  url: string;
  /** Lower-case hex SHA-256 of the archive, from the release's `<archive>.sha256` file. */
  sha256: string;
  /** The `uv` executable's path inside the archive. */
  entry: string;
}

/** The pinned uv release. */
export const UV_VERSION = "0.13.13";

/** The pinned CPython: the exact version uv installs. */
export const PYTHON_VERSION = "3.13.18";

const UV_RELEASE = `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}`;

function uvArchive(triple: string, sha256: string): UvArchive {
  return {
    url: `${UV_RELEASE}/uv-${triple}.tar.gz`,
    sha256,
    entry: `uv-${triple}/uv`,
  };
}

/** Every target's uv archive (SHA-256 taken from the release's `.sha256` files, 2026-12-10). */
export const UV_ARCHIVES: Readonly<Record<PythonTarget, UvArchive>> = {
  "linux-x64": uvArchive(
    "x86_64-unknown-linux-musl",
    "926d1122d4033fc7ff0d710d65430d98fdb2fad1fd527ee7fb78ad244910a271",
  ),
  "linux-arm64": uvArchive(
    "aarch64-unknown-linux-musl",
    "f6eab0649a3544e687ef5ecacac27130054fbbb53251f9bc97302bd10cd95fbe",
  ),
  "darwin-arm64": uvArchive(
    "aarch64-apple-darwin",
    "9e859ab62a9ad9a37ad8f33bb6982fd1529f1d6cd166355b77eb30fec703a5e5",
  ),
  "darwin-x64": uvArchive(
    "x86_64-apple-darwin",
    "3d03adbdd9f943190a6cc21042396d084f5389a2f2fdeea947616ed8f39d90f5",
  ),
};

/** The targets in a fixed order. */
export const PYTHON_TARGETS: readonly PythonTarget[] = [
  "linux-x64",
  "linux-arm64",
  "darwin-arm64",
  "darwin-x64",
];

/** The lowest glibc the wheels of the lock need on Linux (P7); lower is `unsupported_platform`. */
export const MIN_GLIBC = "2.28";

/**
 * Where the binary's build puts the lock in the version folder (`scripts/build-binary.mjs`'s `SERVER_DATA_FILES`
 * copies it there; keep the two in step).
 */
export const BINARY_LOCK_PATH = "python-set/requirements.lock";

/** What the set is made of. */
export interface PythonSetParts {
  uvVersion: string;
  uvArchives: Readonly<Record<PythonTarget, UvArchive>>;
  pythonVersion: string;
  /** The lock file's text. */
  lock: string;
}

/** The pinned set. */
export interface PythonSet extends PythonSetParts {
  /** A hash of every part; names the environment folder (`envs/<setId>`). */
  setId: string;
}

/** The lock's requirement lines: its comments and blank lines say how it was made, not what it installs. */
function lockRequirements(lock: string): string {
  return lock
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .join("\n");
}

/**
 * The `setId` of `parts`: 16 hex digits of the SHA-256 of the uv version, every archive's URL, hash and entry, the
 * Python version and the lock's requirement lines. Editing the lock's comments does not change it.
 */
export function computeSetId(parts: PythonSetParts): string {
  const canonical = JSON.stringify({
    uvVersion: parts.uvVersion,
    uvArchives: PYTHON_TARGETS.map((target) => [target, parts.uvArchives[target]]),
    pythonVersion: parts.pythonVersion,
    lock: lockRequirements(parts.lock),
  });
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

/** The pinned set for a lock text. */
export function buildPythonSet(lock: string): PythonSet {
  const parts: PythonSetParts = {
    uvVersion: UV_VERSION,
    uvArchives: UV_ARCHIVES,
    pythonVersion: PYTHON_VERSION,
    lock,
  };
  return { ...parts, setId: computeSetId(parts) };
}

/**
 * The lock file's path. On Node (npm, Docker, a checkout) it is beside this module (`scripts/copy-assets.mjs`
 * copies it into `dist/python/` at build); the compiled binary has no folder of its own, so there it is the file the
 * build copied into the version folder beside the executable. `moduleUrl` is injectable for tests.
 */
export function lockPath(
  runtime: SelfRuntime = currentRuntime(),
  moduleUrl: string = import.meta.url,
): string {
  if (runtime.isBinary) return join(dirname(runtime.execPath), BINARY_LOCK_PATH);
  return fileURLToPath(new URL("./requirements.lock", moduleUrl));
}

let pinned: PythonSet | undefined;

/** The pinned set, read from the lock file on first use and kept for the life of the process. */
export function pinnedPythonSet(): PythonSet {
  pinned ??= buildPythonSet(readFileSync(lockPath(), "utf8"));
  return pinned;
}

/** The managed Python's target of a platform and architecture, `null` when it has none (Windows and other CPUs). */
export function targetFor(platform: NodeJS.Platform, arch: string): PythonTarget | null {
  const target = binaryTarget(platform, arch);
  return PYTHON_TARGETS.find((known) => known === target) ?? null;
}
