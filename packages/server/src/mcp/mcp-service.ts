import { join } from "node:path";

import {
  MCP_SERVERS_ERROR_CODES,
  mcpCollisionKey,
  mcpServerEntrySchema,
  mcpServerNameIssue,
  type McpServerView,
  type McpStatusSnapshot,
} from "@av-pi-studio/protocol";

import { effectivePiAgentDir, piHomeEnv } from "../agent/pi-home.js";
import type { PersistedConfig } from "../config/daemon-config.js";
import { InstallProcesses } from "../extensions/install-processes.js";
import type { InstallSpawn } from "../extensions/sync-executor.js";
import type { Logger } from "../logging/logger.js";
import { processEnvSnapshot } from "../resources/spawn-runner.js";
import { piCommand as resolvePiCommand } from "../runtime/self.js";
import type { LimitFunction } from "../util/concurrency.js";
import { mutateMcpConfig, readMcpConfig } from "./mcp-config.js";
import {
  entryHash,
  findByCollisionKey,
  importMcpServers,
  isJsonObject,
  patchMcpServer,
  removeMcpServer,
  saveMcpServer,
  serversOf,
  setMcpOptions,
  type ImportMcpServersInput,
  type McpConfigDocument,
  type McpOperationResult,
  type McpServersRecord,
  type PatchMcpServerInput,
  type SaveMcpServerInput,
} from "./mcp-operations.js";
import { builtinDisabled, view } from "./mcp-view.js";

/**
 * `McpServersService` — the daemon side of features/mcp-servers.md: lists and writes Pi's global
 * `<agentDir>/mcp.json` under the shared Pi-config lock, runs `pi mcp logout` for OAuth sign-out
 * (D21/P8), and owns the status runner's broadcasts.
 *
 * Every successful write runs the same tail, in order: broadcast `mcp_servers_changed {reason:
 * "mutation"}` to every session, invalidate the status cache and start a status run (not awaited),
 * call the `afterWrite` hook (not awaited; sprint-203/t002 fills it with `reloadIdleAgents`), then
 * answer `{ ok: true, servers }`.
 */

/** Daemon-side cap for one `pi mcp logout <name>` child (D21). */
export const MCP_LOGOUT_TIMEOUT_MS = 30_000;
/** Longest logout error text kept in a refusal message. */
export const MCP_LOGOUT_ERROR_MAX_CHARS = 2048;

/** The subset of {@link McpStatusRunner} the service needs; injectable for tests. */
export interface McpStatusSource {
  status(options?: { refresh?: boolean }): Promise<McpStatusSnapshot>;
  invalidate(): void;
  onSnapshot(listener: (snapshot: McpStatusSnapshot) => void): () => void;
}

export interface McpServersServiceDeps {
  config: PersistedConfig;
  /** The daemon-wide Pi-config lock (`piPackagesLock` in bootstrap). */
  lock: LimitFunction;
  statusRunner: McpStatusSource;
  /** Sends a message to every active session (wraps `broadcast(getActiveSessions(), …)`). */
  broadcast: (message: unknown) => void;
  logger?: Logger;
  /** Called after every successful write, not awaited. No-op until sprint-203/t002 wires it. */
  afterWrite?: () => void | Promise<void>;
  /** Injectable spawn seam for `pi mcp logout`; defaults to `InstallProcesses`, which
   *  {@link McpServersService.close} stops. */
  spawn?: InstallSpawn;
  /** Injectable command resolver; defaults to the daemon's `piCommand`. */
  piCommand?: (args: readonly string[]) => string[] | null;
}

export interface McpServersListAnswer {
  ok: boolean;
  error?: string;
  message?: string;
  configPath?: string;
  logPath?: string;
  servers?: McpServerView[];
  autoEnableCodemode?: boolean;
  builtinDisabled?: boolean;
}

export interface McpMutationAnswer {
  ok: boolean;
  error?: string;
  message?: string;
  servers?: McpServerView[];
  autoEnableCodemode?: boolean;
}

export interface McpSignOutAnswer {
  ok: boolean;
  error?: string;
  message?: string;
}

export interface RemoveMcpServerRequestInput {
  name: string;
  expectedHash: string;
  signOut: boolean;
}

