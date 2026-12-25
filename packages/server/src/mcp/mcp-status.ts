import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import {
  mcpEntryExposureSchema,
  type McpStatusServer,
  type McpStatusSnapshot,
  type McpStatusTool,
} from "@av-pi-studio/protocol";

import { effectivePiAgentDir, piHomeEnv } from "../agent/pi-home.js";
import type { PersistedConfig } from "../config/daemon-config.js";
import { InstallProcesses } from "../extensions/install-processes.js";
import type { InstallSpawn, InstallSpawnResult } from "../extensions/sync-executor.js";
import type { Logger } from "../logging/logger.js";
import { processEnvSnapshot } from "../resources/spawn-runner.js";
import { piCommand as resolvePiCommand } from "../runtime/self.js";
import { readMcpConfig, redactJsonSyntaxError } from "./mcp-config.js";
import { isJsonObject, type McpConfigDocument } from "./mcp-operations.js";

/**
 * Single-flight status runs of `pi mcp list --json` (features/mcp-servers.md § Status runs, D8,
 * D23, D25, P4).
 *
 * `pi mcp list --json` connects every enabled server and is the only status source Pi offers, so
 * the daemon runs at most one at a time: concurrent callers share the in-flight run, the finished
 * snapshot is cached for 60 s unless the caller forces `refresh`, and a run is bounded to 90 s
 * (the spawn seam tree-kills it) and 1 MiB of stdout. A run whose file changed under it
 * (`invalidate()`) is dropped and repeated, so a write is never answered with the old file's
 * snapshot. The list request itself never spawns anything (D8).
 *
 * The child runs with the agents' environment (`processEnvSnapshot()` + `piHomeEnv(config)` +
 * `agents.providers.pi.env`) and with `cwd = <agentDir>` (P4), so it reads the same global
 * `mcp.json` as an agent and never picks up a project `.pi/mcp.json`.
 */

/** A cached run is reused for this long after it finished (D8). */
export const MCP_STATUS_CACHE_TTL_MS = 60_000;
/** Daemon-side cap for one whole run (D25); the spawn tree-kills the child at this point. */
export const MCP_STATUS_TIMEOUT_MS = 90_000;
/** stdout cap: a 1 000-tool run measured 26 319 bytes on Pi 1.11.0 (T4). */
export const MCP_STATUS_STDOUT_MAX_BYTES = 1024 * 1024;
/** Per-row `error` cap on the wire; the schema does not bound it. */
export const MCP_STATUS_ERROR_MAX_CHARS = 2048;

/**
 * The shape `pi mcp list --json` prints (Pi 1.11.0, T4). Only the fields the daemon consumes are
 * validated; the rest (`scope`, `source`, `transport`, `note`, future keys) passes through and is
 * never logged or forwarded. `exposure` is pi's resolved value (`codemode` default); Pi omits
 * `toolExposure` entries whose exposure equals the server's.
 */
const piServerRowSchema = z
  .object({
    name: z.string(),
    state: z.string(),
    tools: z.array(z.string()),
    exposure: mcpEntryExposureSchema.optional(),
    toolExposure: z.record(z.string(), mcpEntryExposureSchema).optional(),
    resources: z.boolean().optional(),
    error: z.string().optional(),
    authProvider: z.string().optional(),
  })
  .passthrough();

const piListOutputSchema = z
  .object({
    servers: z.array(piServerRowSchema),
    errors: z.array(z.string()),
  })
  .passthrough();

export interface ParsedPiMcpList {
  servers: McpStatusServer[];
  configErrors: string[];
}

function mapServer(
  row: z.infer<typeof piServerRowSchema>,
  secrets: readonly string[],
): McpStatusServer {
  const exposure = row.exposure ?? "codemode";
  const overrides = row.toolExposure ?? {};
  const tools: McpStatusTool[] = row.tools.map((name) => {
    // Object.hasOwn: a tool named `constructor` or `toString` must not inherit an
    // Object.prototype member as its exposure (JSON would drop it and break the wire schema).
    const override = Object.hasOwn(overrides, name) ? overrides[name] : undefined;
    return { name, exposure: override ?? exposure };
  });
  const server: McpStatusServer = { name: row.name, state: row.state, tools };
  if (row.resources !== undefined) server.resources = row.resources;
  if (row.error !== undefined) {
    // Redact before cutting: a secret straddling the cap would otherwise keep its first bytes.
    server.error = redactStoredSecrets(row.error, secrets).slice(0, MCP_STATUS_ERROR_MAX_CHARS);
  }
  if (row.authProvider !== undefined) server.authProvider = row.authProvider;
  return server;
}

