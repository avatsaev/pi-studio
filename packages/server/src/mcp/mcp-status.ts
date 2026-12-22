import { z } from "zod";

import {
  mcpEntryExposureSchema,
  type McpStatusServer,
  type McpStatusSnapshot,
  type McpStatusTool,
} from "@av-pi-studio/protocol";

import { piHomeEnv } from "../agent/pi-home.js";
import type { PersistedConfig } from "../config/daemon-config.js";
import { effectivePiHomeKey } from "../extensions/extensions-state.js";
import { InstallProcesses } from "../extensions/install-processes.js";
import type { InstallSpawn, InstallSpawnResult } from "../extensions/sync-executor.js";
import type { Logger } from "../logging/logger.js";
import { processEnvSnapshot } from "../resources/spawn-runner.js";
import { piCommand as resolvePiCommand } from "../runtime/self.js";

/**
 * Single-flight status runs of `pi mcp list --json` (features/mcp-servers.md § Status runs, D8,
 * D23, D25, P4).
 *
 * `pi mcp list --json` connects every enabled server and is the only status source Pi offers, so
 * the daemon runs at most one at a time: concurrent callers share the in-flight run, the finished
 * snapshot is cached for 60 s unless the caller forces `refresh`, and a run is bounded to 90 s
 * (the spawn seam tree-kills it) and 1 MiB of stdout. The list request itself never spawns
 * anything (D8).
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

function mapServer(row: z.infer<typeof piServerRowSchema>): McpStatusServer {
  const exposure = row.exposure ?? "codemode";
  const overrides = row.toolExposure ?? {};
  const tools: McpStatusTool[] = row.tools.map((name) => ({
    name,
    exposure: overrides[name] ?? exposure,
  }));
  const server: McpStatusServer = { name: row.name, state: row.state, tools };
  if (row.resources !== undefined) server.resources = row.resources;
  if (row.error !== undefined) server.error = row.error.slice(0, MCP_STATUS_ERROR_MAX_CHARS);
  if (row.authProvider !== undefined) server.authProvider = row.authProvider;
  return server;
}

/**
 * Parses `pi mcp list --json` stdout whatever the process' exit code (Pi exits 1 when any entry is
 * invalid or any enabled server is not `connected`, yet still prints the full report — T4).
 * Returns `undefined` on non-JSON or a shape that is not Pi's report, which the runner reports as
 * `unavailable/unparsable`. Pure.
 */
export function parsePiMcpListOutput(stdout: string): ParsedPiMcpList | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const parsed = piListOutputSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  return {
    servers: parsed.data.servers.map(mapServer),
    configErrors: parsed.data.errors,
  };
}

export type McpStatusUnavailableReason = NonNullable<McpStatusSnapshot["reason"]>;
export type McpStatusListener = (snapshot: McpStatusSnapshot) => void;

export interface McpStatusRunnerDeps {
  config: PersistedConfig;
  /** Injectable spawn seam; defaults to `InstallProcesses` with the 1 MiB stdout cap. */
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
  private readonly logger: Logger | undefined;
  private readonly now: () => number;
  private readonly cacheTtlMs: number;
  private readonly timeoutMs: number;
  private readonly commandFor: (args: readonly string[]) => string[] | null;
  private readonly listeners = new Set<McpStatusListener>();

  private cache: McpStatusSnapshot | undefined;
  private flight: Promise<McpStatusSnapshot> | undefined;

  constructor(deps: McpStatusRunnerDeps) {
    this.config = deps.config;
    this.spawn =
      deps.spawn ??
      new InstallProcesses({
        logger: deps.logger,
        stdoutTailMaxBytes: MCP_STATUS_STDOUT_MAX_BYTES,
      }).spawn;
    this.logger = deps.logger;
    this.now = deps.now ?? Date.now;
    this.cacheTtlMs = deps.cacheTtlMs ?? MCP_STATUS_CACHE_TTL_MS;
    this.timeoutMs = deps.timeoutMs ?? MCP_STATUS_TIMEOUT_MS;
    this.commandFor = deps.piCommand ?? resolvePiCommand;
  }

  /** Calls `listener` when a run starts (`state: "running"`) and whenever one finishes (any
   *  outcome). Returns the unsubscribe. */
  onSnapshot(listener: McpStatusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Drops the cached snapshot; the next `status()` starts a fresh run. */
  invalidate(): void {
    this.cache = undefined;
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
    // Registered before the running notification so a listener that calls `status()` sees the
    // in-flight run instead of starting a second spawn.
    this.flight = promise;
    this.notify({ state: "running", servers: [], configErrors: [] });
    void this.run().then(
      (snapshot) => {
        if (this.flight === promise) this.flight = undefined;
        flight.resolve(snapshot);
      },
      (error: unknown) => {
        if (this.flight === promise) this.flight = undefined;
        flight.reject(error);
      },
    );
    return promise;
  }

  private async run(): Promise<McpStatusSnapshot> {
    const startedAt = this.now();
    const command = this.commandFor(["mcp", "list", "--json"]);
    if (command === null) return this.unavailable("spawn_failed", startedAt);

    let result: InstallSpawnResult;
    try {
      result = await this.spawn({
        command,
        env: this.spawnEnv(),
        timeoutMs: this.timeoutMs,
        cwd: effectivePiHomeKey(this.config),
      });
    } catch {
      return this.unavailable("spawn_failed", startedAt);
    }

    if (result.timedOut === true) return this.unavailable("timeout", startedAt);

    const parsed = parsePiMcpListOutput(result.stdout ?? "");
    if (parsed === undefined) return this.unavailable("unparsable", startedAt);

    const finishedAt = this.now();
    const snapshot: McpStatusSnapshot = {
      state: "ready",
      checkedAt: finishedAt,
      durationMs: Math.max(0, finishedAt - startedAt),
      servers: parsed.servers,
      configErrors: parsed.configErrors,
    };
    this.complete(snapshot);
    return snapshot;
  }

  private unavailable(reason: McpStatusUnavailableReason, startedAt: number): McpStatusSnapshot {
    const finishedAt = this.now();
    const snapshot: McpStatusSnapshot = {
      state: "unavailable",
      reason,
      checkedAt: finishedAt,
      durationMs: Math.max(0, finishedAt - startedAt),
      servers: [],
      configErrors: [],
    };
    this.complete(snapshot);
    return snapshot;
  }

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
    return {
      ...processEnvSnapshot(),
      ...piHomeEnv(this.config),
      ...this.config.agents.providers.pi?.env,
    };
  }
}