/** Removes the header control characters the daemon refuses to write, for Pi's loader check. */
function withoutHeaderControlChars(value: string): string {
  return value.split("\r").join("").split("\n").join("").split("\0").join("");
}

/**
 * Pi's loader accepts a hand-edited entry with both `url` and `command`: it picks HTTP when `url`
 * is present (unless `type` is `"stdio"`), and stdio with `type: "stdio"`. Our writer mirror
 * rejects both, so strip the transport Pi ignores before validating for loadability.
 */
function piLoadCandidate(raw: Record<string, unknown>): Record<string, unknown> {
  const type = raw.type;
  if (typeof raw.url === "string") {
    if (type === undefined || type === "http" || type === "streamable-http") {
      if (raw.command !== undefined) {
        const { command: _command, ...withoutCommand } = raw;
        return withoutCommand;
      }
    } else if (type === "stdio" && typeof raw.command === "string") {
      const { url: _url, ...withoutUrl } = raw;
      return withoutUrl;
    }
  }
  return raw;
}

/** Whether Pi treats the entry as an HTTP server (its loader prefers `url` unless `type: "stdio"`). */
function piTreatsEntryAsHttp(raw: Record<string, unknown>): boolean {
  if (typeof raw.url !== "string") return false;
  return raw.type === undefined || raw.type === "http" || raw.type === "streamable-http";
}

/**
 * Whether Pi's loader accepts the entry: our mirror minus the stricter header-value rule and with
 * Pi's transport precedence when a hand-edited entry has both `url` and `command`. Pi's config
 * loader accepts any string header value; `Headers` trims surrounding whitespace and only fails
 * when it actually connects, while `pi mcp logout` still finds the server.
 */
function piLoadsEntry(raw: unknown): boolean {
  if (!isJsonObject(raw)) return false;
  let candidate = piLoadCandidate(raw);
  if (isJsonObject(candidate.headers)) {
    const headers: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(candidate.headers)) {
      headers[key] = typeof value === "string" ? withoutHeaderControlChars(value) : value;
    }
    candidate = { ...candidate, headers };
  }
  return mcpServerEntrySchema.safeParse(candidate).success;
}

/**
 * P8: the only servers Pi signs in with OAuth are HTTP entries without an `Authorization` header
 * and without `auth.provider`. Used for the row menu's Sign out and Remove's "Also sign out". An
 * entry Pi does not load (for example the legacy `type: "sse"`, an invalid name, or the second of
 * two names differing only by `-`/`_`) is absent from Pi's loaded servers, so `pi mcp logout` would
 * fail and block removing it; it is not OAuth-capable. Pi loads only the first valid entry of a
 * `-`/`_` collision group, in file order.
 */
export function isOAuthCapableEntry(
  raw: unknown,
  name?: string,
  servers?: McpServersRecord,
): boolean {
  if (!isJsonObject(raw)) return false;
  if (!piLoadsEntry(raw)) return false;
  if (name !== undefined) {
    if (mcpServerNameIssue(name) !== undefined) return false;
    if (servers !== undefined) {
      const key = mcpCollisionKey(name);
      for (const [candidate, candidateRaw] of Object.entries(servers)) {
        if (mcpCollisionKey(candidate) !== key) continue;
        if (mcpServerNameIssue(candidate) !== undefined) continue;
        if (!piLoadsEntry(candidateRaw)) continue;
        if (candidate !== name) return false;
        break;
      }
    }
  }
  if (!piTreatsEntryAsHttp(raw) || raw.url === "") return false;
  const auth = raw.auth;
  if (isJsonObject(auth) && auth.provider !== undefined) return false;
  const headers = raw.headers;
  if (isJsonObject(headers)) {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === "authorization") return false;
    }
  }
  return true;
}

type LogoutResult =
  | { ok: true }
  | { ok: false; error: "sign_out_failed" | "spawn_failed"; message?: string };

export class McpServersService {
  /** `<agentDir>` — the directory holding `mcp.json`, `mcp.log` and Pi's `mcp-auth.json`. */
  readonly agentDir: string;
  /** `<agentDir>/mcp.json`. */
  readonly configPath: string;
  /** `<agentDir>/mcp.log`. */
  readonly logPath: string;