/** Pi's stderr tail for a failed stdio server (`STDERR_TAIL_CHARS` in the bundled Pi). */
export const PI_MCP_STDERR_TAIL_CHARS = 2000;
/** Shortest suffix fragment of a stored secret treated as a cut secret at the tail's start. */
const PARTIAL_SECRET_MIN_CHARS = 4;

/** Pi's literal-value escapes: `$$` → `$` and `$!` → `!` (other `$` sequences are references). */
function unescapePiLiteral(value: string): string {
  let out = "";
  for (let index = 0; index < value.length; index += 1) {
    const next = value[index + 1];
    if (value[index] === "$" && (next === "$" || next === "!")) {
      out += next;
      index += 1;
    } else {
      out += value[index];
    }
  }
  return out;
}

/**
 * Pi's non-command template (`resolve-config-value.ts`): `$NAME`/`${NAME}` are environment
 * references; the literal text around them is kept (with `$$`/`$!` unescaped).
 */
function piLiteralParts(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  const flush = (): void => {
    if (current.length > 0) {
      parts.push(current);
      current = "";
    }
  };
  let index = 0;
  while (index < value.length) {
    const dollar = value.indexOf("$", index);
    if (dollar < 0) {
      current += value.slice(index);
      break;
    }
    current += value.slice(index, dollar);
    const next = value[dollar + 1];
    if (next === "$" || next === "!") {
      current += next;
      index = dollar + 2;
      continue;
    }
    if (next === "{") {
      const end = value.indexOf("}", dollar + 2);
      if (end < 0) {
        current += "$";
        index = dollar + 1;
        continue;
      }
      const name = value.slice(dollar + 2, end);
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        flush();
        index = end + 1;
        continue;
      }
      current += value.slice(dollar, end + 1);
      index = end + 1;
      continue;
    }
    const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(value.slice(dollar + 1));
    if (match !== null) {
      flush();
      index = dollar + 1 + match[0].length;
      continue;
    }
    current += "$";
    index = dollar + 1;
  }
  flush();
  return parts;
}

/**
 * Every form a stored value can take in a Pi error: as stored, trimmed (Headers and Pi's stderr tail
 * trim), with Pi's `$$`/`$!` literal escapes resolved, and the literal parts of mixed
 * literal/reference templates. Empty strings are not secrets.
 */
