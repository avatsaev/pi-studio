/**
 * Production daemon bootstrap — the REAL daemon: loads `PI_STUDIO_HOME/config.json`, resolves the
 * real provider (`pi` spawns `pi --mode rpc`), persists agents to disk, and registers the full RPC
 * surface (agents/sessions/timeline, projects/workspaces/open-project, git status/diff/
 * ops + GitHub PR + worktrees, file explorer + transfer, terminals + binary frames,
 * schedules/chat/loops, providers). Mirrors `dev-bootstrap.ts` but is production-grade.
 *
 * See: architecture/daemon-bootstrap.md, config.md, persistence.md, auth-security.md.
 */
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Server as HttpServer } from "node:http";

import { PACKAGE_NAME, SERVER_VERSION } from "../version.js";
import { closeHttpServer, createHttpServer } from "../http/http-server.js";
import { createWebSocketServer } from "../ws/ws-server.js";
import {
  HandlerRegistry,
  routeTextFrame,
  routeBinaryFrame,
  type BinaryHandler,
} from "../ws/router.js";
import { Session } from "../ws/session.js";
import { createInMemoryCapabilityStore } from "../ws/capability-store.js";
import { SessionSubscriptions } from "../ws/session-subscriptions.js";
import { createHostChecker } from "../http/host-allowlist.js";
import { createPasswordAuth, resolvePasswordHash } from "../auth/password-auth.js";
import { expandHome } from "../files/resolve-path.js";

import {
  ConfigUnreadableError,
  loadConfig,
  persistUpdateAutoCheck,
  type PersistedConfig,
} from "../config/daemon-config.js";
import { LogTap } from "../logging/log-tap.js";
import { createDaemonLogger, type Logger } from "../logging/logger.js";
import { registerAgentUiHandlers } from "../agent/agent-ui/agent-ui-rpc.js";
import { AgentUiService } from "../agent/agent-ui/agent-ui-service.js";
import { registerAgentTodosHandlers } from "../agent/agent-todos/agent-todos-rpc.js";
import { AgentTodosService } from "../agent/agent-todos/agent-todos-service.js";
import { agentListEntry } from "../agent/agent-list-entry.js";
import { AgentManager } from "../agent/agent-manager.js";
import { AgentService } from "../agent/agent-service.js";
import { registerAgentStreamHandlers } from "../agent/agent-stream-rpc.js";
import { AgentStreamSubscriptions } from "../agent/agent-stream-subscriptions.js";
import { startIdleSessionReaper } from "../agent/idle-session-reaper.js";
import { startTimelineSweep } from "../agent/timeline-eviction-sweep.js";
import { SessionOperationsService } from "../agent/session-operations.js";
import { registerShakeHandlers } from "../agent/shake-handler.js";
import { registerSteeringControlHandlers } from "../agent/steering-controls.js";
import { SlashCommandOperationsService } from "../agent/slash-command-operations.js";
import { registerTimelineHandler } from "../agent/timeline-rpc.js";
import { figuresDir, sweepFigures } from "../agent/figure-store.js";
import { shakeDir, sweepShake } from "../agent/shake-store.js";
import { ProviderRegistry, resolveProviderClient } from "../agent/provider-registry.js";
import { builtinExtensionPaths } from "../agent/providers/pi/builtin-extensions/paths.js";
import { SessionFileReader } from "../agent/providers/pi/session-file-reader.js";
import type { AgentClient } from "../agent/provider-contract.js";
import { resolvePiAuthPaths, piModelInputFiles } from "../agent/pi-home.js";
import { ModelCatalogue, registerModelHandlers } from "../agent/model-catalogue.js";
import { createAgentTitleGenerator } from "../agent/structured-generation-runtime.js";
import { CustomProviderService } from "../agent/provider-auth/custom-providers.js";
import { createPiAuthRuntime } from "../agent/provider-auth/pi-auth-runtime.js";
import { ProviderAuthService } from "../agent/provider-auth/provider-auth-service.js";
import { registerProviderAuthHandlers } from "../agent/provider-auth/provider-auth-rpc.js";
import { saveAgent, loadAllAgents } from "../persistence/entity-stores.js";

import { FileExplorerService } from "../files/file-explorer.js";
import { FileTransferService } from "../files/file-transfer.js";
import { FileWatchService } from "../files/file-watch-service.js";
import { registerFileWatchHandlers } from "../files/file-watch-rpc.js";
import { readInlineFile } from "../files/inline-read.js";
import { UploadJournal } from "../files/upload-journal.js";

import { OpenProjectService } from "../projects/open-project.js";
import { WorkspaceRegistryService } from "../projects/workspace-registry.js";
import { GitOperationsService } from "../projects/git-operations.js";
import { registerGitCheckoutHandlers } from "../projects/git-checkout-rpc.js";
import { WorkspaceGitService } from "../projects/workspace-git-service.js";
import { CheckoutDiffManager } from "../projects/checkout-diff-manager.js";
import { GitHubService } from "../projects/github-service.js";
import { WorktreeService } from "../projects/worktree-service.js";

import { TerminalManager } from "../terminal/terminal-manager.js";
import { registerTerminalHandlers, makeTerminalBinaryHandler } from "../terminal/terminal-rpc.js";

import { systemSeams } from "../python/managed-python-system.js";
import { ManagedPython, type PythonSeams } from "../python/managed-python.js";
import { managedPythonPath } from "../python/python-path.js";