  private readonly config: PersistedConfig;
  private readonly lock: LimitFunction;
  private readonly statusRunner: McpStatusSource;
  private readonly broadcast: (message: unknown) => void;
  private readonly logger: Logger | undefined;
  private readonly afterWrite: () => void | Promise<void>;
  private readonly spawn: InstallSpawn;
  /** The seam this service owns (absent when a `spawn` was injected); {@link close} stops it. */
  private readonly processes: InstallProcesses | undefined;
  private readonly commandFor: (args: readonly string[]) => string[] | null;
  private readonly unsubscribeSnapshots: () => void;

  constructor(deps: McpServersServiceDeps) {
    this.config = deps.config;
    this.agentDir = effectivePiAgentDir(deps.config);
    this.configPath = join(this.agentDir, "mcp.json");
    this.logPath = join(this.agentDir, "mcp.log");
    this.lock = deps.lock;
    this.statusRunner = deps.statusRunner;
    this.broadcast = deps.broadcast;
    this.logger = deps.logger;
    this.afterWrite = deps.afterWrite ?? (() => undefined);
    const processes =
      deps.spawn === undefined ? new InstallProcesses({ logger: deps.logger }) : undefined;
    this.processes = processes;
    this.spawn = deps.spawn ?? processes!.spawn;
    this.commandFor = deps.piCommand ?? resolvePiCommand;
    // Every finished status run goes to every session (`mcp_servers_status_update`, sent when a run
    // finishes only — the push replaces the panel's snapshot, so its rows must never be blanked).
    this.unsubscribeSnapshots = this.statusRunner.onSnapshot((snapshot) => {
      this.broadcast({ type: "mcp_servers_status_update", status: snapshot });
    });
  }

  /** Stops the status-snapshot subscription (tests/shutdown). */
  dispose(): void {
    this.unsubscribeSnapshots();
  }

  /**
   * Shutdown step: stops the snapshot subscription and ends every `pi mcp logout` child, so no
   * child the service started outlives the daemon.
   */
  async close(): Promise<void> {
    this.dispose();
    await this.processes?.stop();
  }

  /** Lists the file only (D8: no spawn, no connection). */
  async list(): Promise<McpServersListAnswer> {
    const read = await readMcpConfig(this.configPath);
    if (!read.ok) {
      return {
        ok: false,
        error: read.error,
        message: read.message,
        configPath: this.configPath,
        logPath: this.logPath,
      };
    }
    const auto = read.doc.autoEnableCodemode;
    return {
      ok: true,
      configPath: this.configPath,
      logPath: this.logPath,
      servers: view(read.doc),
      ...(typeof auto === "boolean" ? { autoEnableCodemode: auto } : {}),
      builtinDisabled: await builtinDisabled(this.agentDir),
    };
  }

  async save(input: SaveMcpServerInput): Promise<McpMutationAnswer> {
    return this.mutate("save", input.name, (doc) => saveMcpServer(doc, input));
  }

  async patch(input: PatchMcpServerInput): Promise<McpMutationAnswer> {
    return this.mutate("patch", input.name, (doc) => patchMcpServer(doc, input));
  }

  async importServers(input: ImportMcpServersInput): Promise<McpMutationAnswer> {
    return this.mutate("import", Object.keys(input.servers).join(","), (doc) =>
      importMcpServers(doc, input),
    );
  }

  async setOptions(autoEnableCodemode: boolean | null): Promise<McpMutationAnswer> {
    return this.mutate(
      "set_options",
      undefined,
      (doc) => setMcpOptions(doc, autoEnableCodemode),
      (doc) => {
        const value = doc.autoEnableCodemode;
        return typeof value === "boolean" ? { autoEnableCodemode: value } : {};
      },
    );
  }