export function collectStoredSecretValues(doc: McpConfigDocument): string[] {
  const servers = isJsonObject(doc.mcpServers) ? doc.mcpServers : {};
  const values = new Set<string>();
  const addVariant = (variant: string): void => {
    if (variant.length > 0) values.add(variant);
  };
  const add = (value: unknown): void => {
    if (typeof value !== "string" || value.length === 0) return;
    const unescaped = unescapePiLiteral(value);
    addVariant(value);
    addVariant(value.trim());
    addVariant(unescaped);
    addVariant(unescaped.trim());
    for (const part of piLiteralParts(value)) {
      addVariant(part);
      addVariant(part.trim());
    }
  };
  for (const raw of Object.values(servers)) {
    if (!isJsonObject(raw)) continue;
    for (const field of ["env", "headers"] as const) {
      const record = raw[field];
      if (isJsonObject(record)) for (const value of Object.values(record)) add(value);
    }
    if (isJsonObject(raw.oauth)) add(raw.oauth.clientSecret);
  }
  return [...values].toSorted((a, b) => b.length - a.length);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Longest prefix of `tail` that is either a complete stored secret or a partial (cut) suffix of
 * one. A short complete value (for example env `DEBUG: "1"`) must not hide a longer cut secret
 * that starts with the same character: both are considered and the longest prefix wins.
 */
function partialSecretLength(tail: string, secrets: readonly string[]): number {
  let longest = 0;
  for (const secret of secrets) {
    if (secret.length === 0) continue;
    if (tail.startsWith(secret) && secret.length > longest) longest = secret.length;
    if (secret.length <= 1) continue;
    const max = Math.min(secret.length - 1, tail.length);
    const min = Math.min(PARTIAL_SECRET_MIN_CHARS, secret.length - 1);
    for (let length = max; length >= min && length > longest; length -= 1) {
      if (tail.startsWith(secret.slice(secret.length - length))) {
        longest = length;
        break;
      }
    }
  }
  return longest;
}

/**
 * Redacts a secret that Pi's 2,000-character stderr tail cut off at its start. Pi formats a failed
 * stdio row's error as `${message}\n${sliceTail(stderr.trim(), 2000)}`, so the cut can land inside
 * a secret printed at the beginning of stderr, leaving only its suffix.
 */
function redactCutStderrSecret(text: string, secrets: readonly string[]): string {
  const starts = new Set<number>();
  const errorSeparator = text.indexOf("\n");
  if (errorSeparator >= 0) starts.add(errorSeparator + 1);
  for (const tailChars of [PI_MCP_STDERR_TAIL_CHARS, PI_MCP_STDERR_TAIL_CHARS - 1]) {
    const boundary = text.length - tailChars;
    if (boundary > 0 && text[boundary - 1] === "\n") starts.add(boundary);
  }
  let result = text;
  // Descending, so an edit at a later start cannot move an earlier start.
  for (const start of [...starts].toSorted((a, b) => b - a)) {
    if (start < 0 || start >= result.length) continue;
    const length = partialSecretLength(result.slice(start), secrets);
    if (length > 0) {
      result = `${result.slice(0, start)}[redacted]${result.slice(start + length)}`;
    }
  }
  return result;
}

/** Replaces every stored secret (and its trimmed/unescaped/cut-tail forms) with `[redacted]`. */
export function redactStoredSecrets(text: string, secrets: readonly string[]): string {
  const ordered = [...new Set(secrets.filter((secret) => secret.length > 0))].toSorted(
    (a, b) => b.length - a.length,
  );
  if (ordered.length === 0) return text;
  const withCutRedacted = redactCutStderrSecret(text, ordered);
  const pattern = ordered.map(escapeRegExp).join("|");
  return withCutRedacted.replace(new RegExp(pattern, "g"), "[redacted]");
}

/**
 * Parses `pi mcp list --json` stdout whatever the process' exit code (Pi exits 1 when any entry is
 * invalid or any enabled server is not `connected`, yet still prints the full report — T4).
 * Returns `undefined` on non-JSON or a shape that is not Pi's report, which the runner reports as
 * `unavailable/unparsable`. Pure.
 */
export function parsePiMcpListOutput(
  stdout: string,
  secrets: readonly string[] = [],
): ParsedPiMcpList | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const parsed = piListOutputSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  return {
    servers: parsed.data.servers.map((row) => mapServer(row, secrets)),
    // Pi prefixes a config parse failure with the file path and forwards the engine's message,
    // which can quote the file's text; clients receive these strings (D7).
    configErrors: parsed.data.errors.map(redactJsonSyntaxError),
  };
}

export type McpStatusUnavailableReason = NonNullable<McpStatusSnapshot["reason"]>;
export type McpStatusListener = (snapshot: McpStatusSnapshot) => void;

export interface McpStatusRunnerDeps {
  config: PersistedConfig;
  /** Injectable spawn seam; defaults to `InstallProcesses` with the 1 MiB stdout cap, which
   *  {@link McpStatusRunner.close} stops. */
  spawn?: InstallSpawn;
  logger?: Logger;
  /** Epoch-ms clock; injectable for tests. */
  now?: () => number;
  /** Defaults to 60 s. */
  cacheTtlMs?: number;
  /** Defaults to 90 s. */
  timeoutMs?: number;
  /** Injectable command resolver; defaults to the daemon's `piCommand`. */
  piCommand?: (args: readonly string[]) => string[] | null;
}

export class McpStatusRunner {
  private readonly config: PersistedConfig;
  private readonly spawn: InstallSpawn;
  /** The seam this runner owns (absent when a `spawn` was injected); {@link close} stops it. */
  private readonly processes: InstallProcesses | undefined;
  private readonly logger: Logger | undefined;
  private readonly now: () => number;
  private readonly cacheTtlMs: number;
  private readonly timeoutMs: number;
  private readonly commandFor: (args: readonly string[]) => string[] | null;
  private readonly listeners = new Set<McpStatusListener>();

  private cache: McpStatusSnapshot | undefined;
  private flight: Promise<McpStatusSnapshot> | undefined;
  /** Bumped by {@link invalidate}: a run started under an older generation saw an older file. */
  private generation = 0;
  /** Abort controller of the run in flight; invalidate()/the deadline abort it (SIGKILLs child). */
  private currentAbort: AbortController | undefined;