import { isBinary } from "../runtime/self.js";
import { effectivePiHomeKey } from "../extensions/extensions-state.js";
import { ExtensionsService } from "../extensions/extensions-service.js";
import { registerExtensionsHandlers } from "../extensions/extensions-rpc.js";
import { updateInstalledExtensions, type InstallSpawn } from "../extensions/sync-executor.js";
import { registerDaemonLogsHandlers } from "../observability/daemon-logs-rpc.js";
import { DaemonLogsService } from "../observability/daemon-logs-service.js";
import { registerDaemonStatusHandlers } from "../observability/daemon-status-rpc.js";
import { DaemonStatusService } from "../observability/daemon-status-service.js";
import { registerViewerSettingsHandlers } from "../viewers/viewer-settings-rpc.js";
import { registerContextSettingsHandlers } from "../context/context-settings-rpc.js";
import { contextSettingsPath } from "../context/context-settings-state.js";
import { registerPiPackagesHandlers } from "../resources/pi-packages-rpc.js";
import { getOrCreatePiDeviceId } from "../resources/pi-sdk.js";
import { ResourceService } from "../resources/resource-service.js";
import { registerSkillsHandlers } from "../resources/skills-rpc.js";
import { McpServersService } from "../mcp/mcp-service.js";
import { registerMcpServersHandlers } from "../mcp/mcp-rpc.js";
import { McpStatusRunner } from "../mcp/mcp-status.js";
import { createLimiter } from "../util/concurrency.js";
import {
  canWriteGlobalFolder,
  detectInstallKind,
  npmOnPath,
  npmRootGlobal,
} from "../update/install-kind.js";
import { npmGlobalInstall, npmLatestVersion } from "../update/npm.js";
import { createBinaryUpdate } from "../update/binary-update.js";
import { spawnUpdateHelper } from "../update/helper.js";
import { registerDaemonUpdateHandlers } from "../update/update-rpc.js";
import {
  createFileSkipStore,
  createUpdatePipeline,
  readAndRemoveUpdateResult,
  UPDATE_RESULT_FILE,
  UPDATE_SKIP_FILE,
  UpdateService,
  type UpdatePipelineDeps,
  type UpdateServiceDeps,
} from "../update/update-service.js";

import { SERVER_FEATURES } from "@av-pi-studio/protocol";
import { resolveDaemonKeypair, resolveServerId } from "./identity-files.js";
import { parseDaemonListen } from "./index.js";
import { isUnprotectedBind, unprotectedBindError } from "./loopback.js";
import { attachRelaySession } from "./relay-sessions.js";
import { connectRelay, type RelayTransportHandle } from "./relay-transport.js";
import { runShutdown } from "./shutdown.js";

export interface DaemonOptions {
  /** Bind host. Defaults to the host of `config.daemon.listen` (`PI_STUDIO_LISTEN` → config → loopback). */
  host?: string;
  /** Bind port. Defaults to the port of `config.daemon.listen`. */
  port?: number;
  /** Overrides `PI_STUDIO_HOME` (defaults to `~/.pi-studio`). */
  home?: string;
  /** Overrides the config path (defaults to `<home>/config.json`). */
  configPath?: string;
  serverId?: string;
  /**
   * Operational logger. Defaults to `createDaemonLogger(home)`: stdout always (pretty TTY /
   * NDJSON otherwise) plus a rotating NDJSON file under `<home>/logs/`, level from
   * `PI_STUDIO_LOG_LEVEL` (default `info`). Tests inject `silentLogger()`.
   */
  logger?: Logger;
  /**
   * Live log-stream tap (daemon log streaming). Defaults to a fresh `LogTap` attached to the
   * logger the bootstrap builds itself; when `logger` is injected the caller must have passed the
   * same tap to `createLogger({tap})` (an injected logger without it streams nothing).
   */
  logTap?: LogTap;
  /** Test-only injection for the process seam of the extensions sync and the update's extensions
   *  step; production spawns through the extensions service's own `InstallProcesses`. */
  extensionsInstallSpawn?: InstallSpawn;
  /** Test-only: the managed Python's processes, download, clock and host figures; production uses `systemSeams()`. */
  managedPythonSeams?: PythonSeams;
  /**
   * Called after an update's shutdown has finished, to end the process (`daemon/main.ts` exits 0).
   * Without it the daemon does not own its process (embedding, tests) and an apply fails before
   * installing anything.
   */
  onUpdateRestart?: (code: number) => void;
  /** Test-only: how often the idle sweep runs (default 60 s). */
  idleSweepPeriodMs?: number;
  /** Test-only: replaces update-service probes and apply-pipeline steps with fakes. */
  updateTestSeams?: {
    service?: Partial<Omit<UpdateServiceDeps, "pipeline">>;
    pipeline?: Partial<UpdatePipelineDeps>;
  };
  /**
   * Called after an unrecoverable startup error: a refused start (an unusable `config.json`, an
   * unprotected bind, a bad listen address — nothing has been started yet) or an HTTP-server error
   * (typically `EADDRINUSE` on bind) once the WS server has been torn down. `startDaemon` logs the
   * error and sets `process.exitCode = 1`, but
   * never terminates the process itself — a library must not kill its host. The process entry
   * point supplies the actual exit (`daemon/main.ts`); tests leave it unset so a bind failure
   * surfaces as a normal test failure instead of an opaque process kill.
   */
  onFatalError?: (err: NodeJS.ErrnoException) => void;
}

export interface DaemonHandle {
  httpServer: HttpServer;
  serverId: string;
  home: string;
  provider: string;
  logger: Logger;
  /** The address actually bound. */
  listen: { host: string; port: number };
  close(): Promise<void>;
}

function resolveHome(opts: DaemonOptions): string {
  return opts.home ?? process.env.PI_STUDIO_HOME ?? join(homedir(), ".pi-studio");
}

/** Best-effort PID lock file so a stale daemon is discoverable. */
function writePidLock(home: string): void {
  try {
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "pi-studio.pid"), String(process.pid), "utf8");
  } catch {
    /* best-effort */
  }
}

/** Remove the PID lock on shutdown, but only when it still names this process. Best-effort. */
function removePidLock(home: string): void {
  const path = join(home, "pi-studio.pid");
  try {
    if (readFileSync(path, "utf8").trim() !== String(process.pid)) return;
    unlinkSync(path);
  } catch {
    /* missing or unreadable: nothing of ours to remove */
  }
}