  /**
   * Remove: hash check, then `pi mcp logout <name>` first when `signOut` is set and the stored
   * entry is OAuth-capable (P8/D21). A logout failure leaves the file untouched. An entry that is
   * not OAuth-capable is removed without running logout.
   */
  async remove(input: RemoveMcpServerRequestInput): Promise<McpMutationAnswer> {
    let loggedOut = false;
    if (input.signOut) {
      const pre = await readMcpConfig(this.configPath);
      if (pre.ok) {
        const servers = serversOf(pre.doc);
        const existingName = findByCollisionKey(servers, input.name);
        const existing = existingName !== undefined ? servers[existingName] : undefined;
        if (
          existingName !== undefined &&
          entryHash(existing) === input.expectedHash &&
          isOAuthCapableEntry(existing, existingName, servers)
        ) {
          const startedAt = Date.now();
          const logout = await this.logout(existingName);
          if (!logout.ok) {
            this.log("remove", input.name, logout.error, startedAt, true);
            return {
              ok: false,
              error: logout.error,
              ...(logout.message !== undefined ? { message: logout.message } : {}),
              servers: view(pre.doc),
            };
          }
          loggedOut = true;
        }
      }
    }
    const answer = await this.mutate("remove", input.name, (doc) => removeMcpServer(doc, input));
    // Credentials were deleted even if the removal itself was then refused or failed to write: the
    // cached status (and every panel) must not keep showing the old connected/needs-auth state.
    if (loggedOut && !answer.ok) this.refreshStatus();
    return answer;
  }

  /** Standalone Sign out (`mcp_servers_sign_out_request`): OAuth-capable servers only. */
  async signOut(name: string): Promise<McpSignOutAnswer> {
    const startedAt = Date.now();
    const read = await readMcpConfig(this.configPath);
    if (!read.ok) {
      this.log("sign_out", name, read.error, startedAt, true);
      return { ok: false, error: read.error, message: read.message };
    }
    const servers = serversOf(read.doc);
    const existingName = findByCollisionKey(servers, name);
    if (existingName === undefined) {
      this.log("sign_out", name, MCP_SERVERS_ERROR_CODES.notFound, startedAt, true);
      return {
        ok: false,
        error: MCP_SERVERS_ERROR_CODES.notFound,
        message: `no server named "${name}"`,
      };
    }
    const entry = servers[existingName];
    if (!isOAuthCapableEntry(entry, existingName, servers)) {
      this.log("sign_out", existingName, MCP_SERVERS_ERROR_CODES.notOAuth, startedAt, true);
      return {
        ok: false,
        error: MCP_SERVERS_ERROR_CODES.notOAuth,
        message: `"${existingName}" is not an OAuth HTTP server`,
      };
    }

    const logout = await this.logout(existingName);
    if (!logout.ok) {
      this.log("sign_out", existingName, logout.error, startedAt, true);
      return {
        ok: false,
        error: logout.error,
        ...(logout.message !== undefined ? { message: logout.message } : {}),
      };
    }
    this.log("sign_out", existingName, "ok", startedAt, false);
    // The file did not change (no `mcp_servers_changed`), but the row's auth state did: drop the
    // cached snapshot and start a run so the panel does not keep showing `connected` for 60 s.
    this.refreshStatus();
    return { ok: true };
  }

  /** Status from the single-flight runner; an unavailable status is still an ok answer. */
  status(options: { refresh?: boolean } = {}): Promise<McpStatusSnapshot> {
    return this.statusRunner.status(options);
  }

  private async mutate(
    operation: string,
    name: string | undefined,
    op: (doc: McpConfigDocument) => McpOperationResult,
    extras?: (doc: McpConfigDocument) => Partial<McpMutationAnswer>,
  ): Promise<McpMutationAnswer> {
    const startedAt = Date.now();
    const result = await mutateMcpConfig(this.configPath, this.lock, op);
    if (!result.ok) {
      this.log(operation, name, result.error, startedAt, true);
      return this.refusal(result);
    }

    this.afterSuccessfulWrite();
    this.log(operation, name, "ok", startedAt, false);
    const servers = await this.serversAfterWrite(result.doc);
    return { ok: true, servers, ...(extras ? extras(result.doc) : {}) };
  }