  constructor(deps: McpStatusRunnerDeps) {
    this.config = deps.config;
    const processes =
      deps.spawn === undefined
        ? new InstallProcesses({
            logger: deps.logger,
            stdoutTailMaxBytes: MCP_STATUS_STDOUT_MAX_BYTES,
          })
        : undefined;
    this.processes = processes;
    this.spawn = deps.spawn ?? processes!.spawn;
    this.logger = deps.logger;
    this.now = deps.now ?? Date.now;
    this.cacheTtlMs = deps.cacheTtlMs ?? MCP_STATUS_CACHE_TTL_MS;
    this.timeoutMs = deps.timeoutMs ?? MCP_STATUS_TIMEOUT_MS;
    this.commandFor = deps.piCommand ?? resolvePiCommand;
  }

  /**
   * Shutdown step: ends every `pi mcp list` child this runner started and refuses new ones, so no
   * status run outlives the daemon (a `spawn` injected by a test is not this runner's to stop).
   */
  async close(): Promise<void> {
    await this.processes?.stop();
  }

  /** Calls `listener` when a flight finishes (any outcome), with the snapshot that is also cached
   *  and pushed (`mcp_servers_status_update`). Never at the start of a run: the push replaces the
   *  panel's whole snapshot. Returns the unsubscribe. */
  onSnapshot(listener: McpStatusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Drops the cached snapshot and marks a run in flight as stale, killing its child so the repeat
   * starts at once; the next `status()` starts a fresh run (a write during a run is never answered
   * with the configuration from before it).
   */
  invalidate(): void {
    this.cache = undefined;
    this.generation++;
    this.currentAbort?.abort();
  }

  /**
   * Returns a status snapshot: an in-flight run is shared, a snapshot younger than 60 s is reused
   * unless `refresh` is set, otherwise one bounded run starts. Never rejects; spawn/parse failures
   * are `unavailable` snapshots.
   */
  status(options: { refresh?: boolean } = {}): Promise<McpStatusSnapshot> {
    if (this.flight !== undefined) return this.flight;
    if (!options.refresh && this.cache !== undefined) {
      const checkedAt = this.cache.checkedAt;
      if (checkedAt !== undefined && this.now() - checkedAt < this.cacheTtlMs) {
        return Promise.resolve(this.cache);
      }
    }
    return this.startRun();
  }

  private startRun(): Promise<McpStatusSnapshot> {
    const flight = Promise.withResolvers<McpStatusSnapshot>();
    const promise = flight.promise;
    // Registered before the run starts so a caller that arrives during it (a listener, a write's
    // status request) shares this flight instead of starting a second spawn.
    this.flight = promise;
    void this.settleFlight(flight, promise);
    return promise;
  }

  /**
   * Finishes one flight under one overall `timeoutMs` deadline. A run that saw an `invalidate()`
   * while it was in flight (a write landed: its `pi mcp list` may have read the file before it) is
   * killed and dropped — neither cached nor pushed — and repeated at once under the new generation
   * within the same deadline; every caller of the flight gets the fresh snapshot (or the timeout).
   */
  private async settleFlight(
    flight: PromiseWithResolvers<McpStatusSnapshot>,
    promise: Promise<McpStatusSnapshot>,
  ): Promise<void> {
    const startedAt = this.now();
    const flightStartedAt = Date.now();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      this.currentAbort?.abort();
    }, this.timeoutMs);
    try {
      let snapshot: McpStatusSnapshot | undefined;
      let firstAttempt = true;
      while (snapshot === undefined) {
        const now = Date.now();
        if (timedOut || now - flightStartedAt >= this.timeoutMs) {
          snapshot = this.unavailable("timeout", startedAt);
          break;
        }
        const generation = this.generation;
        const abort = new AbortController();
        this.currentAbort = abort;
        // The first spawn keeps the full cap (the runner's timer enforces the exact deadline); a
        // repeat after a write gets only what is left of the one overall deadline.
        const runTimeout = firstAttempt
          ? this.timeoutMs
          : Math.max(1, this.timeoutMs - (now - flightStartedAt));
        firstAttempt = false;
        const runPromise = this.run(runTimeout, abort.signal);
        const outcome = await new Promise<
          { kind: "run"; snapshot: McpStatusSnapshot } | { kind: "aborted" }
        >((resolve, reject) => {
          const onAbort = (): void => resolve({ kind: "aborted" });
          if (!abort.signal.aborted) {
            abort.signal.addEventListener("abort", onAbort, { once: true });
          }
          runPromise.then(
            (result) => {
              abort.signal.removeEventListener("abort", onAbort);
              resolve({ kind: "run", snapshot: result });
            },
            (error: unknown) => {
              abort.signal.removeEventListener("abort", onAbort);
              reject(error);
            },
          );
          if (abort.signal.aborted) onAbort();
        });
        if (this.currentAbort === abort) this.currentAbort = undefined;
        if (outcome.kind === "run") {
          if (timedOut) {
            snapshot = this.unavailable("timeout", startedAt);
            break;
          }
          if (this.generation === generation) {
            snapshot = outcome.snapshot;
            break;
          }
          if (Date.now() - flightStartedAt >= this.timeoutMs) {
            snapshot = this.unavailable("timeout", startedAt);
            break;
          }
          continue;
        }
        if (timedOut || Date.now() - flightStartedAt >= this.timeoutMs) {
          snapshot = this.unavailable("timeout", startedAt);
          break;
        }
      }
      this.complete(snapshot);
      if (this.flight === promise) this.flight = undefined;
      flight.resolve(snapshot);
    } catch (error) {
      if (this.flight === promise) this.flight = undefined;
      flight.reject(error);
    } finally {
      clearTimeout(timer);
      this.currentAbort = undefined;
    }
  }

  private async run(timeoutMs: number, signal: AbortSignal): Promise<McpStatusSnapshot> {
    const startedAt = this.now();
    if (signal.aborted) return this.unavailable("spawn_failed", startedAt);
    const command = this.commandFor(["mcp", "list", "--json"]);
    if (command === null) return this.unavailable("spawn_failed", startedAt);

    const agentDir = effectivePiAgentDir(this.config);
    let result: InstallSpawnResult;
    let secrets: string[] = [];
    try {
      // A fresh host has no <agentDir> yet; spawning with a missing cwd fails with ENOENT.
      await mkdir(agentDir, { recursive: true });
      if (signal.aborted) return this.unavailable("spawn_failed", startedAt);
      const read = await readMcpConfig(join(agentDir, "mcp.json"));
      if (read.ok) secrets = collectStoredSecretValues(read.doc);
      if (signal.aborted) return this.unavailable("spawn_failed", startedAt);
      result = await this.spawn({
        command,
        env: this.spawnEnv(),
        timeoutMs,
        cwd: agentDir,
        signal,
      });
    } catch {
      return this.unavailable("spawn_failed", startedAt);
    }

    if (result.timedOut === true) return this.unavailable("timeout", startedAt);

    const parsed = parsePiMcpListOutput(result.stdout ?? "", secrets);
    if (parsed === undefined) return this.unavailable("unparsable", startedAt);

    const finishedAt = this.now();
    return {
      state: "ready",
      checkedAt: finishedAt,
      durationMs: Math.max(0, finishedAt - startedAt),
      servers: parsed.servers,
      configErrors: parsed.configErrors,
    };
  }

  private unavailable(reason: McpStatusUnavailableReason, startedAt: number): McpStatusSnapshot {
    const finishedAt = this.now();
    return {
      state: "unavailable",
      reason,
      checkedAt: finishedAt,
      durationMs: Math.max(0, finishedAt - startedAt),
      servers: [],
      configErrors: [],
    };
  }

  /** Caches, logs and pushes the snapshot of the flight's last (fresh) run. */
  private complete(snapshot: McpStatusSnapshot): void {
    this.cache = snapshot;
    const outcome = snapshot.state === "ready" ? "ready" : (snapshot.reason ?? snapshot.state);
    // Never args, URLs, transport strings or error bodies: only the outcome and counts.
    this.logger?.info(
      { outcome, durationMs: snapshot.durationMs ?? 0, servers: snapshot.servers.length },
      "mcp status run",
    );
    this.notify(snapshot);
  }

  private notify(snapshot: McpStatusSnapshot): void {
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // A broken subscriber must not break the run or reject `status()`.
      }
    }
  }

  private spawnEnv(): Record<string, string> {
    const env: Record<string, string> = {
      ...processEnvSnapshot(),
      ...piHomeEnv(this.config),
      ...this.config.agents.providers.pi?.env,
    };
    // Last, so a relative PI_CODING_AGENT_DIR in the provider env (or inherited from the daemon)
    // cannot make Pi resolve its config against a different directory than the daemon's agentDir.
    env.PI_CODING_AGENT_DIR = effectivePiAgentDir(this.config);
    return env;
  }
}