/**
 * Every WS client only routes bare top-level frames it recognizes (`status`/`ping`/`pong`/
 * `session`) — `DaemonClient.handleTextFrame`'s `default:` case silently drops anything else,
 * including unwrapped fan-out messages like `{ type: "terminals_update", ... }`. Call sites across
 * the daemon send plain "session update" objects (`agent_update`, `workspace_update`,
 * `terminals_update`, …) expecting them to reach `onSessionMessage` subscribers, so `broadcast`
 * wraps every message in the `session` envelope through this helper. A few call sites already
 * wrap manually (`{ type: "session", message: event }`) — passed through as-is, never
 * double-wrapped.
 */
export function wrapSessionEnvelope(
  message: unknown,
): { type: "session"; message: unknown } | unknown {
  const isRecord = typeof message === "object" && message !== null;
  if (isRecord && (message as Record<string, unknown>).type === "session") return message;
  return { type: "session", message };
}

/**
 * Send `message` (wrapped by {@link wrapSessionEnvelope}) to every session in `sessions`. The
 * envelope is serialised once, whatever the number of recipients; a session whose socket is dead
 * is skipped, and one whose send queue is full is cut off by `Session` itself.
 */
export function broadcast(sessions: Iterable<Session>, message: unknown): void {
  let text: string;
  try {
    text = JSON.stringify(wrapSessionEnvelope(message));
  } catch {
    return; // not serialisable: no session could take it
  }
  for (const s of sessions) {
    try {
      s.sendText(text);
    } catch {
      /* ignore dead sockets */
    }
  }
}

/**
 * Load `config.json` for a start. A file that cannot be used is a refusal, like an unprotected bind:
 * log the error (path and problem), set the exit code, call `onFatalError`, throw. Nothing has been
 * started yet and the file is left as it is.
 */
function loadConfigOrRefuse(
  configPath: string,
  logger: Logger,
  opts: Pick<DaemonOptions, "onFatalError">,
): PersistedConfig {
  try {
    return loadConfig(configPath, process.env);
  } catch (err) {
    if (!(err instanceof ConfigUnreadableError)) throw err;
    logger.error({ path: err.path, code: err.code }, err.message);
    process.exitCode = 1;
    opts.onFatalError?.(err);
    throw err;
  }
}

/**
 * Start the real production daemon. Returns a handle exposing the HTTP server, serverId, and a
 * `close()` for graceful shutdown.
 */