  /**
   * The shared tail of every successful write, in order (spec § Reading and writing, `mutate`):
   * broadcast first, then invalidate + start the status run (not awaited), then `afterWrite` (not
   * awaited).
   */
  private afterSuccessfulWrite(): void {
    this.broadcast({ type: "mcp_servers_changed", reason: "mutation" });
    this.refreshStatus();
    try {
      void Promise.resolve(this.afterWrite()).catch((error: unknown) => {
        this.logger?.warn(
          { err: error instanceof Error ? error.message : String(error) },
          "mcp afterWrite hook failed",
        );
      });
    } catch (error) {
      this.logger?.warn(
        { err: error instanceof Error ? error.message : String(error) },
        "mcp afterWrite hook failed",
      );
    }
  }

  /** Invalidate the status cache and start one status run (not awaited). */
  private refreshStatus(): void {
    this.statusRunner.invalidate();
    try {
      void this.statusRunner.status().catch((error: unknown) => {
        this.logger?.warn(
          { err: error instanceof Error ? error.message : String(error) },
          "mcp status run after write failed",
        );
      });
    } catch (error) {
      this.logger?.warn(
        { err: error instanceof Error ? error.message : String(error) },
        "mcp status run after write failed",
      );
    }
  }

  private async serversAfterWrite(written: McpConfigDocument): Promise<McpServerView[]> {
    const read = await readMcpConfig(this.configPath);
    return view(read.ok ? read.doc : written);
  }

  private async refusal(refusal: { error: string; message?: string }): Promise<McpMutationAnswer> {
    const read = await readMcpConfig(this.configPath);
    return {
      ok: false,
      error: refusal.error,
      ...(refusal.message !== undefined ? { message: refusal.message } : {}),
      ...(read.ok ? { servers: view(read.doc) } : {}),
    };
  }

  private async logout(name: string): Promise<LogoutResult> {
    // Pi scans the raw args for `-h`/`--help` before parsing options, so these names would print
    // help and exit 0 without signing anything out.
    if (name === "-h" || name === "--help") {
      return {
        ok: false,
        error: MCP_SERVERS_ERROR_CODES.signOutFailed,
        message: `cannot sign out "${name}": pi mcp logout reads it as a help option`,
      };
    }
    // `--` keeps a name starting with `-` from being parsed as an option.
    const command = this.commandFor(["mcp", "logout", "--", name]);
    if (command === null) {
      return {
        ok: false,
        error: MCP_SERVERS_ERROR_CODES.spawnFailed,
        message: "pi is not available to run mcp logout",
      };
    }
    let result;
    try {
      result = await this.spawn({
        command,
        env: this.spawnEnv(),
        timeoutMs: MCP_LOGOUT_TIMEOUT_MS,
        cwd: this.agentDir,
      });
    } catch (error) {
      return {
        ok: false,
        error: MCP_SERVERS_ERROR_CODES.spawnFailed,
        message: `cannot run pi mcp logout: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    if (result.timedOut === true) {
      return {
        ok: false,
        error: MCP_SERVERS_ERROR_CODES.signOutFailed,
        message: `pi mcp logout timed out after ${MCP_LOGOUT_TIMEOUT_MS / 1000}s`,
      };
    }
    // T5: exit 0 (including "No stored credentials for MCP server …") is success; a non-zero exit
    // (for example an unknown name) is `sign_out_failed`.
    if (result.exitCode === 0) return { ok: true };
    const detail = (result.stderr || result.stdout || "").trim();
    return {
      ok: false,
      error: MCP_SERVERS_ERROR_CODES.signOutFailed,
      message:
        detail.length > 0
          ? `pi mcp logout failed: ${detail.slice(0, MCP_LOGOUT_ERROR_MAX_CHARS)}`
          : `pi mcp logout exited with code ${result.exitCode}`,
    };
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

  /** One structured line per operation: `{operation, name?, outcome, durationMs}` — never entries,
   *  args, URLs or values. */
  private log(
    operation: string,
    name: string | undefined,
    outcome: string,
    startedAt: number,
    failed: boolean,
  ): void {
    const fields = {
      operation,
      ...(name !== undefined ? { name } : {}),
      outcome,
      durationMs: Math.max(0, Date.now() - startedAt),
    };
    if (failed) this.logger?.warn(fields, "mcp servers operation");
    else this.logger?.info(fields, "mcp servers operation");
  }
}