export function startDaemon(opts: DaemonOptions): DaemonHandle {
  const home = resolveHome(opts);
  mkdirSync(home, { recursive: true });
  const logTap = opts.logTap ?? new LogTap();
  const logger = opts.logger ?? createDaemonLogger(home, { tap: logTap });
  const configPath = opts.configPath ?? join(home, "config.json");
  const config = loadConfigOrRefuse(configPath, logger, opts);
  let listen: { host: string; port: number };
  try {
    const configured = parseDaemonListen(config.daemon.listen);
    listen = { host: opts.host ?? configured.host, port: opts.port ?? configured.port };
  } catch (err) {
    logger.error({ err: (err as Error).message }, "invalid listen address");
    process.exitCode = 1;
    opts.onFatalError?.(err as NodeJS.ErrnoException);
    throw err;
  }
  if (
    isUnprotectedBind(listen.host, {
      configPassword: config.daemon.auth.password,
      envPassword: process.env.PI_STUDIO_PASSWORD,
    })
  ) {
    const err = unprotectedBindError(listen.host, listen.port);
    logger.error({ host: listen.host, port: listen.port, code: err.code }, err.message);
    process.exitCode = 1;
    opts.onFatalError?.(err);
    throw err;
  }
  const serverId = resolveServerId(home, logger, opts.serverId);
  const daemonKeypairB64 = resolveDaemonKeypair(home, logger);
  // The PID file is written once `listen` has succeeded (see the "listening" handler below).
  logger.info({ home, configPath, serverId }, "daemon starting");

  // ── Real provider resolution (pi spawns `pi --mode rpc`; mock is opt-in) ─────
  // One worker thread reads every Pi session file (features/daemon-performance.md § C1).
  const sessionFiles = new SessionFileReader();
  const resolveClient = (provider: string): AgentClient =>
    resolveProviderClient(provider, config, {
      logger,
      sessionFiles,
      builtinExtensions: builtinExtensionPaths(),
      figuresDir: figuresDir(home),
      shakeDir: shakeDir(home),
      contextSettingsPath: contextSettingsPath(home),
      pythonPath: managedPythonPath(home),
    });
  // Model list and default model, answered once per input-file state (agent/model-catalogue.ts).
  const modelCatalogue = new ModelCatalogue({
    resolveClient,
    inputFiles: (provider, cwd) => (provider === "pi" ? piModelInputFiles(config, cwd) : []),
    logger,
  });

  const relaySessions = new Set<Session>();
  const relayCapabilityStore = createInMemoryCapabilityStore();
  const sessionsHolder: { sessions: Iterable<Session> } = { sessions: [] };
  const getActiveSessions = (): Session[] => [...sessionsHolder.sessions, ...relaySessions];

  // ── Preinstalled-extensions sync (constructed here; kicked off after the WS server is
  // accepting connections — see the fire-and-forget block right before `return` below). Every
  // persisted selection and every ended sync or update is pushed to all active sessions, like
  // `skills_changed`; an ended sync or update also pushes `skills_changed`, since it can change the
  // skills a package brings. One lock serializes every change to Pi's packages: this service's
  // syncs and updates and `ResourceService`'s installs, removes and updates.
  const piPackagesLock = createLimiter(1);
  const extensionsLogger = logger.child({ component: "extensions-sync" });
  // The managed Python (features/managed-python.md): the sync pass sets it up or removes it, and stopping the
  // extensions service stops its running uv. `daemon.python.managed` is the off switch.
  const managedPython = new ManagedPython({
    ...(opts.managedPythonSeams ?? systemSeams()),
    home,
    logger: logger.child({ component: "managed-python" }),
    managed: config.daemon.python.managed,
  });
  const extensionsService = new ExtensionsService({
    home,
    config,
    logger: extensionsLogger,
    spawn: opts.extensionsInstallSpawn,
    configPath,
    piPackagesLock,
    python: managedPython,
    onChanged: (reason) => {
      // A sync or an update can change package code that no settings file shows. A prerequisite changes no
      // model list, and a dropped catalogue is one more Pi process at the next request (L12).
      if (reason !== "prerequisite") modelCatalogue.invalidate();
      broadcast(getActiveSessions(), { type: "extension_packs_changed", reason });
      if (reason === "sync" || reason === "update") {
        // An ended sync or update can change the skills a package brings, so an open Settings → Skills
        // follows. Then the category reconcile (K5) completes the rules of an off category for a folder
        // the run added, under the Pi packages lock; it broadcasts again only if it wrote.
        broadcast(getActiveSessions(), { type: "skills_changed", reason: "external" });
        void resourceService.reconcileCategories();
      }
    },
  });

  // ── Extension UI bridge (features/extension-ui-rpc.md) — constructed before the manager so
  // `onSessionAttached` below can close over it.
  const agentUiService = new AgentUiService({ broadcast, getActiveSessions, logger });

  // ── Agent todos (features/agent-todos.md) — also before the manager (`onSessionAttached`), but it
  // reads the agent record + live session back through `manager`, so those are lazy closures.
  const agentTodosService = new AgentTodosService({
    broadcast,
    getActiveSessions,
    getAgent: (agentId) => manager.get(agentId),
    resolveClient,
    logger,
  });

  // ── Daemon status (features/daemon-status-rpc.md) — reads agents lazily through `manager`.
  const daemonStatusService = new DaemonStatusService({
    listAgents: () => manager.list(),
    getActiveSessions,
    send: (session, envelope) => session.send(envelope),
    logger: logger.child({ component: "daemon-status" }),
  });

  // ── Daemon log streaming (features/daemon-log-streaming.md)
  const daemonLogsService = new DaemonLogsService({
    tap: logTap,
    send: (session, envelope) => session.send(envelope),
  });

  // ── Disk-persisted agent manager (recovers agents on boot) ───────────────────
  const manager = new AgentManager({
    home,
    saveAgent: (record) => saveAgent(home, record),
    loadAllAgents: () => loadAllAgents(home, logger),
    // `onSessionAttached` is a single slot: compose every bridge that watches a new session.
    onSessionAttached: (agentId, session) => {
      agentUiService.attach(agentId, session);
      agentTodosService.attach(agentId, session);
    },
    logger,
  });

  // Per-session push subscriptions (git status, file watch, terminals, provider auth, and the
  // `agent_stream` subscriptions below), released when a session closes (`disposeSession`).
  const subscriptions = new SessionSubscriptions();
  const streamSubscriptions = new AgentStreamSubscriptions(subscriptions);

  // Forward archive/delete lifecycle events to every connected client (multi-tab/multi-client
  // sync) — `agent_update` for status changes is already broadcast per-call-site; these two are
  // manager-internal and only reach clients via this subscription. Also sweeps the extension-UI
  // bridge (every pending dialog and retained surface for the agent is cancelled/dropped) and
  // drops the agent's stream subscribers.
  manager.subscribe((event) => {
    if (event.type === "agent_archived" || event.type === "agent_deleted") {
      logger.info({ agentId: event.agentId }, event.type.replace("_", " "));
      broadcast(getActiveSessions(), { type: "session", message: event });
      streamSubscriptions.dropAgent(event.agentId);
      agentUiService.sweep(event.agentId, "aborted");
      agentTodosService.sweep(event.agentId);
    }
  });

  // ── Idle Pi processes (features/daemon-performance.md § Part A): closed after the configured
  // idle period; not started at all when it is 0. Production only (the dev daemon's mock sessions
  // stay). Stopped by the shutdown steps before the agents close.
  const idleReaper = startIdleSessionReaper({
    manager,
    idleTimeoutMinutes: config.agents.idleTimeoutMinutes,
    periodMs: opts.idleSweepPeriodMs,
    hasPendingUi: (agentId) => agentUiService.listPending(agentId).length > 0,
    releaseUi: (agentId) => agentUiService.sweep(agentId, "aborted"),
    logger,
  });

  // ── Idle timelines (features/daemon-performance.md § C3): a store nobody holds, unused for ten
  // minutes, leaves memory. Stopped with the idle sweep.
  const timelineSweep = startTimelineSweep({ manager, streams: streamSubscriptions, logger });

  const registry = new HandlerRegistry(logger);

  // ── Core agent/session/timeline handlers ──────────────────────────
  const agentService = new AgentService({
    manager,
    resolveClient,
    broadcast,
    streams: streamSubscriptions,
    logger,
    generateAgentTitle: createAgentTitleGenerator(
      resolvePiAuthPaths(config),
      config.agents.metadataGeneration.providers,
    ),
  });
  agentService.registerHandlers(registry, getActiveSessions);

  const sessionOps = new SessionOperationsService({
    manager,
    resolveClient,
    service: agentService,
    broadcast,
    streams: streamSubscriptions,
  });
  sessionOps.registerHandlers(registry, getActiveSessions);
  registerSteeringControlHandlers(
    registry,
    {
      manager,
      service: agentService,
      streams: streamSubscriptions,
      interrupt: (agentId) => sessionOps.handleInterrupt({ agentId }, getActiveSessions),
      logger,
    },
    getActiveSessions,
  );

  const slashCommandOps = new SlashCommandOperationsService({
    manager,
    resolveClient,
    service: agentService,
    broadcast,
    logger,
  });
  slashCommandOps.registerHandlers(registry, getActiveSessions);
  registerShakeHandlers(registry, {
    manager,
    resolveClient,
    service: agentService,
    streams: streamSubscriptions,
    home,
    hasPendingUi: (agentId) => agentUiService.listPending(agentId).length > 0,
    releaseUi: (agentId) => agentUiService.sweep(agentId, "aborted"),
    logger,
  });

  registerTimelineHandler(registry, { manager, resolveClient, logger });
  registerAgentStreamHandlers(registry, { manager, resolveClient, streams: streamSubscriptions });

  registerAgentUiHandlers(registry, { service: agentUiService, logger });
  registerAgentTodosHandlers(registry, { service: agentTodosService });
  registerDaemonStatusHandlers(registry, { service: daemonStatusService });
  registerDaemonLogsHandlers(registry, { service: daemonLogsService });

  // ── Daemon self-update (features/self-update.md): check state, timer, apply pipeline, handlers.
  // `start()` runs after the daemon listens. The pipeline ends in `closeDaemon()` (a function
  // declaration below, so it is callable here) and then the process entry's `onUpdateRestart`.
  /** The address the daemon is bound to now (`host:port`; the real port when it bound port 0). */
  const boundListen = (): string => {
    const address = httpServer.address();
    return `${listen.host}:${typeof address === "object" && address ? address.port : listen.port}`;
  };
  /** The compiled binary installs versions under `$PI_STUDIO_HOME/bin`; npm and the rest go through npm. */
  const binaryUpdate = isBinary ? createBinaryUpdate({ home, listen: boundListen }) : undefined;
  const updateSteps: Pick<UpdatePipelineDeps, "install" | "updateExtensions" | "spawnHelper"> =
    binaryUpdate
      ? {
          install: (version) => binaryUpdate.install(version),
          updateExtensions: () =>
            binaryUpdate.updateExtensions({ config, spawn: extensionsService.installSpawn }),
          spawnHelper: (target, previous) => binaryUpdate.spawnHelper(target, previous),
        }
      : {
          install: (version) => npmGlobalInstall(PACKAGE_NAME, version),
          updateExtensions: () =>
            updateInstalledExtensions({ config, spawn: extensionsService.installSpawn }),
          spawnHelper: (target, previous) =>
            spawnUpdateHelper({
              oldPid: process.pid,
              target,
              previous,
              listen: boundListen(),
              home,
              packageName: PACKAGE_NAME,
            }),
        };
  const updateService = new UpdateService({
    currentVersion: SERVER_VERSION,
    detectInstallKind: () => detectInstallKind(process.env, import.meta.url, npmRootGlobal),
    fetchLatest: () => npmLatestVersion(PACKAGE_NAME),
    npmOnPath,
    globalFolder: npmRootGlobal,
    canWriteGlobalFolder,
    platform: process.platform,
    autoCheck: config.daemon.update.autoCheck,
    binary: binaryUpdate?.probes,
    takeLastResult: () => readAndRemoveUpdateResult(join(home, UPDATE_RESULT_FILE), logger),
    skipStore: createFileSkipStore(join(home, UPDATE_SKIP_FILE), logger),
    persistAutoCheck: async (enabled) => {
      await persistUpdateAutoCheck(configPath, enabled);
      return loadConfig(configPath, process.env).daemon.update.autoCheck;
    },
    broadcast: (status) => broadcast(getActiveSessions(), { type: "daemon_update_status", status }),
    pipeline: createUpdatePipeline({
      ...updateSteps,
      shutdown: closeDaemon,
      exit: opts.onUpdateRestart,
      logger,
      ...opts.updateTestSeams?.pipeline,
    }),
    logger,
    ...opts.updateTestSeams?.service,
  });
  registerDaemonUpdateHandlers(registry, { service: updateService });
  /**
   * The current status, right after `server_info` (direct and relay handshakes); each of the two
   * call sites then asks `updateService.checkIfStale()` for a check when the last one is old.
   */
  const sendUpdateStatus = (session: Session): void => {
    try {
      session.send(
        wrapSessionEnvelope({ type: "daemon_update_status", status: updateService.status() }),
      );
    } catch {
      /* dead socket */
    }
  };

  // ── Directory listing (agents) ────────────────────────────────────────────────
  registry.register("list_agents_request", (ctx) => ({
    type: "list_agents_response",
    requestId: ctx.requestId ?? "",
    agents: manager.list().map(agentListEntry),
  }));

  // ── Archive (soft delete) / delete (hard delete) — real remote deletion for clients ──────────
  registry.register("archive_agent", async (ctx) => {
    const agentId = String(ctx.message.agentId ?? "");
    await manager.archiveAgent(agentId);
    return { type: "archive_agent_response", requestId: ctx.requestId ?? "", agentId, ok: true };
  });
  registry.register("delete_agent", async (ctx) => {
    const agentId = String(ctx.message.agentId ?? "");
    const deleted = await manager.deleteAgent(agentId);
    return {
      type: "delete_agent_response",
      requestId: ctx.requestId ?? "",
      agentId,
      ok: deleted,
    };
  });

  // ── Providers (metadata for the new-agent picker) ────────────────────────────
  const providerRegistry = new ProviderRegistry();
  registry.register("list_providers", (ctx) => ({
    type: "list_providers_response",
    requestId: ctx.requestId ?? "",
    providers: providerRegistry.listMetadata(),
  }));

  // ── Projects / workspaces (real disk registry) ────────────────────────────────
  const workspaceRegistry = new WorkspaceRegistryService(home, logger);
  const openProject = new OpenProjectService({ broadcast, registry: workspaceRegistry });
  openProject.registerHandlers(registry, getActiveSessions);

  const statusOf = (cwd: string): "running" | "error" | "idle" => {
    const managed = manager.list().find((m) => m.record.cwd === cwd);
    const s = managed?.record.lastStatus;
    return s === "running" ? "running" : s === "error" ? "error" : "idle";
  };
  registry.register("list_workspaces_request", async (ctx) => {
    const registered = (await workspaceRegistry.listActiveWorkspaces()).map((w) => ({
      workspaceId: w.workspaceId,
      projectId: w.projectId,
      cwd: w.cwd,
      kind: w.kind as "directory" | "git" | "non_git",
      displayName: w.displayName,
      agentStatus: statusOf(w.cwd),
      createdAt: new Date(w.createdAt).getTime(),
      updatedAt: new Date(w.updatedAt ?? w.createdAt).getTime(),
    }));
    // Synthesize a 1:1 workspace for any agent that has no registered workspace
    // (agents created directly via create_agent rather than open_project). This
    // keeps the client's "one workspace per agent" model reachable — without it,
    // clicking an agent in the sidebar hits "Workspace Not Found". workspaceId
    // === agentId for these synthesized entries.
    const knownCwds = new Set(registered.map((w) => w.cwd));
    const knownIds = new Set(registered.map((w) => w.workspaceId));
    const synthesized = manager
      .list()
      .filter((m) => !knownIds.has(m.record.id) && !knownCwds.has(m.record.cwd))
      .map((m) => ({
        workspaceId: m.record.id,
        projectId: "agents",
        cwd: m.record.cwd,
        kind: "directory" as const,
        displayName:
          m.record.labels?.["title"] ??
          m.record.cwd.split("/").filter(Boolean).pop() ??
          m.record.cwd,
        agentStatus: statusOf(m.record.cwd),
        createdAt: new Date(m.record.createdAt).getTime(),
        updatedAt: new Date(m.record.updatedAt).getTime(),
      }));
    return {
      type: "list_workspaces_response",
      requestId: ctx.requestId ?? "",
      workspaces: [...registered, ...synthesized],
    };
  });
  registry.register("list_projects_request", async (ctx) => ({
    type: "list_projects_response",
    requestId: ctx.requestId ?? "",
    projects: (await workspaceRegistry.listActiveProjects()).map((p) => ({
      projectId: p.projectId,
      rootPath: p.rootPath,
      kind: p.kind,
      displayName: p.displayName,
      createdAt: new Date(p.createdAt).getTime(),
      updatedAt: new Date(p.updatedAt).getTime(),
    })),
  }));

  // ── Git: status/diff streaming, operations, GitHub PRs, worktrees ─────────────
  const gitService = new WorkspaceGitService();
  const diffManager = new CheckoutDiffManager();
  registerGitCheckoutHandlers(registry, {
    gitService,
    diffManager,
    subscriptions,
  });
  new GitOperationsService({ gitService }).registerHandlers(registry);
  new GitHubService({
    archiveWorkspace: async (workspaceId) => {
      await workspaceRegistry.archiveWorkspace(workspaceId);
    },
  }).registerHandlers(registry);
  new WorktreeService({
    home,
    registry: workspaceRegistry,
    broadcast,
    getActiveSessions,
  }).registerHandlers(registry, getActiveSessions);

  // ── Files: explorer + transfer + filesystem watch ──────
  const uploadJournal = new UploadJournal(join(home, "pending-uploads.json"));
  void uploadJournal.swept.then((removed) => {
    if (removed > 0) logger.info({ removed }, "removed upload files left by an earlier daemon");
  });
  const fileTransfer = new FileTransferService({ uploadJournal });
  new FileExplorerService().registerHandlers(registry);
  fileTransfer.registerHandlers(registry);
  const fileTransferBinary = fileTransfer.binaryHandler();
  const fileWatchService = new FileWatchService({ logger });
  registerFileWatchHandlers(registry, { fileWatchService, subscriptions, logger });
  registerExtensionsHandlers(registry, { service: extensionsService, logger: extensionsLogger });
  registerViewerSettingsHandlers(registry, {
    home,
    broadcast,
    getActiveSessions,
    logger: logger.child({ component: "viewer-settings" }),
  });
  registerContextSettingsHandlers(registry, {
    home,
    broadcast,
    getActiveSessions,
    logger: logger.child({ component: "context-settings" }),
  });

  // ── Pi resource management: skills + Pi packages (sprint-075/077) ────────────
  const resourcesLogger = logger.child({ component: "resources" });
  const resourceService = new ResourceService({
    config,
    fileWatchService,
    broadcast,
    getActiveSessions,
    logger: resourcesLogger,
    studioHome: home,
    piPackagesLock,
  });
  registerSkillsHandlers(registry, { service: resourceService, logger: resourcesLogger });
  registerPiPackagesHandlers(registry, { service: resourceService, logger: resourcesLogger });

  // ── MCP servers (swe/features/mcp-servers.md): Pi's global <agentDir>/mcp.json ────────────────
  // Writes share the same Pi-config lock as package installs/removals. `afterWrite` stays a no-op
  // here until sprint-203/t002 fills it with the idle-agent reload.
  const mcpLogger = logger.child({ component: "mcp" });
  const mcpStatusRunner = new McpStatusRunner({ config, logger: mcpLogger });
  const mcpServersService = new McpServersService({
    config,
    lock: piPackagesLock,
    statusRunner: mcpStatusRunner,
    broadcast: (message) => broadcast(getActiveSessions(), message),
    logger: mcpLogger,
  });
  registerMcpServersHandlers(registry, { service: mcpServersService, logger: mcpLogger });

  // ── Provider auth: remote-driven Pi login flows (sprint-055) ─────────────────
  const providerAuthLogger = logger.child({ component: "provider-auth" });
  const authPaths = resolvePiAuthPaths(config);
  const providerAuthRuntime = createPiAuthRuntime(authPaths, {
    getDeviceId: () =>
      getOrCreatePiDeviceId(authPaths.authPath ? dirname(authPaths.authPath) : undefined),
  });
  const customProviders = new CustomProviderService({
    runtime: providerAuthRuntime,
    modelsPath: authPaths.modelsPath ?? join(effectivePiHomeKey(config), "models.json"),
    logger: providerAuthLogger,
  });
  const providerAuthService = new ProviderAuthService({
    runtime: providerAuthRuntime,
    logger: providerAuthLogger,
    subscriptions,
    customProviders,
  });
  registerProviderAuthHandlers(registry, {
    providerAuthService,
    customProviders,
    logger: providerAuthLogger,
  });
  // The picker's refresh syncs custom providers' endpoints first (swe/features/model-list-refresh.md).
  registerModelHandlers(registry, {
    manager,
    catalogue: modelCatalogue,
    syncEndpoints: (provider) =>
      provider === "pi" ? customProviders.syncEndpoints() : Promise.resolve(),
  });

  // Simple file diff RPC for the POC UI (returns unified diff for a single file). Untracked
  // (brand-new) files have no git-tracked "before" state, so a plain `git diff` against them is
  // always empty — git only diffs a path once it's in the index or committed. Fall back to
  // `git diff --no-index /dev/null <path>` (which git-diff-untracked-files-as-added, exit code 1
  // is expected/non-fatal there) so new files render as a full "all lines added" diff instead of
  // a blank tab.
  registry.register("file_diff_request", async (ctx) => {
    const filePath = String(ctx.message.path ?? "");
    const cwd = String(ctx.message.cwd ?? "");
    const staged = Boolean(ctx.message.staged);
    const resolvedCwd = cwd.startsWith("~") ? expandHome(cwd) : cwd || undefined;
    const runGitDiff = (args: string[]) =>
      new Promise<string>((resolve) => {
        execFile("git", args, { cwd: resolvedCwd, maxBuffer: 1024 * 1024 }, (_err, stdout) => {
          resolve(stdout || "");
        });
      });
    const args = ["diff"];
    if (staged) args.push("--staged");
    args.push("--", filePath);
    let patch = await runGitDiff(args);
    if (!patch && !staged) {
      patch = await runGitDiff(["diff", "--no-index", "--", "/dev/null", filePath]);
    }
    return { type: "file_diff_response", ok: true, path: filePath, patch };
  });

  // Simple text file read RPC for the POC UI (returns up to `MAX_INLINE_FILE_READ_BYTES` of
  // UTF-8 text; larger files must use the chunked binary download path instead). Async so a
  // multi-MB read/decode never blocks the event loop — every other session (agent streams,
  // terminal output, heartbeats) shares this thread.
  registry.register("file_read_request", async (ctx) =>
    readInlineFile(String(ctx.message.path ?? "")),
  );

  // ── Terminals: manager + control RPCs + binary stream ─────────────────────────
  const terminalManager = new TerminalManager({ logger });
  registerTerminalHandlers(
    registry,
    {
      manager: terminalManager,
      broadcast,
      projectConfigPath: (cwd: string) => join(cwd, "pi-studio.json"),
      subscriptions,
    },
    getActiveSessions,
  );
  const terminalBinaryHandler = makeTerminalBinaryHandler(
    terminalManager,
    broadcast,
    getActiveSessions,
  );

  // ── Security: host allowlist + optional password auth ─────────────────────────
  const hostnames = config.daemon.hostnames;
  const hostChecker = createHostChecker(hostnames);
  const passwordHash = resolvePasswordHash({
    configPassword: config.daemon.auth.password,
    envPassword: process.env.PI_STUDIO_PASSWORD,
  });
  const auth = createPasswordAuth(passwordHash);

  // Per-session cleanup shared by direct and relay sessions: without it a closed client's
  // subscriptions and transfers would leak until a failed send.
  const disposeSession = (session: Session): void => {
    subscriptions.disposeSession(session);
    daemonStatusService.disposeSession(session);
    daemonLogsService.disposeSession(session);
    fileTransfer.disposeSession(session);
  };
  // Post-handshake binary frames: terminal (Input/Resize) first, then file-transfer (upload).
  const binaryHandler: BinaryHandler = (session, bytes) => {
    terminalBinaryHandler(session, bytes);
    fileTransferBinary(session, bytes);
  };

  // ── HTTP + WS wiring ─────────────────────────────────────────────────────────
  const httpServer = createHttpServer({
    hostnames,
  });

  /** `server_info.features`: every `SERVER_FEATURES` key (incl. `daemonUpdate`), direct and relay. */
  const serverFeatures = Object.fromEntries(Object.values(SERVER_FEATURES).map((k) => [k, true]));

  const devAllowedOrigins = config.daemon.devAllowedOrigins;
  if (devAllowedOrigins.length > 0) {
    logger.warn(
      { origins: devAllowedOrigins },
      "dev: direct WebSocket port accepts browser Origins: " + devAllowedOrigins.join(", "),
    );
  }

  const wsHandle = createWebSocketServer(httpServer, {
    serverId,
    allowedOrigins: devAllowedOrigins,
    features: serverFeatures,
    hostname: opts.host,
    version: SERVER_VERSION,
    auth,
    logger,
    hostCheck: (h) => hostChecker(h),
    onSession: (session) => {
      logger.info(
        { clientId: session.clientId, clientType: session.clientType },
        "ws client connected",
      );
      sendUpdateStatus(session);
      void updateService.checkIfStale();
    },
    onSessionClose: disposeSession,
    onMessage: (session, frame) => {
      if ("text" in frame) {
        void routeTextFrame(session, frame.text, registry);
      } else {
        // Binary frames: terminal (Input/Resize) first, then file-transfer (upload).
        routeBinaryFrame(session, frame.binary, binaryHandler);
      }
    },
  });

  sessionsHolder.sessions = wsHandle.sessions;

  // ── Optional outbound relay (architecture/relay-protocol.md § Behavior — Daemon;
  // architecture/daemon-bootstrap.md § Behavior — `connectRelay`). Fully opt-in:
  // `config.daemon.relay.enabled` defaults to false, so a daemon with no relay config behaves
  // identically to before — only the direct WS listener above ever starts. When enabled,
  // `connectRelay` keeps one control socket registered and opens a data connection per client
  // (`relay_dial`); each connection gets its own `Session` through `attachRelaySession` — the relay
  // twin of the direct `hello` path, routed through the same `registry`/`routeTextFrame` surface and
  // disposed by the same per-session cleanup (`disposeSession`) when its socket closes.
  let relayHandle: RelayTransportHandle | undefined;
  if (config.daemon.relay.enabled) {
    relayHandle = connectRelay(
      {
        publicKey: Buffer.from(daemonKeypairB64.publicKeyB64, "base64"),
        secretKey: Buffer.from(daemonKeypairB64.secretKeyB64, "base64"),
      },
      config.daemon.relay,
      {
        logger,
        onConnection: (conn) =>
          attachRelaySession(conn, {
            registry,
            routeTextFrame,
            routeBinaryFrame,
            binaryHandler,
            capabilityStore: relayCapabilityStore,
            buildServerInfo: () => ({
              status: "server_info",
              serverId,
              hostname: opts.host,
              version: SERVER_VERSION,
              // Same value the direct-WS handshake reports (`ws/ws-server.ts`): the DAEMON's home
              // dir, which a relay-remote client (different machine, possibly different OS) has no
              // other way to learn.
              homeDir: homedir(),
              capabilities: {},
              features: serverFeatures,
            }),
            onSessionOpen: (session) => {
              relaySessions.add(session);
              sendUpdateStatus(session);
              void updateService.checkIfStale();
            },
            onSessionClose: (session) => {
              relaySessions.delete(session);
              disposeSession(session);
            },
            logger,
          }),
      },
    );
  }

  // Recover persisted agents on boot (best-effort; provider sessions are re-attached lazily).
  // `recovered` settles to whether it worked: the figures sweep below must not run on an empty list.
  const recovered: Promise<boolean> = manager.recover().then(
    (count) => {
      logger.info({ recovered: count }, "agent recovery complete");
      return true;
    },
    (err: unknown) => {
      logger.error({ err: (err as Error)?.message ?? String(err) }, "agent recovery failed");
      return false;
    },
  );

  // A listen failure (e.g. EADDRINUSE) fails cleanly instead of an unhandled 'error' throw, and
  // runs the same shutdown as every other exit: the relay, the update service and agent recovery
  // are already running by now, and the PID file is left alone (never written, and
  // `removePidLock` skips one that names another process).
  //
  // Deliberately does NOT call `process.exit()` itself: `startDaemon` is a library entry point
  // (embedded by `packages/desktop`, and booted in-process by the daemon integration tests), and a
  // library must never kill its host. Killing the process here made a port collision in the test
  // suite surface as an opaque, misattributed "process.exit unexpectedly called with 1" unhandled
  // rejection with every test still reported green. The process-level decision belongs to the
  // process entry point, which passes `onFatalError` (see `daemon/run.ts`).
  httpServer.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      logger.error(
        { host: listen.host, port: listen.port },
        "cannot bind — address already in use",
      );
    } else {
      logger.error({ err: err.message }, "http server error");
    }
    process.exitCode = 1;
    void closeDaemon().finally(() => opts.onFatalError?.(err));
  });

  // Only a daemon that holds the port names itself in the PID file: a second daemon that loses the
  // bind must not overwrite the first one's. Not after a shutdown has begun: it has already
  // removed (or skipped) the file, and nothing would remove this one.
  httpServer.on("listening", () => {
    if (closing === undefined) writePidLock(home);
    // One sweep per start (timeline-figures L10): after listening and after the agents are loaded, never
    // when loading them failed, in the background, one folder at a time.
    void recovered.then((ok) => {
      if (!ok || closing !== undefined) return;
      void sweepFigures(home, {
        hasAgent: (agentId) => manager.keepsFigures(agentId),
        stopped: () => closing !== undefined,
        logger,
      });
      void sweepShake(home, {
        hasAgent: (agentId) => manager.keepsFigures(agentId),
        stopped: () => closing !== undefined,
        logger,
      });
    });
  });

  httpServer.listen(listen.port, listen.host);
  logger.info({ host: listen.host, port: listen.port }, "http/ws server accepting connections");

  // Fire-and-forget: never delays daemon readiness, never blocks the return below. Mirrors the
  // agent-recovery block above, but deliberately kicked off AFTER listen() rather than before —
  // extensions sync is optional-and-loud, agent recovery is required-for-correctness.
  void extensionsService.sync("bootstrap").catch((err: unknown) => {
    extensionsLogger.error(
      { err: (err as Error)?.message ?? String(err) },
      "extensions sync failed",
    );
  });
  // The category reconcile at start (K19), whatever `autoSync` says: it only completes switches the
  // user made. Never throws; queued behind the boot sync on the Pi packages lock.
  void resourceService.reconcileCategories();

  // After listen, never delays readiness: install kind, `lastResult`, first check, timer.
  void updateService.start();

  // One shutdown for every caller (signal handler, fatal error, the update pipeline, tests): a
  // second `close()` returns the first one's promise instead of re-running it. The steps go through
  // `runShutdown`: each is isolated, the whole is bounded, and the PID file goes on every path.
  let closing: Promise<void> | undefined;
  function closeDaemon(): Promise<void> {
    closing ??= (async () => {
      logger.info("daemon shutting down");
      await runShutdown(
        [
          {
            // First, so nothing new starts while the agents close: no upgrades, no dials, no
            // requests (`shutting_down`), no update check.
            name: "stop accepting",
            run: () => {
              registry.stopAccepting();
              wsHandle.stopAccepting();
              relayHandle?.stopAccepting();
              updateService.close();
            },
          },
          {
            name: "idle sweep",
            run: () => {
              idleReaper?.stop();
              timelineSweep.stop();
            },
          },
          { name: "agents", run: () => manager.closeAll() },
          { name: "session files", run: () => sessionFiles.close() },
          { name: "terminals", run: () => terminalManager.killAll() },
          {
            // Queued syncs and skills operations reject; the install children are killed, the managed
            // Python's uv group is stopped (`ManagedPython.stop()`, through `extensionsService.close()`),
            // and the MCP status and logout children (`pi mcp list`, `pi mcp logout`) end with them.
            name: "installs",
            run: async () => {
              await Promise.all([
                extensionsService.close(),
                resourceService.close(),
                mcpServersService.close(),
                mcpStatusRunner.close(),
              ]);
            },
          },
          { name: "login flows", run: () => providerAuthService.close() },
          { name: "transfers", run: () => fileTransfer.close() },
          { name: "file watch", run: () => fileWatchService.close() },
          { name: "status service", run: () => daemonStatusService.dispose() },
          { name: "log service", run: () => daemonLogsService.dispose() },
          { name: "relay", run: () => relayHandle?.close() },
          { name: "sockets", run: () => wsHandle.close() },
          { name: "http", run: () => closeHttpServer(httpServer) },
          { name: "pid file", run: () => removePidLock(home), always: true },
        ],
        logger,
      );
    })();
    return closing;
  }

  return {
    httpServer,
    serverId,
    home,
    provider: "pi",
    logger,
    listen,
    close: closeDaemon,
  };
}
