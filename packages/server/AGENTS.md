# `@av-pi-studio/server` — AGENTS.md

The Pi-Studio **daemon**. Manages agent processes, PTY terminals, git worktrees, projects,
and file transfer.
Exposes a WebSocket JSON+binary API and an HTTP health endpoint.

---

## Binary entrypoints

| Bin | File | Purpose |
|-----|------|---------|
| `pi-studio-daemon` | `src/daemon/main.ts` | Production daemon (real Pi provider, disk persistence, full RPC surface via `bootstrap.ts`) |
| _(dev script)_ | `src/daemon/dev-main.ts` | Dev daemon (in-memory persistence, mock provider only, minimal handler set via `dev-bootstrap.ts`) |

---

## Source layout

```
src/
  index.ts                        Public barrel (re-exports for desktop embedding).
  version.ts                      SERVER_VERSION — single source (packages/server/package.json); used by
                                   every `server_info.version` handshake and the extensions sync.
                                   Also `PACKAGE_NAME` (`@av-pi-studio/cli`, the package updates install).
  version.generated.ts            PACKAGE_VERSION — written from package.json by `scripts/gen-version.mjs`
                                   (committed; rewritten by `npm run build[:server]` and by
                                   `npm run version:set` (scripts/set-version.mjs, which moves the
                                   version); `version.test.ts` fails on drift). A static
                                   constant instead of `createRequire`, which Bun's bundler does not follow.
  runtime/                        What differs when the daemon is the single compiled binary
                                   (architecture/single-binary-daemon.md; milestone 6, built).
    pi-overrides.ts               applyPiOverrides({SettingsManager, DefaultPackageManager}, {bunScript,
                                   excluded}): Pi's package manager becomes the `bun` script
                                   (`getNpmCommand`) and `DefaultPackageManager.resolve()` — inside an
                                   AsyncLocalStorage scope — leaves out excluded packages; nothing is
                                   written to Pi's settings. Idempotent. A fifth Pi-internals mirror.
    excluded-packages.ts          BINARY_EXCLUDED_PACKAGES (`npm:@99percentpeople/pi-background-tasks`:
                                   imports node-pty, which does not load under Bun).
    self.ts                       The runtime seam (A3): `isBinary` (build-time define `PI_STUDIO_BINARY`,
                                   `false` when undefined), `piCommand(args)` / `skillsCommand(args)`
                                   (`null` on Node when the package is not installed), `daemonCommand(opts,
                                   resolveServerUrl)`,
                                   `helperCommand(params, script)`, `assetsDir()`.
                                   Node: exactly the argv each site built before; binary:
                                   `[execPath, "__pi" | "__skills" | "__daemon" |
                                   "__update-helper", …]` (`SUBCOMMAND`). Every function takes a trailing
                                   `SelfRuntime` (`{isBinary, execPath}`, default `currentRuntime()`) so
                                   tests pin both branches. Also owns `daemonStartScript`
                                   (the Node `-e` text; `runDaemon`, never `startDaemon`). The module
                                   resolver is passed in by the CLI, which resolves it in its own
                                   module graph (npm may nest the server).
  update/                         Self-update engine (features/self-update.md); pure/process-control
                                   surface re-exported from the package index for the CLI.
    npm.ts                        npmLatestVersion (`npm view`, 15 s, null on failure), compareVersions,
                                   npmGlobalInstall (`npm install -g`, ENOTEMPTY stale-staging retry via
                                   installWithStaleStagingRetry/staleStagingDirFrom).
    install-kind.ts               detectInstallKind(env, selfUrl, npmRoot, fs?, binary = isBinary) →
                                   npm-global|docker|source|binary|unknown (`PI_STUDIO_INSTALL_KIND`
                                   wins, then `binary` for the compiled binary without asking npm);
                                   npmRootGlobal() (cached), canWriteGlobalFolder(folder), npmOnPath(),
                                   updateBlocker(kind, platform) → `cannot_update` reason or null (only
                                   Windows blocks `npm-global` and `binary`), binaryBlocker(execPath, home) →
                                   `unmanaged_binary|not_writable|null` (the binary's can-update rule).
    process-wait.ts               waitForProcessExit(pid, {timeoutMs, pollMs, alive?, sleep?, now?}) —
                                   polls signal 0 (`EPERM` = alive); true once gone, false at the limit
                                   (`timeoutMs: 0` checks once); processAlive(pid). Used by the CLI's
                                   `daemon stop|restart`.
    update-service.ts             UpdateService (features/self-update.md § Check/Apply) — memory-only status
                                   (`idle|checking|available|installing|updating_extensions|restarting|failed|
                                   cannot_update`), single-flight `check("manual"|"automatic")`, `apply()`
                                   (refuses `in_progress|cannot_update|not_available`; a `source` install is
                                   never offered an update: the checkout's version is only the release floor) running an injected
                                   `UpdatePipeline` (required dep; production: `createUpdatePipeline` —
                                   install → extensions → helper → pause → shutdown → exit, with
                                   `classifyInstallFailure`/`failureMessage`),
                                   `setAutoCheck`, a 6 h unref'd timer (injected `UpdateTimer`),
                                   `checkIfStale()` (the check when a client connects, see "Daemon update
                                   service"), and `readAndRemoveUpdateResult` for `update-result.json`. Not re-exported
                                   from the package index (daemon-only).
    helper.ts                     The restart helper: `HELPER_SCRIPT` (self-contained `node -e` text),
                                   `compileHelperLogic()` (test entry), `spawnUpdateHelper(params, env?,
                                   spawn?, runtime?)` (`runtime` = the NEW binary for a binary update),
                                   `HelperParams`/`HelperSeams`/`HelperResult`. Daemon-only.
    binary-layout.ts              `$PI_STUDIO_HOME/bin` layout: paths, managedVersionOf, switchCurrent (symlink
                                   `current.new` + rename), pruneVersions, installedVersions, resetTmpDir.
    binary-manifest.ts            `daemon-updates/latest.json`: DAEMON_UPDATE_URL(+`_ENV` override),
                                   daemonUpdateUrl, binaryTarget(platform, arch), parseBinaryManifest,
                                   assetFor, fetchBinaryManifest (15 s; offline|bad_answer|ok), RELEASES_PAGE.
    tar-extract.ts                extractTarGz(archive, dest, limits?) — streaming, refuses unsafe entries
                                   (UnsafeArchiveError).
    binary-install.ts             downloadAsset (60 s stall, SHA-256, size checked when the target has one;
                                   `DownloadTarget` = url + sha256 + optional size; a wrong hash throws
                                   `ChecksumMismatchError`), installBinaryVersion (unpack, `--version` check,
                                   move into `bin/versions/<v>`).
    binary-update.ts              lookupBinaryRelease, installBinaryRelease (also the CLI's), createBinaryUpdate
                                   (probes + pipeline steps for the daemon), redirectSpawn.
    binary-helper.ts              The binary's update helper: runBinaryHelper, realBinaryHelperSeams,
                                   runBinaryHelperMain, parseHelperParams, healthUrlOf.
    update-rpc.ts                 registerDaemonUpdateHandlers — `daemon_update_{status,check,apply,
                                   set_auto_check}_request`; thin adapter over UpdateService.
    dev-update-script.ts          DEV only: parseDevUpdateScript + DevUpdateScriptRuntime — scripted
                                   seams/pipeline for `PI_STUDIO_DEV_UPDATE` (dev-bootstrap.ts).
  observability/
    daemon-status-service.ts      DaemonStatusService (sprint-084) — DaemonStatus snapshots (process facts,
                                   cpu %, event-loop lag, agentsByStatus, clients[]) + per-session push
                                   every 5 s via ONE shared unref'd timer/histogram that exist only while
                                   >=1 session is subscribed; injectable sampler/send; wired into both bootstraps.
    daemon-status-rpc.ts          registerDaemonStatusHandlers — `daemon_status_request` / `_subscribe_request` /
                                   `_unsubscribe_request` adapters (domain results in `payload`).
    daemon-logs-service.ts        DaemonLogsService (sprint-085) — per-session log subscriptions over a `LogTap`:
                                   `subscribe(session, minLevel, tail?)` -> `{ok:true,minLevel,effectiveLevel,
                                   lines,dropped:0}` | `{ok:false,error:"invalid_level"|"invalid_tail"}` (replaces
                                   the session's subscription; invalid input leaves it untouched),
                                   `unsubscribe`/`disposeSession`/`dispose`. 200 lines/s token bucket (burst 200),
                                   100 ms per-subscriber flush timer only while data is pending, incremental
                                   `dropped`, send failure removes the subscriber. Deps: `{tap, send, now?, timers?}`.
                                   Wired into both bootstraps.
    daemon-logs-rpc.ts            registerDaemonLogsHandlers — `daemon_logs_subscribe_request` /
                                   `_unsubscribe_request` adapters (invalid level/tail are domain failures).
  daemon/
    main.ts                       Production entry: `runDaemon()` (bin `pi-studio-daemon`); listen resolved by bootstrap (env → config `daemon.listen` → 127.0.0.1:6767).
    run.ts                        `runDaemon(opts?, host?)` — `startDaemon` + the process-level parts: SIGINT/SIGTERM stop, `uncaughtException` (fatal log, stop, exit 1), `unhandledRejection` (error log, keeps running), fatal-error exit, `onUpdateRestart` exit; `ProcessHost` is the fakeable slice of `process`; exported from the package index for detached starters. See "Daemon shutdown".
    binary-runtime.ts             The compiled binary's start-up, all behind `isBinary` or called only by `packages/cli/src/binary-main.ts`: `preparePiRuntime()` (Pi's `dist/bun/runtime-setup.js`: the OAuth flows and provider modules the executable cannot find by file name; no-op on Node; also handed to the CLI's `auth login` as `prepareAuth`), `prepareBinaryDaemon()` (`preparePiRuntime`, then `applyPiOverrides` with `<assetsDir>/bun` and `BINARY_EXCLUDED_PACKAGES`; no-op on Node; awaited before `runDaemon`), `runBundledPiCli()` (overrides, then Pi's `dist/bun/cli.js`), `runBundledSkillsCli()` (`skills/dist/cli.mjs`). Pi's files are imported by a relative path into the root `node_modules` (its `exports` map does not publish `dist/bun/`); the modules run on import, so each import is dynamic on purpose. `binary-runtime.test.ts` pins that both prepare steps leave a Node process alone.
    dev-main.ts                   Dev entry: wires dev-bootstrap.ts (in-memory, mock-only); loopback default.
    loopback.ts                   `isLoopbackHost`, `isUnprotectedBind` and the open-bind refusal message/error (`unprotected_bind`), shared with the CLI.
    identity-files.ts             `resolveServerId` (the `server-id` file, synchronous, written temp-then-rename) and `removeDaemonKeypair` (deletes a leftover `daemon-keypair.json` at start). See "Damaged identity files".
    bootstrap.ts                  PRODUCTION handler wiring — the full RPC surface (agents,
                                   projects/git/worktrees/GitHub, terminals, files,
                                   provider auth).
                                   `close()` is memoized (a second call returns the first's
                                   promise) and lists its steps through `shutdown.ts` — order in
                                   "Daemon shutdown" below. shutdown.test.ts covers it.
                                   Builds the managed Python (`new ManagedPython` over `systemSeams()`, `daemon.python.managed`;
                                   `DaemonOptions.managedPythonSeams` replaces the seams in tests) and hands it to
                                   `ExtensionsService`; every Pi process is given its path (`resolveClient` → `pythonPath`).
    dev-bootstrap.ts              DEV handler wiring — in-memory agents + mock provider only, no
                                   auth; a handler subset for local testing that includes file
                                   transfer (`FileTransferService` + upload binary handler),
                                   terminals (`registerTerminalHandlers` + binary handler) and the
                                   MCP servers family (real `mcp.json` under Pi's home, a
                                   `createLimiter(1)` lock, mock sessions reload too), wired as
                                   in bootstrap.ts; also the scripted self-update family
                                   (`PI_STUDIO_DEV_UPDATE`, see "Daemon update service");
                                   option `mockExtDelayMs` sets the mock's `#ext idle` spacing;
                                   `close()` is memoized and runs the same runner with the steps the
                                   dev daemon has (no file watch or PID file).
    shutdown.ts                   `runShutdown(steps, logger)` and `SHUTDOWN_DEADLINE_MS` (10 s) — the
                                   shutdown runner both bootstraps list their steps through; see
                                   "Daemon shutdown".

  agent/                          Agent lifecycle, provider registry, session operations.
    agent-manager.ts              AgentManager — in-memory state + persistence + broadcast;
                                   `observeSessions({attached, detached})` (the recorder's hook, next
                                   to `onSessionAttached`) and `whenUnclaimed(id)` (resolves when no
                                   turn/compaction/session-operation claim holds the agent);
                                   closeAll(timeoutMs = AGENT_CLOSE_TIMEOUT_MS) closes every live
                                   session at shutdown (see Agent subsystem); spawnOnce(id, fn)
                                   memoizes one in-flight spawn per agent. `manager.timelines` (a
                                   `TimelineRegistry`) holds the in-memory timeline store of each
                                   agent that was read or watched; `archiveAgent` (after the
                                   session closes) and `deleteAgent` (as the agent leaves memory),
                                   cascades included, evict the agent's store (sprint-150/task-004),
                                   and a store nobody holds leaves memory after 10 idle minutes
                                   (`timeline-eviction-sweep.ts`; a rebuild gets a new timeline id,
                                   so a client holding the old one is answered with a page). Idle clock
                                   (`touch`, `lastActivityAt`, `isClaimed`, `isSpawning`; `clock` dep)
                                   and `closeIdleSession(id)`: see "Idle Pi processes".
                                   `closeSession(id)` is the same detach but resolves only once the
                                   process has exited (a failed close rejects; the handle is saved
                                   first): what a context shake needs before it writes the file.
                                   `BusyKind` has `"shake"` (`is shaking its context`);
                                   `BUSY_REASON` is exported.
                                   `manager.queues` (a `SteeringQueues`, sprint 184) is the daemon's
                                   copy of each live session's steering queue (`steering-queue.ts`);
                                   the recorder creates it at attach and drops it at detach.
    agent-stream-subscriptions.ts AgentStreamSubscriptions (sprint-166) — which sessions watch which
                                   agent's `agent_stream` frames: `subscribe(session, agentId)`
                                   (registers under `SessionSubscriptions` key `agent_stream:<id>`;
                                   a repeat replaces), `unsubscribe`, `of(agentId)`, `count`,
                                   `dropAgent` (archive/delete, wired in both bootstraps'
                                   `manager.subscribe`), `isFull(session, agentId)` (cap
                                   `AGENT_STREAM_SUBSCRIPTIONS_MAX` = 64 per session). A closed
                                   session leaves every set through `disposeSession`.
    agent-stream-rpc.ts           registerAgentStreamHandlers — `agent_stream_subscribe_request` /
                                   `agent_stream_unsubscribe_request`, registered in BOTH
                                   bootstraps. Subscribe: unknown or archived agent →
                                   `{ok:false, error:"not_found"}`; the cap →
                                   `too_many_subscriptions` (domain answers, never `rpc_error`);
                                   else the store is seeded (`await timelineFor`; an empty store for a
                                   live agent with no history) and, in ONE synchronous step that
                                   re-checks the agent (archived meanwhile → `not_found`), the
                                   session (closed meanwhile → nothing registered) and the cap, the
                                   answer is sent and the session registered. The handler sends the
                                   answer itself and returns `undefined`: returning it would put
                                   it a microtask behind a frame recorded in between. `known`
                                   matching `(store.id, store.lastSeq())` answers `unchanged` (no
                                   `items`); else the newest `limit` items (`limit` 0: none;
                                   `seqStart` is then `lastSeq + 1`), `seqEnd` = the store's last
                                   seq (`null` when empty), `hasOlder`.
                                   When the agent's queue shows a message (`manager.queues`), the new
                                   subscriber gets one `queue_update`, ids included, right after the
                                   answer (`sendEphemeralStreamEvent`, to that session only).
    stream-delta-batcher.ts       createStreamDeltaBatcher({deliver, schedule?}) → {accept, flush}
                                   (sprint-166/task-004, § B6): one per turn in `executeTurn`, in
                                   front of `appendStreamEvent`. Joins consecutive text chunks
                                   (`assistant_message` of one `messageId`, or `reasoning`, the
                                   held one not final) and delivers them as ONE event at most
                                   `STREAM_BATCH_MS` = 40 after the first (unref'd timer); a
                                   `final` chunk delivers the batch at once (the event carries
                                   text and `final: true`); any other event, or a chunk of another
                                   message/kind, delivers the held text first. `executeTurn`
                                   flushes it in the `finally` after `session.run` settles (so
                                   before `recordTurnFailure` and `settleTurn`). Rows are
                                   unchanged (`mergeChunk`); a message spends fewer seq numbers.
                                   A steer row recorded while text is held can precede it by
                                   up to 40 ms.
    idle-session-reaper.ts        startIdleSessionReaper — the 60 s sweep that closes idle Pi
                                   processes (`null`, no timer, when the period is 0); an agent
                                   whose queue copy holds a message is never closed.
    shake-handler.ts              registerShakeHandlers / handleShake — `agent_shake_request`
                                   (sprint 191): see "Manual shake (daemon)". Test:
                                   `shake-handler.test.ts`.
    steering-queue.ts             SteeringQueue / SteeringQueues (sprint 184) — the daemon's copy of
                                   an agent's steering and follow-up queue: entries `{messageId,
                                   kind, text, images, piText}`; `reconcile(steering, followUp)`
                                   (drops what Pi no longer lists, returns the id arrays),
                                   `observe` (a provider `queue_update` → the event with
                                   `steeringIds`/`followUpIds`), `run(work, send)` (the per-agent
                                   serial runner: one change at a time, Pi's `queue_update`s held
                                   until it ends, then one update), `shown`, `end`, `find`, `takeAll` and `placeEntries` (which string of a list is which entry); the registry
                                   is `manager.queues`.
    steering-controls.ts          registerSteeringControlHandlers — `steer_retract_request` and
                                   `steer_force_request` (Edit / Send now, sprint 184): clear Pi's
                                   queue through `queue.run`, put the rest back in order; see "Retract
                                   and Send now" under Steering.
    timeline-eviction-sweep.ts    startTimelineSweep — the 60 s unref'd timer (both bootstraps) that
                                   calls `TimelineRegistry.evictIdle`: a store unused for
                                   `TIMELINE_IDLE_EVICT_MS` (10 min) leaves memory unless
                                   `timelineIsHeld` — a live session, a stream subscriber, a claim, a
                                   spawn in flight, a seed in flight (the registry's own check), or a
                                   record with no persistence handle (nothing could rebuild it). A
                                   held store counts as used at each pass, so its idle time starts
                                   when the last holder leaves. One `debug` line per eviction
                                   (`agentId`); stopped by the `idle sweep` shutdown step (dev:
                                   `stop accepting`). A rebuilt store has a new `timelineId`, so a
                                   client holding the old one gets a page, not `unchanged`.
    held-events.ts                HeldEvents<T> — hold/takeAll buffer of at most MAX_HELD_EVENTS (256)
                                   for a producer with no subscriber yet (one `onOverflow` call when
                                   the oldest is dropped); the Pi and mock sessions hold stream events
                                   and UI requests in it.
    session-recorder.ts           SessionRecorder — the ONE standing `session.subscribe` per attached
                                   session (see "Extension activity" below): records every provider
                                   event into the timeline + `agent_stream`, owns the echo matching,
                                   provider-started turns (claim + status), compaction rows and the
                                   session's queue copy (`queue_update` ids, echo carry-over). A compaction
                                   Pi starts on its own keeps the agent claimed `compacting` from its
                                   `started` row to its terminal row (`holdOpenCompaction`, also called when a
                                   turn's claim is released); a shake `compaction` row (`method: "shake"`) is
                                   never an open compaction and is skipped when the store already holds a row
                                   with its id.
    figure-store.ts               `show_figure`'s snapshot folders: path helpers (`figuresDir(home)`,
                                   `agentFiguresDir`), the two environment variable names the daemon gives Pi
                                   (`PI_STUDIO_FIGURES_DIR`, `PI_STUDIO_AGENT_ID`), `removeAgentFigures` (a deleted
                                   agent) and `sweepFigures` (the start-up sweep). The extension writes the files.
                                   A folder outlives its agent while another record lists the id
                                   in `figureSources` (`AgentManager.keepsFigures(id)`, which the
                                   delete path and the sweep's `hasAgent` both use).
    figure-store.test.ts
    agent-service.ts              AgentService — RPC handler wiring for agent operations;
                                   ensureSession / spawnOrResumeSession — the one spawn path;
                                   appendStreamEvent(agentId, timeline, event, streams)
                                   (sprint-074, subscribers from sprint-166) — the one
                                   append-to-timeline + `agent_stream` send path, used by
                                   `beginTurn`/`executeTurn`, the steer row (`session-operations.ts`)
                                   and by any operation that subscribes outside a turn
                                   (compaction): the event is appended, then serialised ONCE and
                                   sent to `streams.of(agentId)`; with no subscriber nothing is
                                   serialised (`JSON.stringify` is not called). Every `agent_stream`
                                   send site MUST go through it. Ephemeral
                                   branch (sprint-058): a `tool_call` with `partial` and every
                                   `queue_update` are sent with a daemon `timestamp`, no `seq`,
                                   and are never appended to the timeline (so never fetched); the
                                   one other send is `sendEphemeralStreamEvent`, to one session;
                                   ensureTimelineSeeded(agentId, manager, resolveClient) — ASYNC:
                                   seeds a store-less agent from `hydrateTimeline` (a promise: the Pi
                                   file is read in a worker thread), one read per agent at a time
                                   (`TimelineRegistry.seedOnce`); rejects when the read itself failed,
                                   leaving no store so the next call reads again;
                                   timelineFor({manager, resolveClient}, agentId) (sprint-150/task-001)
                                   — ASYNC; the one way to get a store to append to: seeds first, then
                                   get-or-create (used by `acceptPrompt`, so every turn — a prompt
                                   accepted while a seed is in flight waits for it, so history is in
                                   the store before the turn's first row — and `handleCompact`;
                                   `timeline-rpc.ts` seeds via `ensureTimelineSeeded`), so a send
                                   before any fetch after a restart keeps the history. Throws for
                                   an agent that is gone or archived (sprint-150/task-004), so an
                                   operation racing an archive or delete cannot bring the evicted
                                   store back; a turn still ending appends to the store object it
                                   holds, which nothing registers again (checked before and after
                                   the seed). A fetch for an archived
                                   agent still rebuilds from the Pi file (`ensureTimelineSeeded`).
    timeline-registry.ts          TimelineRegistry — the per-manager map of agentId ->
                                   AgentTimelineStore: get / getOrCreate / seed (no-op if present) /
                                   seedOnce (one async load per agent at a time; waiters share it;
                                   an evict or reset while it runs wins over its result) /
                                   isSeeding / evictIdle(isHeld, now) (drops stores unused for
                                   `TIMELINE_IDLE_EVICT_MS`; `AgentTimelineStore.lastUsedAt` is
                                   stamped by seed, append, page, replaceRows and `touch`) /
                                   reset / evict / size (sprint-150/task-004). Replaces the old
                                   module-global map in agent-service.ts. The agent record no longer
                                   has a `timeline` field (an old file that has one still loads: the
                                   schema is `.passthrough()`), and `ImportSessionResult` has no
                                   `timeline`.
    inline-image-instructions.ts  INLINE_IMAGE_INSTRUCTIONS — the short agent-facing instruction
                                   for markdown image rendering (task-006, sprint-045); bound at
                                   spawn time only (see its own header comment for the accepted
                                   limitation).
    file-link-instructions.ts     FILE_LINK_INSTRUCTIONS — the sibling instruction for markdown
                                   file-link rendering (sprint-051), same spawn-time-binding caveat.
    compose-system-prompt.ts      CAPABILITY_INSTRUCTIONS (ordered flag -> instruction list) +
                                   composeSystemPrompt(callerPrompt, supports) — generalizes the
                                   single-flag ternary `handleCreate` used to run into an
                                   N-capability, order-stable composition (sprint-051).
    provider-contract.ts          AgentClient / AgentSession interfaces (provider-neutral); the
                                   optional `onUiRequest`/`respondToUi` pair (sprint-066) is the
                                   generic provider UI channel — see "Extension UI" below.
                                   Optional `AgentClient.forkSession(source, entryId, {cwd,
                                   title})` / `forkMessages(source)` (sprint 188: branch or list a
                                   session file with no process) and `ForkError` (code
                                   `invalid_entry`). Optional
                                   `shakeSession(source, {agentId, home})` (sprint 191: manual
                                   context shake of a stored session, no process) and
                                   `ShakeError` (codes `not_shakeable`, `cap_exceeded`). Optional
                                   `hasBlockingChildProcesses?()` (idle reaper; true when the
                                   runtime has a child other than its own enabled stdio MCP
                                   servers or cannot tell; replaces the old `hasChildProcesses`)
                                   and `reloadResources?()` (live MCP reload; true when the
                                   runtime acked the hidden reload command handled).
    pi-home.ts                    resolvePiAgentDir(config) — the shared pi-home derivation, used
                                   by both the spawn path (provider-registry.ts, which re-exports
                                   it) and extensions/extensions-state.ts's effectivePiHomeKey /
                                   the CLI's `extensions list --local` (sprint-057/task-005).
                                   resolvePiAuthPaths(config) (sprint-055) derives auth.json/
                                   models.json from the same resolvePiAgentDir — the provider-auth
                                   RPC family's one intentional coupling to the spawn path.
                                   `~`-expands and resolves both non-default branches to an
                                   absolute path (against the daemon's own cwd) so every consumer
                                   derives the same directory for a `~`-prefixed or relative
                                   daemon.piHome/env override. effectivePiAgentDir(config, env)
                                   applies Pi's default fallback (resolvePiAgentDir, else the
                                   daemon's inherited PI_CODING_AGENT_DIR, else ~/.pi/agent) — used
                                   by piModelInputFiles and the MCP service/status runner.
                                   piModelInputFiles(config, cwd) lists the files a sessionless Pi
                                   answer is read from (agent dir's auth/models/settings.json +
                                   `<cwd>/.pi/settings.json`) for ModelCatalogue. Deliberately dependency-light (only
                                   node:os/node:path + files/resolve-path.ts) — extracted out of
                                   provider-registry.ts specifically so a pure-planning consumer
                                   never pulls in the real PiAgentClient/MockAgentClient runtime.
    model-catalogue.ts            ModelCatalogue + registerModelHandlers (both bootstraps) —
                                   `list_provider_models` and `resolve_default_model`; see
                                   "Model discovery" below.
    provider-auth/                Remote-driven Pi login flows over the WS (sprint-055) — see
                                   "Provider auth" below.
      pi-auth-runtime.ts          createPiAuthRuntime(paths) — lazy seam onto Pi's real
                                   ModelRuntime; listProviders/checkAuth(bounded)/login/logout.
      provider-auth-service.ts    ProviderAuthService — flow registry + AuthInteraction bridge;
                                   owns its SessionSubscriptions entry directly (see below);
                                   `close()` (shutdown step `login flows`) ends every flow.
      provider-auth-rpc.ts        registerProviderAuthHandlers — the five provider_auth_* RPCs
                                   plus provider_custom_save/remove (bootstrap.ts only), pure
                                   pass-through onto the services.
      custom-providers.ts         CustomProviderService — custom OpenAI-compatible providers:
                                   fetches <baseUrl>/models, read-modify-writes Pi's models.json,
                                   stores the key through Pi's own API-key login, and
                                   syncEndpoints() for the picker's refresh (see below).
    provider-registry.ts          ProviderRegistry — register/lookup AgentClient by provider id;
                                   re-exports pi-home.ts's resolvePiAgentDir for its existing
                                   import surface (provider-registry.test.ts's path-parity tests).
    session-operations.ts         Helpers: interrupt, steer/follow-up (through the queue copy's
                                   runner), update, resume, import.
    slash-command-operations.ts   SlashCommandOperationsService — RPCs for Pi built-in slash
                                   commands with a real Pi RPC equivalent (/session, /compact,
                                   /new, /resume, /clone, /name, /export, /model, /copy),
                                   command discovery (agent_list_commands_request, sprint-040),
                                   `agent_set_model_request`, and the thinking-level
                                   pair (agent_set_thinking / agent_thinking_levels,
                                   sprint-070/task-002). `handleFork`
                                   (sprint-188) creates a NEW idle agent record from the source
                                   file and spawns nothing; `handleForkMessages` reads the file
                                   — see "Fork creates a new session" below.
    fork-title.ts                 Pure `displayTitle(record)` (`labels.title ?? title ??
                                   basename(cwd)`) and `nextForkTitle(base, existingTitles)`:
                                   `<base> (Fork N)`, nested, N = max + 1 for that exact base
                                   (base matched literally). `fork-title.test.ts`.
    agent-list-entry.ts           The one projection of an agent record to the
                                   `list_agents_response.agents[]` entry, shared by
                                   `list_agents_request` and the fork answer.
    timeline-store.ts             TimelineStore — append/page/cursor the agent event log.
                                   One row per message, not per chunk (sprint-150/task-003):
                                   CONSECUTIVE `assistant_message`/`reasoning` events of one kind
                                   (and `messageId`) in one epoch merge on `append` into the last
                                   row (text grows in place via a NEW event object — the broadcast
                                   one is never mutated; a `final` chunk seals the row). Every
                                   other event is one row. `seq` stays per event (each chunk takes
                                   the next number; `append` returns that event's own
                                   `{epoch, seq, timestamp}`), a row covers `seq..seqEnd`.
                                   Cursors stay the base-10 string of a seq: `after c` → rows with
                                   `seqEnd > c`, `before c` → rows with `seq < c`, a row
                                   straddling `c` comes back whole; a page's `seqStart`/`seqEnd`
                                   are the lowest `seq` / highest `seqEnd` of its rows (so the
                                   workbench's `fetchedThrough` rule holds). An assistant item's
                                   `events` hold one merged event per row. A fetch during streaming
                                   returns the text so far. Rows from hydration are one event
                                   each (`seqEnd === seq`).
                                   The former truncateBeforeMessage (the dead rewind RPC's only
                                   caller) was removed in sprint-071/task-001.
                                   `id` (sprint-166/task-002): random per store (injectable
                                   `newId`), kept by `append` — a client compares it to know
                                   whether the seq numbers it holds still mean anything
                                   (restart). `lastSeq()` is the last
                                   row's `seqEnd` (`null` when empty). `TimelinePage.hasOlder`:
                                   the store holds a row before the page's first (`false` for an
                                   empty page). Rows are in memory only.
    timeline-rpc.ts               fetch_agent_timeline handler (async; seeds via ensureTimelineSeeded;
                                   a failed read is logged and answers an empty page, no store),
                                   answers `timelineId` (the store's id; `""` when there is no
                                   timeline) and `hasOlder`;
                                   rejects a `direction` other than `before`/`after` (absent =
                                   `after`). `timeline-store-equivalence.test.ts` pins the merged
                                   store against the per-chunk reference kept in the test.
    agent-ui/                     Extension UI bridge (sprint-066, swe/features/extension-ui-rpc.md)
                                   — see "Extension UI" below.
      agent-ui-service.ts         AgentUiService — wire-id minting, pending dialogs, retained
                                   surfaces, first-wins resolution, terminal-only sweeps.
      agent-ui-rpc.ts             registerAgentUiHandlers — agent_ui_respond_request /
                                   agent_ui_list_request (both bootstraps).
    agent-todos/                  Agent todos (sprint-079, swe/features/agent-todos.md) — see
                                   "Agent todos" below.
      agent-todos-service.ts      AgentTodosService — per-agent list + seq, dedupe, stream-driven
                                   reconcile, process-less list, seq-keeping sweep.
      agent-todos-rpc.ts          registerAgentTodosHandlers — agent_todos_list_request (both
                                   bootstraps; the flat response).
      todo-limits.ts              capAgentTodos — the provider-neutral id sort + 200-task / field /
                                   blockedBy caps, shared by the Pi adapter and the mock.
    manifest.ts                   ProviderManifest registry.
    structured-generation.ts      Daemon-side LLM-backed metadata generation (agent titles, commit
                                   messages, PR text, branch names) — `generate(task, opts)` tries
                                   `opts.candidates` in order, deterministic fallback if all fail.
                                   No `AgentSession` involved. See "Agent title generation" below.
    structured-generation-runtime.ts
                                   `createAgentTitleGenerator(paths, configuredCandidates)` — the
                                   one concrete `StructuredGenerationProvider` implementation,
                                   `ModelRuntime`-backed. See "Agent title generation" below.
    index.ts
    providers/
      pi/
        agent.ts                  PiAgentClient — spawns pi --mode rpc, manages session; also
                                   implements the generic UI channel (`onUiRequest`/`respondToUi`) —
                                   translates raw `extension_ui_request` events and stamps
                                   `extension_ui_response` replies (sprint-066, see "Extension UI"
                                   below); PI_CAPABILITIES.supportsExtensionUi: true. Also the
                                   agent-todos channel (`onTodos`/`readTodos`, client `readTodos`;
                                   sprint-079, see "Agent todos"); PI_CAPABILITIES.supportsTodos: true.
        event-mapper.ts           Maps raw Pi JSONL events → AgentStreamEvent (`message_end`: a
                                   `user` message → `user_message`, a `custom` message with
                                   `display` → `custom_message`; tool calls → `mapToolCall`, the
                                   built-ins by name, any other tool → the generic `tool` kind; an
                                   `entry_appended` carrying a `pi-studio-shake` marker → the shake's
                                   completed `compaction` row via `shake-divider.ts`).
        threshold-compaction-gate.ts  createThresholdCompactionGate — the raw-frame filter `PiAgentSession`
                                   runs before the mapper: holds every `threshold` `compaction_start` until the
                                   maintenance extension's `extension_ui_request` `setStatus` marker
                                   (`pi-studio-maintenance`, `cancel` | `proceed`) arrives, drops a cancelled
                                   start with its `compaction_end {aborted}`, releases the rest, and always
                                   consumes the marker (it never reaches the UI channel). See "Automatic
                                   maintenance". Constants mirror `builtin-extensions/maintenance.ts`.
        shake-divider.ts          shakeDividerEvent(entryId, data) — the completed shake `compaction` event of a
                                   `pi-studio-shake` marker (`reason: "threshold"` when `auto`), shared by the
                                   mapper (live `entry_appended`) and `session-hydration.ts`.
        maintenance-events.test.ts  Captured real-Pi frames (trimmed) through the gate, the mapper and a real
                                   `PiAgentSession` + `AgentService`: live auto divider, dropped cancels, kept
                                   real compactions, busy until `compaction_end`.
        message-content.ts        textOf / imagesOf / customMessageEvent — the content-block helpers
                                   the mapper and `session-hydration.ts` share (`stripAnsi`, no
                                   empty `text`).
        tool-arguments.ts         trimJson (80 KiB total / 8 KiB per string, `ArgumentsCut`
                                   records) and pickImages (≤ 4 images, ≤ 512 KiB each, the rest
                                   counted in `imagesOmitted`) for the generic `tool` kind.
        tool-output-coalescer.ts  createToolOutputCoalescer (sprint-058) — per-callId partial
                                   `tool_call` throttle for `PiAgentSession.emit()`; exports
                                   PARTIAL_MIN_INTERVAL_MS (200) and PARTIAL_OUTPUT_CAP_BYTES
                                   (65536); injected clock/timers for tests.
        builtin-extensions/       The daemon's own Pi extensions, loaded into every session with `-e`
                                   (see "Timeline figures"): `figures.ts` (`show_figure`), `maintenance.ts`
                                   (automatic shake / summary / threshold governance, see "Automatic maintenance";
                                   also registers the hidden `pi-studio-reload` and `pi-studio-refresh-models` commands),
                                   `paths.ts` (`builtinExtensionPaths`: both files, beside the module on Node, in the
                                   version folder in the binary), tests beside them (`maintenance.pi.test.ts` runs
                                   the real Pi against a local scripted provider). `shake/text.ts`: pure context-shake text helpers
                                   (block ranges, structural compaction, placeholder formatters; omp port, imports
                                   only `node:` and relative files). `shake/regions.ts`: pure region collection and
                                   scoring over a Pi branch (`projectBranch` applies the latest compaction boundary and
                                   latest `context_edit` per entry, `collectRegions` yields tool-result / tool-exchange /
                                   block regions with `deadWeight` `useless` (empty or failed result) or `superseded`,
                                   `scoreRegions` ranks them in [0, 1]; imports Pi types only). `shake/presets.ts`:
                                   `MANUAL_PRESET` (omp aggressive), `AUTO_PRESET` (omp default).
                                   `shake/plan.ts`: `planShake(entries, preset, estimate, {spillPath, targetTokens?})`
                                   returns `{items, drafts, tokensBefore, tokensAfter, savedTokens}` — items are the
                                   regions for the spill file (numbered from 1), drafts one cumulative `context_edit`
                                   per entry (an exchange collapse yields two); empty when nothing qualifies or the
                                   saving is under `minSavings`. A region is elided only when its placeholder is
                                   smaller than it (and than its compaction); `savedTokens` is the signed sum.
                                   Expanded `/skill:` blocks and a block followed by its compaction footer are never
                                   regions. `shake/index.ts` re-exports the public surface.
        rpc-transport.ts          Spawn + JSONL RPC transport (stdin/stdout): per-request timeouts,
                                   `close()` SIGTERM→SIGKILL, UTF-8 decoding across chunks;
                                   `pid` of the spawned process. A spawn `ENOENT` names the
                                   working folder when it is missing (`the folder '<cwd>' does
                                   not exist …`), else reports the command as not on PATH.
        child-processes.ts        createBlockingChildProcessCheck — direct children from pgrep+/proc
                                   (Linux), ps (macOS), behind `hasBlockingChildProcesses`. Enabled
                                   stdio MCP servers do not block reaping: preserves empty argv
                                   elements, recognizes npm's rewritten `npm exec ...` title and
                                   no-argument shebang scripts with interpreter flags; unknown
                                   children keep the process. Interpreter flags are checked per
                                   interpreter: shells allow -e/-eu/-p, but never inline -c/-ec.
                                   `npx-process-title.ts` mirrors npm 11's
                                   option boundary (boolean/value/shorthand/=), positional redaction
                                   and ps title form. Recheck on npm changes; no runtime npm import
                                   or process spawn, and never log titles/arguments.
        session-hydration.ts      hydrateTimelineFromSessionFile — rebuild a timeline by reading
                                   Pi's own on-disk JSONL session file (no live process needed);
                                   `readTodosFromSessionFile` (throws on an unreadable file). The
                                   daemon never calls them on its event loop: `session-file-*` do.
        session-hydration.test.ts
        session-fork.ts          `forkSessionFile` / `forkMessagesOfFile` (sprint 188): MIRRORS the
                                   file logic of Pi's `fork()` (`agent-session-runtime.js`) without
                                   a process — `SessionManager.open(file, dirname(file), cwd)`,
                                   `createBranchedSession(parentId)`, `appendSessionInfo(title)`.
                                   Runs in the session-file worker. `session-fork.test.ts` uses
                                   real temp JSONL files.
        session-shake.ts         `shakeSessionFile` (sprint 191) + `SHAKE_MARKER_TYPE`
                                   (`pi-studio-shake`, imported by session-hydration.ts and
                                   event-mapper.ts): MIRRORS
                                   Pi's `context_edit` storage — `planShake(MANUAL_PRESET)` over
                                   `SessionManager.open(file).getBranch()`, `writeSpill` first,
                                   one `appendContextEdit` per edit, `appendCustomEntry` marker
                                   last; nothing written when nothing is eligible. Runs in the
                                   session-file worker. `session-shake.test.ts`: real temp JSONL.
        session-file-protocol.ts  Request/response of the session-file worker (`rows` | `todos` |
                                   `fork` | `fork_messages` | `shake`, matched by `id`) and the
                                   async `answerSessionFileRequest` (the functions above; an
                                   `ok:false` answer, with the error's `code` for a `ForkError`
                                   or `ShakeError`).
        session-file-worker.ts    The worker thread's entry: answers every request through
                                   `answerSessionFileRequest`. In the single binary it is an extra
                                   entry of `scripts/build-binary.mjs` (found at
                                   `PI_STUDIO_SESSION_WORKER`, a build-time define).
        session-file-reader.ts    SessionFileReader — the daemon's one reader (features/
                                   daemon-performance.md § C1): `readRows(file)` (`[]` for a missing or
                                   damaged file) and `readTodos(file)` (rejects for an unreadable
                                   one); the worker starts on the first request, ends after
                                   `SESSION_FILE_WORKER_IDLE_MS` (30 s) without work and at
                                   `close()` (shutdown step `session files`); requests for the same
                                   kind and file in flight share one read; a worker that dies
                                   rejects what it held and the next request starts a new one.
                                   `spawn` is injectable (`startInlineSessionFileWorker` answers on
                                   the calling thread: what `PiAgentClient` defaults to, since a
                                   worker thread cannot load TypeScript sources; the daemon passes
                                   its own reader through `resolveProviderClient`'s
                                   `sessionFiles`). `session-file-worker.test.ts` runs the real
                                   thread from `dist/` (skipped until `build:server` ran).
        todos.ts                  MIRRORED rpiv-todo internals (sprint-079): isTodoDetails,
                                   replayTodosFromBranch, toAgentTodos, todoDetailsFromFrame.
        todos.test.ts
        todos-wiring.test.ts
        transport-errors.test.ts
        pi-adapter.test.ts
      mock/
        mock-provider.ts          MockAgentClient — in-process stub, no credentials needed;
                                   `#ext …` recipes and idle activity (`extDelayMs`, dev option
                                   `mockExtDelayMs`, default 1000 ms);
                                   `MockAgentSession.emitUiRequest`/`uiResponses` (sprint-066) let
                                   tests script the generic UI channel with no `pi` process;
                                   `hasBlockingChildProcesses()` answers `false`.
                                   `emitTodos`/`readTodos` + `#todo …` recipes (sprint-079).
        todo-script.ts            Pure `#todo` recipe parser + builders (dev daemon).
        todo-script.test.ts
        ext-script.ts             Pure `#ext` recipe parser + builders (sprint-169): custom / inject /
                                   idle / early / help.
        ext-script.test.ts
        ext-recipes.test.ts       The `#ext` turns and idle timers through `MockAgentSession`.
        ask-script.ts             Pure `#ask` recipe parser, the question sets and a copy of rpiv-ask-user-question
                                   2.16.0's RPC walk (`runAskWalk`, `buildAskEnvelope`), `replayAskWalk` (scripted
                                   replies → the dialogs raised, result, envelope) and `askStartEvent`/`askEndEvent`
                                   (sprint 172): default / one / cut / big / two / help.
        ask-script.test.ts
        ask-recipes.test.ts       The `#ask` turns (dialogs awaited in order, `#ask two` interleaving, interrupt)
                                   through `MockAgentSession`.
        tool-script.ts            Pure `#tool` recipe parser + `toolScriptEvents` builders
                                   (sprint-058, dev daemon): shell / empty / ext / help.
        tool-script.test.ts
        stream-script.ts          Pure `#stream` recipe parser + `streamScriptEvents` builders
                                   (sprint-083, dev daemon): reasoning / fail / error / long / svg / help.
        stream-script.test.ts
        figure-script.ts          Pure `#figure` recipe parser + `figureScriptEvents` builders (sprint 179): default /
                                   live / png / many / wide / missing / bad / help; writes the snapshots a recipe claims.
        figure-script.test.ts
        mock-provider.test.ts

  test-support/
    answer-then-run.ts            `agentCalls(service, getSessions?)` → `{create, send, createSettled,
                                   sendSettled}`: calls `handleCreate` / `handleSendPrompt` and runs the
                                   `afterReply` hooks after the answer, as `routeTextFrame` does
                                   (the `*Settled` forms also await `service.turnSettled`).
                                   `answerThenRun(call, onAnswer?)` is the underlying runner.
    wire-answers.ts               `createdAgentId(answer)`: the typed `payload.agentId` of a
                                   `create_agent_response` frame, for e2e tests.
    daemon-test-client.ts         Shared raw-`ws` test client (sprint-083): `connectTestClient(port,
                                   {clientType?, appVersion?, capabilities?})` → `{ws, frames, status,
                                   send, rpc, rpcFrame, subscribeStream, waitFor, close}`;
                                   `subscribeStream(agentId, limit?)` subscribes the connection to an
                                   agent's `agent_stream` frames (a connection gets none before it
                                   does); `listeningPort(server)`,
                                   `messageOf(frame)`, `WireFrame`. Compiled into `dist` (so the
                                   recorder script can import it) but not exported from the barrel.
    stream-sink.ts                `noStreams()` (an `AgentStreamSubscriptions` nobody watches) and
                                   `watchAllStreams(onEnvelope?)` (one fake session subscribed to
                                   every agent, parsed envelopes in send order) for service tests
                                   that construct `AgentService` / `SessionOperationsService` /
                                   `SlashCommandOperationsService` with the required `streams` dep.
    recording-logger.ts           `recordingLogger()` → `{logger, lines}`: a `Logger` that records every line (children share the list).
    update-check-rig.ts           `updateCheckRig()` → `{seams, clock, registry, asked}`: `updateTestSeams` for the daemon tests of the
                                   check on connect (a clock and a release channel the test moves, the other probes answered as an
                                   updatable npm install; `asked.count` = asks of the channel).
    fake-process-host.ts          `fakeProcessHost()`: a `ProcessHost` that records handlers and exits instead of touching `process`.
    process-probe.ts              Real-process probes for tests: `isAlive` (zombies count as dead), `readPid`, `killQuietly`, `commandOf`, `descendantsOf`.
    fake-python-seams.ts          `fakePythonSeams({ python3? })` → `PythonSeams` over fakes for daemon tests (no download, no
                                   process; `spawned` records each by kind `probe|venv|install|check`, `handlers` says what each does —
                                   default a clean success — and `host.which` answers `python3`); `FakePythonProcess` lives until
                                   the test or a signal ends it.

  ws/
    ws-server.ts                  WebSocketServer — upgrade, handshake (hello/status), sessions;
                                   `maxPayload` MAX_FRAME_BYTES, hello timeout (1008), liveness
                                   pings (`liveness.ts`).
                                   `stopAccepting()` answers later upgrades `503`; `close()` stops
                                   the pings, closes every socket with 1001 and terminates any still
                                   open after `SOCKET_CLOSE_GRACE_MS` (1 s).
    limits.ts                     HELLO_TIMEOUT_MS (10 s), PING_INTERVAL_MS (30 s), MAX_FRAME_BYTES
                                   (32 MiB), MAX_INFLIGHT_REQUESTS (64), MAX_SEND_QUEUE_BYTES (16 MiB).
    liveness.ts                   watchLiveness — the protocol-ping sweep of the direct sockets;
                                   terminates one that showed no life since the previous ping.
    session.ts                    Session — per-connection state, send()/sendText()/sendBinary() behind the
                                   MAX_SEND_QUEUE_BYTES cut-off, capability checks; read-only
                                   connection metadata `connectedAt`, `appVersion` (hello), `remoteAddress`
                                   — never persisted.
    router.ts                     HandlerRegistry + frame router (dispatch session messages; at most
                                   MAX_INFLIGHT_REQUESTS running per session);
                                   `registry.stopAccepting()` makes every later request an
                                   `rpc_error` `shutting_down`. `RpcError(code, message)`: a
                                   handler throws it to answer `rpc_error` with that specific
                                   code (fork: `not_found`, `busy`, `not_forkable`,
                                   `invalid_entry`); any other throw stays `handler_error`.
    session-subscriptions.ts      SessionSubscriptions — per-session subscription registry,
                                   disposes all subscriptions on socket close (the daemon's single
                                   instance also holds the `agent_stream:<agentId>` entries of
                                   `AgentStreamSubscriptions`).
    capability-store.ts           CapabilityStore — persist client capability flags by clientId.
    index.ts

  http/
    http-server.ts                HTTP server: `/api/health` and the Host allowlist; everything else is 404.
                                   `closeHttpServer(server)` stops listening and closes idle and active
                                   connections instead of waiting for them. A connection that never
                                   finishes its request headers is closed after `HELLO_TIMEOUT_MS`.
    host-allowlist.ts             Host header validation (prevents DNS rebinding).
    index.ts

  auth/
    password-auth.ts              PasswordAuth — bcrypt check + WS subprotocol bearer token.
    index.ts

  config/
    daemon-config.ts              DaemonConfig — env + config.json merge, listen/home/password/…;
                                   ConfigUnreadableError, readRawConfig (a damaged file is never read as {}).
                                   `agents.idleTimeoutMinutes` (default 20) / env
                                   `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES`.
                                   `daemon.python.managed` (default true; the managed-Python off switch) /
                                   env `PI_STUDIO_MANAGED_PYTHON` (`false`/`0` off; env wins over the file).
    project-config.ts             Per-project config (.pi-studio/config.json).
    index.ts

  persistence/
    entity-schemas.ts             Zod schemas for all persisted entities (passthrough, optional).
    entity-stores.ts              load*/save* functions — JSON file I/O per entity type; every loader
                                   takes the daemon `Logger` (a damaged file is set aside and logged;
                                   a registry keeps its valid records; `loadAllAgents` skips an entry it cannot read).
    atomic-store.ts               atomicWriteJson (temp, fsync, rename; one write per path at a time),
                                   loadStore (damaged file set aside), quarantineFile.
    index.ts

  python/                         The managed Python for the Science pack (features/managed-python.md; sprint 181).
    install-state.ts              Install state and the load-safety decisions (L1, L11, § Retries); `now` and `isAlive`
                                   are injected, so no clock and no process. `readState(dir, logger)` /
                                   `recordAttemptStart` / `recordResult` (over the pure `withAttemptStart` /
                                   `withResult`) for `python/state.json`: per `setId`, `attempts`, the last
                                   `startedAt`/`endedAt` and `result`; written before the first download; an attempt
                                   with no result reads as `interrupted`; an unreadable file is set aside (`loadStore`)
                                   and reads as no attempts. `mayAttempt(state, setId, reason, now)`: the retry table
                                   (`offline`/`interrupted` three attempts, 1 h then 24 h after the previous start;
                                   `install_failed`/`no_space`/`checksum_mismatch` manual only; `unsupported_platform`
                                   never), the 10 min floor between automatic starts and 60 s after an end for a
                                   manual one (both over every set; a new `setId` counts from none); denied → the
                                   recorded failure + `retryAt`. `readLock(dir, isAlive)` (live pids or `null`;
                                   `ManagedPython` hands it an `isAlive` that answers `false` for its own pid) /
                                   `writeLock` / `removeLock` for `install.lock`; `hostBusy({ load1, cpus,
                                   availableBytes })`.
    install-state.test.ts         Each retry-table row with restarts between attempts (state re-read from disk), a
                                   daemon restarting every 5 s (three attempts in two days), ten manual retries in a
                                   minute (one start), the floors, a new set, the state file (set aside, atomic), the
                                   lock with live and dead pids, `hostBusy` boundaries.
    python-set.ts                 The pinned set: `UV_VERSION` + `UV_ARCHIVES` (per `PythonTarget` — `linux-x64|
                                   linux-arm64|darwin-arm64|darwin-x64`, the binary's release target names — the
                                   static musl uv archives on Linux: `{ url, sha256, entry }`, hashes from the
                                   release's `.sha256` files), `PYTHON_VERSION` (an exact CPython 3.13.x that
                                   that uv release knows for all four targets), `MIN_GLIBC`, `computeSetId(parts)` /
                                   `buildPythonSet(lockText)` (`setId` = 16 hex of the SHA-256 over every part; the
                                   lock's comments and blank lines are left out, so editing its header does not
                                   rebuild environments), `lockPath(runtime?, moduleUrl?)` (beside the module on
                                   Node, `BINARY_LOCK_PATH` = `python-set/requirements.lock` beside the binary),
                                   `pinnedPythonSet()` (reads the lock once), `targetFor(platform, arch)`
                                   (`binaryTarget` narrowed to the four). The doc comment has the regeneration
                                   command and the uv macOS floor (13, as Bun's).
    requirements.lock             numpy, pandas, Matplotlib and their dependencies, a hash on every file, no RDKit;
                                   one lock for all four targets (resolved per target with `uv pip compile
                                   --python-version 3.13 --generate-hashes --no-build`, byte-identical; the header
                                   has the command). Shipped by `scripts/copy-assets.mjs` (`dist/python/`, so the
                                   npm package's `dist` has it) and `scripts/build-binary.mjs`'s `SERVER_DATA_FILES`
                                   (the version folder's `python-set/`). Not TypeScript: `tsc` does not emit it.
    python-set.test.ts            Every target's uv URL/hash shape, the lock's three packages + a hash on every
                                   requirement + no RDKit, `setId` changing with each part, `lockPath`, `targetFor`.
    managed-python.ts             `ManagedPython` — the installer (`ensure(reason)`, `status()`, `onChange`, `remove()`,
                                   `stop()`); every effect comes in as a seam (`download`, `spawn`, `clock`, `host`,
                                   `isAlive`; the production ones are in managed-python-system.ts). `ensure` is
                                   single flight (callers share one pass) and walks: removing → off → ready (`current`
                                   links to `envs/<setId>` and `.complete` exists; a manual pass re-runs the import
                                   check and rebuilds on failure) → a live `install.lock` (`installing`, nothing
                                   started) → `mayAttempt` → the probe (`python3` with numpy, pandas and matplotlib
                                   = `host`; cached per process, asked again on manual) → platform (`targetFor`,
                                   glibc ≥ `MIN_GLIBC`, else `unsupported_platform`) → free space ≥ 1 GiB
                                   (`no_space`) → `hostBusy` (bootstrap only; `host_busy`, not an attempt) → the
                                   attempt. `state.json` and `install.lock` are written before the download; the
                                   steps are `tool` (pinned uv: download to `tmp/`, hash, `extractTarGz`, move to
                                   `uv/<version>/`), `python` (`uv venv --no-project --managed-python`) and
                                   `packages` (`uv pip install --require-hashes --no-build` of the lock), then an
                                   import check, `.complete`, an atomic `current` switch and pruning of older
                                   `envs/*`, `uv/*`, `tmp/`. Limits: probe 10 s, check 60 s, each step 10 min, a
                                   pass 20 min, SIGTERM to the group then SIGKILL after 5 s, a process that
                                   survives it is abandoned (cleanup skipped, lock kept). uv runs with
                                   `UV_NO_BUILD`, 2 downloads, 1 install/build, 30 s HTTP timeout, 2 retries,
                                   no config, cache/interpreters/`TMPDIR` under `python/`, niceness 19, the
                                   daemon's environment minus `UV_*` and `PYTHON*` settings. A failure removes
                                   `envs/<setId>` and `tmp/` once, records the result, releases the lock and
                                   answers `failed` with the last ≤ 4096 chars of redacted output, a `command` to
                                   run by hand and an ISO `retryAt`. `remove()` aborts the flight and deletes
                                   `python/`, keeping the attempt record in memory (so deselect/reselect cannot
                                   reset the count; earlier successes only keep the 10 min floor). `stop()` stops
                                   the running uv and records nothing. `PythonStatus` follows the spec
                                   (`host|installing|ready|failed|off`); the wire carries it as it is (`extensions/wire.ts`
                                   spreads it onto the protocol's `prerequisiteStateSchema`, which has the same members).
    python-path.ts                `PYTHON_ENV` (`PI_STUDIO_PYTHON`) and `managedPythonPath(home)` (`<home>/python/current/bin/python`,
                                   the path `ready` reports); a leaf module, so the provider registry need not load the installer.
    managed-python.test.ts        Fake clock, fake processes and a real temp home: the branches that start
                                   nothing, the probe, the floors, a full install and its order, a new set,
                                   every failure reason with cleanup, the time limits and abandoned processes,
                                   one pass for concurrent callers, restarts, `remove()`/`stop()` and toggle loops.
    managed-python-system.ts      The production seams: `systemSeams(env)`, `spawnGroup` (own process group,
                                   `os.setPriority`, output tail ≤ 64 KiB from a whole token, group `signalGroup`),
                                   `createUvDownload` (over `downloadAsset`, 5 min cap, caller abort),
                                   `systemHost` (load/CPUs/memory, `statfs`, `which`, glibc from the process
                                   report or `getconf`), `systemClock`.
    managed-python-system.test.ts Real children: group kill reaches a grandchild, niceness, output tail, a
                                   hash mismatch, abort, and a whole install over a shell-script uv.

  extensions/                     Preinstalled-extensions sync (features/preinstalled-extensions.md).
    pi-source.ts                   ParsedSource/parseSource/identityOf/splitGitRef — pure Pi source
                                    parsing (`npm:`/`git:`), no server-version import so it loads inside
                                    the compiled binary; shared by curated-packs, sync-planner, resources
                                    and runtime/pi-overrides.
    curated-packs.ts               CURATED_PACKS manifest + selectEntries +
                                    `prerequisitesOf(catalog, slug)` (a pack's `prerequisites`: `science` lists
                                    `python`) + `PREREQUISITE_TITLES` +
                                    the checkCatalogInvariants guard (unpinned, disjoint identities,
                                    stable slugs, addedIn <= SERVER_VERSION, no placeholders).
    extensions-state.ts            extensions-state.json store (offered/failures/lastSync per
                                    pi-home) + effectivePiHomeKey — the state key, kept
                                    byte-identical to a spawned agent's PI_CODING_AGENT_DIR via
                                    agent/pi-home.ts's resolvePiAgentDir; readPiSettingsPackages —
                                    the settings.json reader, shared by ExtensionsService (daemon
                                    path) and the CLI's `extensions list --local`.
    sync-planner.ts                planSync — pure three-way merge (manifest x state x pi's live
                                    settings.json) → SyncPlan. No I/O; the one code path behind
                                    both "what sync would do" and "what ExtensionsService.describe()
                                    reports". Never plans an install over an identity already in
                                    settings.json, even one never `offered` — `pi install` would let
                                    pi's own settings-merge rewrite a pre-existing user entry in
                                    place. attachLastErrors(entries, state) — attaches each entry's
                                    last recorded failure (DescribedEntry), shared by
                                    ExtensionsService.describe() and the CLI's `--local` path.
                                    describeUnselected — `not_selected`/`left_installed` entries
                                    for catalog packs that are not selected (read-only).
                                    planRemovals — the removal half of a selection sync (removals /
                                    kept / forget for the dropped packs; same status rule as
                                    planSync via one shared helper); settingsHasIdentity.
    wire.ts                        toExtensionPackInfoList(catalog, entries, prerequisites?) — the ONE mapping from
                                    DescribedEntry[] to the wire's ExtensionPackInfo[] shape
                                    (task-001), shared by extensions-rpc.ts and the CLI's `--local`
                                    path so the two can never render different data for the same
                                    state. Total EntryStatus->wire-string map (build error if
                                    either side gains an unhandled value). Redacts `source`,
                                    `identity` and `lastError.message` on the way out, so text an
                                    earlier version stored unredacted never reaches a client.
                                    `prerequisites` (`DescribedPrerequisite[]` per slug) become the pack's
                                    `prerequisites` (`{ id, title, ...PythonStatus }`); a pack without any
                                    has no field.
    sync-executor.ts               executePlan — spawns `pi install <spec>` per planned action via
                                    the required InstallSpawn seam (no default: callers pass
                                    `InstallProcesses.spawn` or a fake); one package failing never
                                    aborts the run; state persisted after every action. With
                                    `deps.removals` (a RemovalPlan, selection syncs only) it first
                                    forgets records, names `kept`, then spawns `pi remove
                                    <installedSpec>` per removal BEFORE the installs (a non-zero
                                    exit with the identity absent from settings.json is a success);
                                    SyncReport gains `removed?`/`kept?`, failures gain `action`
                                    (`install`|`remove`), reasons gain `remove_failed`. An aborted
                                    `signal` (shutdown) stops the loop, does not record the package
                                    the kill interrupted and rejects with the abort reason. Also
                                    updateInstalledExtensions — bundled `pi update --extensions`
                                    through the same seam/env (the self-update pipeline's step, 180 s;
                                    `ExtensionsService.update()` passes 600 s).
                                    Nothing credential-bearing leaves a failure: the stderr tail
                                    (last 2 KiB), a thrown error's text, the logged and stored
                                    `source` and the report's identity/source go through
                                    `redactSource` (redacted BEFORE the tail is cut). The state key
                                    and `installedSpec` stay verbatim (the planner compares them
                                    byte for byte; they come from the bundled manifest).
                                    `SyncReport.prerequisites?` (`{ id, state, reason? }[]`) is filled by
                                    ExtensionsService's Python step, not by `executePlan`.
    install-processes.ts           InstallProcesses — the production InstallSpawn (`spawn`: child
                                    via `tree-kill`, bounded stdout tail (16 KiB) and stderr tail
                                    (64 KiB; a cut tail drops its leading partial token so no
                                    credential is left split), settles on `close` so the last
                                    output is never lost) plus a
                                    registry of the live children. `stop()` refuses new children,
                                    SIGTERMs each tree, SIGKILLs what is alive after `graceMs` (2 s;
                                    warn `an install process ignored SIGTERM: killed`) and resolves
                                    when all exited. `shuttingDownError()` is the rejection every
                                    queued or refused install gets. Each ExtensionsService and
                                    ResourceService owns one (an injected `spawn` bypasses it); a
                                    child started outside it (the update helper) is not touched.
    extensions-service.ts          ExtensionsService — orchestration only: reads settings.json +
                                    state, calls the planner/executor, persists lastSync, logs the
                                    summary line, persists a pack selection (setSelectedPacks,
                                    which resolves to the packs it dropped). `sync(reason, dropped)`:
                                    `dropped` feeds planRemovals for `selection` only. `update()`:
                                    `pi update --extensions` (600 s), `{ok, error?}`, never
                                    throws for a failed pi. In-process mutex (createLimiter(1))
                                    serializes sync() and update() calls (`syncInProgress` covers
                                    both); inside it each takes the daemon-wide `piPackagesLock`
                                    dep, shared with ResourceService. configPath dep (defaults to
                                    <home>/config.json). `installSpawn` is the spawn its installs
                                    run through (the update pipeline reuses it); `close()` aborts
                                    the sync in flight and the queued ones, stops the install
                                    children and waits for the mutex.
                                    `onChanged(reason)` dep (bootstrap.ts wires it to an
                                    `extension_packs_changed` broadcast to every active session,
                                    ): fires `"selection"` once a selection is
                                    persisted (setSelectedPacks; not when config.json is
                                    unreadable), `"sync"` after EVERY sync ends (noop/skipped/
                                    bootstrap included) and `"update"` after every update, AFTER
                                    the mutex is released, so a re-list
                                    sees the true `syncInProgress`; not after a sync refused by
                                    close(). A throwing hook is logged, never propagated. A set
                                    request therefore pushes selection then sync before its answer.
                                    bootstrap.ts also pushes `skills_changed` (`"external"`) after
                                    every ended sync (the boot one included) and update: it can change
                                    the skills a package brings. It then calls
                                    `ResourceService.reconcileCategories()` (K5, below), which it also
                                    calls once at start on its own, whatever `autoSync` says (K19).
                                    Python prerequisite (dep `python`, a `PythonPrerequisite`: the `ManagedPython`
                                    slice `ensure|onChange|remove|status|stop`; absent in the CLI and most tests).
                                    `sync()` runs its packages step under `piPackagesLock`, then, outside the lock
                                    and inside the mutex (the answer waits for the install; `syncInProgress`
                                    covers it), `ensure(reason)` while a selected pack lists `python`, else
                                    `remove()`; only with autoSync on or for `manual`. The report's `outcome` ignores
                                    it (`SyncReport.prerequisites`). `python.onChange` → `onChanged("prerequisite")`
                                    (none after `close()`). A `bootstrap` pass that finds `host_busy` looks again
                                    `HOST_BUSY_LOOK_MS` (10 min) later, `HOST_BUSY_LOOKS` (6) times at most, one
                                    `clock.after` timer; a look runs only the Python step (under the mutex, no
                                    package install) and ends in one `prerequisite` notification; any later pass
                                    or `close()` cancels it. A `selection` sync that leaves no pack listing
                                    python calls `remove()` at once, before it queues, so it stops an install in
                                    flight (the pass calls it again; idempotent). `describe()` adds `prerequisites`
                                    (per selected pack) from `python.status()` only: a list request never starts a
                                    process. `close()` also cancels the look and calls `python.stop()`.
    extensions-rpc.ts              registerExtensionsHandlers — extension_packs_list_request /
                                    extension_packs_set_request / extensions_update_request
                                    (bootstrap.ts only). Thin: maps ExtensionsService.describe()/
                                    sync()/update() to wire types via wire.ts; never re-derives a
                                    status outside the planner.
                                    `describe().prerequisites` goes to wire.ts with the entries.
    index.ts                       Public re-export barrel for the PURE planning surface only
                                    (curated-packs/sync-planner/extensions-state/wire) — deliberately
                                    excludes extensions-service.ts/sync-executor.ts (orchestration,
                                    process spawning). This is what `src/index.ts` re-exports as part
                                    of `@av-pi-studio/server`'s public surface, and what the CLI's
                                    `extensions list --local` (sprint-057/task-005) imports.

  viewers/                        Viewer settings — per-viewer enable/disable state.
    viewer-settings-state.ts       viewer-settings.json store: viewerSettingsPath/
                                    loadViewerSettings(home, logger) (a damaged file is set aside, then
                                    an empty document — deliberately NOT extensions-state.ts's "unreadable"
                                    sentinel)/saveViewerSettings + the pure applyViewerSettingsPatch merge.
    viewer-settings-rpc.ts         registerViewerSettingsHandlers — viewer_settings_get/_set,
                                    serialized read-modify-write, broadcasts viewer_settings_update
                                    to every active session (including the caller) before
                                    answering.

  context/                        Context settings — daemon-wide automatic-compaction policy.
    context-settings-state.ts      context-settings.json (0600, temp+rename): contextSettingsPath/
                                    loadContextSettings (defaults under the file; damaged file set aside)/
                                    saveContextSettings + the pure applyContextSettingsPatch merge;
                                    CONTEXT_SETTINGS_ENV ("PI_STUDIO_CONTEXT_SETTINGS").
    context-settings-rpc.ts        registerContextSettingsHandlers — context_settings_request/_set_request
                                    (partial merge; out-of-range → rpc_error invalid, nothing written),
                                    broadcasts context_settings_update to every active session before
                                    answering. Registered in bootstrap.ts and dev-bootstrap.ts.

  terminal/
    terminal-manager.ts           TerminalManager — PTY lifecycle, slot assignment, binary broadcast.
                                  `killAll()` is async: it resolves when every shell has exited,
                                  SIGKILLing one that ignores SIGTERM after `killGraceMs` (2 s).
    pty-backend.ts                PtyBackend — NodePtyBackend (`node-pty`, loaded by a conditional top-level
                                  `import()`: never under Bun, `undefined` → ChildProcessPtyBackend
                                  fallback if the native binding fails), `createDefaultPtyBackend()`
                                  (Bun → BunPtyBackend, else Node); injectable for tests.
                                  `PtyProcess.kill(force?)`: SIGTERM, or SIGKILL of the tree when forced; the tree is signalled
                                  first and the shell itself only in `killTree`'s `then` (a shell that dies
                                  first reparents a `nohup` job out of the walk, and it outlives the daemon).
    bun-pty-backend.ts            BunPtyBackend — `Bun.spawn(…, { terminal })` real PTY under Bun, with a
                                  local minimal Bun type declaration (no @types/bun) and `isBunRuntime()`;
                                  `resolveExecutable`/`killTree` are injected (no runtime import of
                                  pty-backend.ts). Same env as node-pty (TERM=xterm-256color, PWD=cwd).
                                  Checked under Bun only: `npx bun test
                                  packages/server/bun-tests/bun-pty-backend.bun_test.ts` (outside `src/`
                                  and Vitest's globs).
    screen-buffer.ts              ScreenBuffer — xterm/headless grid, backs `capture()` only. Imports the
                                  xterm packages' ESM builds by deep path (`*.mjs`, no `createRequire`).
    xterm-esm.d.ts                Ambient typings for those two deep ESM paths (re-export the packages' own).
    terminal-rpc.ts               RPC handlers: create/list/rename/subscribe/input/kill/capture +
                                  the binary Input/Resize frame handler (resize is binary-only).
    index.ts

  projects/
    workspace-registry.ts         WorkspaceRegistry + ProjectRegistry — open/list/archive; one lock per registry.
    open-project.ts               open_project RPC — resolve git remote, create workspace record.
    git-operations.ts             Git shell helpers (status, branch, commit, diff, …).
    git-detect.ts                 Detect git root + remote from a cwd.
    worktree-service.ts           Git worktree create/list/delete.
    workspace-git-service.ts      WorkspaceGitService — git RPCs for a workspace.
    git-checkout-rpc.ts           Git checkout RPC handlers.
    github-service.ts             GitHub API integration (PRs, issues).
    checkout-diff-manager.ts      Manages diff snapshots for checkout review.
    status-projection.ts          Derives workspace status from agent + git state. Runs
                                  `git status --porcelain=v2 --branch --ignored=traditional`;
                                  `!` lines populate the projection's `ignored[]` (a wholly
                                  ignored directory collapses to one `dir/` entry — `=matching`
                                  would walk node_modules and emit six figures of output).
    index.ts

  files/
    file-explorer.ts              Directory listing + text/binary file preview + create/write/
                                   delete/move (`moveEntry`, sprint-046 — `fs.rename`-shaped,
                                   parent-only path resolution so a symlink move relocates the
                                   link itself, not its target; `overwrite`, sprint-189)/copy
                                   (`copyEntry`, sprint-189).
    copy-name.ts                  copyName — pure VS Code duplicate naming for `file_copy_request`
                                   (`a copy.txt`, `a copy 2.txt`; no extension split for folders
                                   and dotfiles).
    file-transfer.ts              Download by path (ranges, `ifUnchanged`, cancel, per-session stream ids) + upload; chunked binary transfer.
    file-watch-service.ts         FileWatchService — ref-counted fs.watch filesystem watcher,
                                   watches files or directories, debounced per-subscription.
    file-watch-rpc.ts             registerFileWatchHandlers — file_watch_subscribe/_unsubscribe
                                   RPCs, file_changed push.
    limits.ts                     MAX_INLINE_FILE_READ_BYTES (5 MiB) — file_read_request ceiling.
    inline-read.ts                readInlineFile — shared file_read_request implementation
                                   (regular files only, bounded read).
    resolve-path.ts               expandHome — the package's single `~`/`~/` expansion helper
                                   (task-001, sprint-045); every file-path RPC + `file-watch-
                                   service.ts`/`agent/providers/pi/rpc-transport.ts` (re-export)
                                   route through this instead of a per-call-site inline check.
    index.ts

  resources/                       Pi resource management — skills + Pi packages
                                    (architecture/pi-resource-management.md). The daemon's one
                                    mutator over Pi's `settings.json` `packages` array.
    toggle-patterns.ts             Mirror of Pi's private skill-toggle pattern derivation
                                    (`modes/interactive/components/config-selector.js`, not
                                    importable — TUI-only, unexported). `topLevelPattern`/
                                    `packagePattern` derive the `±pattern` written into
                                    `settings.skills`/`packages[i].skills`; `replacePattern`
                                    replaces a same-target entry instead of duplicating it, and
                                    (`enabled === undefined`) clears one outright;
                                    `applyPackageToggle` applies that to a `packages[]` entry,
                                    upgrading a bare source string to `{source}` and collapsing
                                    back once no filter array remains. To be added to root
                                    `AGENTS.md`'s Pi-bump checklist beside `thinking-levels.ts`
                                    (sprint-075/task-007).
    pi-sdk.ts                     The single importer of Pi's `SettingsManager`/
                                    `DefaultPackageManager`/`loadSkillsFromDir` (sprint-075/
                                    task-003) — a Pi bump has exactly one place to check for these
                                    symbols. `openPiResources(agentDir, cwd)` constructs a fresh,
                                    reloaded pair per call (tenet: no cache).
                                    `getOrCreatePiDeviceId(agentDir?)` is Pi's stable installation
                                    UUID (`settings.json` `deviceId`).
    skill-catalog.ts               buildCatalog(ctx) — `{skills, packages}` exactly as Pi would
                                    load them, computed fresh on every call (sprint-075/task-003).
                                    Corrupt `<agentDir>/settings.json` → `settings_unreadable`,
                                    checked before touching Pi at all. Origin
                                    (`agent_dir`/`agents_dir`/`package`/`settings_path`) is derived
                                    from `resolve()`'s own `metadata.source`/`baseDir`, never path
                                    prefixes. Shadowing: `loadSkillsFromDir` per scan root for
                                    frontmatter/warnings, then a first-wins-by-name reducer over
                                    ENABLED rows only, in `resolve()`'s own precedence order — a
                                    disabled duplicate never wins or shadows. Packages:
                                    `classifyPackageSource` (exported) reuses
                                    `extensions/pi-source.ts`'s `parseSource` for `npm:`/`git:`
                                    and a scheme URL (Pi treats `https://…` as git), anything else
                                    is `local`; `curated` checks membership against
                                    `CURATED_PACKS`; `enabled` is false for an entry switched off
                                    (`package-switch.ts`'s `isPackageOff`); `resources` counts the
                                    enabled user-scope extensions/skills/prompts/themes `resolve()`
                                    reports per package. Skill categories: for a package whose
                                    `package.json` declares `piStudio.skillCategories`, the
                                    category manifest is read (`readManifests(configured,
                                    onInvalid)`, package root = Pi's `installedPath`, K20) on every
                                    call; a valid one sets `CatalogSkill.category` and
                                    `CatalogPackage.skillCategories` (`enabled` derived from the
                                    package's `skills` filter), packages without one are unchanged.
                                    An unusable manifest is reported through `onInvalidManifest`;
                                    `ResourceService` logs one warning per package root and reason.
                                    `settings_unreadable` is Pi's own drained global load error
                                    (`globalSettingsUnreadable`; Pi reads under its file lock).
    skill-categories.ts            Skill-category manifest (version 2, `CategoryManifest`: each
                                    category lists `folders`, K17), generic over any package:
                                    `readCategoryManifest(root)` (`package.json` →
                                    `piStudio.skillCategories` → file, validated per the spec's
                                    § Package contract: folder segments `[A-Za-z0-9._-]`, none
                                    nested, real path inside the root, 64 KiB cap;
                                    `{status: none|invalid|ok}`), `categoryOfSkill(relPath,
                                    manifest)`, `categoryStates(manifest, skillsFilter, skills)` (a
                                    category is off only when one of its folders has the exact
                                    `categoryRule(folder)` = `!<folder>/**`; user globs never
                                    count). Pure writer rules (K4-K7): `applyCategoryChanges(entry,
                                    manifest, changes)` adds one `categoryRule` per folder to
                                    turn a category off (and drops `+p` under its folders; `-p`
                                    stays) and removes them to turn it on, then
                                    `reconcileCategoryRules` completes any partly ruled category;
                                    it returns `undefined` when nothing moves, never leaves
                                    `skills: []` (key removed) and collapses an entry with no
                                    filter array to its bare source. `planCategoryWrite(entries,
                                    source, manifest, changes)` is the whole switch over Pi's
                                    entries (`not_found`, `no_categories`, `invalid_category` with
                                    `message`, `package_off`); `reconcileEntries(entries,
                                    manifestOf)` the whole reconcile; both return the input array
                                    when nothing moves.
    package-switch.ts              Pure: a whole package off (`turnPackageOff`: every resource type
                                    `[]`, returns the filters to keep) and on (`turnPackageOn`:
                                    drops them, puts the kept ones back, collapses to the bare
                                    string when only `source` is left), `isPackageOff`.
    package-filters-state.ts       `$PI_STUDIO_HOME/package-filters.json`
                                    (`{version:1, piHomes: {<piHome>: {<identity>: filters}}}`)
                                    — the filters an entry had when switched off; atomic writes,
                                    a damaged file set aside and read as empty (`loadStore`).
    pi-packages-rpc.ts             `registerPiPackagesHandlers` — `pi_packages_list_request`/
                                    `_install_request`/`_remove_request`/`_set_enabled_request`
                                    (`bootstrap.ts` only). Thin: re-checks the untyped request
                                    (domain `{ok:false}` on a bad shape) and answers the service's
                                    result without its skill list.
    wire.ts                        `toSkillInfoList`/`toPiPackageInfoList` (sprint-075/task-004) —
                                    the ONE mapping from `skill-catalog.ts`'s internal
                                    `CatalogSkill`/`CatalogPackage` to the wire's `SkillInfo`/
                                    `PiPackageInfo`, dropping the internal-only `baseDir`.
    resource-service.ts            `ResourceService` — `list()`/`setEnabled(path, enabled)`
                                    (sprint-075/task-004), both bypassing the FIFO install/remove/
                                    update-all queue (D21); every write of Pi's settings
                                    (`setEnabled`, `setCategories`, the reconcile, every queued
                                    mutation) runs under `piPackagesLock` (K18), so writes never
                                    interleave with each other or with a `pi install`/`pi update`,
                                    and a toggle waits for a running Pi package command; the
                                    answer's re-list runs after the lock. `setEnabled`: re-resolves the
                                    catalog, finds the row by `path` (absent → `not_found`),
                                    derives the toggle pattern via `toggle-patterns.ts`
                                    (`topLevelPattern` for a top-level skill, `packagePattern` for
                                    a package skill — object form stays object form on re-enable,
                                    never collapses; see `architecture/pi-resource-management.md`
                                    § Toggle), writes through
                                    `SettingsManager#setSkillPaths`/`#setPackages`,
                                    `await flush()`, broadcasts `skills_changed("mutation")`
                                    **before** returning a freshly re-resolved list. Watcher:
                                    started on the first `skills_*` call via the shared
                                    `FileWatchService`, subscribed to `<agentDir>/settings.json`,
                                    `<agentDir>/skills`, `~/.agents/skills`, and the skill-lock
                                    file; a 500 ms debounce (overridable for tests) broadcasts
                                    `skills_changed("external")`. An fs event landing inside the
                                    debounce window of the service's own last write, or while a
                                    queued mutation is active/pending (`queue.activeCount`/
                                    `pendingCount`), is folded into that write's/mutation's own
                                    `"mutation"` broadcast instead of producing a second,
                                    redundant `"external"` one.
                                    `setCategories(source, enabled)`: under the lock, settings +
                                    that package's manifest only (no skill resolution), then
                                    `planCategoryWrite`; one list build for the answer.
                                    `reconcileCategories()` (K5): settings + manifests only,
                                    `reconcileEntries` completes the rules of an off category (a
                                    folder an update added); one `SettingsManager` write for all
                                    entries that change, under the shared `piPackagesLock`,
                                    `skills_changed("external")` only when it wrote, never throws
                                    (logs). Triggered by bootstrap.ts once at start and after an
                                    ended extension sync or update; a `pi update` run outside Pi
                                    Studio leaves the gap until the next trigger.

                                    `runSpawn(command, env, timeoutMs)`/`enqueueMutation(op, kind,
                                    source, fn)` (sprint-076/task-003) are the shared machinery
                                    `remove`/`updateAll` (and a future `install`, task-077) build
                                    on. A private `createLimiter(1)` FIFO (`this.queue`, separate
                                    from `ExtensionsService`'s own mutex) backs
                                    `enqueueMutation`, which runs `fn(ctx)` behind that queue, then
                                    always: logs `{op, kind, source: redactSource(source), outcome,
                                    durationMs}` (info; warn with the redacted stderr tail on
                                    failure), re-lists, and broadcasts `skills_changed("mutation")`
                                    — `fn`'s own `ok`/`error` wins over the re-list's, except when
                                    the re-list itself fails, which then surfaces instead.
                                    `runSpawn` delegates to `spawn-runner.ts`'s pure function
                                    through the injectable `spawn: InstallSpawn` constructor dep
                                    (defaults to the service's own `InstallProcesses.spawn`,
                                    `extensions/install-processes.ts`; tests pass a fake).

                                    `remove(path)` (sprint-076/task-004):
                                    package row by `path` → `not_removable`; `settings_path` →
                                    drops every `settings.skills` entry (any ± form) that
                                    provides the skill — its own dir/file or an ANCESTOR folder
                                    (siblings from that folder go with it; none covering ⇒
                                    `not_removable`), files untouched; a symlinked skill dir →
                                    `fs.unlink`s the link only (never follows it, so the real
                                    target is left intact); `agents_dir` with a lock entry →
                                    spawns `skills remove -g -y <name>` (never `-a`); a plain
                                    directory under `agent_dir`/`agents_dir` with no lock entry →
                                    `fs.rm(recursive)`, but only once `realpath(dir)` is verified
                                    to stay inside the origin root (`<agentDir>/skills` or
                                    `~/.agents/skills`) — refused as `not_removable` otherwise,
                                    closing a symlinked-ancestor escape. Every non-`settings_path`
                                    branch then also drops the row's toggle `±pattern` (via
                                    `topLevelPattern`) from `settings.skills`.

                                    Pi packages (Settings → Extensions): `installPackage(input)`
                                    parses `input` with `parsePiPackageSource` (a refusal is
                                    `invalid_source` with the parser's sentence as `message`; a
                                    `~` path is expanded and must exist, else `path_not_found`),
                                    then spawns `pi install <source>` (600 s) and writes nothing
                                    itself. `removePackage(source)`: `not_found` if no listed
                                    entry matches the redacted source, else spawns `pi remove`
                                    with the real entry (cwd agentDir) and drops its kept
                                    filters. `setPackageEnabled(source, enabled)`: one locked
                                    `SettingsManager.setPackages` write through
                                    `package-switch.ts`; the kept filters are written before an
                                    off entry replaces them and dropped after an on write; already
                                    in the asked state answers `ok` and writes nothing. All three
                                    go through `enqueueMutation`, so they share the queue, the
                                    lock, the re-list and the `skills_changed` broadcast.

                                    `updateAll()` (sprint-076/task-005): one `enqueueMutation` call
                                    spawning `skills update -g -y` (600 s) — Agent Skills only, one
                                    `ItemResult` (`agent-skills`); Pi packages are updated by
                                    `ExtensionsService.update()`. Both `remove`'s
                                    and `updateAll`'s spawns build `env` as
                                    `{...processEnvSnapshot(), ...spawnEnv(agentDir)}`
                                    (`spawn-runner.ts`'s new `processEnvSnapshot` keeps `PATH`
                                    etc. so the child can still find `git`/`node`, while
                                    `skills-cli.ts`'s `spawnEnv` overrides win) and a shared
                                    600 s `SPAWN_TIMEOUT_MS`.

                                    `preview(source)` (sprint-077/task-003): queued via
                                    `this.queue` directly (not `enqueueMutation` — nothing is
                                    written, so no `markOwnWrite`/re-list/broadcast). Package
                                    kinds answer `pi_package_source`; `local_path` scans in place;
                                    `skills_repo` shallow-clones into
                                    `mkdtemp($PI_STUDIO_HOME/tmp/preview-*)` (120 s,
                                    `PREVIEW_CLONE_TIMEOUT_MS`), honours a `/tree/<ref>/<path>`
                                    subpath via the local `parseSkillsRepoSource`, and always
                                    removes the scratch dir in `finally`. `buildPreviewResult`
                                    turns `loadSkillsFromDir`'s loaded `Skill`s AND its
                                    description-less diagnostics into one flat `PreviewSkill[]` so
                                    an invalid `SKILL.md` still gets a `valid:false` row.
                                    `studioHome` ($PI_STUDIO_HOME) is a new constructor dep,
                                    defaulting to `process.env.PI_STUDIO_HOME ?? ~/.pi-studio`
                                    (mirrors `bootstrap.ts`'s own `resolveHome`).

                                    `install(source, picked?, replace?)` (sprint-077/tasks
                                    004/005): queued through `enqueueMutation` like every other
                                    mutation. Dispatches on `detectSkillSource(source)` (never a
                                    client-sent `kind`). `pi_npm`/`pi_git`: refused as
                                    `pi_package_source` (`installPackage` installs Pi packages).
                                    `skills_repo`: `installSkillsRepo` — excludes already-installed
                                    picks as `name_exists` unless `replace`, spawns one `skills
                                    add <src> -g -a pi -y -s <picked…>`, and decides each name's
                                    result from a post-spawn
                                    `<agentsSkillsDir>/<sanitizeSkillName(name)>/SKILL.md`
                                    existence check. `local_path`: `installLocalPath` — appends a
                                    **bare** `<absPath>` to `settings.skills` (deviation from the
                                    architecture doc's literal `"+"`-prefixed pseudocode — see the
                                    prose invariant below for why).
    skills-rpc.ts                   `registerSkillsHandlers` — `skills_list_request`/
                                    `skills_set_enabled_request`/`skills_set_categories_request`/
                                    `skills_remove_request`/
                                    `skills_update_all_request`/`skills_preview_request`/
                                    `skills_install_request` (`bootstrap.ts` only;
                                    sprint-075/task-004, sprint-076/tasks 004/005,
                                    sprint-077/tasks 003/004/005). Thin: maps
                                    `ResourceService`'s results onto the wire response shape; a
                                    malformed `set_enabled`/`remove`/`preview`/`install` shape
                                    (`ctx.message` is an unvalidated `Record<string, unknown>` —
                                    `remove`'s string `path` and `install`'s
                                    own `source`/`skills[]`/`replace` shape are re-checked here)
                                    is a domain `{ok:false, error}`, never an `rpc_error`.
    skills-cli.ts                  Resolves the pinned `skills` 1.7.4 dependency's own
                                    `package.json` `bin` (sprint-076/task-002, mirrors
                                    `resolveBundledPiCli()` in `agent/providers/pi/
                                    rpc-transport.ts` — never a hardcoded path). `skillsArgv(op,
                                    …)` builds `add` (`<src> -g -a pi -y -s <names…>` — source first, `-s` is variadic), `remove`
                                    (`-g -y <name>` — never `-a`, or a host-wide remove silently
                                    keeps the canonical copy), and `update` (`-g -y`) argv.
                                    `spawnEnv(agentDir, cloneTimeoutMs?)` sets
                                    `PI_CODING_AGENT_DIR`, disables git prompts/telemetry, and
                                    caps `SKILLS_CLONE_TIMEOUT_MS` below the caller's item
                                    timeout. `sanitizeSkillName(name)` (sprint-077/task-003)
                                    mirrors the `skills` CLI's own `sanitizeName` (`dist/cli.mjs`)
                                    — the canonical `~/.agents/skills/<…>` directory name for a
                                    skill — used by preview's `exists` flag and install's
                                    `name_exists`/post-spawn existence checks.
    spawn-runner.ts                `runSpawn(spawn, command, env, timeoutMs)`/`redactSource(s)`/
                                    `processEnvSnapshot()` (sprint-076/task-003, `processEnvSnapshot`
                                    added task-004) — the shared seam every queued mutation
                                    (install/remove/update_all) interprets its `InstallSpawn`
                                    result through. `runSpawn` returns `{ok, error?:
                                    "spawn_failed"|"timeout", exitCode, stderr}`; a plain nonzero
                                    exit leaves `error` `undefined` so callers map it to their own
                                    domain reason. `redactSource` (pure) strips `user[:pass]@`
                                    from URL-like substrings and masks `token`/`access_token`
                                    query values; applied to the stderr tail *before* it's bounded
                                    to 2 048 bytes, so truncation can never leave a partial,
                                    unredacted credential. `processEnvSnapshot()` is `process.env`
                                    with `undefined` entries dropped — spread first under
                                    `skills-cli.ts`'s `spawnEnv(agentDir)` overrides so a spawned
                                    `skills`/`pi` child keeps `PATH` etc. (mirrors
                                    `extensions/sync-executor.ts`'s own unexported helper of the
                                    same shape).
                                    `InstallSpawn` also returns a bounded `stdout` tail: the `skills`
                                    CLI prints its failures on STDOUT (stderr stays empty — found live,
                                    sprint-077), so `runSpawn` falls back to `cliFailureText(stdout)`
                                    (first `■` block, spinners/ANSI/gutter stripped) when a failed run
                                    has no stderr; either way the text is redacted + capped.
                                    `InstallSpawn` takes an optional `cwd` (additive; `runSpawn`
                                    forwards it). Only package removal sets it — to the agentDir,
                                    because `pi remove` resolves a local-path source against its
                                    cwd while settings entries are relative to the agentDir
                                    (found live: `pi remove ../../../pkg` from any other cwd
                                    answers "No matching package").
                                    `wire.ts` passes every package/provenance `source`,
                                    `sourceUrl`, `packageSource` and `identity` through
                                    `redactSource`, so git credentials never reach a client;
                                    a package request matches on its redacted form and spawns
                                    with the REAL settings entry.

  mcp/                            Pi's global `<agentDir>/mcp.json` management (swe/features/mcp-servers.md; sprints 201–204).
    mcp-config.ts                 `readMcpConfig` (missing → empty doc; damaged/non-object/non-object `mcpServers` → `config_unreadable` with a source-free message), `serializeMcpConfig` (detected indent), `writeMcpConfigAtomic` (resolve symlink target, temp file in the same directory mode 0600, fsync, rename; creates the directory; cleans the temp on failure), `mutateMcpConfig` (fresh read under the injected `piPackagesLock`, pure op, atomic write), `fingerprint`/`fingerprintSync` (`ino:mtimeMs:size` or `"missing"`), `enabledStdioEntries` (enabled valid stdio entries cached by fingerprint) and `redactJsonSyntaxError` (only Pi rule messages pass; engine parse text is reduced to `invalid JSON` with a position).
    mcp-operations.ts             Pure save/patch/remove/import/set-options over a parsed doc, `canonicalJson`/`entryHash` (sha256 of sorted-key JSON), `findByCollisionKey` (exact then `-`/`_` collision key), `serversOf`. Caps: 64 KiB on a saved entry (`saveMcpServer` only), 64 import entries and 256 KiB per import (import checks no per-entry cap). Save keeps `oauth`, mirror-unknown keys, `keepSecrets` values and a compatible stored `type` omitted from input (never synthesizes a type; a transport switch drops an incompatible one); replace needs `expectedHash`; import is all-or-nothing and wholesale; collisions/sizes/names are refusals, never throws.
    mcp-view.ts                   `secretView` (`${NAME}`, single word + `${NAME}`, or `!command` → `{kind:"reference"}`; everything else `{kind:"set"}`), `serverView`/`view` (every row, invalid ones included with `valid:false` + `invalidReason`; `oauth` values never sent, `hasOAuthClient` only), `builtinDisabled` (`settings.json` parses and its `extensions` array contains `-builtin:mcp`).
    mcp-status.ts                 `McpStatusRunner` — single-flight `piCommand(["mcp","list","--json"])` run in `<agentDir>` with the agents' env (`PI_CODING_AGENT_DIR` last), 60 s cache (`MCP_STATUS_CACHE_TTL_MS`), 90 s overall cap (`MCP_STATUS_TIMEOUT_MS`), 1 MiB stdout (`MCP_STATUS_STDOUT_MAX_BYTES`), `invalidate()` kills/kicks a stale generation so a write is never answered with the old file; `parsePiMcpListOutput` (passthrough shape, exit code ignored, tools get `toolExposure[name] ?? exposure ?? "codemode"`, errors cut to 2 048 characters) and the credential-safe error rule: when that server's entry has `env`/`headers`/`oauth`/`auth`, the entry cannot be determined, or `mcp-auth.json` exists but is unreadable/unparsable, the row error is the fixed `connection failed, see the log` (the auth-file rule applies to every row); `configErrors` pass through `redactJsonSyntaxError`. Never rejects: spawn/parse failures are `unavailable` snapshots. `onSnapshot` fires only when a flight finishes, never at start.
    mcp-service.ts                `McpServersService` — `agentDir`/`configPath`/`logPath` from `effectivePiAgentDir(config)`; list reads only; save/patch/remove/import/setOptions mutate under the lock; `remove` with `signOut` runs `pi mcp logout -- <name>` (30 s cap, exit 0 = success, `-h`/`--help` refused, Pi output never forwarded) first only for an OAuth-capable entry matching the hash, and a logout failure keeps the entry; `signOut` is the standalone P8 request (OAuth-capable HTTP without an `Authorization` header or `auth.provider`; loads like Pi, first valid entry of a `-`/`_` collision); every successful write runs `broadcast mcp_servers_changed {reason:"mutation"}` → invalidate + start a status run (not awaited) → `afterWrite` (bootstrap: `reloadIdleAgents`, not awaited) → answer `{ok:true, servers}`; `close()` stops the logout children.
    mcp-rpc.ts                    `registerMcpServersHandlers` — the eight `mcp_servers_*_request` handlers (both bootstraps), validating with the protocol schemas and answering domain results (`{ok:false, error:"invalid"}` on a malformed request, never `rpc_error`); import rejects a raw own `__proto__` name before Zod can drop it and reports every bad entry; request bodies are never logged.
    mcp-reload-tracker.ts         `McpReloadTracker` (`McpReloadControl` in `agent/agent-service.ts`, so `agent/` never imports `mcp/`): `beforeSpawn`/`markApplied` record the pre-start fingerprint; `reloadIfChanged` is single-flight per session, skips when the fingerprint matches, treats an attempt as applied whatever its outcome (one warn per failure, never provider text; a failed reload retries only on the next fingerprint change or spawn), and rechecks when another edit landed during the reload; `awaitReload` waits for an in-flight reload; `reloadIdleAgents` reloads live unclaimed non-spawning sessions at most 2 at a time, revalidating queued candidates.
    mcp-*.test.ts                 Unit/integration coverage: config/writer, operations, views, status parser/runner, service, RPC, reload tracker.

  logging/
    logger.ts                     Pino logger factory (stdout pretty + rotating NDJSON file; optional `tap`); `flushLogger(logger)` waits for the file to take every line logged so far.
    log-tap.ts                    `LogTap`: pino destination -> sanitised, 8 KiB-capped 1000-line ring + live listeners.
    index.ts

  util/
    concurrency.ts                p-limit wrappers, mutex helpers.
    settles-within.ts             `settlesWithin(promise, ms)` → whether it settled in time; never rejects, leaves no timer.
    index.ts
```

---

## Subsystem reference

### WebSocket server (`ws/`)

`createWebSocketServer(httpServer, deps)` — wraps `ws.WebSocketServer`:

1. Validates `Host` header via `hostCheck` (DNS-rebinding protection).
2. Checks password via `PasswordAuth` (bcrypt or WS subprotocol bearer token).
3. Expects first frame to be `hello`; a non-`hello` first frame closes the socket (1008), and so
   does a socket with no valid `hello` after `HELLO_TIMEOUT_MS` (10 s, `deps.helloTimeoutMs` in
   tests; the timer starts at connect and is cleared by the hello).
4. Emits `status`/`server_info` after accepting the hello — including `homeDir: os.homedir()`, the
   daemon host's home directory, which every remote client (possibly on another OS) needs to expand
   a `~` path against the right machine.
5. Calls `deps.onSession(session)` once handshake completes.
6. Routes subsequent frames to `deps.onMessage(session, frame)`. The server is created with
   `maxPayload: MAX_FRAME_BYTES` (32 MiB): a larger message closes that socket with 1009 while it is
   read and the `error` event `ws` raises is logged, never thrown; other sessions go on. The size
   follows the largest real client frame: upload chunks are 32 KiB, terminal input a few bytes, a
   file save at most 5 MiB (`MAX_INLINE_FILE_READ_BYTES`; about six times that once JSON-escaped),
   a prompt carries its images as base64 (no cap in the UI, a 20 MB picture is 27 MB). The desktop
   proxy (128 MiB) carries more on purpose; this limit is the daemon's. A
   binary frame reaches `onMessage` as a view of the received buffer, not a copy: every binary
   decoder (`tryDecodeFileTransferFrame`, `tryDecodeTerminalFrame`) `slice()`s the payload it
   keeps, so no handler holds the view after it returns (a test overwrites the source buffer after
   each upload frame and checks the file is byte-exact). A new binary handler must do the same.
7. Liveness (`liveness.ts`, started with the server, stopped by `close()`): every
   `PING_INTERVAL_MS` (30 s, `deps.pingIntervalMs` in tests) each open socket is sent a
   protocol-level ping. A socket that showed no life since the previous ping (a pong, a ping of its
   own or any message, text or binary) is `terminate()`d, so a peer that vanished without closing
   is gone within two intervals through the normal close path: the session leaves `sessions` and
   so `daemon_status`, `onSessionClose` disposes its subscriptions, and the close is logged with
   code 1006. The timer is `unref`'d. A socket the server has stopped reading
   (`session.pauseReading()` for upload back-pressure, `ws.isPaused`) cannot show life, so it is
   neither pinged nor judged while it is paused. The JSON `ping`/`pong` messages are
   unchanged. Clients need no code to answer: browsers and Node `ws` (the SDK's `DaemonClient`) do
   it themselves, and so does each leg of the desktop proxy (`desktop/crates/net`, tungstenite:
   reading a ping queues the pong, the next read, write or flush of that leg sends it; the pump
   polls the daemon leg while the page leg keeps up, so only a page that stops reading for two
   intervals goes unanswered and is reconnected).
8. Shutdown: `handle.stopAccepting()` answers every later upgrade `503` (checked before the Host
   check); `handle.close()` also stops accepting, stops the liveness timer, closes every raw
   socket (`wss.clients`, so one that never said `hello` too) with 1001 and terminates any still
   open after `SOCKET_CLOSE_GRACE_MS` (1 s) — `wss.close()` alone waits for every client, and `ws`
   gives a half-open one 30 s.
9. Slow clients (`Session.queueIsFull`, one choke point): a send first reads the socket's queue
   (`bufferedAmount`). Above `MAX_SEND_QUEUE_BYTES`
   (16 MiB, `limits.ts`) the session is closed with 1013 ("send queue full") and `terminate()`d
   a warn names the client (`clientId`, `clientType`, `sessionId`, `queuedBytes`; the sessions get
   the daemon's logger from `ws-server.ts`), and the session sends nothing more. The
   close frame sits behind the backlog and `terminate` discards it, so the peer sees an abnormal
   close (1006): the SDK's `ReconnectionManager` reconnects on any close, and the workbench's
   `use-session-resync.ts` brings its sessions up to date when the connection opens again. The `ws`
   socket's `bufferedAmount` reads 0 again once its `close`
   event has fired. It covers every send path because they all end in `send`/`sendText`/
   `sendBinary`: `broadcast` (exported by `daemon/bootstrap.ts`, also used by `dev-bootstrap.ts`;
   it serialises the `session` envelope once and calls `sendText`), per-session pushes and
   replies, terminal Output frames (`terminal-rpc.ts` subscribers call `sendBinary`) and file
   download chunks. A download paces itself at 1 MiB (`DOWNLOAD_HIGH_WATER_BYTES`) and never
   reaches the cap. Not done: pausing a terminal's process while its viewer is slow.

Limit tests: `ws-server.test.ts` ("socket limits": silent socket 1008 at a shortened limit, oversize
frame 1009 with other sessions untouched, binary bytes intact; "liveness", with only the sweep's
`setInterval` faked: a client that never pongs is terminated within two intervals and leaves
`daemon_status`, a client that answers survives six intervals, a message counts as life, a paused
socket is not judged, `close()` clears the timer), `packages/cli/src/ping-liveness-sdk-e2e.test.ts`
(the SDK's `DaemonClient` on the Node `ws` transport stays connected across six intervals; it lives
in `cli` because only `cli` depends on both client and server), `router.test.ts` ("requests in
flight": the 65th request, per-session counting, a failing handler frees its slot),
`files/file-transfer.test.ts` (an upload fed views of a buffer that is overwritten afterwards stays
byte-exact). Slow clients: `ws/session.test.ts` (the cap, once-only cut-off, the log line, a socket
with no queue never cut), `daemon/broadcast.test.ts` (one `JSON.stringify` per broadcast whatever
the number of sessions), `daemon/slow-clients-e2e.test.ts` (real sockets: a client that stops
reading during a 100 MiB broadcast is cut off while a second one gets every event in order; a 40
MiB download to a slow reader completes below the cap) and
`packages/cli/src/slow-client-reconnect-sdk-e2e.test.ts` (`DaemonClient` + `ReconnectionManager`
reconnect after a 1013 close and after the daemon's own cut-off).

`HandlerRegistry` (`router.ts`):
- `register(type, handler)` — register a handler for a message type.
- A handler that throws yields a correlated `rpc_error` back to the sender.
- A session has at most `MAX_INFLIGHT_REQUESTS` (64) handlers running (a `WeakMap` counter in
  `router.ts`; the slot is freed after the reply and its
  `afterReply` hooks, or when the handler threw). One more is answered `rpc_error` code
  `too_many_requests` when it has a `requestId` and dropped when it has none; it is not run. No
  ordering is imposed. `ping`/`pong` are not counted.
- `ctx.afterReply(fn)` (handler context, sprint-097): `fn` runs after the router has sent the
  handler's reply (also when that send threw; never when the handler threw; a throwing `fn` is only
  logged). Used by `file_download_request` so its binary stream starts after its answer.
- Unknown types with a `requestId` get an `rpc_error`; without one they are silently ignored.
- `registry.stopAccepting()` (irreversible; first shutdown step): every later `session` message gets
  `rpc_error` code `shutting_down` when it has a `requestId` and is dropped when it has none, and no
  handler runs; a top-level `ping` is still answered and a request already running finishes and
  replies.

`Session` (`session.ts`):
- Wraps one WebSocket connection.
- `session.send(msg)` — sends a JSON-serialised message; `session.sendText(text)` sends text that is already serialised (a broadcast stringifies once and hands every session the same text); `session.sendBinary(bytes)`. All three first look at the socket's queue: above `MAX_SEND_QUEUE_BYTES` (16 MiB) the session is cut off (socket `close(1013, "send queue full")` then `terminate()`, a warn log naming the client, nothing more is sent), see "Slow clients" under the socket limits.
- `session.supports(flag)` — checks a `CLIENT_CAPS` flag stored by `CapabilityStore`.
- `session.clientId`, `session.clientType`, `session.platform` (the hello's optional `platform`, `undefined` when absent or dropped; reported on `daemon_status` client entries; nothing branches on it), `session.capabilities`. A session receives `agent_stream` frames only for the agents it subscribed to (`agent_stream_subscribe_request`, sprint-166; `hello.agentStreams` and `agentStreamsMode` are gone, an old client's field is ignored). Live frame and byte counts before and after, with a socket dropped mid-answer: `docs/stream-subscriptions-live-results.md`.
- `session.bufferedAmount` (the socket's unflushed bytes; `undefined` only for a stand-in socket that cannot say) and `session.isOpen` (`readyState`; a socket with none counts as open): bulk senders pace on them, see `file-transfer.ts` below.
- Connection metadata (optional ctor opts; default `connectedAt = Date.now()`): `connectedAt`, `appVersion` (hello's, verbatim), `remoteAddress`. Connection facts, not capabilities: never written to the capability store. `daemon_status` reports every client's `transport` as `"direct"` (the wire value `"relay"` stays in the protocol schema, unsent).

### Agent subsystem (`agent/`)

**`AgentManager`** — the single source of truth for agent state:
- In-memory `Map<agentId, ManagedAgent>` backed by JSON files.
- Enforces the lifecycle FSM: `initializing → idle ↔ running → error → closed` via `setStatus()`;
  `initializing → running` is allowed too (a created agent's first prompt never reads `idle`).
- `updateRecord(id, patch)` merges arbitrary persisted fields (title, labels, config, …) and
  writes them to disk; it does NOT broadcast — each RPC call site (`update_agent`,
  `agent_set_session_name_request`, …) owns its own `agent_update` broadcast shape/timing. This is
  the only path that may write to a record's fields; nothing outside `AgentManager` may mutate
  `managed.record` directly (a patch that only touches the in-memory object without going through
  `updateRecord`/`setStatus` never reaches `agents/**.json` — this was a real bug in session
  rename, fixed by routing both rename RPCs through `updateRecord`).
- Every status transition and every `updateRecord` call persists the record to disk.
- Archives (`agent_archived`) soft-delete by setting `archivedAt`.
- A session whose runtime ends on its own (`AgentSession.onExit`) is detached at once
  (`managed.session = null`, status `error`, `warn` "agent session ended on its own; detached");
  the next prompt resumes it. `archiveAgent`, `deleteAgent` and `closeAll` close silently: no
  `onExit`, no `turn_failed`.
- **One Pi process per agent** (sprint-149 task 004). `spawnOrResumeSession` goes through
  `AgentManager.spawnOnce(id, fn)`, a memoized in-flight promise per agent: a caller that arrives
  while a spawn runs awaits it (send, list commands, clone, compact,
  resume). `ensureSession(deps, agentId)` (`agent-service.ts`) is the one "attached session or
  spawn" entry point every one of those callers uses; `handleCreate`'s eager path spawns through
  `spawnOnce` too. `attachSession` closes the session it replaces (`handleResume` deliberately
  forces a fresh process; the old one is closed, a failure is logged). A spawn that fails after
  the process started closes it: `resumeSession` on a failed `switch_session`, and
  `spawnSession` on a failed model/thinking replay or when the agent was archived or deleted
  meanwhile. **Archive and delete mid-turn**: both interrupt a `running` turn first
  (`interruptRunningTurn`), then close the session; `close()` ends a running turn as
  `turn_canceled`, so `run()` resolves and the turn settles. `archiveAgent` has already set status
  `closed`, `deleteAgent` removes the agent from memory before it closes the session, so the turn
  finds a closed or missing agent (`agentIsClosed`) and returns (`info` "turn ended: agent closed")
  without a status write, a rethrow or an error log. Tests: `agent/one-process-per-agent.test.ts`.
- **One turn, compaction or session operation at a time per agent** (sprint-149 task 003, reshaped
  by sprint-151/task-003): `AgentManager.claim(id, kind)` takes an in-memory claim (`turn` |
  `compaction` | `session`) synchronously and returns its release (idempotent; a release frees only
  its own claim). `runExclusive(id, kind, fn)` is `claim` around `fn`. A second claim throws `busy:
  agent <id> is running | is compacting | is changing its session` before it spawns, subscribes or
  touches the timeline (the router answers `rpc_error` / `handler_error`; the CLI prints `error:
  busy: …`). A prompt's `turn` claim is taken by `handleSendPrompt` and `handleCreate`'s eager path
  before they answer and held until the turn has settled (`AgentService.claimTurn`; released in
  `runAccepted`'s `finally`), so a second send is refused with `busy` from the answer until the
  `idle` / `error` update, and two concurrent sends cannot both start a turn and double every event.
  The other claimants: `handleCompact`, the recorder (a compaction Pi runs on its own account outlives the turn
  that began it: `SessionRecorder.holdOpenCompaction`), and the session operations that replace the
  provider session: `handleNewSession`, `handleSwitchSession`, `handleClone`,
  `handleResume`. Not claimed: steer/follow-up (they target the running turn), interrupt, model and
  thinking-level changes (`handleSetModel`, `handleSetThinking`, `handleCycleModel`; Pi applies
  them to the next turn), and reads. The workbench sends only when idle and steers while running
  (`Composer.tsx`), so it only sees `busy` in a race; the composer's catch marks the optimistic row
  failed. `SessionOperationsService.handleUpdate` merges title, labels and config into the record
  after its awaits (it re-reads the record), so a concurrent model or thinking-level change is not
  written back over. Tests: `agent/one-turn-at-a-time.test.ts`, `agent-manager.test.ts`.
- **`create_agent_request` and `send_agent_prompt` answer when the prompt is accepted, not when the
  turn is over** (sprint-151/task-003; the outcome rules are task-002's). Accepting is: validate
  (`prompt` must be a string, the agent must exist), `claimTurn` (`busy` when held), then
  `acceptPrompt`: `timelineFor` and `setStatus(running)`, persisted but not broadcast; if either
  throws the claim is released and the request fails with nothing started. The answer is
  `agent_prompt_response {payload:{agentId}}` / `create_agent_response {payload:{agentId}}` (create
  has already broadcast `agent_update initializing`, as before; a deferred draft answers as before
  and runs nothing). The handlers take the router's `afterReply` and queue the rest of the turn on
  it, so it starts after the answer was sent and does not depend on the socket staying open:
  `runAccepted` = `beginTurn` (`startEpoch`, `agent_update running`, then the canonical
  `user_message` row — `clientMessageId`, else a new id — through `appendStreamEvent`) →
  `startSession` (`ensureSession`; for create, `createSession` and the handle persist) →
  `executeTurn`, with the claim released when it ends. A client therefore never sees a turn frame
  before the answer. `runAccepted` never rejects (a detached turn cannot become an unhandled
  rejection); every outcome is a stream row plus the status. A spawn or resume that rejects ends the
  turn through `failTurn` — one `turn_failed {error}` row (the error's message, capped at 2048
  characters), status `error`, one `agent_update error`; the failure is logged (`warn`, "turn
  failure recorded") and not thrown, as no request is left to carry it. `executeTurn` does not
  subscribe: it registers a client run with the `SessionRecorder` (`beginClientRun`), runs the prompt
  and awaits the recorder's drain; the recorder drops a provider `user_message` that carries the
  recorded id or none (no second row; see "Extension activity"). A `session.run` that rejects records the same `turn_failed` row unless the
  provider already emitted a `turn_completed`/`turn_failed`/`turn_canceled` for the prompt (then no
  second one) and settles `error`. Every accepted prompt ends with exactly one `agent_update` `idle`
  or `error` (`settleTurn`), including a slash command an extension handles inline (Pi's
  `disposition: "handled"`: no `turn_*` rows, `idle` is the end signal). An agent archived or
  deleted meanwhile (`agentIsClosed`) gets no row and no settle: its own notice is the signal. A
  prompt Pi refused is not in Pi's session file, so after a daemon restart its two rows are not
  rebuilt. **Interrupt while the session is still starting**: `handleInterrupt` calls
  `AgentService.cancelPendingStart(agentId)` first; while the claim has not handed the prompt to
  the provider (`TurnClaim.handToProvider`) that ends the turn as one `turn_canceled` row and one
  `idle`, and the start carries on (its session attaches; the next prompt finds it). Once Pi has the
  prompt the interrupt reaches `AgentSession.interrupt()` as usual. The no-session self-heal to
  `idle` and the forced `idle` after an interrupt run only when no turn is in flight
  (`AgentService.hasTurn`), since a turn in flight settles itself. In-process callers (tests) wait
  for a turn with `AgentService.turnSettled(agentId)`; `test-support/answer-then-run.ts`
  (`agentCalls`) calls the handlers and runs the `afterReply` hooks as the router does. Tests:
  `agent/answer-at-once.test.ts` (through the real router), `prompt-outcome.test.ts`,
  `create-run.test.ts`, `turn-settlement.test.ts`.
- `closeAll(timeoutMs = AGENT_CLOSE_TIMEOUT_MS /* PI_KILL_GRACE_MS + 2 s */)` is the daemon-shutdown seam: every live
  session (`managed.session !== null`) is closed at once, each raced against `timeoutMs`; a close
  that throws, rejects or never resolves is logged (`warn`, "closing agent session failed on
  shutdown") and never holds the others back. Each agent's `session` is cleared first, so a second
  call is a no-op. Records are untouched (no status write, no broadcast): an agent resumes its
  provider session at the next prompt, as after any restart. The manager holds no pid: the
  process-tree kill is the provider's `close()` (the Pi transport tree-kills with SIGTERM, then
  SIGKILLs after its `PI_KILL_GRACE_MS` grace, and resolves once the process has exited); the limit
  is that grace plus a 2 s margin, so a Pi that ignores SIGTERM is SIGKILLed before the manager
  gives up, and it only bounds a provider whose `close()` hangs. Called by
  `startDaemon().close()` and `startDevDaemon().close()`.
- On startup, `recover()` rehydrates every persisted record with no live session attached, and
  normalizes any record still stuck at `running`/`initializing` (daemon killed mid-turn) back to
  `idle` — both in memory and on disk — since neither status is a legal resting state without a
  session. Without this, a crash mid-turn permanently wedges that session in the UI: the
  "working" indicator never clears, and `interrupt_agent` (Stop) is a no-op because there is no
  session to interrupt. `interrupt_agent` applies the same normalization as a second line of
  defense whenever it finds a session-less record still claiming `running`/`initializing` and no
  turn is in flight (`hasTurn`: a turn in flight settles itself).
- Parent/child relationships via `PARENT_AGENT_ID_LABEL = "pi-studio.parent-agent-id"`.
- **Deferred draft creation** — `create_agent_request` (`agent-service.ts` `handleCreate`) with no
  `initialPrompt` persists the `AgentRecord` (including the raw client `config`, so it survives to
  a later first spawn) but does **not** spawn a provider process: `managed.session` stays `null`
  and `record.persistence` stays unset. Backs the workbench's "New chat" tab materializing into a
  real, restorable draft — surviving reload/reconnect — without paying for a `pi` process or a
  Pi-owned JSONL session file until the user actually sends. Every other caller of this RPC (CLI
  `run`) always passes
  `initialPrompt`, so eager creation is unaffected. `spawnOrResumeSession` (`agent-service.ts`,
  shared by `AgentService.handleSendPrompt` and `SessionOperationsService.handleResume`) is the
  single place that turns a record into a live session: `resumeSession` from `record.persistence`
  when present, else a first-ever `createSession` — and, only on that first spawn, replays
  `record.config.model`/`config.modelProvider` via `setProviderModel` (unconditionally: whatever
  was pinned when the draft materialized, whether the untouched preselected default or an
  explicit pick — see `resolve_default_model` below), since neither `createSession` nor
  `resumeSession` themselves consult `AgentSessionConfig.model` (Pi resolves its own default at
  spawn regardless).
- `list_agents_request` (both `bootstrap.ts` and `dev-bootstrap.ts`) returns each active agent's
  `agentId`/`status`/`title`/`cwd`/`labels`/`lastActivity`, **`hasHistory`** (`hasHistory(record)` in
  `agent-manager.ts`: `lastUserMessageAt` is set or the record has a persistence handle, so a record
  written before `lastUserMessageAt` existed counts once it was ever spawned; a draft that never took a
  prompt is `false`; `acceptPrompt` writes `lastUserMessageAt` in the same `setStatus(running, patch)`
  save, once per prompt, so there is no second write; opening the `/` menu on a draft spawns Pi and so
  gives it a handle: it then counts as having history, which is the safe side of P11), plus **`provider`** (always
  `record.provider`), **`model`** (sprint-042: `managed.session?.getRuntimeInfo().model ??
  managed.record.config?.model` — the live attached session's runtime info first (Pi's own
  `get_state` is the ultimate source of truth there, `providers/pi/agent.ts`), falling back to
  `record.config.model` for an agent with no currently-attached session, e.g. a deferred draft, or
  right after a daemon restart before it's resumed — restore is lazy (`daemon-bootstrap.md` §
  Recovery) and never spawns a process just to ask Pi its model), and **`modelProvider`** (always
  `record.config?.modelProvider` — no live-session override exists for this one: a session's
  `getRuntimeInfo().provider` is the pi-studio `AgentClient` id, a different namespace, never the
  model's own LLM provider). `SlashCommandOperationsService.persistModel` (`slash-command-
  operations.ts`) writes every `/model` set/cycle's `model` **and** `modelProvider` into
  `record.config` via `AgentManager.updateRecord` so both fallbacks have real values instead of
  `undefined` (previously the reported bug: a restored session's model selector came back empty
  even though `/model` had been set earlier in the same conversation — and separately,
  `modelProvider` was dropped entirely, which silently no-op'd the NEXT pick after any restore,
  since the client's live-set path bails out early when it doesn't have one).
  **`handleSetModel` (`/model` set) branches on whether the agent has a live session at all**,
  not just whether `agentId` is bound: a deferred draft's `agentId` is bound the instant it
  materializes (`ensureMaterialized`), long before any process spawns, so `managed.session` stays
  `null` until the first send. Routing that case through `requireSession` (which throws `"has no
  live session"`) was a real shipped bug — the client swallows the RPC rejection with no dedicated
  UI surface, so picking a model on an already-materialized-but-unspawned draft looked like it
  worked (the client's own optimistic store update) but never reached `persistModel`, silently
  reverting to the default on the next reconnect. `handleSetModel` now short-circuits that case:
  no live session → persist `modelId`/`provider` straight into `record.config` (the exact same
  write `spawnOrResumeSession`'s first-spawn replay reads back later) and return success, without
  attempting `session.setProviderModel` at all. For an *already-live* session this value is a
  display cache only — it is never sent back to Pi on resume (`resumeSession` only passes `cwd`),
  so it can never override Pi's own remembered model once the session is actually live again; the
  one case where it IS sent back is a deferred draft's first spawn (`spawnOrResumeSession` above),
  which is a `createSession`, not a resume. No protocol schema exists for
  `list_agents_request`/`response` at all — it is, and remains, an untyped ad hoc RPC on both
  server and client.
- **Thinking-level RPC pair (sprint-070/task-002): `agent_set_thinking_request` and
  `agent_thinking_levels_request`** live in `slash-command-operations.ts` and mirror
  `handleSetModel`'s two-branch shape exactly. Set: no live session → `persistThinking` pins the
  requested level into `record.config.thinkingOptionId` (the same write first-spawn replay reads
  back) + `agent_update` broadcast with `thinkingLevel`; live session → `setThinkingOption`, then
  answer/persist/broadcast the EFFECTIVE level off `getRuntimeInfo().thinkingLevel` (the provider
  re-reads Pi `get_state` after the set — task-001's write-back probe), never the requested one.
  List: live sessions only (`requireSession`), delegating to `listThinkingLevels()`; drafts answer
  from the model catalogue client-side, so a draft here is a legitimate `rpc_error`. Both are real
  `messages.ts` schemas (append-only, `level` a dynamic string) and both bootstraps register them
  via the service's `registerHandlers`; the daemon advertises `SERVER_FEATURES.thinkingLevels` so
  clients can capability-gate the composer's thinking selector. `update_agent_request`'s
  thinkingOptionId branch (`session-operations.ts` `handleUpdate`) applies the same
  apply-then-effective-then-persist semantics inline (the helper is private to this service;
  the observable behavior is identical).
- **Thinking-level persistence chain (sprint-070/task-003), four links:** (1) write — task-002's
  `persistThinking`/`handleSetThinking`; (2) replay — `agent-service.ts`
  `spawnOrResumeSession` replays `config.thinkingOptionId` via `setThinkingOption` strictly
  AFTER the model replay and only on first spawn (Pi clamps thinking against the model; on
  resume the block doesn't run — Pi restores from its JSONL, and with the write-back config and
  JSONL cannot diverge); (3) reload — `list_agents` (both bootstraps) reports
  `thinkingLevel: live ?? pinned`, same live-wins-over-pinned shape as `model`; (4) converge —
  `handleSetModel`/`handleCycleModel` write back and broadcast the effective post-switch level
  (task-001 keeps `getRuntimeInfo().thinkingLevel` fresh), so a clamp can never leave the record
  stale. `resolve_default_model` additionally carries the `--no-session get_state`'s fresh
  default level through the daemon cache (pi adapter + mock) for brand-new drafts.
- **Capability-gated instructions compose the system prompt at create time** (`handleCreate`,
  generalized in sprint-051 from task-006 sprint-045's single-flag form): `registerHandlers` passes
  the RPC's own `ctx.session` into `handleCreate` as `wsSession` (named to avoid colliding with the
  function's existing `session: AgentSession` local for the spawned provider session).
  `handleCreate` calls `composeSystemPrompt(config.systemPrompt, (flag) => wsSession?.supports(flag)
  ?? false)`, which walks `compose-system-prompt.ts`'s ordered `CAPABILITY_INSTRUCTIONS` list
  (`inline_image_markdown` → `INLINE_IMAGE_INSTRUCTIONS`, then `file_link_markdown` →
  `FILE_LINK_INSTRUCTIONS`, then `mermaid_diagram_markdown` → `MERMAID_DIAGRAM_INSTRUCTIONS`, then
  `svg_diagram_markdown` → `SVG_DIAGRAM_INSTRUCTIONS`) and
  appends every block whose flag `wsSession` advertises, in that
  fixed order regardless of the `hello` frame's own declaration order. The result becomes
  `effectiveConfig` — a NEW object, never a mutation of the incoming `msg.config`: a caller-supplied
  prompt is always preserved verbatim and always comes first, matching blocks are appended after,
  separated by a blank line; zero matching flags returns the caller prompt unchanged (including
  `undefined` staying `undefined`). `effectiveConfig` (not the raw `config`) is what both the
  persisted `AgentRecord.config` AND the eager-spawn path's `client.createSession(...)` call use, so
  a same-turn immediate spawn and a later `spawnOrResumeSession` replay both see the composed value.
  No `wsSession` (every CLI caller — none of them has a `Session` at hand) →
  every flag check returns `false` → `effectiveConfig.systemPrompt === config.systemPrompt`,
  untouched. Task-005 (below) is what makes the composed value survive a daemon restart:
  `spawnOrResumeSession` passes `record.config.systemPrompt` as `overrides.systemPrompt`, and
  `resumeSession` re-applies it as `--append-system-prompt` (`session-ops.test.ts` pins this).

**MCP reload coordination** (`mcp/mcp-reload-tracker.ts`, `agent/mcp-reload.test.ts`,
`providers/pi/mcp-review.pi.test.ts`; spec `swe/features/mcp-servers.md`): Pi's live session exposes
`reloadResources()`, which asks `get_commands` once for the hidden `pi-studio-reload` registered by
`maintenance.ts`, sends it as a correlated `prompt` only when listed (an unknown `/command` would
reach the model) and returns `ack.disposition === "handled"` — the ack arrives after `ctx.reload()`
finished (RPC sends no lifecycle events, and a reload refused while running still acks handled;
that is why the background sweep skips claimed sessions, while each foreground prompt reloads only
its own claimed session before `executeTurn`). Spawn, resume and import mark the pre-spawn
fingerprint. Prompts await their own single-flight reload, then recheck the file;
a change during a reload is applied before the prompt. Only background sweeps share the two-slot
limiter (queued candidates are revalidated): another agent's unresponsive Pi cannot delay a prompt.
Stop cancels the entire pre-provider window, including reload; archive/delete release its turn
claim without invoking `run`. A spontaneous Pi exit is not a user cancellation: its waiting prompt
ends as `turn_failed`/`error`, preserving the process exit reason. New/switch/clone, like
compaction/shake/fork, wait for a reload under their existing claim before replacing the runtime.
New/switch/clone use `AgentService.afterSessionOperationReload`: 15 s deadline (`reload_timeout`),
Stop (`canceled`), no delayed callback after either refusal, claim freed in `runExclusive`, and
session identity checked before provider handoff. Timers/Stop registration are cleared on all exits;
the shared reload continues. Reload errors log only fixed diagnostics, never provider strings.
Form saves retain a stored `type` omitted from input only if the fully merged entry remains valid
with it; absent types stay absent and transport switches drop incompatible stored types. The credential-free bundled-Pi regression suite gates real `session_shutdown`
handlers and checks local provider requests and actual MCP server process counts.

**`ProviderRegistry`** — resolves a provider id string to an `AgentClient`.
Two built-in providers: `pi` and `mock`.

**Model discovery** (`model-catalogue.ts`, wired in both bootstraps by `registerModelHandlers`;
incident 2026-12-09: one tab sent 9 `list_provider_models` per connect and each spawned a Pi
process, 39 starting at once on a 4-core NFS login node). A sessionless answer costs a whole Pi
process, so the daemon never turns requests into processes one for one:

- `ModelCatalogue` keeps one answer per `(provider, cwd)` for the model list and, separately, the
  default model. An answer stays while its input files are unchanged (`inputFiles`: `stat`
  inode/mtime/size per file, no watcher, so it holds on NFS; Pi: `pi-home.ts`'s
  `piModelInputFiles`; mock: none) and until `invalidate()` (production: every `extension_packs_changed`
  except reason `prerequisite`: each Python install step is one, and dropping the answers for each would
  cost a Pi process per step; an update can change package code no settings file shows).
  Login, logout, custom providers and package installs write `auth.json`/`models.json`/
  `settings.json`, so they need no explicit hook.
- Requests that arrive while a lookup runs wait for it (one lookup per key).
- A failed lookup is not retried for `CATALOGUE_RETRY_MIN_MS` (30 s), doubling up to
  `CATALOGUE_RETRY_MAX_MS` (5 min), unless the input files change or `invalidate()` runs; meanwhile
  the last good answer is served, or the stored error when there is none (one `warn` per failure).
- `PiAgentClient.topLevel` (both lookups) runs at most one sessionless Pi process at a time in the
  daemon (`sessionlessPi`, module-level `createLimiter(1)`), the rest queue.
- **A live session re-reads its files in place** (`swe/features/model-list-refresh.md`): before
  answering from a session, the catalogue fingerprints `inputFiles(provider, <agent cwd>)` and calls
  `AgentSession.reloadModels?()` when they changed since that session's last reload (always on its
  first list: what it read at spawn is unknown); one reload per session at a time, a failure counts as
  read. Pi: the built-in `maintenance.ts` registers the hidden `pi-studio-refresh-models` command
  (`ctx.modelRegistry.refresh({allowNetwork:false})`); `PiAgentSession.reloadModels` sends it as a
  correlated `prompt` only when `get_commands` lists it (asked once per session; an unknown `/command`
  would reach the model), and `listCommands` hides it. Pi acks after the handler ran, emits nothing
  and records nothing in the session.
- **`refresh: true`** on `list_provider_models` (the picker's open) first awaits the bootstrap's
  `syncEndpoints` (`CustomProviderService.syncEndpoints`, provider `pi`; production only).

**`list_provider_models`** (sprint-043) returns
`{ type: "list_provider_models_response", requestId, provider, models: AgentModelDefinition[] }`
— no agent session is spawned. **An optional `agentId` scopes the list to that agent**: when the
agent has a live session belonging to `provider`, it is passed as `session` and the Pi client
answers from that process's own `get_available_models`, uncached, after the reload above. Pi
loads `models.json` once per process and has no RPC to reload it (a live process's list and
`set_model` both ignore a later edit until it is told to refresh), so a fresh discovery can offer a
model the running agent's `set_model` rejects with `Model not found`. No `agentId`, an unknown one,
no live process, or another provider's session all go to the catalogue. `AgentSession.listModels?()` is
the per-process primitive (Pi: `get_available_models` on the session transport; mock: absent).
Since sprint-070/task-001 each entry additionally carries `reasoning?: boolean` and
`thinkingLevels?: string[]` (Pi adapter derives them from the raw `Model` object; the mock marks
its model reasoning with its static list) so the workbench can drive a thinking-level selector
for drafts from the same cached query.
Backs the workbench composer's model-selector popup (`packages/workbench/src/features/chat/
ModelMenu.tsx`). Like `list_providers`/`list_agents_request`, it is registered as a flat ad hoc RPC
with no protocol schema and is not in `sessionMessageSchema`'s discriminated union — it validates
via the `sessionMessageBaseSchema` passthrough fallback. Each returned `AgentModelDefinition`
(`provider-contract.ts`) carries `provider` — the model's OWN underlying LLM provider (e.g.
`"anthropic"`), read
straight from Pi's `Model` object's own `provider` field, NOT the `"pi"` `AgentClient` id used to
resolve which client answered this RPC. Dropping this field when mapping Pi's raw model list was a
real shipped bug: every `agent_set_model_request` calling `setProviderModel("pi", modelId)` failed
with `"Model not found: pi/<modelId>"` since Pi has no model registered under a provider literally
named "pi" — the client must pass each model's own `provider`, never this RPC's `provider` param.

**`resolve_default_model`** (`registerModelHandlers`, both bootstraps) — resolves the model a
brand-new session with no override would run on: settings' configured default, else the
provider's built-in default (docs/settings.md `defaultModel`/`defaultProvider`). Calls
`AgentClient.resolveDefaultModel(opts?: { cwd?: string })` (optional capability; `providers/pi/
agent.ts` implements it by spawning a *transient* `pi --mode rpc --no-session` process purely to
ask `get_state`, then closing it — `--no-session` guarantees no scratch JSONL file is left behind,
the exact risk flagged for spawning a session-anchored process just to read metadata) and returns
`{ type: "resolve_default_model_response", requestId, provider, model?, modelProvider? }`. Answered
by `ModelCatalogue.defaultModel` (see "Model discovery"), so a changed `defaultModel` in
`settings.json` is picked up on the next request. Backs the workbench's "preselect the default model on a
new chat" (`stores/materialize.ts` `resolveDefaultModel`): purely a display seed, never itself
persisted until a draft materializes (`ensureMaterialized`), at which point it's pinned into
`config.model`/`config.modelProvider` exactly like an explicit pick — see "Deferred draft
creation" above.

**`AgentClient` / `AgentSession`** (interfaces in `provider-contract.ts`):
- `AgentClient.createSession(config, ctx)` → `AgentSession`
- `AgentSession.run(prompt, opts)` — start a turn; events emitted via `onEvent(handler)`.
- `AgentSession.startTurn(prompt, opts)` — fire-and-forget turn start, returns `{ turnId }`.
- `AgentSession.interrupt()` — cancel the current turn.
- `AgentSession.steer(message, opts?)` / `AgentSession.followUp(message, opts?)` (both optional,
  present when `capabilities.supportsSteering`) — **inject a message into a LIVE turn** without
  starting a new turn (Pi RPC `steer`/`follow_up`, docs/rpc.md). `steer` is delivered after the
  current assistant turn's tool calls, before the next LLM call; `follow_up` only after the agent
  fully stops. Both are Pi RPC requests resolving `{ disposition: "queued" | "handled" }` (`handled` = an
  extension consumed the message; anything else is `queued`); queue contents still arrive
  asynchronously via a `queue_update` stream event (mapped in `event-mapper.ts`).
  `AgentSession.clearQueue?()` (Pi `clear_queue`) empties the provider queues and resolves
  `{ steering, followUp }` (missing arrays default to `[]`). The mock treats a message starting
  `#handled` as `handled` and queues nothing. Wired as the
  daemon RPCs `steer_agent_request` / `follow_up_agent_request` in `session-operations.ts`
  (`handleSteer`) — these reach the live session directly, never route through a turn, and never
  change agent status. The handler optimistically appends the injected text as a `user_message`
  timeline row so history shows it; `ok:false` when there is no live session. It runs through the
  agent's queue copy (`manager.queues`, `steering-queue.ts`; features/steering-queue-controls.md
  S4–S6, S9): one change at a time per agent, Pi's `queue_update` events held until it ends, then ONE
  `queue_update` carrying `steeringIds` / `followUpIds` (per entry of Pi's lists the `messageId` Pi
  Studio queued it under, `null` for any other string). Pi answering `queued` adds the entry
  `{messageId, kind, text, images, piText}`; `piText` (Pi expands `/skill:` commands and templates
  before queuing) is the last string of the matching list in a `queue_update` that arrived before the
  answer, else the typed text. `handled` leaves no entry and appends a stored
  `user_message_retracted {messageId}` for the row; a request Pi rejects stays an `rpc_error`, its row
  stays, nothing is queued. The recorder passes every provider `queue_update` through the copy
  (`reconcile`: an entry Pi no longer lists was delivered; matched by `piText`, in order, from the
  back, so of two identical entries the earlier one is the delivered one). The copy is dropped when
  the session detaches (one `queue_update` with empty lists and ids when clients were shown a queue);
  a subscriber that joins while it shows a message gets one `queue_update` after its answer; the idle
  reaper never closes an agent whose copy holds a message.
- **Retract and Send now** (`steering-controls.ts`, sprint 184; features/steering-queue-controls.md
  S1–S3, S8–S11, S14, S16): `steer_retract_request {agentId, messageId}` and `steer_force_request
  {agentId, messageId?}`, registered by `registerSteeringControlHandlers` in both bootstraps
  (`steeringControls` comes with `SERVER_FEATURES`). Pi can only clear its whole queue
  (`clear_queue`), so both run through `queue.run`, take the copy's entries out (`takeAll`, echo
  expectations forgotten), clear Pi's queue, place the copy's entries in what it returned
  (`placeEntries`, same matching as `reconcile`) and put every string back into its own kind, in
  order: copy entries with their text, images and `messageId` (echo expected again, no new row),
  other strings as text. A put-back Pi refuses or `handled` is logged (`warn`) and an entry's row is
  retracted. Retract answers `{ok:true, text, images?}` and appends `user_message_retracted`;
  `{ok:false, reason:"not_queued"}` when the copy lacks the message or Pi delivered it before the
  clear (the rest is put back). Force: `not_queued` (given id missing, or no id and an empty copy),
  `compacting` (`manager.claimKind` is a compaction), else the target is resolved after the clear
  (the given id, or the copy's oldest entry still in the lists: an extension's string is never the
  target); a turn in flight is cancelled with the existing interrupt and `manager.whenUnclaimed` is
  raced against `FORCE_CANCEL_TIMEOUT_MS` (30 s → `cancel_timeout`, everything put back with the
  target where it was); the prompt is accepted by `AgentService.handleSendPrompt` (a new
  `messageId`; `busy` → the old row retracted, `{ok:false, reason:"busy", text, images?}`); on
  acceptance the old row is retracted, the turn begins, then the rest is put back, so clients get
  ONE `queue_update` at the end and never see the queue empty. Unknown or archived agent: `rpc_error`
  (`unknown agent`). Tests: `steering-controls.test.ts` (mock provider, fake timers).
- `AgentSession.close()` — shut down the session.
- `AgentSession.update(patch)` — change model/mode/features without recreating.
- `AgentSession.importSession(args)` / `AgentClient.importSession(args)` — resume a
  provider-native session by its handle.
- **`RunOptions.images`** (`RunOptions`/`StartTurnOptions`) carries `ImageAttachment[]` (the
  protocol wire shape `{ mimeType?, data? }`, base64 data). The provider is responsible for
  translating this into its native prompt-image format at the boundary (see Pi provider below).
- **Slash-command operations** (`AgentSession`, all optional, sprint-037): `getSessionStats`,
  `compact`, `newSession`, `switchSession`, `clone`, `setSessionName`,
  `exportHtml`, `setProviderModel`, `cycleModel`, `getLastAssistantText` — mirror Pi built-in slash
  commands that have a real Pi RPC equivalent (`/session`, `/compact`, `/new`, `/resume`,
  `/clone`, `/name`, `/export`, `/model`, `/copy`). Wired as their own daemon RPCs by
  `slash-command-operations.ts` (`agent_session_stats_request`, `agent_compact_request`, …,
  `agent_set_thinking_request`, `agent_thinking_levels_request`), NOT
  routed through `prompt` — Pi's own RPC contract states built-in TUI commands without one of
  these RPC equivalents (`/settings`, `/hotkeys`, …) are never expanded by `prompt` and have no
  wire representation here. Unimplemented on a provider (e.g. `mock`) → `rpc_error`, never silent.
  `handleSessionStats` (sprint-042) back-fills `payload.model` from
  `session.getRuntimeInfo().model` whenever the provider's own `getSessionStats()` result omits
  it — making the RPC a self-correcting model source for a poll-driven client (covers `/model`
  cycle and cross-client changes an `agent_update` broadcast alone can't fully convey).
- **Stream events outside a turn are recorded by the `SessionRecorder`** (sprint-074 for
  compaction, sprint-169 for every other event). It holds the one standing subscription of each
  attached session, so an event emitted while no client turn runs is recorded too.
  `SlashCommandOperationsService.handleCompact`:
  (1) rejects with `busy: …` through `AgentManager.runExclusive(id, "compaction", …)` when a turn,
  a compaction or a session operation holds the agent — Pi's `compact()` starts with `abort()`, so
  compacting mid-turn would kill the run and a second compact would cancel the first (a deliberate
  CLI-visible change: `pi-studio agent compact` on a running agent errors); (2) the claim is held
  until every later step has finished, and also refuses a send meanwhile; (3) resumes a
  process-less record through
  `spawnOrResumeSession` (every record after a daemon restart) instead of failing with
  `has no live session`; (4) `timelineFor` BEFORE the first append (seeds history from the provider;
  an unseeded first append would create an empty store that `seedTimeline` never overwrites); (5) does not
  subscribe: the recorder records the `compaction` rows and the handler awaits
  `service.recorded(agentId)` before answering; (6) if `compact()` rejects, `service.failOpenCompaction`
  records and broadcasts a synthetic `failed` with the same `compactionId` when a `started` row has no
  terminal. Status is never
  touched. Automatic compactions need none of this: they sit inside `executeTurn`'s window (one that
  outlives the turn keeps the agent claimed, see "Automatic maintenance, daemon side"), and a
  `failed` compaction is not `kind:"error"` so the final-status derivation is unaffected. The
  `compactionEvents` flag needs no wiring: `ws-server.ts` and `bootstrap.ts` advertise every
  `SERVER_FEATURES` key. Tests: `agent/compact-handler.test.ts`.
- **Command discovery** (`AgentSession.listCommands?()`, optional, sprint-040): surfaces Pi's
  `get_commands` RPC — extension commands (`pi.registerCommand()`), prompt templates (global
  `~/.pi/agent/prompts/*.md`; project `<cwd>/.pi/prompts/*.md`, gated behind Pi's own project-trust
  decision — see `~/.pi/agent/trust.json` — a bare untrusted `.pi/prompts/` dir is silently
  invisible to `get_commands`, not an error), and skills (`.pi/agent/skills/<name>/SKILL.md`) — a
  set disjoint from the built-in slash commands above (Pi's own structured RPCs are never returned
  by `get_commands`). Wired as `agent_list_commands_request`/`_response` by
  `slash-command-operations.ts`'s `handleListCommands`; unlike every other handler in that file it
  lazily spawns/resumes (`ensureSession`, same as `AgentService.handleSendPrompt`) instead
  of requiring an already-live `managed.session` — the workbench's `/` picker must work on a
  never-sent "New chat" draft, which otherwise has no process yet. `AgentCommandDefinition` carries
  `name` (required), optional `id`/`label`/`description`/`source`
  (`extension`\|`prompt`\|`skill`)/`scope` (`user`\|`project`\|`temporary`)/`path`. Implemented for
  `pi` (maps `RpcSlashCommand.sourceInfo`) and `mock` (fixed 3-entry list, one per source, for
  dependency-free testing); unimplemented on a provider → `rpc_error`, never silent. Consumed by the
  SDK (`client.agent(id).listCommands()`), CLI (`pi-studio agent commands <agentId>`), and the
  workbench's `/` composer picker (`packages/workbench/AGENTS.md` § Slash-command picker).
- **A `/`-prefixed prompt must not hang the turn** (`providers/pi/agent.ts`'s `run`/
  `runSlashPrompt`, workbench slash commands): Pi runs an extension command inline and returns
  from `prompt()` immediately — **no turn lifecycle event is ever emitted for it** — but
  `PiAgentSession.run()` otherwise only resolves on `turn_completed`/`turn_failed`/`turn_canceled`,
  so awaiting one for an inline command would hang the turn (and the agent's `"running"` status)
  forever. `run` routes any prompt starting with `/` through `runSlashPrompt`, which sends `prompt`
  as a correlated `request` (not the usual fire-and-forget `notify`) so Pi's own ack is observable,
  then reads the ack's `data.disposition` (Pi ≥ 0.99.0): `"handled"` means the command ran inline
  and there is no turn to await (return immediately); `"started"`/`"queued"` means a real run is in
  flight (a prompt template or a `pi.sendMessage` skill/extension call) and the existing
  terminal-event wait applies as normal. An ack rejection surfaces as a rejected turn instead of
  being silently dropped the way an unmatched `notify` response is. A `command` override pointing
  at a Pi older than 0.99.0 (no `disposition`) would hang an inline command's turn — the daemon
  requires Pi ≥ 1.1.0 (root `AGENTS.md` § Pi dependency posture).
- **A plain prompt Pi refuses ends as `turn_failed`** (`rpc-transport.ts` `handleLine`,
  `event-mapper.ts` `case "response"`; found live, sprint-152/task-005): a turn's `prompt` is a
  `notify`, so it has no id, and Pi refuses it before any run starts (no model, no credential, a
  compaction running) with a failed `prompt` response and no `agent_start`/`agent_settled`. The
  transport used to drop that response (no pending id), so the turn never ended: the agent stayed
  `running` and `stop` did not free it. An id-less failed response now goes to the session as an
  event (a response with an id nobody waits for is still dropped), and the mapper turns a failed
  `prompt` response into `turn_failed {error}` (Pi's text), the whole outcome of that turn; the
  same response for any other command maps to nothing. Tests: `pi-adapter.test.ts` (mapper),
  `rpc-transport.test.ts` ("a prompt Pi refuses", real child process).

**Pi provider** (`providers/pi/`):
- Spawns `piCommand(["--mode", "rpc"])` of `runtime/self.ts` (the bundled CLI under `process.execPath`
  on Node, `[execPath, "__pi", …]` in the binary), or a configured `command`; with no bundled Pi it
  falls back to a global `pi --mode rpc` on `$PATH`. `extensions/sync-executor.ts` and
  `resources/resource-service.ts` build every Pi / `skills` spawn the same way, never from
  `resolveBundledPiCli()` + `process.execPath` directly.
- **`resolveBundledPiCli()` (`rpc-transport.ts`) reads the Pi package's own `package.json`
  `bin.pi`** rather than hardcoding an entrypoint, falling back to `dist/bundle/cli.js` (Pi's
  declared `bin` since 0.84.4) then `dist/cli.js` (its `bin` through 0.84.3, still shipped). Pi
  relocated that path in 0.84.4 and the dependency range accepts future minors
  (`^1.11.0`, root `AGENTS.md` § Pi dependency posture), so a hardcoded path would
  silently degrade to a global `pi` on `$PATH` at the next relocation. `transport-errors.test.ts`
  asserts the resolved path *equals* the declared `bin`, so such a move fails loudly.
- `rpc-transport.ts` captures the spawned process's stderr (last 16 KiB) and folds it into both
  the daemon log (`pi process exited non-zero` / `… with commands in flight`) and the `error`
  stream event's `message` on a crash — a non-zero/signal exit with no stderr output surfaces as
  a bare exit-code message instead.
- **Requests to Pi time out; a closed Pi is really stopped** (sprint-149/task-002).
  `createProcessTransport(spawnArgs, {requestTimeoutMs, longRequestTimeoutMs, killGraceMs})`
  (defaults `PI_REQUEST_TIMEOUT_MS` 60 s, `PI_LONG_REQUEST_TIMEOUT_MS` 10 min, `PI_KILL_GRACE_MS`
  5 s). A request unanswered after its timeout rejects with `pi request '<command>' timed out
  after <n> ms` and logs `warn` "pi request timed out"; the process is left running and a late
  answer is dropped. `compact` (the SDK's `COMPACT_TIMEOUT_MS` is the same 10 min) and the
  correlated slash `prompt` (Pi acks it only after an extension command ran inline) use the long
  bound. `close()` rejects what is pending (later requests reject too), tree-kills with SIGTERM,
  SIGKILLs the tree if the process has not exited when the grace ends (`warn` "pi process ignored
  SIGTERM; sending SIGKILL") and resolves when the process has exited; memoized. `PiAgentClient`'s
  `topLevel` (model listing, default-model resolution) closes its transient process in `finally`,
  so a timeout reaps it. stdout/stderr are decoded with `setEncoding("utf8")`, so a multibyte
  character split across chunks arrives intact. Tests: `rpc-transport.test.ts` (fake timers for
  the timeout; real child scripts for SIGKILL and the split character).
- **A Pi process that ends on its own ends its turn and is replaced at the next message**
  (sprint-149/task-001). The transport's `exit` handler fails it on *any* exit that `close()` did
  not ask for — non-zero, a signal (`code` null, e.g. the OOM killer's SIGKILL) or an unrequested
  exit 0 — rejecting what is pending and emitting one `error` frame with the exit status and stderr
  (a turn's `prompt` is a `notify`, so nothing is pending during a turn). A requested exit only
  rejects what is pending, with no frame. `PiAgentSession.handleProcessExit` takes that frame (only
  the transport emits it, only once the process is gone; the first one counts) and records
  `processFailure`. If `run()` is in flight it emits `turn_failed{error}` — the terminal the turn
  waits for — and between turns it emits nothing (no turn to fail). It then calls the `onExit`
  listeners. `run()` on an already dead session ends at once with `turn_failed` and writes no
  `prompt` (Pi exits at start-up when an extension fails to load; stderr names it).
  `close()` (archive, delete, shutdown) sets `closed`, drops the listeners and never reports; a
  turn still running ends as `turn_canceled` first (never `turn_failed`), so `run()` resolves, and
  a slash prompt's pending ack rejected by the close is not a failure. The mock does the same.
- **Idle Pi processes** (features/daemon-performance.md Part A; production bootstrap only, the dev
  daemon's mock sessions stay). `agents.idleTimeoutMinutes` (default 20; env
  `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES` wins, a value that is not a number ≥ 0 is ignored; `0`
  starts no timer). `AgentManager` keeps a last-activity time per agent: restarted by
  `attachSession`, by taking and by releasing a claim, and by `touch(id)`, which `ensureSession`
  calls when it hands out the attached session. Read-only requests (`agent_session_stats_request`,
  `agent_thinking_levels_request`, model/thinking changes) go through `requireSession`/the live
  session and neither touch nor start a process. `startIdleSessionReaper` (`idle-session-reaper.ts`,
  unref'd 60 s timer, `idleSweepPeriodMs` test seam on `DaemonOptions`) closes an agent when it has a
  session, has been idle for the period, holds no claim, has no spawn in flight, is not
  `running`/`initializing`, has no pending `agent_ui` dialog (`AgentUiService.listPending`), holds no
  message Pi Studio queued (`manager.queues.holds(id)`: a Stop leaves the queue in Pi) and
  `session.hasBlockingChildProcesses()` answers `false` (absent member: never closed; the answer is
  awaited, then eligibility is checked again against the same session). `closeIdleSession(id)` saves the
  handle on the record (`updatedAt` untouched, so the list order does not move), sets
  `managed.session = null` and closes the session in the background (a failure is `warn`ed); a
  prompt that arrives during the close resumes a new process through `ensureSession` instead of
  being refused with `busy`, and the closed session's exit is ignored by `detachDeadSession`.
  Nothing is broadcast and the status does not change; the agent's retained extension UI is swept.
  One `info` line per closed process (`agentId`, `idleMinutes`). Pi's `hasBlockingChildProcesses`
  (`providers/pi/child-processes.ts`) reads its direct children with argv — Linux `pgrep -P <pid>` +
  `/proc/<child>/cmdline` (NUL-split, empty arguments kept, npm title padding stripped), macOS
  `ps -A -o pid=,ppid=,args=` filtered by ppid — and answers `false` only when every child matches an
  enabled valid stdio MCP entry from the injected `enabledStdioEntries` getter (`bootstrap.ts` reads
  `<agentDir>/mcp.json` cached by fingerprint). `matchesMcpEntry` matches the expanded `~` args as
  the argv tail with an element before it whose basename starts with the command, an npx process's
  rewritten `npm exec …` title via the npm 11 mirror (`npx-process-title.ts`, full title, configured
  positionals redacted), or a known interpreter with optional flags running the command/shebang
  script (shell `-c`/combined `-ec` and node/python eval/print/command/module flags excluded); a
  `uvx`-style command exec'd away to a Python script is also recognized. No enabled entries: every
  child blocks. No pid, Windows, no `pgrep`/`ps`, a bad exit status, an unreadable argv or entries
  getter answers `true` with one `warn` per daemon process (live: a daemon whose `PATH` has no
  `pgrep` closed nothing and warned once). An idle Pi has no child with the `core` or `science` packs (probed on
  Linux, sprint 165). A background job from Pi's bash tool (`cmd &`) is reparented away from Pi when the tool's shell
  exits: it does not count as a child and survives the close (live run `docs/idle-processes-live-results.md`). A closed
  agent is an agent after a restart: no session, so `agent_session_stats_request` and `agent_thinking_levels_request`
  answer `rpc_error` (logged at `warn` by the dispatcher), and `list_agents` has no live model or thinking level.
  Tests: `idle-session-reaper.test.ts`, `daemon/idle-sessions-e2e.test.ts`,
  `providers/pi/child-processes.test.ts`.
- **`AgentSession.onExit?(cb)`** (`provider-contract.ts`) is the dead-session signal: called once
  with the reason when the runtime ends without `close()`; a session already dead reports at once.
  Pi implements it; the mock implements it with a `crash(reason)` test hook (turn in progress →
  `turn_failed`, then the listeners). `AgentManager.attachSession` subscribes; on exit
  `detachDeadSession` sets `managed.session = null` (only if that session is still the attached
  one) and the status to `error` (not for a `closed` agent), so `send_agent_prompt` goes through
  `spawnOrResumeSession` and resumes the persisted session file. A turn in progress gets the same
  `error` status from `executeTurn`'s settle (last row `turn_failed`). Tests:
  `agent-recovery.test.ts` (service + real `PiAgentClient` over a fake transport),
  `transport-errors.test.ts`, `pi-adapter.test.ts` ("a dead Pi process ends the turn").
- **`resumeSession(handle, …)` always spawns a fresh `pi --mode rpc` process, then issues
  `switch_session` to load `handle.nativeHandle`'s JSONL history into it.** RPC mode has no CLI
  flag to preload a session at spawn — `--session <path>` is a TUI-only flag (docs/usage.md),
  absent from `docs/rpc.md`'s own "Common options" — so a freshly spawned process always starts
  on its own new/default session with zero history; `switch_session` is the documented RPC
  mechanism for loading one into an already-running process. `importSession` calls
  `resumeSession` internally and shares this same requirement. Skipping this call was a real bug:
  the daemon's own record/timeline still showed the full prior conversation (fetched separately
  from `agents/**.json`), so the UI looked fine right up until the next prompt, which then got no
  prior context at all — after a daemon restart or `/import`, the live `pi` process had amnesia
  even though the chat history on screen looked intact.
- **`new_session`/`switch_session`/`clone` REBIND the process to a different JSONL session
  file, so both the session's `sessionFile` and the record's `persistence` handle must follow.**
  Pi builds a fresh `SessionManager` for each of those commands, so the file learned at spawn
  (`discoverState`) is stale the instant one succeeds. `PiAgentSession` re-reads `get_state`
  (`refreshSessionFile()`, which deliberately overwrites the known file, unlike `discoverState`)
  after each non-cancelled op, and `slash-command-operations.ts`'s `/new`, `/resume`,
  `/clone` handlers then call `AgentManager.persistSessionHandle` so the record follows. Without
  this, the next daemon start rehydrated the timeline from — and resumed the process into — the
  *pre-operation* conversation: restored history stopped at the moment of the `/new`//clone,
  while the live agent (reading Pi's actual current file) remembered the newer turns. A cancelled
  op rebinds nothing, so it neither re-reads `get_state` nor re-saves the record.
- **Fork creates a new session; nothing is rebound** (sprint 188, `swe/features/conversation-fork.md`).
  `handleFork` looks the source up (`RpcError` `not_found`), refuses `busy` while it is
  running/compacting/initializing (a plain pre-check; it takes **no claim** on the source, so
  concurrent forks of one source both succeed), needs `forkSession` and a session file
  (`not_forkable`), and under one daemon-wide fork lock computes the numbered title over **all**
  records (archived included, `fork-title.ts`), calls `client.forkSession` (`ForkError` code
  `invalid_entry` becomes the `rpc_error` code), adds an idle record (copied `config`, labels minus
  `title`, `figureSources = [...(source.figureSources ?? []), source.id]`, `persistence` = the new
  handle or absent for a first-message fork) and broadcasts `agent_update {status: "idle", title}`.
  No process is spawned and the source's record, process, timeline and todos are untouched; the
  answer is `{agent: <list entry>, text, images}`. `handleForkMessages` answers from the file
  (`forkMessages`) without `ensureSession`; it lists image-only messages too (text `''`).
  The new record resumes through `resumeSession`, and Pi restores model and thinking level from the
  branch's own entries (a source that changed model after the fork point forks with the model active
  at the fork point). There is no timeline reset, no `agent_timeline_reset` broadcast and no
  `TimelineRegistry.reset`.
- **`createSession`/`resumeSession` must stay in agreement on `systemPrompt` handling** (task-005,
  sprint-045): `resumeSession` builds its spawn args from `overrides?.systemPrompt` (the session's
  `record.config`), exactly as `createSession` does from `config.systemPrompt`, so a restart or a
  deferred draft's first resume keeps the per-session prompt. There is no daemon-wide default
  prompt (`PiClientDeps.appendSystemPrompt` and `daemon.appendSystemPrompt` were removed). Each method
  carries a `NOTE:` pointing at the other. `importSession` shares `resumeSession`'s path. This is what
  makes the inline-image capability's composed system prompt (`handleCreate`'s `effectiveConfig`
  above) survive a restart-then-resume.
- **`hydrateTimelineFromSessionFile`'s user-message mapping used to drop attached images on
  restart+resume** (`session-hydration.ts`'s `mapMessage()`, `case "user"` — a real bug, not a
  documented limitation): it only ever extracted `type === "text"` blocks from a persisted
  message's `content` array via `textOf()`, with no code path reconstructing an `images` field —
  so a user's attached-image thumbnail (durably written into Pi's own session JSONL as an
  `ImageContent` block by `toPiImages()`, `providers/pi/agent.ts`) rendered fine right up until a
  daemon restart, then silently vanished from the chat timeline on resume even though the
  original file/bytes were never touched — indistinguishable from data loss, but purely a
  rehydration-adapter gap. Fixed by `imagesOf()`, the inverse of `toPiImages()`, extracting
  `type === "image"` blocks back into the protocol's `ImageAttachment` shape (`{mimeType, data}`)
  and attaching them to the rehydrated `user_message` event — mirroring how the assistant-message
  branch already preserved `text`/`thinking`/`toolCall` blocks verbatim. Returns `undefined` (not
  `[]`) when there are none, matching the live `user_message` event's shape.
- **`getRuntimeInfo().model` is cached, not live** — Pi has no synchronous way to report its
  current model, and the contract method `getRuntimeInfo()` cannot itself make an RPC call.
  `discoverState()` (also renamed from `discoverSessionFile()`, sprint-042) issues ONE `get_state`
  call after both `createSession` and `resumeSession` construct the session, reading Pi's `Model`
  object (`{id, name, api, provider}`, docs/rpc.md § Model) out of `data.model` into a cached
  field — never clobbering an already-known `sessionFile` (resume/import anchor it up front).
  `setProviderModel`/`cycleModel` also update the cache from their own responses, so an explicit
  `/model` set/cycle is reflected immediately, not only on the next `discoverState()`. Before this,
  `getRuntimeInfo().model` was always `undefined` for the real `pi` provider — only the `mock`
  provider ever populated it — silently defeating `list_agents_request`'s `model` field (above)
  and `agent_session_stats_request`'s runtime-info fallback (`slash-command-operations.ts`
  `handleSessionStats`) for the only provider used in production. Caught by a live smoke test
  against a real spawned `pi --mode rpc` process, not by any unit test.
- **`getRuntimeInfo().thinkingLevel` is cached the same way as `model`** (sprint-070/task-001) —
  `discoverState()` also captures `get_state.thinkingLevel`, and every operation that can change
  the effective level refreshes it: `setThinkingOption` (Pi RPC `set_thinking_level`) and
  `setProviderModel` (Pi RPC `set_model`) both re-read `get_state` afterwards because those
  responses carry NO level, while `cycleModel` reads it off its own response (the one Pi RPC
  that returns it). This is the silent-clamping write-back probe: Pi clamps to the model's
  capabilities without saying so, so the daemon must always learn the EFFECTIVE level, never
  trust the requested one. `listThinkingLevels()` maps `get_available_thinking_levels`
  (authoritative per current model; `["off"]` for non-reasoning models). The `mock` provider
  ships the same surface with a static `["off","low","medium","high"]` list and clamps unknown
  picks to `off`.
- **`listModels()` carries per-model `reasoning` + derived `thinkingLevels`** (sprint-070/
  task-001): Pi's raw `Model` objects expose `reasoning` and `thinkingLevelMap`, and
  `providers/pi/thinking-levels.ts`'s pure `deriveThinkingLevels` mirrors pi-ai's
  `getSupportedThinkingLevels` (`!reasoning → ["off"]`; else the 7-level ladder filtered by the
  map's tristate — `null` removes, `xhigh`/`max` opt-in). pi-ai is a nested transitive dep, not
  importable; drift self-corrects at set time via the write-back above. Lets clients offer
  draft sessions the right level list with no live process and zero extra spawns.
- Communicates over stdin/stdout as JSONL (`PiRpcTransport`).
- `event-mapper.ts` maps raw Pi events (`assistant_message`, `tool_call`, `turn_completed`, …)
  to `AgentStreamEvent`s.
- **`text_end`/`thinking_end` map to textless `final: true` markers** (`assistant_message`/
  `reasoning`). They used to fall through to `null`, which left `agent_end → turn_completed` as
  the only signal a message had finished — an entire tool loop after the model actually stopped
  writing. Clients use `final` to finalize a row (the workbench swaps its plain-text streaming
  tier for rendered markdown there); see `assistant_message.final` in `packages/protocol/
  AGENTS.md`. `session-hydration.ts` sets the same flag on each whole text/thinking block it
  replays out of Pi's JSONL, so restored history finalizes identically.
- **Tool output streaming (sprint-058, `swe/features/tool-output-streaming.md`).**
  `tool_execution_update` maps to a partial `tool_call` (`status: "running"`, `partial: true`);
  `outputOf` reads `result.content ?? partialResult.content`. `PiAgentSession.emit()` routes
  mapped events through `createToolOutputCoalescer` (`tool-output-coalescer.ts`, injectable clock):
  per `callId`, leading + trailing edge every `PARTIAL_MIN_INTERVAL_MS` (200), latest snapshot wins,
  output tail-capped to `PARTIAL_OUTPUT_CAP_BYTES` (65536). Partials are never pushed into the
  session's replay history; any non-partial event for a call, a turn terminal or `close()` cancels
  pending flushes, so no partial follows its call's terminal event. **Snapshot-vs-delta is
  tool-specific:** Pi's `partialResult` contract says whether it replaces or extends the earlier
  update depends on the tool; only `bash` (accumulated snapshots) is verified. A delta-style tool
  would render only its latest chunk — a documented degradation, not reconciled here.
- **`agent_end`'s `messages` array is the only place a live turn's real outcome is decided** — it
  used to unconditionally map to `turn_completed`, ignoring the payload entirely. `session-
  hydration.ts` (restore-from-JSONL) always correctly read the closing assistant message's
  `stopReason`/`errorMessage` to emit `turn_failed`/`turn_canceled`, but the *live* mapper did
  not mirror that check — so a turn that failed immediately (e.g. a provider 429/quota-exceeded
  rejection) was reported live as a plain success: no `turn_failed`/error ever reached the
  client's live stream, the turn's own status computation in `executeTurn` (which trusts this same mapping)
  never learned the turn failed either, and the error only became visible after a full
  reconnect/restore re-read the (correctly-hydrated) persisted timeline. Fixed by having the
  `agent_end` case find the last assistant-role message in `event.messages` and check its
  `stopReason` exactly like `session-hydration.ts` does, before falling back to
  `turn_completed`. Caught by live-testing the exact repro (fresh chat → pick a model known to
  429 → send) against a real `pi --mode rpc` process, not by any pre-existing unit test.
- **`agent_end` is per-run, never the turn's terminal event** (sprint-041): Pi's session run loop
  emits ONE `agent_end` per low-level run — an auto-retried transient failure (`willRetry:true`),
  overflow-compaction, or a queued steering/follow-up continuation all loop into another run
  before the turn truly ends, with exactly one `agent_settled` at the true end. `createPiEventMapper()`
  (`event-mapper.ts`) is now a stateful factory — one instance per session (`PiAgentSession` holds
  it for the session's lifetime) — that latches the disposition each `agent_end` implies (the
  `stopReason` check from the bullet above, moved into the latch) and returns `null`; only
  `agent_settled` emits the turn-closer stream event. Before this, a retried/continued turn
  resolved `session.run()` — and with it `executeTurn`'s `unsubscribe()`, status flip to `idle`, and
  `autoArchive` — mid-turn, on the first `agent_end`, silently dropping every row streamed after
  it. `agent_settled.aborted: true` (Pi ≥ 1.1.0) overrides the latch with `turn_canceled`: an
  abort that lands between runs (auto-retry backoff, compaction) produces no
  `stopReason: "aborted"` message to latch, so before honouring it such a turn settled as
  `turn_completed`. The old stateless `mapPiEvent(raw)` remains as a thin single-event shim over a
  fresh mapper instance (used by ~10 turn-agnostic unit assertions); it can no longer report a
  turn's terminal.
- **`compaction_start`/`compaction_end` map to one upserted `compaction` stream event** (sprint-074):
  the stateful mapper mints a `compactionId` (`randomUUID()`) at `compaction_start`, holds it as the
  open compaction, and reuses it for the matching `compaction_end` (a stray end mints a fresh id so
  it still yields exactly one terminal row). Phase: `aborted` → `canceled`; `result` present →
  `completed` (`tokensBefore`, `estimatedTokensAfter`, `summary`, `willRetry`); otherwise `failed`
  with `error: errorMessage`. A failed compaction is deliberately not `kind:"error"`. Pi emits an
  end before throwing on every `compact()` failure path (incl. "Nothing to compact"). Automatic
  (threshold/overflow) compactions happen inside a turn, so `executeTurn`'s subscription already carries
  them; the manual path needs its own subscription window (`handleCompact`, task-003).
  `session-hydration.ts` replays each Pi `compaction` entry on the active branch as a lone
  `completed` row (`compactionId = entry.id`, `tokensBefore`, `summary`) at its branch position —
  Pi persists neither `reason` nor `estimatedTokensAfter`, and nothing for failed/cancelled ones.
  A threshold compaction the maintenance extension cancelled never reaches the mapper (the
  `threshold-compaction-gate.ts` drops it, see "Automatic maintenance, daemon side").
  The mock provider's `compact()` emits `started`, waits `compactDelayMs` (default 1.5 s, a
  `MockSessionOptions` field) and emits `completed` with 168k → 14k.
- Discovers models via the top-level `get_available_models` RPC (no scratch session).
- A `~` in `cwd` is expanded to `os.homedir()` before spawning.
- **`daemon.piHome`** (`config.json`, or `PI_STUDIO_PI_HOME` env): redirects the bundled Pi CLI's
  own `.pi` config dir. `provider-registry.ts#buildPiClient` derives
  `PI_CODING_AGENT_DIR=<piHome>/agent` and `PI_CODING_AGENT_SESSION_DIR=<piHome>/agent/sessions`
  as the base env for every spawned `pi` process; an explicit `agents.providers.pi.env` entry
  overrides these (merged last in `PiAgentClient.buildEnv`).
- **Prompt images:** `startTurn` translates `RunOptions.images` (wire shape `{ mimeType, data }`)
  into Pi's `ImageContent` shape `{ type: "image", data, mimeType }` before the `prompt` RPC
  notify (`docs/rpc.md` — `{ type: "prompt", message, images? }`). The wire shape is NOT forwarded
  verbatim; conversion happens at this boundary so the wire protocol stays provider-neutral.

**Mock provider** (`providers/mock/`):
- In-process, emits synthetic events on a small timer loop.
- No credentials; used for smoke tests and POC.

**`TimelineStore`**:
- Append-only event log, capped per agent.
- Cursor-based paging via `fetchAgentTimeline(agentId, cursor, direction, limit)`.
- Collapsed/merged view for UI display.

**Tool-call permissions** are retired (sprint-086): no `PermissionService`, provider-contract members, MCP tools or CLI group remain. The `agent_permission_*` / `agent.permission.respond.request` schemas stay in the protocol (append-only, unread) and answer `unknown_message_type`. Pi's questions travel on `agent_ui_*`.

### Provider auth (`agent/provider-auth/`)

Remote-driven Pi login flows over the WebSocket (sprint-055, swe/features/provider-auth-rpc.md) —
lets a remote client without CLI shell access run the same login Pi's `ModelRuntime`
drives for `pi-studio auth login` (`packages/cli`'s independent, local-only sibling — the two share
no code, only the same underlying `auth.json`/`models.json` files via `resolvePiAuthPaths`).

- **`pi-home.ts`'s `resolvePiAuthPaths(config)`** derives `<agentDir>/auth.json` /
  `<agentDir>/models.json` from the same `resolvePiAgentDir(config)` every spawned `pi --mode rpc`
  process's `PI_CODING_AGENT_DIR` is built from (`piHomeEnv`) — the one intentional coupling point
  that guarantees a credential written over this RPC family is the exact credential a
  daemon-spawned agent reads. Verified live (not just unit-tested): sprint-055/task-005 wrote a
  fake key through the wire flow, then spawned a real `pi` agent against the same daemon+config and
  observed it fail with a real OpenAI `401` citing that exact key — proof the two paths agree, not
  just an assertion that they should.
- **`pi-auth-runtime.ts`**: the lazy `PiAuthRuntime` seam onto Pi's real `ModelRuntime` —
  constructed on first use only, from the paths above; `listProviders`/`checkAuth` (bounded, like
  `checkAuthBounded` in sprint-054's CLI sibling)/`login`/`logout`. Structural type mirrors of
  `AuthPrompt`/`AuthEvent`/`AuthInteraction` are declared locally (not imported from
  `@earendil-works/pi-ai`, which doesn't export them) — `ModelRuntime.login()` accepts anything
  shaped like `AuthInteractionLike`. `login` passes `{ getDeviceId }` (from
  `createPiAuthRuntime(paths, { getDeviceId })`; bootstrap wires `getOrCreatePiDeviceId` for the
  agent dir) as Pi's 4th argument: Sign in with ChatGPT refuses to start without a device UUID.
- **`provider-auth-service.ts`**'s `ProviderAuthService` turns Pi's callback-style
  `AuthInteraction` into daemon-side flow state: one active flow per session (a second `login`
  cancels the first), a per-session push (`provider_auth_flow_event`, deliberately outside
  `sessionMessageSchema`'s union — a passthrough family like `checkout_status_update`/
  `file_changed`, never "fixed" with a dedicated schema entry), and a parked promise resolved by
  `provider_auth_respond_request`. **Domain errors never throw** — `login`/`respond`/`logout` all
  return `{ ok: false, error: "unknown_provider" | "unsupported_auth_type" | "not_found" | … }`
  instead, the same convention `slash-command-operations.ts`/`extensions-rpc.ts` use; a thrown
  `rpc_error`/`handler_error` is reserved for a genuine bug, not an expected domain outcome.
  `respond` returns the identical opaque `not_found` for an unknown flowId, a stale promptId, and a
  flowId owned by a different session — existence is never leaked. `cancel` is unconditionally
  idempotent instead (`{ ok: true }` always — the wire schema has no `error` field for it).
- **Owns its `SessionSubscriptions` entry directly**, not the RPC layer — `login` registers
  `provider_auth_flow:<flowId>` synchronously, in the same tick the flow is created, and
  `settleFlow` removes it when the flow ends any way at all (explicit cancel, TTL, or the runtime
  settling on its own). This is *not* the file-watch/checkout precedent (their `-rpc.ts` module
  owns the subscription): an RPC layer that only adds the entry *after* awaiting `login()`'s result
  has a real race against the fire-and-forget flow settling first, which can register a disposer
  for a flow that already ended — caught by a failing test in sprint-055/task-004, not by
  inspection. **Disconnect-cancels-flow is then free**: `SessionSubscriptions.disposeSession`,
  already called from `ws-server`'s socket-close hook for every subscription family, aborts the
  flow and emits a terminal `done { ok: false, error: "cancelled" }` — confirmed live, including
  that the daemon stays healthy and accepts new connections afterward.
  `ProviderAuthService.close()` (shutdown step `login flows`) aborts every flow the same way, with
  `error: "shutting_down"`, and a later `login` returns `{ ok: false, error: "shutting_down" }`; the
  flow TTL timers are `unref`'d.
- **`provider-auth-rpc.ts`**'s `registerProviderAuthHandlers` is a pure pass-through onto the
  service for exactly this reason — no `SessionSubscriptions` dep, no policy, only wire-input
  coercion (the router never validates a session message's shape before dispatch).
- **Custom OpenAI-compatible providers (`custom-providers.ts`)** — Settings → Model Providers →
  Add custom provider. `provider_custom_save_request {provider?, name, baseUrl, apiKey?}` fetches
  `GET <baseUrl>/models` (bearer key; accepts `{data}`, `{models}` or a bare array; 15 s bound; the
  context window is read from `context_length`/`context_window`/`max_model_len`) and writes
  `providers.<id>` into `models.json` with `api: "openai-completions"`, so the user types no model
  ids. The id is derived from the name (`providerIdFromName`) and never collides with a built-in
  (`PiAuthRuntime.builtinProviderIds()`, a second `ModelRuntime` created with `modelsPath: null`) or an
  existing entry. A provider is *custom* iff it is not built in, `api === "openai-completions"`, has a
  `baseUrl` and a `models` array and no `oauth`; only those can be edited (`provider` set: refetches with
  the stored key when none is typed, keeps a model's own definition, e.g. a hand-set `contextWindow`) or
  removed (`provider_custom_remove_request`: `logout`, then the entry goes). **The key goes to
  `auth.json` through Pi's own API-key login** (`runtime.login` answered with the key), never into
  `models.json`; a provider created without a key gets `apiKey: "none"` in `models.json`, because Pi
  offers a model only once its provider has a credential. Every other `models.json` entry and
  top-level field survives; the file is parsed like Pi parses it (`stripJsonComments` mirrors
  `dist/utils/json.js`, re-check on a Pi bump) and **written back as plain JSON, so comments are lost**;
  an unreadable file is never rewritten (`models_json_unreadable`); the write is atomic (temp file +
  rename, 0600). Saves and removals run one at a time. After a write `PiAuthRuntime.reloadProvider`
  (`ModelRuntime.refresh({providers:[id], allowNetwork:false})`) makes the provider appear in the list
  at once, no daemon restart; an agent's running Pi process re-reads `models.json` when its picker next
  lists (see "Model discovery"). **`syncEndpoints()`** keeps the lists current after the save: the
  picker's `refresh` runs one pass at a time over the custom providers, each endpoint at most once per
  30 s (`ENDPOINT_SYNC_INTERVAL_MS`) with a 5 s timeout, a failure (incl. an empty list) keeps the listed
  models and pauses that endpoint 30 s doubling to 5 min (in memory); the stored key is the bearer, the
  `none` placeholder is not sent; `models.json` is written (save queue, re-read, merge keeping
  definitions, then `reloadProvider`) only when the ids differ, so an unchanged endpoint costs no Pi
  process. A file with no custom provider never loads the auth runtime. `ProviderAuthService.listProviders` adds
  `customEndpoint {baseUrl, modelCount}` to custom rows through `CustomProviderService.annotate`.
  Domain failures are `{ok:false, error, message?}` (`invalid_name`, `invalid_base_url`,
  `provider_exists`, `unknown_provider`, `models_json_unreadable`, `models_fetch_failed`, `no_models`,
  `write_failed`, `key_not_saved`, `provider_auth_unavailable`); the daemon's own title-generation
  `ModelRuntime` (`structured-generation-runtime.ts`) loads `models.json` once and does not see a new
  provider until the daemon restarts (titles fall back to the deterministic one). Checked live against
  the real `ModelRuntime` and a local endpoint: create (key in `auth.json`, not `models.json`),
  list-without-restart, edit with the stored key, remove.
- **Production bootstrap only**, like file-watch/checkout/extensions — `dev-bootstrap.ts`
  deliberately never registers this family; the dev daemon answers `unknown_message_type` for
  every `provider_auth_*` and `provider_custom_*` type.
- **Secrets never appear in a log line or a wire event.** `notify`/`prompt` bridge events carry
  `promptKind`/`message`/`promptId`, never a value; log calls carry `flowId`/`provider`/`promptId`
  only. Confirmed live: a captured fake credential appeared in the written `auth.json` (by design)
  but in zero WebSocket frames and zero daemon log lines across the full session.

### Agent title generation (`agent/structured-generation-runtime.ts`, `agent-service.ts`)

Upstream Pi ships no auto-titling at all (no bundled extension, no core hook — verified directly
against `@earendil-works/pi-coding-agent`'s dist; `ctx.ui.setTitle`/`session.setSessionName` are
both purely opt-in, and RPC mode's own display fallback is just the raw first user message). The
daemon fills that gap itself, ported from oh-my-pi's proven `title-generator.ts`
(`packages/coding-agent`) but stripped to what a daemon with real provider credentials needs: no
local tiny-model fallback, no role ladder, no `titleSource` pinning — see
`structured-generation-runtime.ts`'s module doc comment for the full "what was dropped and why"
list.

- **Trigger** — `AgentService.maybeGenerateTitle` (private, called fire-and-forget from `executeTurn`,
  concurrently with the turn itself — never delays the response). Fires when: a
  `generateAgentTitle` (`AgentTitleGenerator`) is configured, the record has no title yet
  (`record.title` — a rename — and `record.labels.title` — an explicit create-time pick — are both
  write-once gates), the prompt isn't a slash command, and no generation is already in flight for
  this agent (`titleGenerationInFlight`, a module-level `Set<agentId>`).
- **`createAgentTitleGenerator(paths, configuredCandidates)`** (`structured-generation-runtime.ts`)
  is the one concrete `StructuredGenerationProvider` implementation — a `ModelRuntime`-backed
  candidate per `agents.metadataGeneration.providers` entry, plus the agent's own current
  `config.modelProvider`/`config.model` as a best-effort trailing candidate. Lazy `ModelRuntime`,
  same pattern as `pi-auth-runtime.ts` (never imported/constructed until the first real call,
  cached, retried on failure) but deliberately a SEPARATE instance — the two concerns stay
  decoupled at the cost of two static-only (`refreshOnCreate:false`) instances.
  - Zero candidates at all → the deterministic fallback (`structured-generation.ts`'s
    `deterministicFallback`, a clamped/truncated prompt) immediately — a session always gets SOME
    title, never permanently blank for lack of credentials.
  - A candidate that FAILED rather than judged — unavailable, no resolvable model,
    `stopReason: "error"`, empty completion, or a response with no `<title>` marker at all (e.g. a
    reasoning-leaky backend; `buildProvider` throws for all of these, never returns `null`) — is
    skipped; if every candidate fails this way, the deterministic fallback applies, since the same
    wall would be hit on every retry. `maxTokens` is 1024 (`TITLE_MAX_TOKENS`, upstream oh-my-pi's
    ceiling) precisely so a leaked `<think>` envelope doesn't eat the budget before the marker;
    the prompt sent to LLM candidates is capped at 4000 chars (`TITLE_INPUT_MAX_CHARS` — a
    pasted-log first message never becomes a huge request; the deterministic fallback still sees
    the full prompt).
  - Only an explicit decline (the `<title>` marker prompt's `<title/>` sentinel for "no real
    task", e.g. a greeting) from a candidate that actually ran → `null` — the trigger's
    write-once gate then lets the NEXT prompt retry, instead of permanently pinning a low-signal
    first message as the title.
- **On resolve**, the trigger re-checks the agent still exists AND is still untitled (closes the
  race against a concurrent rename/delete/second-generation) before writing: `updateRecord(agentId,
  { title })`, a best-effort `session.setSessionName?.(title)` sync to the provider's own session
  name, then `broadcastAll({ type: "agent_update", agentId, title })` to every connected session —
  the same three-move write path `slash-command-operations.ts`'s `handleSetSessionName` (`/name`)
  already uses.
- **Both bootstraps wire a generator, neither talks to a real provider unnecessarily**:
  `bootstrap.ts` wires the real `createAgentTitleGenerator(resolvePiAuthPaths(config),
  config.agents.metadataGeneration.providers)`; `dev-bootstrap.ts` wires a trivial
  `deterministicFallback`-only closure that never imports/constructs a `ModelRuntime` at all —
  consistent with that bootstrap's "never touch the developer's real `~/.pi/agent` credential
  tree" rule — while still exercising the full write path end to end for mock-provider sessions.
- **Live-verified** (not just unit/integration-tested): two browser tabs on the same dev daemon and
  the same agent, one sends the first prompt, the daemon-generated title lands in the sidebar row
  AND the chat tab label in BOTH tabs with no reload — proving the `agent_update` broadcast reaches
  every connected client, not just the originating one (`workbench/AGENTS.md`'s "Auto-generated
  session titles" invariant covers the client-side listener).

### Extension UI (`agent/agent-ui/`)

Bridges Pi's generic extension UI protocol (`docs/rpc.md` § Extension UI Protocol) onto the daemon
(sprint-066, `swe/features/extension-ui-rpc.md`) — a structured questionnaire or a retained status
line/widget an extension raises via `ctx.ui.select()`/`setStatus()`/etc. reaches every connected
client as an opaque `agent_ui_request` broadcast, and an answer from any client resolves it. This
family **replaces a proof-of-concept auto-cancel stub** that used to answer every dialog with
`{ cancelled: true }` the instant it arrived — before this sprint, extension questionnaires were
silently unusable in RPC mode.

- **Provider-neutral channel first.** `AgentSession` (`provider-contract.ts`) gained two optional
  members: `onUiRequest(cb): Unsubscribe` and `respondToUi(providerRequestId, response): void`.
  `AgentUiService` (below) is the only consumer; it never imports a provider directly.
- **`PiAgentClient` (`providers/pi/agent.ts`) is the sole translator of Pi-specific semantics** —
  `AgentUiService` is deliberately **payload-blind**, doing zero `method` string comparison beyond
  one diagnostic log. Four responsibilities live in the adapter, nowhere else:
  1. **Surface-key namespacing** — `setStatus`/`setWidget` derive `"status:" + statusKey`/
     `"widget:" + widgetKey`; `setTitle` is the fixed key `"title"`. Two Pi extensions independently
     using the key `"my-ext"` for a status line and a widget must not collide — namespacing by
     method proves they don't.
  2. **Clear-by-omission detection** — Pi signals "remove this surface" by omitting
     `statusText`/`widgetLines` entirely (`docs/rpc.md`'s protocol), not with an explicit flag; the
     adapter is what turns that absence into the wire's explicit `removed: true`.
  3. **Dialog vs. fire-and-forget classification** — `DIALOG_METHODS = new Set(["select", "confirm",
     "input", "editor"])` is the **one constant** a future Pi UI method addition ever touches;
     everything else (`notify`, `setStatus`, `setWidget`, `setTitle`, `set_editor_text`, and any
     method Pi ships tomorrow) is automatically fire-and-forget with no code change.
  4. **Envelope stamping order on reply** — `respondToUi` sends `{ ...response, id: providerRequestId
     }`, response spread **first**, `id` stamped **last**, so a malicious/buggy `response` payload
     containing its own `id` field can never redirect which dialog it resolves.
- **`AgentUiService`** (`agent-ui-service.ts`) is the only stateful piece of the bridge:
  - **Wire ids are always daemon-minted** (`randomUUID()` per emission), keyed in `pending`/
    `surfaces` — never the provider's own `requestId`, which Pi only promises unique per-process.
    Two agents whose providers happen to emit the identical internal id stay fully independent.
  - **First-answer-wins.** `respond()` deletes the pending entry the instant it is found, before
    calling `respondToUi` — a second answer for the same id, from any client, always
    sees `not_found`. A fire-and-forget request was never inserted into `pending`, so answering one
    reports the identical `not_found`.
  - **Resolution broadcasts unconditionally**, even when `respondToUi` throws (dead stdin after a
    provider crash) — the `finally` block still fires `agent_ui_resolved`, so every other client
    drops its copy of a dialog that no longer has anywhere to go.
  - **Sweeps are terminal-event-only — archive, delete, and re-attach (forced respawn) — never
    interrupt.** Dialogs are not turn-scoped (`pi-background-tasks`-style extensions raise questions
    outside any turn) and surfaces are agent-lifetime state; `sweep(agentId, reason)` cancels toward
    the entry's own captured session (never a freshly attached one), broadcasts, then unsubscribes
    the stored channel — so a post-sweep emission from a dying process cannot resurrect a surface
    for an agent with no live channel. This is the deliberate **inverse of `provider_auth_*`**
    (client disconnect there cancels the flow; here a dialog outlives every disconnect).
- **`AgentManager.onSessionAttached(agentId, session)`** (optional dep, `agent-manager.ts`) is the
  single choke point `attachSession()` invokes after every spawn/resume/import — `AgentUiService`
  is wired here, not threaded through each call site. A throwing hook is logged and never blocks
  attachment. Sweeps first (`attach()` calls `sweep(agentId, "aborted")` before subscribing) so a
  forced respawn's new session never inherits a dead process's stale pending entries.
  `AgentManager.observeSessions` is the second hook: `AgentService`'s constructor registers the
  recorder's `attached`/`detached` there (replaced session, dead session, idle close, archive, delete
  and shutdown all call `detached`), so the bootstraps compose nothing for it.
- **`agent-ui-rpc.ts`**'s `registerAgentUiHandlers` is a pure pass-through (`agent_ui_respond_request`
  → `service.respond`, `agent_ui_list_request` → `service.listPending`/`listSurfaces`) — never
  throws for a domain failure (`not_found`/`unsupported` travel in `payload`), never stamps
  `requestId` (the router does).
- **Registered in both bootstraps** — the one deviation from `provider_auth`/`file_watch`/
  `extensions` above. The mock provider (`MockAgentSession.emitUiRequest`) is this family's
  designated test producer, so the dev daemon must be able to drive it end to end with no real `pi`
  process (`packages/server/src/daemon/agent-ui-e2e.test.ts`).
- **Verified against real Pi**, not only fakes (sprint-066/task-006): a live daemon + a real
  `pi --mode rpc` process running `@juicesharp/rpiv-ask-user-question` proved the questionnaire
  completes because a WS client answered it (the auto-cancel POC is gone from the live path),
  interrupt-preserves and archive-sweeps both hold against a real provider, and a secret typed into
  an `input` dialog appears in zero daemon log lines and zero `agent_ui_*` frames (it does appear in
  the pre-existing, unrelated `agent_stream` tool-output broadcast — the same chat-transcript
  behavior any tool call's result gets, not a defect introduced by this family). The `core` pack's
  own extensions (`pi-background-tasks`, `rpiv-todo`, `pi-web-access`, `pi-powerline-footer`) call
  no `ctx.ui.*` method at session start, closing the sprint's pre-attach-traffic question with no
  buffer needed. `@juicesharp/rpiv-ask-user-question` joined `core` later (sprint-068/task-009's
  real-`pi` pass proved it out); it holds the same invariant — `registerAskUserQuestionTool` and
  the `before_agent_start` reconciler it registers at activation call no `ctx.ui.*` method either,
  confirmed by reading the installed source directly.
  One live finding: `rpiv-todo`'s widget uses Pi's TUI-only factory-form `setWidget`
  (`(tui, theme) => Component`, `@earendil-works/pi-coding-agent`'s `ExtensionUIContext`), which has
  no RPC-mode representation — only the plain `string[]` form serializes to `widgetLines`. Surface
  retention/rebuild/clear-by-omission are instead proven against the mock provider
  (`agent-ui-e2e.test.ts`), a Pi-core limitation outside this package's control, not a bridge bug.

### Agent todos (`agent/agent-todos/`, `agent/providers/pi/todos.ts`)

rpiv-todo's overlay is a factory `setWidget` Pi never forwards (see Extension UI above), so the
daemon derives an agent's todo list itself and serves it as the `agent_todos_*` family
(`swe/features/agent-todos.md`; sprint-079). Wire shapes: `packages/protocol/AGENTS.md`.

- **Provider-neutral channel.** `AgentSession` gained optional `onTodos(cb)`/`readTodos()` and
  `AgentClient` an optional `readTodos(handle)` (both reads return a promise: the Pi file is parsed
  in the session-file worker, sprint-167), all carrying `AgentTodoList = {tasks, truncated}`
  (already capped: capping is the provider's job, so `truncated` has to travel with the list).
  `capabilities.supportsTodos` advertises them. Everything rpiv-todo-specific stays in the Pi adapter.
- **`providers/pi/todos.ts` deliberately mirrors rpiv-todo internals** (verified at
  `@juicesharp/rpiv-todo@2.15.0` / Pi 1.4.0): the `todo` tool name, the `rpiv-todo-state` custom
  entry type, `isTodoDetails` (the extension's strict "skip the whole snapshot if any task is
  malformed" rule, so a foreign `todo` tool shows no panel instead of a wrong one) and
  `replayTodosFromBranch` (state entries beat `toolResult` details once any exist). Re-check it on an
  rpiv-todo bump (the curated pack source is unpinned) and a Pi bump. It is listed with the other
  mirrored internals in the root `AGENTS.md`.
- **Two live signals.** Pi 1.4.0 announces a `todo` change as `entry_appended` (the state entry;
  fires for **every** state change, including nested `ctx.executeTool` calls such as Pi's `codemode`,
  which never produce a `toolResult`) and then `tool_execution_end` (`details` = `{action, params,
  tasks, nextId, error?}`; `isError` is `false` even for a failed call, whose `details.error` is set and
  `tasks` unchanged). `todoDetailsFromFrame` accepts both from the raw intake in `PiAgentSession`, in
  addition to the normal event mapping. **`parentToolCallId` is deliberately not inspected**: it marks
  a nested call in the *same* session, which mutates the same list. The tasks list includes `deleted`
  tombstones; `toAgentTodos` drops them, `metadata` and `nextId`.
- **`AgentTodosService`** retains `{seq, list}` per agent in memory only. `publish` compares with
  `isDeepStrictEqual` **before** bumping `seq`, so Pi's double announcement and an unchanged settled
  turn broadcast nothing. The service owns every reconcile trigger by subscribing to the session's
  own stream in `attach`: `turn_completed|turn_failed|turn_canceled` (Pi's `agent_settled`, mapped in
  `event-mapper.ts`) and `compaction` `completed` call `reconcile` → `readTodos()` (asynchronous: every
  publish and every read start bumps the entry's generation, and a read that finds it changed when
  it finishes is dropped, so a slow file read never overwrites a newer live list). `attach` does not clear the retained list before seeding, so a respawn with an equal
  list is silent. `sweep` (archive/delete) broadcasts an empty snapshot only if a list existed and
  **keeps the seq counter** (a re-attached agent restarting at `seq: 1` would be dropped as stale).
- **`list`** (async) answers `not_found` for an unknown record. Otherwise a cached snapshot, or one
  after waiting for the agent's first load (a newer read that replaced it is waited for too): a
  live session via `readTodos()`, a process-less record via `resolveClient(provider).readTodos(handle)`
  (never `createSession`). The first load is stored with the `seq` bump but **not** broadcast. A read
  error warns with the agent id and error message only (never task text) and answers an empty
  snapshot; it is not remembered, so the next `list` retries. A reader of the Pi session file throws on
  a corrupt file and returns an empty list for a missing one.
- **Both bootstraps** construct the service before `AgentManager` (lazy `getAgent`/`resolveClient`
  closures), compose it with the UI bridge in the single-slot `onSessionAttached`, sweep it in the
  archive/delete branch of `manager.subscribe`, bind `onTimelineReset`, and register the handler. The
  dev daemon needs it because the mock is the scripted producer.
- **Mock recipes** (dev daemon, `providers/mock/todo-script.ts`, pure parser): send a prompt
  `#todo plan | advance | done | many | blocked | literal | huge | clear | help` to emit scripted
  snapshots (`plan`: 4 tasks, one `in_progress` with an `activeForm`; `advance`: completes the current
  task and starts the next; `many`: 12 tasks, 7 completed; `blocked`: `blockedBy` incl. a dangling id
  plus `description`/`owner`; `literal`: markdown/HTML in a subject; `huge`: 250 tasks with over-cap
  fields; `clear`: empty list). `#todo` alone or an unknown recipe answers the help text. The `#ui`
  recipes (extension dialogs) are a separate family in `ui-script.ts`; besides the dialogs it raises
  retained surfaces (`#ui status [text]` / `status:clear`, `#ui widget` / `widget:below` /
  `widget:long` (40 lines) / `widget:clear`: fire-and-forget `setStatus`/`setWidget` requests with a
  `surfaceKey` (`status:mock`, `widget:mock-widget`, `widget:mock-widget-below`) and `removed` for a
  clear) and `#ui notify:long` (a 20-line report).
- **Mock `#tool` recipe** (sprint-058, `providers/mock/tool-script.ts`, pure parser; `mock-provider.ts`
  `startToolScriptTurn`): `#tool` / `#tool shell` emits a `shell` start row, 3 `partial: true`
  snapshots with growing accumulated output, a `completed` end row, then the usual echo; `#tool empty`
  ends with an empty final output (exercises the terminal-output-authority edge on the client);
  `#tool fail` ends in an `error` row with a failing output; `#tool slow` emits the `shell` events one
  per `toolStepMs` (`MockSessionOptions`, 1.5 s by default) so the call can be seen `running`, and an
  interrupt stops the rest; `#tool burst` emits eight quick shell calls (a running and a completed row
  each, 40 ms apart) to exercise the timeline's fold animation and dwell (each recipe's spacing:
  `toolScriptStepMs`);
  `#tool ext` emits a non-built-in tool (the generic `tool` kind, `probe_lookup`: nested arguments on
  the running row, then a completed row with its output and one generated PNG);
  `#tool help` answers the recipe list with no tool events. Mock partials bypass the Pi coalescer
  (by design) and are kept out of the mock's `history`. Separate family from `#ui` and `#todo`.
- **Mock `#stream` recipe** (sprint-083, `providers/mock/stream-script.ts`, pure parser;
  `mock-provider.ts` `startStreamScriptTurn`): `#stream reasoning` emits `reasoning` (+ a `final`
  marker), the echo and `turn_completed`; `#stream fail` ends in `turn_failed`; `#stream error` emits
  `error` then `turn_failed`; `#stream long` (sprint 167) emits 600 rounds of an assistant message of
  varying length and a completed shell call — about 1200 timeline items in one turn, the quick way to
  build a history that spans many pages for the workbench's older-pages check; `#stream svg` writes one
  assistant message (prose, a ` ```svg ` sign-in mockup that uses the palette, a marker and an entity,
  prose) as 12-character `assistant_message` deltas, one per `streamStepMs` (`MockSessionOptions`, 40 ms by
  default; an interrupt stops the rest), then `turn_completed` — the way to watch the workbench draw an SVG
  block while it is written; `#stream think` writes a heading and 40 lines of prose as one `reasoning`
  delta per `streamStepMs`, a `final` marker, the echo and `turn_completed` — the way to watch a long
  thinking row stream, cap itself to its last lines and fold; bare `#stream`,
  `#stream help` or an unknown recipe answers the recipe list. These are the only mock paths that emit those event kinds (external-client fixtures).
  The mock implements `forkSession`/`forkMessages` against transcripts kept per persistence handle,
  so the dev daemon forks into a new mock agent holding the scripted rows before the message.
- **Tests:** `agent-todos-service.test.ts`, `todo-limits.test.ts`, `providers/pi/todos.test.ts` (fixtures are
  the frames recorded from a real Pi/rpiv-todo run), `providers/pi/todos-wiring.test.ts`, the
  mock's `todo-script.test.ts`, the fork case in `slash-command-ops.test.ts`, and the real-dev-daemon
  `daemon/agent-todos-e2e.test.ts`.

### Extension activity (`agent/session-recorder.ts`, `agent/held-events.ts`, `providers/pi/`; sprints 169–171)

Everything a Pi extension does between or inside turns reaches the timeline through one path
(`features/extension-activity-timeline.md`, `extension-tool-calls.md`, `extension-surfaces.md`).

- **One standing subscription per session.** `SessionRecorder` attaches through
  `AgentManager.observeSessions` and records every provider event: `appendStreamEvent` (timeline +
  `agent_stream`), batching of deltas, and ordering by an internal queue. `executeTurn` and
  `handleCompact` no longer subscribe; they register a client run (`beginClientRun(agentId, session,
  {prompt, messageId, timeline})`, which returns an `endRun` that waits for the queue to drain) or
  await `service.recorded(agentId)`. Whether an event belongs to a client run is decided when it
  arrives (`clientRuns > 0`), not when the queue processes it.
- **Echo matching.** A provider `user_message` inside a client run is dropped when it matches the
  prompt (exact text, else the first `/…` entry: skill and template expansions) or a known
  `messageId`; a steer registers its text through `service.expectEcho` (`session-operations.ts`
  `handleSteer`). Anything else is a message an extension injected (`sendUserMessage`) and is
  recorded as a `user_message` row. Echo state is cleared at every turn end, so an inline-handled
  `/command` cannot swallow the next run's echo — except for the messages still in the session's
  queue copy (`manager.queues`): their text and `messageId` are expected again (`rearmEchoes`),
  because Pi keeps its queue past a Stop and echoes them when a later run delivers them (S12: no
  second row). A message Pi no longer lists left the copy at its `queue_update` and keeps nothing.
- **Provider-started turns.** A `turn_started` outside a client run (an idle `sendMessage` with
  `triggerTurn`, a P6 chained run) opens a provider turn: the recorder takes the agent's claim
  (`AgentManager.whenUnclaimed` first when a client turn, compaction or session operation holds it),
  announces `running`, records the rows and, at the terminal event, sets `idle`/`error` and releases.
  A send meanwhile is refused as `busy`. `AgentService.hasTurn` covers both kinds of turn. A session
  that ends mid-run (`PiAgentSession.handleProcessExit` with `runActive` set from raw `agent_start`
  until `agent_settled`) emits `turn_failed`; archive or delete during a provider turn settles it
  (failed row + `error` for an alive agent, a claim release for a closed one). Events that arrive after
  archive fall back to the recorder's last-known store.
- **`custom_message`.** The Pi mapper turns `message_end` of role `custom` with `display === true`
  into `custom_message {customType, text?, images?, details?, detailsCut?}` (`stripAnsi` on the text, empty text omitted;
  `details` trimmed by `trimJson` like a tool result's, not ANSI-stripped, absent when there is none); other
  custom messages and `message_start` are ignored. `session-hydration.ts` rebuilds the same row from a
  `custom_message` session entry shown by its own `display`.
- **Held events.** A producer with no subscriber yet holds up to 256 events (`HeldEvents`); the first
  `subscribe` (the recorder's, at attach) gets them in order, so rows raised during session creation
  are not lost. The same holds for `onUiRequest` (below). Overflow drops the oldest and logs one warning.
- **Tool calls.** `mapToolCall` (`providers/pi/event-mapper.ts`) maps the built-ins by exact,
  case-sensitive name (`bash`/`powershell` → `shell`, `read`, `edit`, `write`, `grep`/`find` →
  `search`); any other tool becomes `{kind:"tool", name, arguments?, argumentsCut?, output?, images?,
  imagesOmitted?, details?, detailsCut?}` through `tool-arguments.ts` (caps above; `output` through `stripAnsi`; images only
  on the result row, except `show_figure`'s, which carries none (timeline figures below); the result's JSON-serialisable `details` goes through `trimJson`, result rows only). The `fetch` and `task` kinds no longer exist.
- **Extension UI text** (`PiAgentSession.forwardUiRequest`): every string of an
  `extension_ui_request`, except the envelope (`type`, `id`, `method`), goes through `stripAnsi` at
  any depth before `translateUiRequest`. A `select` with a styled option keeps the original string per
  Pi request id (first option wins when two clean alike); `respondToUi` maps a matching string
  `value` back, then stamps `id` last; the entry is dropped when answered or when the session
  closes. A `cancelled` answer is sent as is. Tests: `providers/pi/extension-ui-hygiene.test.ts`.
- **Mock recipes:** `#ext custom | details | details:big | markup | stack | inject | idle | early | help` (`providers/mock/ext-script.ts`; bare or
  unknown answers the help text): `custom` raises a `custom_message` (`probe-note`) inside the turn; `details`, `details:big`, `markup` and `stack`
  raise the scripted messages of `swe/features/custom-message-rows.md` through the real `customMessageEvent`
  (`extRecipeMessages`);
  `inject` an extension-sent user message; `idle` records a custom message `extDelayMs` after the
  prompt and runs a whole provider turn at twice that, completing `extDelayMs` later; `early` makes the
  next created, resumed or imported session of the client emit the custom message from its constructor
  (held-events path). `close()` and `crash()` clear the timers. `#tool ext` and the `#ui` surface
  recipes are listed under the mock files above.
- **Mock `#ask` recipes** (sprint 172, `providers/mock/ask-script.ts`, pure parser; `mock-provider.ts`
  `startAskScriptTurn`/`runAskScript`/`askDialogUi`): `#ask` plays `ask_user_question` as
  rpiv-ask-user-question 2.16.0 does in RPC mode: a running `tool` call with the arguments (trimmed with
  `trimJson`, `argumentsCut` when cut), then one `select`/`input` dialog per question through the mock's
  scripted-dialog path, each awaited before the next (titles, numbered option lines, the "Type something."
  sentinel with its follow-up `input`, multi-select as an `input` taking `1,3; text`; a blank follow-up
  returns to the options), then the completed call with rpiv's envelope text as `output` and the
  `QuestionnaireResult` as `details` (trimmed, `detailsCut` when cut). A dismissed dialog ends it with
  `User declined to answer questions` and `details: {answers, cancelled: true}`. Recipes: `#ask` (the
  owner's three questions: `Multi 4 opts`, `Preview code`, `Custom text`), `#ask one` (one question, empty
  header), `#ask cut` (previews over 8 KiB: `argumentsCut` on preview paths only), `#ask big` (arguments
  over 64 KiB: `{path: "/questions", omittedItems: 1}`, so recognition must fail closed), `#ask two` (two
  calls running at once), `#ask help`; bare or unknown answers the default or the help text. The walk is
  the one copy inside the mock (header comment names the rpiv files it mirrors); `replayAskWalk` lets a
  test pin the dialog sequence for a set of replies. An interrupt ends the walk without raising more.
- **Tests:** `session-recorder.test.ts` (stub session), `steering-queue.test.ts`, `steering-controls.test.ts`, `providers/pi/{extension-messages,tool-mapping,
  tool-arguments,extension-ui-hygiene}.test.ts`, `providers/mock/{ext-script,ext-recipes,ask-script,
  ask-recipes}.test.ts` and
  the dev-daemon `daemon/extension-activity-e2e.test.ts`; the `custom_message` and generic-`tool`
  external fixtures are produced by `test-support/external-fixtures-scenario.ts` (`#tool ext`,
  `#ext custom`).

### Timeline figures (`agent/figure-store.ts`, `providers/pi/builtin-extensions/`; sprint 179)

Spec: `swe/features/timeline-figures.md`. The agent shows a plot with `show_figure`, a Pi extension the daemon ships and
loads itself; the workbench renders its result as a figure row (sprint 180).

- **The extension** (`providers/pi/builtin-extensions/figures.ts`, tests beside it) is one standalone file: its only
  imports are Node built-ins and what Pi supplies to extensions (`@earendil-works/pi-coding-agent`, `typebox`), never
  `@av-pi-studio/*` at run time (the protocol schema is imported by its test only). It registers `show_figure`
  (`executionMode: "sequential"`) and nothing at all unless both environment variables below are set; a failure while
  loading registers nothing. A call copies the image into `<PI_STUDIO_FIGURES_DIR>/<agentId>/<sha256>.<ext>` (streamed
  hash and copy, a temporary file removed on any error; the same bytes again refresh the mtime) and a script of at most
  1 MiB beside it; a data file is linked, never opened. The result's `details.figure` is `figureDetailsSchema`
  (`@av-pi-studio/protocol`). **Looks:** the model gets a resized copy (1024 px, 128 KiB) of a raster figure when its
  model takes images, the image is at most 40 megapixels by its header, and at most three looks per assistant message
  (counter reset on Pi's `turn_start`; `look: false` and a failed resize do not count; the result text is the same
  whether or not there was a look). The store is capped at 500 MiB per agent, oldest first, never the file just written.
- **Loading** (`agent.ts`): `PiClientDeps.builtinExtensions` (the daemon passes `builtinExtensionPaths()`,
  `builtin-extensions/paths.ts`) becomes `-e <path>` in `buildPiArgs` for `createSession` and `resumeSession`, before
  `--append-system-prompt`; never for a sessionless process (model list, default model). A missing file is left out and
  logged once per daemon. On Node the files are the compiled ones beside `paths.js` (`figures.js`, `maintenance.js`);
  in the single binary they are `builtin-extensions/{figures,maintenance}.js` (and `shake/*.js`, which
  `maintenance.js` imports) in the version folder beside the executable (`scripts/build-binary.mjs`'s
  `BUILTIN_EXTENSIONS` copies them; `scripts/binary-smoke.mjs` checks they are there). `-e` loading, `typebox` and the Pi
  package resolving inside the compiled binary were seen live (Pi 1.8.0, linux-x64; `show_figure` was in the session's
  tools).
- **Environment:** every Pi process gets `PI_STUDIO_FIGURES_DIR=<home>/figures` (`resolveProviderClient`, after the
  provider's own `env`, so it cannot be overridden); every session gets `PI_STUDIO_AGENT_ID=<agent id>` through
  `LaunchContext.env` on all four routes: first spawn and resume (`spawnSession`), the eager spawn at creation
  (`createEagerSession`) and import (`ImportSessionArgs.env`, the id minted before the import). Names and folder
  helpers: `figure-store.ts` (`FIGURES_DIR_ENV`, `FIGURES_AGENT_ID_ENV`, `figuresDir`, `agentFiguresDir`).
- **Maintenance:** every Pi process also gets `PI_STUDIO_SHAKE_DIR=<home>/shake` (`shakeDir`; the extension adds
  `PI_STUDIO_AGENT_ID`) and `PI_STUDIO_CONTEXT_SETTINGS=<home>/context-settings.json` (`contextSettingsPath`), through
  `resolveProviderClient`'s `shakeDir` / `contextSettingsPath` deps, with the same precedence as the figures folder.
- **Python:** every Pi process also gets `PI_STUDIO_PYTHON=<home>/python/current/bin/python` (`resolveProviderClient`'s
  `pythonPath` dep: same place and precedence as the figures folder; `python/python-path.ts`), whether or not the
  install exists yet.
- **Cleanup:** `AgentManager.deleteAgent` removes `<home>/figures/<agentId>/` after the record is deleted
  (`removeAgentFigures`: a failure is logged and never stops the delete); archiving keeps the folder. One sweep per
  daemon process (`sweepFigures`, started from the `listening` handler of `bootstrap.ts`, only once agent recovery
  succeeded, never after shutdown began): every entry of `figures/` that no live or archived agent owns is removed,
  one at a time, each judged by `manager.get` at the moment it is reached; a failure is logged and not retried in
  that process. Test: `figure-store.test.ts`, `daemon/figures-cleanup-e2e.test.ts`.
- **Manual shake (daemon)** (`agent/shake-handler.ts`, `agent_shake_request`; spec `swe/features/context-shake.md`
  § Manual shake): registered in `bootstrap.ts` and `dev-bootstrap.ts` (the dev daemon's mock shakes a transcript with tool
  calls once, then answers `nothing_to_shake`); `server_info.features.contextShake` is part of the all-`SERVER_FEATURES`
  advertisement. Refusals are `rpc_error`s decided before anything is closed: `not_found` (unknown or archived agent),
  `unsupported` (the provider has no `shakeSession`), `busy` (a turn, compaction, shake or session operation holds the
  claim; status `running`/`initializing`; a spawn in flight; an `agent_ui` dialog pending; or a message Pi Studio queued
  that the close would lose, the idle reaper's rule), `not_shakeable` (no session file yet). The work runs in
  `manager.runExclusive(id, "shake")`: `timelineFor` seeds the timeline first (so hydration cannot see this shake's
  marker), the live process, if any, is closed with `manager.closeSession` and its exit awaited (what it emitted is
  recorded first, its retained extension UI released; the close runs even when saving the handle fails), then
  `client.shakeSession(handle, {agentId, home})` edits the file. Nothing may spawn a process meanwhile:
  `agent_list_commands_request`, the one spawn path that takes no claim, is refused `busy` under a `shake` claim. The
  next prompt resumes lazily (`switch_session`), unchanged. A `ShakeError` becomes `rpc_error` with its code
  (`not_shakeable`, `cap_exceeded`) and no row; any other failure after a process was closed records one `failed`
  `compaction` row (`method: "shake"`) and rethrows. `shaken` appends ONE `completed` `compaction` row
  (`compactionId` = `shakeId`, the id hydration gives the marker; `method: "shake"`, `regions`, `tokensBefore`,
  `estimatedTokensAfter`, no `reason`, no `summary`) and answers `agent_shake_response`; `nothing_to_shake` records no row
  and answers only `tokensBefore`. There is no `started` row: the outcome is not known until the work ends and nothing
  would close a row opened for a shake that finds nothing; the asking window shows "Shaking context…" while its request
  is pending, and other requests are refused `busy` meanwhile. The process is closed even when the answer turns out to
  be `nothing_to_shake` (it resumes on the next prompt). Tests: `shake-handler.test.ts` (real Pi client over a fake
  transport and a real session file), `daemon/mock-stream-producers-e2e.test.ts` (dev daemon), and the Layer B fixtures
  (`daemon/external-fixtures-e2e.test.ts`, scenario step in `test-support/external-fixtures-scenario.ts`).
- **Shake spill store** (`agent/shake-store.ts`): `<home>/shake/<agentId>/<shakeId>.log`, one `region N — label` section per
  elided region. `writeSpill(home, agentId, shakeId, items)` writes a temp name then renames (complete or absent) and throws
  `ShakeCapExceededError` (`code: "cap_exceeded"`, nothing written) past 500 MiB per agent; `SHAKE_DIR_ENV` is
  `PI_STUDIO_SHAKE_DIR`, the folder of every agent's spill files (`shakeDir(home)`). `deleteAgent` removes the folder with the figures (`removeAgentShake`) and the start-up sweep
  (`sweepShake`) uses the same `keepsFigures` test, so a fork's `figureSources` also keeps the source's spill folder.
  Test: `shake-store.test.ts`.
- **Automatic maintenance, daemon side** (sprint 192 task 005; spec § Automatic maintenance, P3-P5): the extension's
  effects reach the timeline through three seams in the Pi provider and the recorder.
  - *Live divider.* The committed `pi-studio-shake` entry arrives as `entry_appended` before the turn's `turn_end`; the
    mapper turns it into ONE `completed` `compaction` event (`compactionId` = `shakeId`, `method: "shake"`, `reason:
    "threshold"`, `regions`, `tokensBefore`, `estimatedTokensAfter`) with `shake-divider.ts`, the same function
    hydration uses, so a reload or restart shows the same row. No `started` row, no claim, no status change. The
    recorder skips an event whose id a store already holds (a store seeded from a file that had the marker). The
    `context_edit` entries are not rows.
  - *Cancelled compactions leave nothing.* `PiAgentSession` runs every frame through `threshold-compaction-gate.ts`
    first: a `threshold` `compaction_start` is held until the extension's marker; `cancel` drops it and the
    `compaction_end {aborted: true}` that follows (Pi repeats the attempt at every check, and a cancel's end looks
    exactly like a user abort); `proceed`, or any frame that is not the marker (extension not loaded), releases the
    start so the real compaction shows as usual. Overflow and manual compactions are never held, and a user abort of a
    compaction that went ahead keeps its `canceled` row. The marker (`setStatus`, key `pi-studio-maintenance`) is
    consumed before `forwardUiRequest`, so it never reaches `AgentUiService` as a status surface; any other status
    key passes. A held start whose process dies is dropped with the session.
  - *Busy until the compaction ends.* Pi reports `agent_settled` while the settle-time `ctx.compact()` summary runs and
    refuses a prompt until it ends (`follow_up` is accepted and never delivered), so the daemon refuses sends itself:
    a `started` compaction row with no claim held takes a `compaction` claim (`BusyKind`; `busy: … is compacting`),
    and when a turn's claim is released while a compaction is open (`AgentService.claimTurn`'s release, the
    recorder's provider-turn release) the claim passes to the compaction in the same step, so the agent is never
    free. The claim ends at the compaction's terminal row, at `failOpenCompaction`, or when the session detaches.
    The agent's `status` is still `idle` (as for a manual `/compact`); a compaction the daemon runs
    (`runExclusive("compaction")`) already holds the claim and is left alone. Tests: `maintenance-events.test.ts`
    (captured frames), `session-recorder.test.ts` ("an automatic shake's divider", "a compaction Pi runs on its own account").
- **Automatic maintenance** (`providers/pi/builtin-extensions/maintenance.ts`; spec `swe/features/context-shake.md`
  § Automatic maintenance): loaded with `-e` beside `figures.js`; imports only `node:`, Pi and `./shake/*`. Settings come
  from `PI_STUDIO_CONTEXT_SETTINGS`, re-read when the file's mtime/size/inode changes (so a change applies at the next
  turn of a running process); a missing file is the defaults, an unreadable one keeps the last good values and is logged
  once. Trigger = token limit, else percent × window, else window − Pi's `compaction.reserveTokens` (looked up only in
  that last case, from Pi's in-memory effective settings via `pi.getSettings()` + `SettingsManager.inMemory`, model
  override first: no settings file is read or locked); a token limit above the window never triggers; recovery band =
  0.8 × trigger.
  - `turn_end` (completed turns only, mid-run too): at or above the trigger with "Shake, then summarize", it plans
    `planShake(branch, AUTO_PRESET, {targetTokens: band − overhead})` (overhead = Pi's usage figure − the planner's own
    estimate, so the target is on the model's scale); a saving ≥ 4,000 writes `<PI_STUDIO_SHAKE_DIR>/<agentId>/<shakeId>.log`
    (temp + rename, 500 MiB cap, a full or unwritable folder skips the shake and logs once) and returns the `context_edit`
    drafts plus a last `pi-studio-shake` custom entry `{shakeId, auto: true, tokensBefore, tokensAfter, regions, spill}`
    (Pi emits each as `entry_appended`, P3). Still at or above the band afterwards (or "Summarize only"): a summary is
    pending.
  - `agent_settled`: with a summary pending, not aborted, usage known (`tokens !== null`) and at or above the band,
    `ctx.compact()` (idle, nothing to abort; it runs as a `manual` compaction, P5); `null` usage means Pi just compacted: skip.
  - `session_before_compact` (`reason: "threshold"` only): Auto-Compact off, or both thresholds set and context under
    the trigger → `{cancel: true}`; each decision is announced in-band with `ctx.ui.setStatus("pi-studio-maintenance",
    "cancel" | "proceed")` for the daemon (P4). With both thresholds on Default the trigger is Pi's own point, so Pi's
    decision stands (never cancelled). `overflow` and `manual` are never touched.
  - The spill text format and the 500 MiB cap duplicate `agent/shake-store.ts` (the extension cannot import it);
    `maintenance.test.ts` pins both against the daemon's `formatSpill`/`writeSpill`, the env names and the marker type.
  - Tests: `maintenance.test.ts` (trigger math, cancel decision, settings reader, handlers on a fake Pi),
    `maintenance.pi.test.ts` (real Pi, isolated /tmp home, scripted OpenAI-compatible provider: shake below Pi's point,
    exactly one summary, Summarize only, Auto-Compact off with overflow recovery, trigger above Pi's point, Default
    trigger, Default with nothing to shake, a settings change in a running process).
- **The look never reaches a client:** `mapToolCall` carries neither `images` nor `imagesOmitted` for `show_figure`
  (`NO_IMAGE_TOOLS`), live and hydrated alike; the text and `details` stay.
- **Mock:** `#figure [live | png | many | wide | missing | bad | help]` (`providers/mock/figure-script.ts`) writes its
  snapshots into a per-session temporary folder and emits a running then a completed `show_figure` call.
- **Tests:** `providers/pi/builtin-extensions/{figures,paths}.test.ts`, `providers/mock/figure-script.test.ts`,
  `figures-launch.test.ts` (the id reaches the process on all four routes), `provider-registry.test.ts`,
  `providers/pi/{pi-adapter,tool-mapping,session-hydration}.test.ts`.

### Terminal subsystem (`terminal/`)

**`TerminalManager`**:
- Creates PTY processes via `PtyBackend` (`node-pty` by default).
- Assigns a `slot` (0–255) to each terminal for binary frame multiplexing, allocated from the
  protocol's shared pool (`nextFreeSlot`/`SLOT_SPACE`). Slots of exited terminals are **recycled**
  (rotating, so a just-closed slot is the last one handed back out): the frame header spends one
  byte on the slot, so the old ever-incrementing counter handed the 256th terminal ever opened a
  slot of 256 and every `encodeTerminalFrame` for it threw, killing terminals until restart.
  With all 256 concurrently live, `createTerminal` throws rather than emitting an unencodable id.
- **Output coalescing**: batches PTY output into 4 ms windows before broadcasting.
- **Screen snapshot ring**: `ManagedTerminal.screen`, a `SnapshotRing` — a bounded (64 KiB default),
  contiguous byte arena holding the last output for new subscribers. This is what `subscribe` replays
  as the `Snapshot` frame; distinct from `ScreenBuffer` below.
  - Trimmed at an **escape-safe** boundary (`safeReplayStart`) rather than a raw byte offset — a
    naive cut frequently lands mid-CSI/OSC/DCS sequence or mid-UTF-8, which the emulator then
    consumes as garbage on replay. The scan runs forward to the sequence's terminator; if none
    exists before the end of the retained bytes (sprint-053/task-007: an unterminated sequence, e.g.
    `cat` on a binary file), it falls back to the naive cut rather than dropping the whole retained
    region — strictly more readable than an empty snapshot, at the cost of at most one sequence's
    worth of garbage bytes at the start of the replay.
  - Both O(ring) costs are **amortized, deliberately** — this is the hottest path the daemon has
    (every byte of every terminal). `append` memcpys only the new chunk behind a write cursor;
    compaction (escape-safe scan + `copyWithin`) runs only when the cap would be exceeded, and then
    reclaims to a 75% low-water mark so the next one is a quarter-cap of output away. The earlier
    version rebuilt the whole buffer *and* re-scanned it per chunk. Never reintroduce a per-append
    full copy or scan.
  - Bytes must stay contiguous: `safeReplayStart` parses from the start of the retained region, so a
    chunk-list representation could not answer "is this offset mid-sequence?" without flattening.
- **`ScreenBuffer`** (`screen-buffer.ts`, `@xterm/headless` + `@xterm/addon-serialize`): a live
  headless terminal grid fed every output byte as it arrives. Two consumers: `capture(slot)`'s
  one-shot screen-accurate text (CLI), and — as of sprint-053/task-004 — `serialize()`, which
  the reflowable restore tier calls on `subscribe` to build the `Restore` frame's payload. Neither
  path touches the byte ring; the ring stays the basic tier's payload source exclusively.
- **Size validation is centralized** in `resize`/`createTerminal` via `isValidGrid` (integers,
  2–1000 cols × 1–1000 rows). Every size path funnels through the manager — create, binary `Resize`
  frame, subscribe payload — and the binary path in particular arrives with whatever was decoded off
  the wire, with no RPC coercion in front of it. Validating here rather than per call site is what
  keeps `NaN`/`0`/negative/`1e9` out of `node-pty` and the headless grid. `resize` also no-ops a
  same-size request (so callers need no compare of their own) and applies to the PTY/screen model
  *before* mutating `entry`, so a throw cannot leave `entry` describing a size the terminal never
  got. An invalid create-time grid falls back to 80×24 rather than failing the spawn.
- **Size ownership**: last-interacting-client-wins. `TerminalManager` itself never resizes on
  subscribe — but `subscribe_terminal_request` does, before it calls `manager.subscribe()`, when the
  attaching client supplied `cols`/`rows` (see the handler note below). Beyond that the manager
  resizes only on an explicit binary `Resize` frame. Neither path broadcasts by itself — that is
  `terminal-rpc.ts`'s `resizeAndBroadcast` wrapper, below.
- `subscribe(slot, sink, opts?)` — attach a raw-binary-frame sink; replays exactly one restore-tier
  frame first, **synchronously** (which is why any size correction must happen before this call
  rather than after the RPC resolves): the byte-ring `Snapshot` by default, or a `Restore` frame
  carrying `ScreenBuffer.serialize()` when `opts.restoreMode === "reflowable"` (sprint-053/
  task-004) — never both, never neither. Reflowable is a redraw correct at any client width;
  basic reproduces the wrapping of whatever width the PTY had when those bytes were written.
  Serialization is computed on subscribe, not maintained continuously, so an idle terminal costs
  nothing extra.
- `onTerminalExit(listener)` — subscribe to every terminal exit, self-exit (the `exit` command, a
  crash) or an explicit `kill()` alike (sprint-053/task-003). Fires exactly once per terminal, from
  inside the private `onExit` (after the map entry is already removed and subscribers cleared) —
  `kill()` calls `onExit` a second time as before, but `onExit`'s own `entry.closed` guard means
  listeners still fire once. This is the ONLY seam that can observe a self-exit; `terminal-rpc.ts`
  wires it to the same `terminals_update` broadcast `create`/`rename`/`start_workspace_script`
  already send, rather than `kill_terminal_request` sending its own (which would now duplicate the
  one `manager.kill()` triggers through this listener).
- `killAll()` — async: kill every live terminal and clear its pending flush timer; called from
  `startDaemon(...).close()` (after `AgentManager.closeAll()`) so a stray PTY can't emit output
  after the transports it would flush through (WS) have already been torn down on shutdown.
  It resolves when every shell has exited: `kill()` (also used alone) sends SIGTERM and starts a
  reaper that SIGKILLs a shell still alive after `killGraceMs` (default 2 s; warn `terminal ignored
  SIGTERM: killed`); `killAll()` waits for every reaper in flight.

Terminal RPC handlers (`terminal-rpc.ts`) — text RPCs, all `_request`-suffixed:
- `create_terminal_request` — spawn PTY, return slot + entry (echoing the size the PTY actually got).
- `list_terminals_request` — list all live terminals.
- `rename_terminal_request` — rename a terminal.
- `subscribe_terminal_request` / `unsubscribe_terminal_request` — attach/detach a slot's binary
  stream for the requesting session. Optional `cols`/`rows` are applied to the PTY **before** the
  snapshot is emitted (`terminals.md` § Restore / snapshot): the snapshot is a raw byte ring, so a
  full-screen app's paint replayed at the wrong width renders scrambled, and a client `Resize` sent
  after the response is always too late. Validation and the same-size no-op are the manager's job,
  not this handler's. The response echoes the PTY's resulting `cols`/`rows` so a subscriber that
  sent nothing still learns the real size. `restoreMode` is negotiated here — reflowable requires
  BOTH `restoreModesEnabled` (daemon feature) AND the session advertising
  `terminal_reflowable_snapshot` AND the client literally requesting `"reflowable"` (sprint-053/
  task-004: any other requested value, including a typo, is served AND echoed as `"basic"` — the
  response never names a tier that was not actually served).
- `kill_terminal_request` — kill a PTY; the `terminals_update` broadcast comes from
  `manager.onTerminalExit` above, not from this handler directly (There is no
  `resize_terminal`/`close_terminal` RPC: resize arrives **only** as a binary frame, opcode `0x03`,
  decoded by `makeTerminalBinaryHandler` below; "close" is this handler, not a separately named
  one.)
- `capture_terminal_request` — one-shot screen-accurate text via `ScreenBuffer`.
- `start_workspace_script_request` — spawn a project-config-defined workspace script as a terminal.
- Binary `Input`/`Resize` frames (opcode `0x02`/`0x03`) → `makeTerminalBinaryHandler` writes to the
  PTY / calls `manager.resize()` through the same `resizeAndBroadcast` wrapper
  `subscribe_terminal_request` uses (sprint-053/task-007); neither opcode has a text-RPC equivalent.
  `resizeAndBroadcast` compares `manager.get(slot)`'s cols/rows before and after the call — not
  `resize`'s boolean return, which is `true` for both an applied change and a same-size no-op — and
  broadcasts only when they actually differ, so a rejected/invalid/same-size resize (the hot path of
  every coalesced pane-divider drag) never triggers one. `makeTerminalBinaryHandler` gained
  `broadcast`/`getActiveSessions` parameters for this, mirroring `registerTerminalHandlers`'s own
  shape rather than giving `TerminalManager` itself a session dependency.
- `terminals_update` (JSON push, not a discriminated `sessionMessageSchema` member — same
  local-interface-plus-type-guard convention as `checkout_status_update`/`file_changed`, but
  unconditional rather than per-path: no subscribe RPC exists, see root AGENTS.md § Protocol
  overview) broadcasts to **every** active session on create, rename, kill, self-exit,
  `start_workspace_script`, and — as of sprint-053/task-007 — a size-changing resize from either
  size path. The workbench has two consumers today: `use-terminal-exit-watch.ts`'s
  `useTerminalExitWatch` (sprint-053/task-003, `packages/workbench/AGENTS.md`), reconciling open
  terminal tabs against the live list to mark an exited PTY's tab `exited`; and
  `TerminalPanel.tsx`'s own per-panel listener (sprint-053/task-007), which re-seeds
  `believedSizeRef` from a matching entry's `cols`/`rows` so a second attached client's stale belief
  about the PTY size gets corrected without sending a `Resize` frame of its own. The two stay
  separate subscriptions rather than one shared hook because their state is split the same way: a
  global tab store vs. a component-local ref that cannot be reached from outside its own panel.


### File watching (`files/`)

**`FileWatchService`** (the daemon's first real filesystem watcher):
- `subscribe(path, listener): () => void` — watch one file **or** one directory.
- **File watch strategy**: if `path` is a file, watches its *parent directory* with a filename
  filter. This survives atomic-rename saves (write temp file, then `rename(tmp, target)` — the
  original inode unlinks, but a directory watcher sees both the unlink and the rename as separate
  events). Direct inode watches don't detect this pattern, so directory-level watching is
  intentional and correct for the molecule viewer's MD trajectory editing workflows and general
  text-editor integration.
- **Per-directory ref-counting**: maintains a `WeakMap<string, DirWatch>` keyed by directory path.
  One `fs.watch` handle per directory, shared by all subscribers (file + directory) targeting that
  directory. Torn down when the last subscriber unsubscribes.
- **Per-subscription debounce** (`FILE_WATCH_COALESCE_MS = 150` ms): collapses a write+rename
  burst (e.g., an editor save + git apply) into one push, chosen above `TerminalManager`'s 4 ms
  window but safely below the client's own 500 ms post-tool debounce.
- **Watcher errors** (e.g., permission denied, watched file deleted): snapshot and notify each
  affected subscription synchronously (bypassing the debounce), then dispose the directory watch.

**File watch RPC family** (`file-watch-rpc.ts`, validated via `sessionMessageBaseSchema`
passthrough fallback, NOT a `messages.ts` discriminated union):
- `file_watch_subscribe { path }` → `{ type, path, ok, [error: "too_many_watches"] }` — open a
  live watch on `path` (file or directory, `~`/`~/` expanded via `resolve-path.ts`'s `expandHome`).
- `file_watch_unsubscribe { path }` → `{ type, path, ok }` — close the watch.
- `file_changed { path }` (push) — daemon → client, sent when a watched `path` changes.

**Per-session cap** (`MAX_FILE_WATCHES_PER_SESSION = 128`):
- Each session has a hard limit of 128 concurrent file watches (per-session, not global). Exists
  because `fs.watch` consumes an inotify handle per directory and the kernel enforces a global
  `fs.inotify.max_user_watches` limit (typically 8192 system-wide); a buggy tree-expansion effect
  (or an attacker) subscribing in a loop would otherwise exhaust it and break file watching
  across the entire machine. A same-path resubscribe replaces in place and never counts against
  the cap (via `SessionSubscriptions.add`'s contract).
- **`too_many_watches` reply**: when a new subscription would exceed the cap, the server replies
  with `{ ok: false, error: "too_many_watches" }` and logs a warning.

**Session subscriptions cleanup** (`SessionSubscriptions` in `ws/session-subscriptions.ts`):
- `ws-server.ts` gained an optional `onSessionClose` hook, called from the `ws.on("close")`
  handler (guarded with try-catch to prevent a callback failure from breaking socket teardown).
- `bootstrap.ts` wires `onSessionClose: (s) => subscriptions.disposeSession(s)`, disposing every
  file-watch and git-checkout subscription the moment a client disconnects, releasing OS-level
  file handles without waiting for the browser to unsubscribe first. Fixes a pre-existing leak:
  `git_checkout_subscribe` never released its `WorkspaceGitService` listener on a dropped
  connection, and this now covers both subscription families.
- Terminal output streams use the same registry (`TerminalRpcDeps.subscriptions`, key
  `terminal:<slot>`): `subscribe_terminal_request` adds the manager's unsubscribe fn,
  `unsubscribe_terminal_request` and a terminal exit (`onTerminalExit`, for every active session)
  remove the entry, and both daemons' session-close path (`bootstrap.ts` `disposeSession`,
  `dev-bootstrap.ts` `onSessionClose`) calls `disposeSession`, so a closed socket stops receiving
  terminal output and leaves no entry behind.

### File operations (`files/`)

**`file_read_request`** (`bootstrap.ts`/`dev-bootstrap.ts` both delegate to `readInlineFile` in
`files/inline-read.ts`):
- Async; a directory answers `is_directory`, any other non-regular file (FIFO, device, socket)
  answers `not_a_file` from `stat` before it is opened (so `/dev/zero` and FIFOs cannot hang the
  daemon). The file is opened `O_NONBLOCK`, re-checked with `fstat`, and at most
  `MAX_INLINE_FILE_READ_BYTES + 1` bytes are read, so a file that grew after the size check still
  answers `file_too_large`.
- Size check: if `size > MAX_INLINE_FILE_READ_BYTES` (5 MiB in `files/limits.ts`, raised from a
  512 KiB literal previously duplicated in both bootstrap files), returns
  `{ ok: false, error: "file_too_large", size, maxBytes: MAX_INLINE_FILE_READ_BYTES }`.
- **Additive optional `maxBytes` field** in the `file_too_large` response: lets clients render an
  accurate cap without hardcoding the server's number. The `error` code and `size` field are
  unchanged (append-only wire contract).
- `~`/`~/` expansion via the shared `expandHome` helper (`resolve-path.ts`, task-001 sprint-045 —
  previously six duplicated inline checks across this file, `dev-bootstrap.ts`, `file-watch-
  rpc.ts`, and `file-watch-service.ts`; now one implementation).

**`file_transfer.ts`** (task-001, sprint-045 — closed the tilde/MIME gaps below):
- **Download by path (sprint-097, `swe/features/desktop-client-protocol-followups-2.md` § 1).**
  `file_download_request { path, stream?, offset?, length?, ifUnchanged? }`; the token and
  `file_download_token_request`/`DownloadTokenStore` are deleted with no compatibility path.
  `FileTransferService.beginDownload(message)` validates the request, opens the file and returns
  `{ response, run? }`; `run(sink, pacing)` streams it. The handler returns `response` and schedules
  `run` through `ctx.afterReply` (`ws/router.ts`: hooks run after the router has sent the reply,
  even if the send threw), so **the reply always precedes `Begin`** and a long transfer never holds
  the request open. The reply carries `totalBytes` (whole file), `mtimeMs` (`Math.trunc`, integer),
  `offset`, `length` (clamped); `Begin` repeats them. Errors (no binary frame): `missing_path`,
  `not_found`, `not_a_file` (checked by `stat` **before** `open`, which can block on a FIFO),
  `unreadable`, `invalid_stream`, `invalid_range`, `range_not_satisfiable` (`offset` > size;
  `offset` == size is a legal empty download, and so is `length: 0` — `Begin` + `End`, no `Chunk`:
  the cost-free ask for a file's size and time, `totalBytes` and `mtimeMs`, used by the workbench's
  inline-image refresh). A file that ends before `length` bytes were read
  sends one `Error` frame `changed`. `run` never rejects (it is detached; a throwing sink means the
  socket closed) and closes the file handle. Advertised as `fileDownloadRanges`.
  **Lifecycle (sprint-097/task-003).** Every accepted download is tracked per session and stream id
  (`downloads: Map<sessionId, Map<stream, ActiveDownload>>`), reserved synchronously with the
  in-use check (no await in between) from the moment it is accepted until `End`/`Error`/close, so
  `stream_in_use` holds even while the reply is in flight; ids are scoped to the session (two
  sessions may share one) while uploads keep the daemon-wide pool. A request without `stream` gets
  the next free id on its session (`downloadCursor`), `no_free_stream` when all 256 are in use.
  `ifUnchanged { size, mtimeMs }` not equal to the opened file's size and truncated `mtimeMs` (a
  malformed value never equals) answers `changed` with the current `totalBytes`/`mtimeMs`.
  `file_download_cancel_request { stream }` → `file_download_cancel_response { ok }` /
  `{ ok:false, error:"not_found" }` (also for another session's id or one that already ended);
  `cancelDownload` sets `ActiveDownload.stop` and wakes the read loop, which sends one `Error`
  `cancelled` (before `Begin` if cancelled before the stream started: only the `Error`).
  `disposeSession` sets `stop = "closed"`, wakes the loop and closes the handle: nothing is sent.
- Stream ids are allocated from the protocol's shared pool (`nextFreeSlot`/`SLOT_SPACE`) and
  recycled as uploads finish — the one-byte frame header cannot carry an ever-incrementing
  counter. An exhausted pool yields `no_free_stream` rather than a codec throw.
- `file_download_request` expands `~`/`~/` via `expandHome` before `realpath()` — the one file-path
  RPC that once had no tilde expansion, which blocked a `~`-prefixed inline-image download
  (features/inline-image-rendering.md).
- The download `Begin` frame carries `meta.mimeType` (via `file-explorer.ts`'s exported
  `mimeHintForFile`), so `FileTransferClient` no longer relies on browser blob-URL sniffing for a
  known extension; an unknown extension still falls back to `application/octet-stream`.
- **Sprint-096 hardening and acknowledgement** (`swe/features/desktop-client-protocol-followups.md` § 2):
  - *Paced download.* `run(sink, pacing)` pauses the disk read while
    `session.bufferedAmount` is above `DOWNLOAD_HIGH_WATER_BYTES` (1 MiB) and resumes at or below
    `DOWNLOAD_LOW_WATER_BYTES` (256 KiB), polling every 10 ms (`ws` has no drain event). The marks were
    chosen, not measured, and are injectable (`FileTransferDeps`). A socket that cannot report its
    queue (`bufferedAmount` `undefined`) is not paced. A socket that closes mid-transfer ends it with no
    further frames (no `End`, no `Error`).
  - *Read error.* One `Error` frame (`read_failed`), no `End`; the response was already sent.
  - *Owned streams.* Each pending upload records the opening session's id; binary frames from any
    other session are ignored, and `disposeSession(session)` (the one closure in `bootstrap.ts`
    that every session close runs) frees the stream, closes the handle and removes the temporary file. Frames carry the `PendingUpload`
    they were queued for, so a frame still in flight can never land on a recycled stream id.
  - *`fileTransferAck`.* `file_upload_request.ack === true` makes the daemon push
    `file_upload_complete` (`{transferId, stream, ok, bytesWritten, error?}`) to the uploading
    session once the file is renamed into place or the upload failed: mkdir/open/write/close/rename failure
    (`<stage>_failed (<errno>)`), a client `Error` frame (its message), or an `End` with no `Begin`
    (`no_begin`). No push without `ack`, and none when the session is gone.
  - *Atomic upload.* `Begin` creates `.pistudio-upload-<32 hex>.part` (exclusive create) in the
    target's directory; `Chunk` appends to it; `End` closes it and renames it over the target. The
    target is untouched until then. A failed write/close/rename, a client `Error` frame,
    `disposeSession` and `close()` close the handle and remove the temporary file (a failed removal
    is ignored). `close()` (shutdown step `transfers`) does that for every upload in flight, stops
    every download, and resolves once the files are gone and the journal entries removed.
    The explorer's watcher sees the `.part` file appear and disappear; it is not hidden.
    `deps.uploadJournal` (`files/upload-journal.ts`, `$PI_STUDIO_HOME/pending-uploads.json` in the
    production bootstrap, none in the dev daemon) lists each temporary file before `Begin` creates
    it and drops it after the rename or removal; at start it removes every listed file whose name
    matches `UPLOAD_TEMP_NAME`, then the journal, so a killed daemon's `.part` files go at the
    next start. A journal that cannot be written or read only loses that cleanup.
  - *Upload pacing.* Each upload counts the `Chunk` bytes received and not yet written. While any
    upload of a session is above `UPLOAD_HIGH_WATER_BYTES` (1 MiB) the service calls
    `session.pauseReading()` (`ws` `pause()`; a stand-in socket without it: no-op), and it calls
    `session.resumeReading()` once every upload of the session is under `UPLOAD_LOW_WATER_BYTES`
    (256 KiB). An upload that ends (success, failure, client `Error`) or `disposeSession` stops
    counting; dispose always resumes. A stopped socket also delays the client's other requests on
    that connection. `deps.writeChunk` is the injectable write (tests slow it).
- File downloads happen over the WebSocket via binary frames, not HTTP.
- Unbounded file size (no inline ceiling like `file_read_request`).

**`file-explorer.ts`** (directory listing + preview):
- Scans directories, reports stat metadata + MIME types + inline text previews (inlined, so no temp
  storage needed for small files); a binary preview returns metadata only (`size`, `mtimeMs`,
  `mimeHint`) and the client downloads by path.
- **Every client-supplied path is `expandHome`d first** (`resolve-path.ts`), in `listOrPreview`,
  `createEntry`, `moveEntry`, `writeFile`, `deleteFile`, and `directorySuggestions` alike — this
  service was the last file surface still calling bare `resolve()`, so `~` landed on
  `<daemon cwd>/~` → `not_found`. `moveEntry` expands **before** its `dirname`/`basename` split; the
  other order leaves a bare `~` as the parent path and re-breaks it silently.
- `moveEntry` / `file_move_request` (sprint-046): `fs.rename`-shaped move-or-rename (a same-parent
  destination renames). Every rejection is decided server-side — `empty_path`, `invalid_name`,
  `not_found`, `not_a_directory`, `same_path`, `into_descendant` (dropping a directory into its
  own subtree), `exists` (never silently overwrites), `cross_device` (no copy+delete fallback
  across filesystems). Resolves only the *parent* of each path via `realpath`, then re-joins the
  basename — resolving the full source would follow a symlink to its target instead of moving the
  link itself. `overwrite` (sprint-189, optional, default false): when the destination exists it is
  removed first (a non-empty folder is replaced wholesale, VS Code behaviour) and the source is
  renamed over it; `same_path`, `into_descendant` (also for an overwrite onto an ancestor of the
  source) and `protected_path` (`/`, home) are still refused.
- `copyEntry` / `file_copy_request {path, destinationDir}` → `file_copy_response {ok, path,
  destination}` (sprint-189, advertised as `SERVER_FEATURES.fileCopy`): copies a file or folder into
  a folder under a VS Code duplicate name (`files/copy-name.ts`'s pure `copyName(base, isDirectory,
  taken)`: `a.txt`, `a copy.txt`, `a copy 2.txt`; folders and dotfiles get no extension split,
  `src copy`, `.env copy`). Like `moveEntry` only the source's parent is `realpath`-resolved, so a
  symlink is copied as a link; folders copy recursively keeping modes. The chosen name is claimed
  with an exclusive create, a name taken meanwhile moves on to the next candidate and never
  overwrites, and a failed copy removes what it created. Errors: `empty_path`, `not_found`,
  `not_a_directory`, `into_descendant` (a folder into itself or a descendant), `protected_path`
  (`/`, home), `unreadable`, `unsupported`, `failed`. Registered in both bootstraps via
  `FileExplorerService.registerHandlers`; the client runs a batch one item at a time.
- `deleteFile` (sprint-156): same parent-only `realpath` + `lstat` as `moveEntry`, so deleting a
  symlink removes the link and never its target (a link to a directory leaves the directory). `/`
  and the home directory (however spelled, e.g. `~`, `/tmp/..`) are refused with `protected_path`.
- `writeFile` / `file_write_request`: overwrite-only atomic save (temp file + `rename`; target must
  already exist; capped at the inline-read ceiling). Preserves the target's permission bits across
  the rename (creation `mode` from the pre-write `stat`, then an exact `chmod` on the temp file) so
  an edited executable script keeps its `+x`. Ownership/xattrs/ACLs are still NOT preserved —
  accepted scope (UTF-8 content + mode only).

### Projects / Git subsystem (`projects/`)

- **`WorkspaceRegistry`** / **`ProjectRegistry`**: JSON array files with `archivedAt` soft-delete.
  `WorkspaceRegistryService` runs every access to a registry under that registry's lock
  (`createLimiter(1)`, one for `projects.json`, one for `workspaces.json`): two concurrent
  `open_project_request` calls for different folders both land, and a read that repairs a damaged
  file cannot race a save. Code inside a lock reads with `loadProjects`/`loadWorkspaces`, never the
  locked `list*` methods (a nested call would wait on its own lock).
- **Project key derivation**: normalizes git remote URLs to `host/owner/repo` form for grouping.
- **`WorkspaceKind`**: `local_checkout | worktree | directory`.
- **`WorktreeService`**: `git worktree add/list/remove` via shell.
- **`WorkspaceGitService`**: git status, branch, diff, commit, log per workspace.
- **`GitHubService`**: GitHub API (PRs, issues) via `GITHUB_TOKEN`.

### Persistence (`persistence/`)

All stores write with `atomicWriteJson` (temp file in the same directory, fsync, rename) for crash
safety. Writes to one path run one at a time in call order (a promise chain per resolved path), so
the last call wins; the data is validated and serialised when called, a failed write rejects only its
own caller, and a failed write removes its temp file.

**Damaged files** (sprint-155): `loadStore(path, schema, defaults, logger)` returns the defaults,
silently, for a missing file. A file that is not JSON or fails its schema is renamed first by
`quarantineFile(path, reason, logger)` to `<name>.corrupt-<UTC timestamp>` (`20261125T143012Z`;
`-1`, `-2`… is added when that name is taken, so an earlier set-aside file is never replaced), logged
as one error with the path, the new path and the reason, and only then are the defaults returned, so
the next save cannot overwrite the damaged bytes. A rename that fails, or a file that cannot be read
at all (permissions, a directory), **throws**: it is not known to be damaged, and defaults would let
the next save replace it. `loadStore`'s callers pass their logger: `loadAgent`/`loadAllAgents`/
`loadProjects`/`loadWorkspaces` take it, `WorkspaceRegistryService(home, logger)` holds it, and
`bootstrap.ts` passes `loadAllAgents: () => loadAllAgents(home, logger)` to `AgentManager`
(`loadAllAgents` is a required `AgentManagerDeps` member; no disk default). `OpenProjectService` and
`WorktreeService` take their `registry` (required) instead of building one.

**Registries and agent records** (sprint-155): `loadProjects`/`loadWorkspaces` validate record by
record. A file with some invalid records is set aside whole (`quarantineFile`, so the set-aside file
holds the original bytes; the error names the count, e.g. `1 of 3 records invalid`), and the valid
records are written back at once with `atomicWriteJson`, so the next save cannot lose them. A file
that is not JSON, or not an array, is set aside and the registry starts empty. `loadAllAgents`
loads every `agents/<cwd>/<id>.json` it can: a damaged record is set aside and logged by `loadStore`;
an entry it cannot read (a dangling symlink at either level, a directory called `x.json`,
permissions) is logged as an error and skipped, so one bad entry never stops recovery. Set-aside
files end in `.corrupt-<timestamp>`, so a later recovery ignores them.

**Damaged `config.json`** (sprint-155): the one file that is never set aside. `readRawConfig(path)`
(`config/daemon-config.ts`) returns the raw object (`{}` for a missing file) and throws
`ConfigUnreadableError` (`code: "config_unreadable"`, exported with `CONFIG_UNREADABLE_CODE`, `path`
and `problem`; the message names the path and says the file was not changed) for a file that cannot
be read, is not valid JSON, or is not a JSON object. `loadConfig` goes through it and throws the same
error for a schema failure (e.g. an `agents.providers` key other than `pi`); it never turns damage
into `{}`, because that would start the daemon without its password. `startDaemon` loads the config
first (`loadConfigOrRefuse`): on that error it logs one error with the path and code, sets
`process.exitCode = 1`, calls `onFatalError` and throws, before the PID file, any service or any
socket, like the `unprotected_bind` refusal (`daemon/config-refusal.test.ts`). The server writers
`persistExtensionPacks` and `persistUpdateAutoCheck` share `updateRawConfig` (raw read via
`readRawConfig`, merge, `atomicWriteJson`, chmod 0600) and throw the same error without writing; the
CLI's `setDaemonPassword` uses `readRawConfig` and `rawObject` too.

An old `daemon.relay` block (the relay was removed) is ignored: `startDaemon` logs one warning.

**Damaged identity files** (sprint-155, `daemon/identity-files.ts`): `startDaemon` needs the server id
before it listens, so this file uses synchronous helpers (same temp file, fsync, rename and
`.corrupt-<UTC timestamp>` naming as `persistence/atomic-store.ts`). A missing file is created
without a log line. A `server-id` that is empty or unreadable is set aside and one error is logged
(path, set-aside path, reason, and that a new id is used). A failed write is logged at error and the
value is used for this run only; a file that cannot be set aside is logged, left as it is, and
nothing is written over it. A `daemon-keypair.json` left by the removed relay pairing is deleted at
every start. `PI_STUDIO_SERVER_ID` / the `serverId` option still win and touch
no file. Tests: `daemon/identity-files.test.ts` (incl. a crash before the rename).

**Entity file locations** (relative to `$PI_STUDIO_HOME`):
- `agents/<sanitized-cwd>/<agentId>.json`
- `projects.json`
- `workspaces.json`
- `viewer-settings.json` (`viewers/` — per-viewer enable/disable state, not managed by
  `STORE_SUBDIRECTORIES`; a bare top-level file, like `extensions-state.json`)

All schemas use `.passthrough()` and optional fields — never throw on unknown fields from newer
daemon versions.

### Extensions sync (`extensions/`)

`ExtensionsService` keeps the bundled Pi's global `settings.json` stocked with a curated set of
recommended extensions (features/preinstalled-extensions.md). Invariants:

- **Additive except on an explicit deselection.** Sync only installs an identity it has never
  successfully installed before (`offered` records intent, not presence) **and** that isn't
  already present in `settings.json` under any form — `pi install` matches by version-insensitive
  identity and rewrites an existing entry in place, so installing over a pre-existing user entry
  would destroy it even before Pi-Studio ever offered that identity. A user's `pi remove`,
  hand-edit, or pre-existing install permanently transfers ownership — the planner never plans an
  action for that identity again. The one removal is "Removal on deselect" below: only for what
  Pi Studio installed and the person left unchanged.
- **Sources stay unpinned.** `pi update` skips pinned npm specs, so a version/ref pin in
  `curated-packs.ts` would exclude that extension from the user's own updater forever — the guard
  test (`curated-packs.test.ts`) makes this mechanically unbreakable.
- **A curated entry must survive headless startup.** Every entry runs inside `pi --mode rpc`, where
  pi only begins reading stdin *after* extension activation finishes. An extension that `await`s a
  UI dialog (`ctx.ui.confirm`/`input`/`select`) during activation therefore deadlocks: nothing can
  answer it, the promise never settles, the event loop drains, and the process exits **0** before
  serving a single command — every turn in every session then fails with "failed to send".
  `providers/pi/agent.ts`'s auto-cancel for extension UI dialogs cannot save it (the reply is
  written into a pipe nobody reads yet). Vet a new entry against a real `pi --mode rpc` spawn in a
  directory with no prior state for it before adding it.
- **One package failing never aborts the sync.** `sync-executor.ts` runs every planned action to
  completion regardless of earlier failures; state is persisted after each one.
- **Never delays daemon readiness.** `bootstrap.ts` kicks off `sync("bootstrap")` fire-and-forget
  **after** `httpServer.listen(...)`, mirroring the agent-recovery block's pattern. **Not** wired
  into `dev-bootstrap.ts` — the mock-only dev daemon must never touch a real pi-home's settings.
- **The Python prerequisite runs after the packages step, outside the Pi lock.** A sync that selects a pack
  listing `python` (Science) installs the managed Python in the same pass; a failure is reported
  (`SyncReport.prerequisites`, the pack's `prerequisites`) but never changes the sync's `outcome` and never
  retries in a loop (`python/install-state.ts`'s retry table; the one repeat is the six `host_busy` looks at
  start). The dev bootstrap has no `ExtensionsService`, so it reports no prerequisite and installs nothing.
- **Single derivation for the effective pi-home.** `agent/pi-home.ts#resolvePiAgentDir` feeds both
  the spawned-agent env and `extensions-state.ts#effectivePiHomeKey` — install location and agent
  load location can never diverge. `resolvePiAgentDir` itself `~`-expands and absolutizes both
  non-default branches (against the daemon's own cwd), because the bundled Pi CLI's own path
  handling expands `~` but never resolves a relative path — normalizing in the one derivation, not
  in each consumer, is what keeps them in agreement for a `~`-prefixed or relative
  `daemon.piHome`/env override. `provider-registry.ts` re-exports it for its existing import
  surface; `extensions-state.ts` and the CLI's `extensions list --local` (sprint-057/task-005)
  import it directly from `pi-home.ts`, never through `provider-registry.ts` — that module also
  carries the real `PiAgentClient`/`MockAgentClient` provider runtime, which a pure-planning
  consumer must never pull in.
- **RPC surface (`extensions-rpc.ts`, sprint-057/task-003).** `extension_packs_list_request` maps
  `ExtensionsService.describe()`'s dry run to the wire `PackInfo[]` shape via `wire.ts`'s
  `toExtensionPackInfoList` — never a second status derivation. `describe()` lists **every**
  catalog pack in catalog order: `core` and selected packs carry the planner's statuses, every
  other pack's entries come from `describeUnselected` (`sync-planner.ts`): `not_selected` (identity
  absent from pi's `settings.json`) or `left_installed` (present). `syncInProgress` is true while
  the service mutex is held or has waiters (`activeCount`/`pendingCount`); both responses carry it.
  `extension_packs_set_request`: `packs` absent ⇒ ungated `sync("manual")`, no persistence, no
  validation (this is what `pi-studio extensions sync` sends, and why it still works with
  `autoSync: false`); `packs` present but **not an array of strings** ⇒ `{ ok: false, error }`,
  rejected rather than coerced (`ctx.message` is an unvalidated `Record<string, unknown>`, and
  coercing would read as "deselect everything" and persist an empty selection); `packs` present
  and well-formed ⇒ validate against the catalog, unknown slug ⇒
  `{ ok: false, error }` with no persistence/sync, otherwise `service.setSelectedPacks(packs)`
  (updates the in-memory selection *and* persists via `persistExtensionPacks`, in that order; a
  `config.json` that cannot be read (`ConfigUnreadableError`) restores the previous selection
  and answers `{ ok: false, error }` naming the file, with no sync, the file untouched) then
  `sync("selection", dropped)` (gated by `autoSync`, unlike manual; `dropped` is what
  `setSelectedPacks` returned, see "Removal on deselect"). Both branches respond with fields
  recomputed from a fresh `describe()` call *after* the triggered sync completes, never a stale
  pre-sync view.
- **`extensions_update_request` (Settings → Extensions → Update all).** `service.update()` runs
  `pi update --extensions` (600 s) through the sync spawn seam/env; it queues on the service mutex
  (so `syncInProgress` is true while it waits or runs) and then on the shared `piPackagesLock`.
  It answers `{ ok, error? }` (the thrown reason, stderr tail redacted; a failed pi is never an
  `rpc_error`) plus fields from a fresh `describe()`. Not gated by `autoSync`: it touches only
  what is already installed, and it updates every unpinned Pi package on the host, not only the
  packs'. The daemon self-update's own `pi update --extensions` step does not take the lock.
- **Removal on deselect (`sync("selection", dropped)`, sprint-159/task-004).** The ONLY thing that
  ever runs `pi remove`. `setSelectedPacks` resolves to `dropped` = previous selection − new −
  `core` (unknown slugs from a stale config included — they have no entries) and the set handler
  hands it to `sync("selection", dropped)`; `bootstrap`/`manual` ignore `dropped`, `core` is never
  in it, and `runSync` drops any slug a later queued request selected again. With `autoSync` off
  `runSync` returns `noop` before anything is read, so the drop persists and nothing is spawned or
  forgotten. `planRemovals` (planner, pure) applies `planSync`'s own statuses to every
  non-deprecated entry of a dropped pack: offered and byte-matching in `settings.json`
  (`installed`; an object entry whose keys are within `{source, skills}` counts as byte-matching, so
  switching skills or categories never reads "Changed by you", while any other filter key, a
  repinned source or a switched-off package with every type `[]` is `user_modified`) →
  `removals` (`pi remove <offered.installedSpec>`); `user_modified`, or present
  without ever being offered (the person's own) → `kept`; every entry that is not removed →
  `forget`. A deprecated entry is a tombstone and is skipped entirely (records included). The
  executor runs removals BEFORE installs under the same mutex, `piSpawnEnv` and 180 s limit:
  success deletes `offered[identity]` and `failures[identity]` and adds the redacted `installedSpec`
  to `report.removed`; failure keeps `offered`, records `failures[identity]` and adds a report
  failure with `action: "remove"` and reason `remove_failed` (non-zero exit), `timeout`, or
  `spawn_failed` (the seam threw). `forget` deletes the records of everything else so re-selecting
  installs again instead of reading `user_removed`. `report.removed`/`report.kept` are present only
  when non-empty; every install failure now carries `action: "install"`; `outcome` is `noop` when
  nothing was installed, removed or failed.
- **`pi remove` of an absent package exits 1 — that is success here.** Probed against the bundled
  pi (`@earendil-works/pi-coding-agent` 1.4.0) on a scratch pi-home (no network):
  `pi remove git:github.com/avatsaev/pi-molagent` with
  the package absent from `settings.json` prints `No matching package found for <spec>` to stderr
  and exits 1; present in `settings.json` (folder absent) it exits 0 and drops the entry; it
  accepts the exact spec `pi install` was given and matches by identity (a pinned or object-form
  entry is removed by the unpinned spec). So on a non-zero exit (not a timeout) the executor
  re-reads `settings.json` and treats "identity absent and the file readable" as removed.
- **No `skills_changed` from inside the extensions service.** A `pi remove` (like a sync's
  `pi install`) rewrites `settings.json`, which `ResourceService`'s watcher (started by the first
  `skills_*` RPC, so it exists whenever a Skills panel has ever listed) already turns into
  `skills_changed("external")`. The daemon (`bootstrap.ts`'s `onChanged`) also pushes one
  `skills_changed("external")` after every ended sync and update, so an open Settings → Skills
  follows even when `settings.json` did not change, and runs the category reconcile
  (`ResourceService.reconcileCategories()`) right after, which broadcasts again only if it wrote.
- **Never rewrite a corrupt `extensions-state.json`.** `loadExtensionsState` returns the literal
  string `"unreadable"` rather than defaults; every caller's fail-safe is to do nothing and log
  once, never reset the file.

### MCP servers (`mcp/`; sprints 201–204, `swe/features/mcp-servers.md`)

Pi 1.11 runs its built-in `builtin:mcp` extension in every session and reads the **global**
`<agentDir>/mcp.json` at process start (`effectivePiAgentDir(config)` — the same dir the spawned
`pi` sees; `mcp.log` beside it). Project `.pi/mcp.json` is left to Pi. The daemon owns writes
under `piPackagesLock`; `pi` is spawned only for `mcp list --json` and `mcp logout`. Both
bootstraps build `McpStatusRunner` + `McpServersService`, register `registerMcpServersHandlers`
and inject the tracker into the agent services; production's `afterWrite` is
`mcpReloadTracker.reloadIdleAgents()` (dev: same, with `createLimiter(1)`).

- **Config read/write.** `readMcpConfig` treats a missing file as `{mcpServers:{}}`, strips a BOM
  and refuses a non-object root or non-object `mcpServers` as `config_unreadable` with a message
  that never quotes the file (secrets); `mutateMcpConfig` re-reads under the lock, runs one pure
  operation, and atomically writes a temp file in the same directory (mode 0600, fsync, rename;
  symlinks followed so the link survives). It keeps other entries, unknown fields and `$schema`;
  a damaged file short-circuits before the op, so its bytes stay unchanged. Saves preserve
  `oauth`, mirror-unknown keys, kept `env`/`headers` secrets (`keepSecrets`) and a compatible
  stored `type` omitted from input; imports are all-or-nothing and wholesale. Refusals are the
  known codes in `MCP_SERVERS_ERROR_CODES`; `invalid` on malformed requests.
- **Wire.** Eight `mcp_servers_*_request` handlers, domain answers (`{ok, error?, message?, …}`),
  never `rpc_error`. `list` reads the file only (no spawn) and reports `configPath`, `logPath`,
  `builtinDisabled` (`settings.json` `extensions` contains `-builtin:mcp`), and
  `autoEnableCodemode` when set. `save` adds/replaces (replace needs `expectedHash`),
  `patch` toggles `enabled` / sets or clears `exposure`, `remove` optionally signs out first,
  `import` takes `servers` + `replace` (name → hash), `set_options` sets/removes
  `autoEnableCodemode`, `sign_out` is P8 (OAuth-capable HTTP without `Authorization` header or
  `auth.provider`; loads like Pi, first valid entry of a `-`/`_` collision), `status` returns the
  snapshot. Every successful write broadcasts `mcp_servers_changed {reason:"mutation"}` before
  the answer, invalidates + starts a status run (not awaited), then calls `afterWrite`.
- **Secret display (D7).** `secretView` sends only `${NAME}`, one word + `${NAME}`, or `!command`
  as `{kind:"reference", value}`; every other value is `{kind:"set"}`; `oauth` values are never
  sent (only `hasOAuthClient`). Log lines name the operation/outcome/count, never values, args or
  URLs; `pi mcp logout` output is never forwarded (a damaged `mcp-auth.json` prints stored tokens).
- **Status runs.** `McpStatusRunner` is single-flight (`status()` while a flight runs shares it;
  `invalidate()` kills the child and repeats inside the same 90 s deadline); a finished snapshot is
  cached 60 s unless `refresh:true`. The child runs `pi mcp list --json` with `cwd = <agentDir>`,
  the agents' env (`PI_CODING_AGENT_DIR` last) and the spawn seam's tree kill, 1 MiB stdout. Pi's
  exit code is ignored; stdout is parsed with a passthrough shape (`unparsable` otherwise). Tool
  exposure resolves `toolExposure[name] ?? row.exposure ?? "codemode"`; errors are cut to 2 048
  characters, except the credential-safe rule: any `env`/`headers`/`oauth`/`auth` in the server's entry, an
  undeterminable entry, or an existing unreadable/unparsable `mcp-auth.json` sends the fixed
  `connection failed, see the log` for that row (the auth-file case applies to every row);
  `configErrors` pass `redactJsonSyntaxError`. `mcp_servers_status_update` is sent only when a run
  finishes (any outcome).
- **Applying to agents.** `McpReloadTracker` fingerprints `mcp.json` (`ino:mtimeMs:size` /
  `"missing"`) — see **MCP reload coordination** above. Spawn/resume/import mark the pre-spawn
  fingerprint; every prompt awaits its own single-flight reload before `executeTurn`, raced against
  Stop (a process exit stays `turn_failed`/`error`); compaction, shake, fork await an in-flight
  reload; new/switch/clone wait up to 15 s (`reload_timeout`) and Stop (`canceled`) without running
  the operation later. The reload is `PiAgentSession.reloadResources()` (hidden
  `/pi-studio-reload` → `ctx.reload()`, ack = done). A foreground prompt reloads its own claimed
  session before `executeTurn`; only the background sweep is limited to unclaimed, non-spawning
  sessions (at most 2 at a time, revalidating queued candidates). A failed or unsupported reload
  counts as applied and logs fixed text once; the agent keeps its old MCP set until the next
  `mcp.json` fingerprint change or spawn.
- **Timeline.** `event-mapper.ts` copies Pi's `parentToolCallId` from `tool_execution_start|update|end`
  into `tool_call.parentCallId` (also on ephemeral partials); `session-hydration.ts` rebuilds
  `nestedCalls.calls[]` after the parent `toolResult` row with `parentCallId`, name/arguments,
  `completed` for `"ok"` else `error` (error text or `did not finish` as `output`; no results),
  `argumentsCut: [{path:"", omittedBytes: argumentsBytes}]` when arguments were omitted, and the
  parent entry's timestamp. No feature flag; old clients render flat.
- **Idle reaper.** `hasBlockingChildProcesses` (see "Idle Pi processes" above) ignores direct
  children matching enabled valid stdio entries, cached by `mcp.json` fingerprint; any other child,
  unreadable argv or unanswerable check keeps the process. Titles and arguments never enter logs
  or UI. Tests: `mcp/mcp-*.test.ts`, `agent/mcp-reload.test.ts`, `agent/providers/pi/mcp-review.pi.test.ts`.

### Pi resource management (`resources/`)

The daemon's one mutator over Pi's `settings.json` `packages` array (architecture/
pi-resource-management.md) — skills + the Pi packages that carry them. Invariants:

- **Pi is the source of truth; no Pi-Studio resource cache.** `ResourceService.list()`/
  `setEnabled()` re-derive the catalog from `SettingsManager`/`DefaultPackageManager` on every
  call — a plain `pi config` on the host sees exactly what `skills_list_request` returns.
- **Never hand-edit `settings.json`.** Every mutation goes through `toggle-patterns.ts`'s pure
  pattern derivation (`topLevelPattern`/`packagePattern`/`replacePattern`/`applyPackageToggle`)
  and Pi's own `SettingsManager#setSkillPaths`/`#setPackages`, never direct JSON writes —
  `pi-sdk.ts` is the single importer of Pi's `SettingsManager`/`DefaultPackageManager`/
  `loadSkillsFromDir`, so a Pi bump has exactly one place to check for these symbols.
- **The `skills` CLI is a pinned exact dependency, resolved, never hardcoded.** `skills-cli.ts`'s
  `resolveSkillsCli()` reads the installed `skills` package's own `package.json` `bin`, mirroring
  `resolveBundledPiCli()`; spawn sites never build the argv themselves — they call `skillsCommand`
  (`runtime/self.ts`), which wraps that path on Node and is `__skills` in the binary. `remove`'s argv never passes `-a` (sprint-076/task-002), since `-a pi`
  on a remove keeps the canonical copy if any other detected agent still links it.
- **Toggle: re-enabling a package skill writes `+…`, exactly as `pi config` does.** Pi's own
  `togglePackageResource` always pushes a replacement `±pattern` entry and never collapses a
  package's filter array back to a bare string on its own toggle path; `applyPackageToggle`
  mirrors that — collapse-to-string only ever applies to **clearing** an override
  (`enabled === undefined`, used by `toggle-patterns.ts`'s own differential-fixture tests), never
  to re-enabling, which is the only call `resource-service.ts` makes.
- **Domain errors, never `rpc_error`.** `skills-rpc.ts` answers a corrupt `settings.json`
  (`settings_unreadable`), an unresolved `path` (`not_found`), or a malformed
  `skills_set_enabled_request` shape (`ctx.message` is an unvalidated `Record<string, unknown>`)
  as `{ok:false, error}`, mirroring `extensions-rpc.ts`'s `isSlugArray` posture.
- **Skill categories write only `skills`.** `ResourceService.setCategories(source, enabled)`
  (`skills_set_categories_request`) is immediate like `setEnabled`: it applies
  `applyCategoryChanges` to the entry matched by listed `source` and writes through
  `SettingsManager#setPackages` + `flush`, touching only the `skills` array (never `extensions`,
  `prompts`, `themes`; never `[]`). A request that moves nothing writes and broadcasts nothing.
  Errors: `not_found`, `no_categories`, `invalid_category`, `package_off`, `settings_unreadable`.
  `setEnabled` answers `category_off` (nothing written) for a package skill whose category is off.
  The `skillCategories` feature is advertised with every `SERVER_FEATURES` key by the production
  daemon; the dev daemon registers no `skills_*` handlers.
- **Broadcast before responding.** A successful `setEnabled` broadcasts
  `skills_changed("mutation")` to every active session — the caller included — *before* the RPC
  response is sent (`viewer-settings-rpc.ts`'s established ordering).
- **The watcher is daemon-lifetime, started lazily.** `ResourceService` subscribes
  `<agentDir>/settings.json`, `<agentDir>/skills`, `~/.agents/skills`, and the skill-lock file via
  the shared `FileWatchService` on the first `skills_*` call, never at bootstrap; a 500 ms
  debounce (overridable for tests) collapses a burst of external edits into one
  `skills_changed("external")`. An fs event landing inside the debounce window of the service's
  own last write is folded into that write's own `"mutation"` broadcast — never a redundant
  second `"external"` push for a change the daemon made itself. The same fold applies for the
  whole span a queued mutation is active or pending (below): its own settings/skill-dir churn
  never produces a stray `"external"` push either.
- **One FIFO queue for every mutating operation; `runSpawn` owns the `skills_*` spawn error
  taxonomy; every source is redacted before it's logged** (sprint-076/task-003).
  `ResourceService`'s private `createLimiter(1)` queue (`enqueueMutation`) serializes
  install/remove/update_all (tasks 004/005/077), and each runs its work under the daemon-wide
  `piPackagesLock` (bootstrap.ts creates one and passes it to `ExtensionsService` too, so a
  mutation never overlaps a pack sync or update; the lock is always taken inside a service's own
  queue, never the other way round, and a preview does not take it). `list`/`setEnabled` never
  touch either: the switch is one `SettingsManager` write, file-locked by Pi, and must not wait
  minutes behind a sync. `runSpawn` wraps the injectable `spawn: InstallSpawn`
  constructor dep (default the service's own `InstallProcesses.spawn`) and returns
  `{ok, error?: "spawn_failed"|"timeout", exitCode, stderr}` — a plain nonzero exit is `ok:false`
  with no `error`, left for the caller to map to its own `install_failed`/`remove_failed`/
  `update_failed`. `spawn-runner.ts`'s `redactSource` (pure: strips `user[:pass]@` from URL-like
  substrings, masks `token`/`access_token` query values) runs on the stderr tail *before* it's
  bounded to 2 048 bytes, and on every `{op, kind, source, outcome, durationMs}` log line
  `enqueueMutation` writes — never a raw credential in a log or a wire `source`/`sourceUrl`.
  `close()` (shutdown step `installs`) makes every queued or later mutation and `preview` reject
  with `the daemon is shutting down`, clears the external-change timer, and stops the install
  children.
- **Production-only.** `registerSkillsHandlers` and `registerPiPackagesHandlers` are wired in
  `bootstrap.ts` only; `dev-bootstrap.ts` never touches a real pi-home's `settings.json`, so the
  dev daemon answers `unknown_message_type` for the `skills_*` and `pi_packages_*` RPCs (mirrors
  extensions sync's same production-only posture).
- **`remove`: origin dictates the strategy; realpath containment, never symlink-following, for a
  plain directory** (sprint-076/task-004, D9/D20). `ResourceService.remove(path)`
  is queued through `enqueueMutation` like every other mutation. A package row's own `path` is
  `not_removable`; `settings_path` drops the literal directory entry from `settings.skills` and
  leaves files untouched; a symlinked skill dir is `fs.unlink`'d (never followed, so the real
  target survives); an `agents_dir` skill with a `.skill-lock.json` entry is removed by spawning
  `skills remove -g -y <name>` (`-a` is never passed — passing it would silently keep the copy);
  a plain directory with no lock entry is `fs.rm(recursive)`-deleted only after `realpath(dir)` is
  verified to stay inside its origin root (`<agentDir>/skills`/`~/.agents/skills`) — refused as
  `not_removable` otherwise, closing an escape through a symlinked ancestor directory (not just a
  symlinked leaf). Whole packages are `removePackage(source)` (Settings → Extensions), which
  spawns bundled `pi remove <source>` after checking the source resolves to a real `packages[]`
  entry (else `not_found`).
- **Pi packages: installed as Pi writes them; switched off by filters, never removed** (Settings →
  Extensions → Your packages). `installPackage` never rewrites the entry `pi install` wrote,
  so a package loads everything it ships (the Skills panel's old skills-only rewrite is gone). Off
  is the object form with every resource type `[]`; the entry's previous filters go to
  `$PI_STUDIO_HOME/package-filters.json` first, so a failed settings write cannot lose them, and
  on puts them back. An entry switched off by hand (no kept row) comes back with no filters.
- **`updateAll`: one queued operation, Agent Skills only** (sprint-076/task-005, R5). It spawns
  `skills update -g -y` and answers one `ItemResult` (`target: "agent-skills"`); `pi update
  --extensions` is Settings → Extensions' `extensions_update_request`. One re-list/broadcast at
  the end (from `enqueueMutation`).
- **`preview`: stateless, queued, never writes `settings.json`** (sprint-077/task-003, R2/R3).
  `ResourceService.preview(source)` re-runs `detectSkillSource` authoritatively (a client-sent
  `kind` is never trusted); `pi_npm`/`pi_git` answer `pi_package_source` (Settings → Extensions
  installs Pi packages); `local_path` scans the host folder in place with Pi's own
  `loadSkillsFromDir`, never copying it; `skills_repo` shallow-clones (`git clone --depth 1
  [--branch ref]`, 120 s) into `mkdtemp($PI_STUDIO_HOME/tmp/preview-*)`, honours a
  `/tree/<ref>/<path>` subpath, and removes the scratch dir in a `finally` on every path
  (success, failure, or timeout). Queued through the same `this.queue`
  `remove`/`install`/`updateAll` share, but — unlike `enqueueMutation` — skips
  `markOwnWrite`/re-list/broadcast entirely, since nothing on disk changes. Rows come from both
  `loadSkillsFromDir`'s loaded `Skill`s (`valid: true`) and its diagnostics for a `SKILL.md` that
  failed to load at all (no description — `valid: false`), so an invalid skill still gets its own
  row instead of silently disappearing; `exists` checks
  `<agentsSkillsDir>/<sanitizeSkillName(name)>/SKILL.md`.
- **`install`: dispatches on the daemon's own `detectSkillSource(source)`, one `enqueueMutation`
  call per engine** (sprint-077/tasks 004/005, R3/R8). `pi_npm`/`pi_git` are refused as
  `pi_package_source`, nothing spawned. `skills_repo`:
  picked names already present under `agentsSkillsDir` without `replace` are excluded as
  `name_exists` and never spawned for that name; the rest go through one `skills add <src> -g -a
  pi -y -s <picked…>` spawn, each name's own result decided by a post-spawn
  `<agentsSkillsDir>/<sanitizeSkillName(name)>/SKILL.md` existence check. `local_path`:
  `settings.skills` gains one **bare** `<absPath>` entry (de-duplicated against any existing
  entry with the same stripped form) — **deviates from the architecture doc's literal `"+" +
  absPath` pseudocode**: code inspection of the installed `@earendil-works/pi-coding-agent` 1.4.0
  (`package-manager.js`'s `resolveLocalEntries`/`isPattern`/`applyPatterns`) shows a
  `±`-prefixed `settings.skills` entry is parsed purely as an enable/disable *override* for a
  path already discovered via a *plain* (unprefixed) entry or auto-discovery; a lone
  `+<absPath>` with no matching plain entry resolves zero files. A bare entry goes through
  `resolveLocalEntries`'s `plain` branch instead, which is exactly what `remove`'s own
  `settings_path` handling already assumed. `sanitizeSkillName` (`skills-cli.ts`) mirrors the
  `skills` CLI's own `sanitizeName` (`dist/cli.mjs`) for the canonical on-disk directory name.

### Daemon update service (`update/update-service.ts`, `update-rpc.ts`)

Production bootstrap (`daemon/bootstrap.ts`); the dev daemon uses the same service with scripted seams
(see "Dev daemon script" below). Constructed after the
registry, `start()` runs after `listen()` and never delays readiness: it finds the install kind
(`detectInstallKind`), reads **and removes** `$PI_STUDIO_HOME/update-result.json` into `lastResult`,
then, when `daemon.update.autoCheck` (env `PI_STUDIO_UPDATE_AUTOCHECK` wins; default true), checks once,
arms a 6 h `unref`'d timer, and from then on also checks when a client connects (below). The helper
writes the result file only after it has seen this daemon
answer, so after that start-up read: while `lastResult` is empty, `start()` also polls the file every
500 ms for 30 s (`RESULT_POLL_MS`/`RESULT_WATCH_MS`, its own `resultTimer` seam); the first read takes
it, sets `lastResult` and broadcasts. `close()` (run by the first shutdown step, "stop accepting")
clears both timers.

- **Skipped version (D14, all install kinds).** Reading an `update-result.json` with outcome
  `rolled_back` or `failed` (at start-up or in the watch) writes `$PI_STUDIO_HOME/update-skip.json`
  `{version: to}` through the optional `skipStore` dep (`createFileSkipStore(path, logger)`; written
  with `atomicWriteJson`, so a crash leaves the previous file; an unreadable/malformed file is
  removed and logged; absent store = in-memory only, so bootstrap must pass it). `status.skippedVersion`
  is set while one is held. An automatic check finding exactly
  that version stays `idle`; a manual check offers it; a newer latest clears it (file removed).
  `outcome: "updated"` writes nothing. `MANUAL_UPDATE_COMMANDS.unmanaged_binary` is the releases page.
  A result taken by the watch arrives after this daemon's own start check, which had no skip to honour
  and offered the rolled-back version: the watch then takes that offer back (`withdrawSkippedOffer`:
  `idle`, only when the offer came from an *automatic* check — `automaticOffer` — so a manual offer
  stays), and sets `lastResult` and the state in one step.

- **Check.** `npm view` result → `checkError` `offline` (no answer) or `bad_answer` (not `x.y.z`),
  state kept; otherwise `idle` (not newer), or the blocker in the spec's order: install kind
  (`updateBlocker`), `npm_missing` (`npmOnPath`), `not_writable` (`canWriteGlobalFolder(npm root -g)`),
  `unsupported_platform`, else `available`. `command` per reason is `MANUAL_UPDATE_COMMANDS`. A manual
  check broadcasts `checking`; an automatic one does not, and a failed automatic check changes nothing
  (not even `checkedAt`/`checkError`) a client sees: the daemon log gets one `info` line, `update: check
  found no release` (`by`, `failure`), the only trace of it. A running update owns the state: checks are no-ops.
- **Check on connect (`checkIfStale()`).** A session that completed `hello` (`onSession`, after
  `sendUpdateStatus`) asks for an automatic check: it runs
  unless auto-check is off, the service is closed, a check or an update is running, or the last
  **attempt** began less than `UPDATE_CONNECT_CHECK_MIN_AGE_MS` (10 min) ago. An attempt is any
  `check()` that ran (`lastAttemptAt`, set when it begins): the start-up check, the timer's, a manual
  one, a connect's, successful or not (so a failed start-up check is retried by the first connect after
  10 min, not before). The session still gets the stored status at once; what the check finds reaches it
  through the broadcast, as any automatic check's result does: no `checking` state, a failure shows
  nothing, a version skipped after a rollback is not offered. Ten connects in one tick start one check
  (`checking` is set synchronously). The 6 h timer is unchanged and the dev daemon (`dev-bootstrap.ts`)
  has no hook, so its scripted flow is unaffected. Tests: `update-service.test.ts` (fake clock and
  registry), `daemon/update-e2e.test.ts`, on
  `test-support/update-check-rig.ts`.
- **Apply.** Refusals `in_progress` / `cannot_update` / `not_available`; otherwise `installing` is
  broadcast, `{ ok: true }` answers, and the injected `UpdatePipeline` (required dep; production:
  `createUpdatePipeline`) reports each stage through `setState`. A rejection becomes
  `failed(install, message)`. The production pipeline: `install` (`npmGlobalInstall(PACKAGE_NAME,
  target)`, 120 s, ENOTEMPTY retry) → on failure `failed(code, message)` and **stop** (old daemon keeps
  running, no helper, no shutdown; `code` from `classifyInstallFailure`: `permission` EACCES/EPERM,
  `timeout` "timed out after" (npm.ts's kill message), `network` ENOTFOUND/ECONNRESET/…, else
  `install`; `message` = `failureMessage`: `redactSource`, last 2048 chars) → `updating_extensions`
  (`updateInstalledExtensions` in `extensions/sync-executor.ts`: bundled `pi update --extensions`
  through the sync `InstallSpawn` seam (`extensionsService.installSpawn`) and `piSpawnEnv`, 180 s; a failure is logged and the update goes
  on) → `restarting` → `spawnUpdateHelper` (throws → `failed(install)`, nothing shut down) →
  `pause(300 ms)` → `shutdown` (the daemon's one memoized `close()`; a throw is logged, exit still
  happens) → `exit(0)`. Nothing is `import()`ed lazily between the install and the exit. A daemon
  without `DaemonOptions.onUpdateRestart` (embedding, tests) fails the apply **before** installing.
  `daemon/run.ts` `runDaemon()` is the process entry (`main.ts`, the binary and any detached starter):
  signals and fatal errors → `close()` → exit (see "Daemon shutdown"), and `onUpdateRestart: process.exit`. `startDaemon` alone
  never ends its host. `server_info.features.daemonUpdate` is advertised on both handshakes (one
  `serverFeatures` map in `bootstrap.ts`, passed to the WS server).
- **Binary install kind (milestone 6, features/self-update.md § Check/Apply/Helper Binary).**
  `UpdateServiceDeps.binary` (`BinaryUpdateProbes`: `lookup()` → `{kind:"ok", version, hasAsset}` |
  `offline` | `bad_answer`; `blocker()` → `unmanaged_binary|not_writable|null`) replaces
  `fetchLatest`/npm probes when the kind is `binary` (`lookupLatest`); the rest of the check (skip
  rules, `checkError`, single flight) is shared. `resolveState` for a binary: not newer → `idle`; Windows →
  `unsupported_platform`; `blocker()` → `unmanaged_binary|not_writable`; no asset for this system →
  `unsupported_platform`; else `available`. Every `cannot_update.command` of a binary is the releases page
  (`RELEASES_PAGE`, `binary-manifest.ts`). Bootstrap picks the steps by `isBinary`: `createBinaryUpdate`
  gives `probes`, `install(version)` (re-reads `latest.json`, which must still name `version`, then
  `installBinaryVersion`: download into `bin/tmp` with a 60 s stall limit and a size cap, SHA-256 against the
  manifest, `extractTarGz` into `bin/tmp/unpack-*` (refuses entries outside the folder, absolute names,
  `..`, links leaving the folder — also through earlier links —, devices, writes through links), the unpacked
  `pi-studio --version` must equal the target, then rename into `bin/versions/<v>`; any failure throws and
  `bin/current` is never touched; `bin/tmp` is removed either way), `updateExtensions` (the NEW binary's
  `__pi update --extensions` through `redirectSpawn` over the sync `InstallSpawn` seam) and `spawnHelper`
  (`spawnUpdateHelper(params, env, spawn, {isBinary: true, execPath: versions/<target>/pi-studio})`, i.e.
  `<new> __update-helper <json>`). `PI_STUDIO_DAEMON_UPDATE_URL` replaces the manifest address
  (`DAEMON_UPDATE_URL`, `daemonUpdateUrl(env)`): for tests and self-hosting, never set by a release.
  The can-update rule is `binaryBlocker(execPath, home)` in `install-kind.ts`: `realpath(execPath)` must be
  `<realpath(home)>/bin/versions/<x.y.z>/pi-studio` (`managedVersionOf`) and `bin` writable.
- **Binary helper (`update/binary-helper.ts`).** `runBinaryHelper(params, seams)`: wait ≤ 30 s for the old
  pid, `switchCurrent(target)`, three tries of start (`bin/current/pi-studio __daemon {host, port, home}`
  with the carried env) + health for `version == target` (6 s, an exited daemon ends the try), else
  `switchCurrent(previous)` and the same tries → `rolled_back`, else `failed`; writes the same
  `update-result.json` as the npm helper (so the skip logic applies) and logs to `logs/update-restart.log`;
  after `updated` removes every version folder but target and previous (`pruneVersions`; a failure is only
  logged). `switchCurrent` (`binary-layout.ts`) checks the executable, creates the symlink `current.new` →
  `versions/<v>` and renames it over `current`. Seams: `BinaryHelperSeams`; real ones `realBinaryHelperSeams`;
  `runBinaryHelperMain(json)` is `__update-helper`'s body (`cli/binary-main.ts`). Tests:
  `binary-helper.test.ts` (logic with fakes; the real seams over a temp home with stub `pi-studio` scripts
  and a stub daemon: update and switch-back), `binary-layout.test.ts`, `tar-extract.test.ts` (fixtures from
  `test-support/tar-fixture.ts`), `binary-update.test.ts` (local `node:http` server from
  `test-support/http-fixture.ts`: newer/same/malformed/missing asset/offline; apply failures: checksum,
  path outside, bad `--version`, stall), `update-service-binary.test.ts`.
- **Helper (`update/helper.ts`).** One self-contained script (`HELPER_SCRIPT` =
  `HELPER_LOGIC` + `HELPER_MAIN`, passed to `node -e` with the JSON `HelperParams` in `argv[1]`; only
  `node:` built-ins, never an import of this package: the package is replaced under it; the argv comes
  from `helperCommand(params, HELPER_SCRIPT)` of `runtime/self.ts`, which is `[execPath, "__update-helper", json]` in the binary), spawned
  detached/`stdio: "ignore"`/unref'd with the carried environment plus `PI_STUDIO_LISTEN` (the bound
  address, real port) and `PI_STUDIO_HOME`. It waits ≤ 30 s for the old pid to exit (then goes on), then
  three tries: find the entry again (`npm root -g` → `@av-pi-studio/server/dist/daemon/main.js`, then
  nested under `cli/node_modules`; the one whose `package.json` version matches wins), start it
  detached, poll `/api/health` (250 ms) for `version == target` up to 6 s (an exited daemon ends the try
  early), stop what failed. Three failures → `npm install -g <pkg>@previous --prefer-offline` (120 s;
  the previous version is in npm's cache, so a dead registry does not stall the rollback) and the same
  three tries for `previous` → `rolled_back`, else `failed` (message and last log line say to run
  `pi-studio daemon start`). It writes `update-result.json` (tmp + rename) and logs to
  `logs/update-restart.log`.
  The logic is JS text so the same code ships and is tested: `compileHelperLogic()` evaluates
  `HELPER_LOGIC` with injected seams (`HelperSeams`: clock, sleep, log, exit wait, entry lookup, daemon
  start, health, rollback install, result write). Tests: `helper.test.ts` (logic with a fake clock; script
  text has no import and only `node:` requires; the real script run in a temp home against a fake `npm`
  and a fake daemon entry on a free port, for the update and for the rollback with its `--prefer-offline`
  install), `update-service.test.ts` (pipeline + handoff order with fakes; the result watch),
  `daemon/update-e2e.test.ts` (real bootstrap: states in order, real shutdown, then the fake exit).
  `DaemonOptions.updateTestSeams` replaces service probes and pipeline steps for those tests.
  The live check (a real `npm i -g` in a container against a local registry: update, rollback, the
  read-only folder cases, auto-check, a rollback with the registry stopped) is
  `scripts/daemon-update-check/` (README there); its dated results are in
  `packages/server/docs/daemon-update-live-results.md`. The same for a single binary in a Node-less
  container (update, rollback, the skipped version, `unmanaged_binary`, a corrupted asset, the CLI's
  `update`): `scripts/binary-update-check/`, dated section in that results file.
  What Pi, the skills CLI, an OAuth login and the oldest glibc do in a Node-less container (real turn,
  `pi install`, a package that fails to load, `skills` add/remove, the oldest distribution): dated
  sections of `packages/server/docs/binary-live-results.md`.
- **Setting.** `daemon_update_set_auto_check_request` calls `persistUpdateAutoCheck` (raw
  read-merge-write like `persistExtensionPacks`, unknown keys kept, 0600), then re-reads the effective
  value through `loadConfig` so an env override still wins in memory. A `config.json` that cannot be
  read makes the write throw `ConfigUnreadableError` before anything changes: the router answers an
  `rpc_error` (`handler_error`, the message names the file), the file is left byte-identical and the
  service keeps its current setting.
- **Wire.** Responses are flat (`status` at the top level); every change is broadcast as
  `daemon_update_status`, and each session gets the current status right after
  `server_info`. The root `vitest.config.ts` pins `PI_STUDIO_UPDATE_AUTOCHECK=false` so tests never ask
  the real registry; every path is tested through injected seams (`update-service.test.ts`,
  `update-rpc.test.ts`, `daemon/update-e2e.test.ts`).

**Dev daemon script (`PI_STUDIO_DEV_UPDATE=available|cannot|fail|rollback`, `update/dev-update-script.ts`).**
`dev-bootstrap.ts` registers the same family over an `UpdateService` fed by scripted seams (no npm, no
helper process, nothing written outside memory; `daemon.update.autoCheck` is in memory only). Unset:
install kind `source`, latest = current (idle). `available`: kind `npm-global`, `9.9.9` offered; apply
walks `installing → updating_extensions → restarting` in 1.5 s steps (`updateStepMs` option), then
**simulates the restart inside the process**: the old service is closed, every WS session is closed
(1001), the HTTP listener keeps the same port, and a new `UpdateService` + re-registered handlers take
over with `currentVersion` `9.9.9` (the handshake `version` is a getter on the runtime) and
`lastResult.updated`. `rollback`: same walk, old version kept, `lastResult.rolled_back`. `fail`:
`failed(permission)` after the first step, sockets stay. `cannot`: `cannot_update(not_writable, 9.9.9)`.
`/api/health` still reports the real `SERVER_VERSION` (the HTTP server does not know the simulation).
`daemon/dev-update-script.test.ts` drives each script over a real socket on port 0.

### Observability (`observability/`)

`DaemonStatusService` answers `daemon_status_request` (one-shot), `daemon_status_subscribe_request`
(per-session; pushes flat `daemon_status_update` every 5 s) and `daemon_status_unsubscribe_request`;
handlers are registered by `registerDaemonStatusHandlers` in **both** `bootstrap.ts` and
`dev-bootstrap.ts`. Both build the service just before the `AgentManager` (agents are read lazily via
`manager.list()`, which already excludes archived agents) and call `disposeSession` from
`onSessionClose` (production: the `disposeSession` closure) and `dispose()` on `close()`.

- **Snapshot:** `version` (`SERVER_VERSION`, `version.ts`), `pid`, `nodeVersion`, `startedAt` (wall clock
  at service construction = bootstrap start), monotonic `uptimeMs`, `cpuPercent` (delta of one
  `process.cpuUsage()` since the previous sample; 0 on the first), `memory`, `eventLoopLagMs`
  (`monitorEventLoopDelay` mean; NaN -> 0), `agentsByStatus`, `clients[]` (uncapped; sorted by
  `connectedAt` then `clientId`).
- **`Session` metadata** (`ws/session.ts`): `appVersion`, `platform`, `connectedAt`, `remoteAddress`,
  the defaults keep directly constructed test sessions valid.
- **Timer lifecycle:** one shared `unref()`ed `setInterval` and one event-loop histogram exist only
  while >= 1 session is subscribed; one snapshot and one envelope per tick shared by all
  subscribers; a throwing `send` drops only that subscriber. E2E tests drive the interval with fake
  `setInterval` only.
- **Log streaming:** `DaemonLogsService` + `registerDaemonLogsHandlers` are registered in both
  bootstraps. Each bootstrap creates a `LogTap` (or takes `opts.logTap`), passes it to
  `createDaemonLogger` only when it builds its own logger, and disposes subscriptions from
  `onSessionClose` (production: the shared `disposeSession` closure) and the service on `close()`. An injected
  logger streams nothing unless the caller passes the same tap to `createLogger({tap})` and
  `logTap`; a `silentLogger()` daemon answers `ok:true` with `effectiveLevel:"silent"` and no lines.
  Tests: `daemon-logs-e2e.test.ts` (incl. the sentinel redaction scenario at `trace`);
  `test-support/auth-gated-rpc.ts` is the shared password-protected harness for "authenticated only" checks.
- **Tap:** `logging/log-tap.ts` is a pino multistream destination that mirrors each line into a
  1000-line ring (<= 8 KiB per line after truncation), sanitised at tap time (whole-key redaction of
  `password`/`secret`/`token`/`authorization`/`cookie`/`apikey`/... and `pi-studio.bearer.*` masking;
  `tokens` counters spared) and fanned out to listeners. stdout and the rotating file are separate
  entries and unchanged. The tap is created before the logger in both bootstraps.
- **Logs service:** `DaemonLogsService` keeps one subscription per session (`minLevel` clamped to the
  daemon level, optional `tail` backlog <= 1000), a 200 lines/s token bucket per subscriber with an
  incremental `dropped` counter, and a 100 ms flush timer only while data is pending.
- **Advertised:** `server_info.features.daemonObservability` (both handshakes, via `SERVER_FEATURES`)
  covers both families; they are read-only and reachable only by authenticated sessions. Stage 2
  external fixtures cover them (`test-support/external-fixtures-scenario.ts`,
  `scenarioDaemonOptions()` boots the tapped dev daemon).

### Viewer settings (`viewers/`)

Per-viewer enable/disable state, the daemon-backed runtime
kill switch every future viewer plugin reads. Invariants:

- **The daemon knows nothing about plugins.** Rows in `viewer-settings.json` are keyed by
  whatever id a client sends; an unknown id is a valid row, never an error, never validated
  against a list. `config` is an opaque `z.unknown()` blob the daemon never interprets — the
  same posture as `agent_ui_request`'s `payload`.
- **Absent row means "no choice made".** Defaults are never written to disk and the daemon applies
  none: a fresh daemon's file (or no file at all) is an empty document, and the client picks each
  viewer's default (workbench `VIEWER_DEFAULTS`, sprint-160: `molviewer` off, others on). `set`
  creating a row with no `enabled` stores `true`, so a client writing only `config` for a
  default-off viewer must send `enabled` too (the workbench does).
- **Soft-fallback on a damaged file, deliberately NOT `extensions-state.ts`'s `"unreadable"`
  sentinel.** `loadViewerSettings(home, logger)` is `loadStore`: a missing file is the empty
  document, silently; a file that is not JSON or fails the schema is set aside as
  `viewer-settings.json.corrupt-<timestamp>`, logged as an error, and loads as the empty
  document, so the next `set` writes a fresh file and never overwrites the damaged one. A file that
  cannot be read at all (permissions, a directory) throws, so `set` cannot replace it and `get`
  answers an error, which a client treats like any failed fetch (every viewer at its client default) — extensions
  must not silently re-offer a package after a corrupt read, whereas an unreadable viewer setting
  must degrade to the client defaults. A corrupt file must never make a file unreachable: a
  disabled viewer always falls back to the plain file view.
- **`set` serializes its read-modify-write.** Two clients toggling different viewer ids
  concurrently must not lose a row: `registerViewerSettingsHandlers` chains every `set` onto a
  module-local promise queue. "Last write wins" is the semantic rule for a single boolean; a
  lost update across two different ids is a bug wearing that semantic's clothes, not the
  semantic itself.
- **Broadcast before answering, including the caller.** A successful `set` broadcasts
  `viewer_settings_update` to every active session — the requesting one too — before the RPC
  response is sent, so no session (not even the one that made the change) ever observes success
  while its own cached copy is stale (`slash-command-operations.ts:216-221` ordering).
- **Registered in both bootstraps**, unlike extensions (production-only): the workbench is
  developed against the dev daemon, and without this family every dev session would run the
  capability-absent degrade path and could never exercise the toggle.

### HTTP server (`http/`)

- `GET /api/health` → `{ status: "ok", version: SERVER_VERSION, pid: process.pid }` (unauthenticated, exempt from the Host check; the version lets a supervisor tell which build answers; the pid lets a client check which process holds the port; the Docker HEALTHCHECK reads the status code only)
- Host-header allowlist (403 on mismatch), then 404 for everything else — the HTTP server has no
  CORS, no bearer auth and no application routes. File downloads happen over the WebSocket via
  binary frames (`files/file-transfer.ts`), not HTTP.
- `HostAllowlist` rejects requests with disallowed `Host` headers (DNS-rebinding protection)

### Auth (`auth/`)

`PasswordAuth`:
- bcrypt-hashes the configured password and checks it against:
  - A `password` query-string param on the WS upgrade URL.
  - A `pi-studio-bearer.<base64(password)>` WS subprotocol header.
- Auth is optional; an unset password allows all connections.

### Daemon shutdown (`daemon/shutdown.ts`)

`runShutdown(steps, logger)` runs `ShutdownStep { name, run, always? }` in order. Both bootstraps keep
`close()` memoized (a second call returns the first one's promise) and only list steps through it.

- **Isolated.** A step that throws or rejects is logged at `error` (`shutdown step failed`, `step`,
  `err`) and the next one runs.
- **Bounded.** `SHUTDOWN_DEADLINE_MS` (10 s) covers the whole. The step still pending at the deadline
  is abandoned (`warn`), every later step is skipped (`warn`), except `always` steps (the PID file):
  those are started past the deadline and not awaited, so they must be synchronous. A finished step
  logs `debug` `shutdown step done`; the runner never rejects, so the process entry always gets to
  exit.
- **Export path.** `package.json` `exports` has `./shutdown` (`dist/daemon/shutdown.js`) beside `.`:
  the CLI derives its `daemon stop` wait (`SHUTDOWN_DEADLINE_MS` + 5 s) from the constant without
  loading the rest of `daemon/`. The module imports only a logger type; keep it that way.
- **Production order** (`bootstrap.ts`): `stop accepting` (registry `shutting_down`, WS upgrades 503,
  update timers) → `idle sweep` (stops the idle reaper's and the timeline sweep's timers) → `agents`
  (`manager.closeAll()`, 7 s per session, in parallel) → `session files` (`SessionFileReader.close()`:
  ends the session-file worker thread; production order only)
  → `terminals` (`killAll()`: SIGKILL after 2 s for a shell that ignores SIGTERM) → `installs`
  (`extensionsService.close()`, which also stops the managed Python's uv, + `resourceService.close()` + the MCP
  closes, `mcpServersService.close()` and `mcpStatusRunner.close()`) → `login flows`
  (`providerAuthService.close()`) → `transfers` (`fileTransfer.close()`) → `file watch` →
  `status service` → `log service` → `sockets` (`wsHandle.close()`, 1 s grace) → `http` (`closeHttpServer`: closes the
  listener and drops idle and active connections instead of waiting for them) → `pid file`
  (`always`; removed only when it still names this process).
- **Dev order** (`dev-bootstrap.ts`): the same without `idle sweep` (the timeline sweep's timer stops in
  `stop accepting`), `session files`, `installs`, `login flows`, `file watch` and `pid file`; in
  place of `installs` it has an `mcp` step after `terminals` (`mcpServersService.close()`,
  `mcpStatusRunner.close()`).
- **Nothing the daemon started outlives it.** A terminal's descendants are signalled before its shell
  (`killTree(pid, signal, then)`, `terminal/pty-backend.ts`), so a foreground process that ignores
  SIGHUP (`nohup`) is stopped too (`pty-backend.test.ts`, real processes). The three steps after
  `terminals` end what the daemon
  spawned or timed: install children (`pi install`, `skills`) and the MCP children (`pi mcp list`,
  `pi mcp logout`) are killed as process trees, SIGTERM
  then SIGKILL after 2 s (`InstallProcesses.stop()`); queued installs reject; the managed Python's uv group is
  stopped (`ManagedPython.stop()`: SIGTERM, SIGKILL after 5 s; the next start reads `interrupted`); login-flow timers are
  cleared; uploads in flight lose their `.pistudio-upload-*.part` file. The update helper is spawned
  detached outside that seam and survives by design; its steps finish before `close()` runs. Not
  covered: the update service's own `npm view` / `npm install -g` children (`update/npm.ts`, bounded
  by their own timeouts) and a tool subprocess of a Pi that was killed with SIGKILL.
- **Process exit** (`daemon/run.ts`, installed by `runDaemon`, so the npm daemon and the compiled
  binary both have it). One stop path: `handle.close()` → `flushLogger(handle.logger)` → `exit`.
  The first SIGINT/SIGTERM exits 0; a rejecting `close()` is logged (`shutdown failed`) and exits 1;
  a second signal exits 1 at once (the PID file stays, stale: the next start or `daemon stop` reclaims it); a timer of `SHUTDOWN_DEADLINE_MS` + `HARD_KILL_GRACE_MS` (2 s)
  exits 1 when the stop has not finished. `uncaughtException` logs at `fatal`, runs the same stop and
  exits 1 (also when a signal's shutdown is already running: its exit code becomes 1).
  `unhandledRejection` logs at `error` with the reason and stack and keeps running. A failure while
  `startDaemon` is still starting (bad listen address, unprotected bind) has no handle to stop:
  `onFatalError` exits 1 through the host at once.
- **PID file and a lost port.** `pi-studio.pid` is written on the HTTP server's `listening` event
  (not before, and not once a shutdown has begun), so a second daemon that loses the bind never
  names itself in it. Any listen error (`EADDRINUSE` or other) runs `closeDaemon()` — the same
  steps as a signal, since the update service and agent recovery already started — and
  then calls `onFatalError`; the `pid file` step still removes only a file that names this process.
- **Tests:** `daemon/shutdown.test.ts` — the runner under fake timers (throw, reject, a step that
  never returns, an `always` step); for each daemon the order, read from the `shutdown step done`
  lines, and a request or upgrade arriving while an agent still closes; the production daemon with
  a throwing step and with a stuck one. `daemon/run.test.ts` (real daemon, fake `ProcessHost`:
  signals, uncaught exception reaching the log file, unhandled rejection with `/api/health` still
  answering, a second daemon on a taken port with a sentinel PID file), `daemon/run-signals.test.ts`
  (mocked `startDaemon`, fake timers: second signal, rejecting and hanging `close`, hard-kill timer,
  startup failure), `daemon/listen.test.ts` (listen failure: whole shutdown before `onFatalError`,
  no PID file). `ws-server.test.ts` (503, 1001, the grace), `router.test.ts`
  (`shutting_down`), `http-server.test.ts` (`closeHttpServer`).
  `daemon/shutdown-children.test.ts` runs a real daemon process (`vite-node`) with a stand-in `npm`
  install and a terminal whose shell ignores SIGTERM: SIGTERM must end it, code 0, within
  `SHUTDOWN_DEADLINE_MS` with every process of its tree gone.

### Logging (`logging/`)

`createDaemonLogger(home, opts)` / `createLogger(opts)` return a `pino` logger (the `Logger`
interface in `logging/logger.ts`) that:
- **Always writes stdout** — pretty/colorized on a TTY, raw NDJSON otherwise (so `docker logs`,
  journald, and PM2 work with zero configuration).
- **Additionally writes rotating NDJSON** to `$PI_STUDIO_HOME/logs/` when a home/logDir is set
  (multistream — both destinations, never either/or).
- Level from `PI_STUDIO_LOG_LEVEL` (`trace`|`debug`|`info`|`warn`|`error`|`fatal`|`silent`),
  default `info`; `opts.level` overrides. `silentLogger()` is the test no-op.
- **`flushLogger(logger)`**: resolves once every line logged so far is in the rotating file (the
  file stream writes asynchronously; an empty write's callback fires after the earlier ones).
  Immediate for a logger without a file or a `child`; never rejects. `runDaemon` calls it before
  the exit that ends a stop, so the last (fatal) line is not lost.
- **Optional `opts.tap: LogTap`** (sprint-085): one extra multistream entry at the resolved level
  (none when silent); stdout/file bytes are unchanged. `LogTap` (`logging/log-tap.ts`) exposes
  `stream`, `attach(level)`/`effectiveLevel` (`"silent"` until attached), `onLine(listener)`
  (`(rawLine, levelNum)`, returns remover), `backlog(minLevelNum, n)` (newest `n` at/above the
  level, oldest first, raw strings) and `toLogLine(raw)` (wire `LogLine`). The ring holds 1000
  lines; at tap time lines are redacted (whole-key match of `password|passwd|secret|token|
  authorization|cookie|apikey|api_key|bearer|privatekey|secretkey`, so `tokens`/`inputTokens`
  survive; `pi-studio.bearer.*` masked) and truncated to <= 8 KiB (`truncated: true`). Non-JSON
  chunks become info lines. The tap never throws into pino.

The daemon creates ONE logger in `startDaemon`/`startDevDaemon` (injectable via
`DaemonOptions.logger`/`DevBootstrapOptions.logger`) and threads it through every subsystem:

| Where | What gets logged |
|---|---|
| `bootstrap.ts` / `dev-bootstrap.ts` | daemon starting (home, configPath, serverId), agent recovery count, agent archived/deleted, bind errors, shutdown |
| `daemon/shutdown.ts` | `debug` per finished step (name, durationMs), `error` for a failed step, `warn` for an abandoned or skipped one |
| `ws/ws-server.ts` | upgrade rejections (host allowlist, origin, auth — `warn`), handshake failures (`warn`), client disconnect with close code + duration (`info`) |
| `ws/router.ts` (`HandlerRegistry(logger)`) | every RPC at `debug` (type, requestId, clientId, durationMs), handler failures at `warn`, unknown types at `debug` — one instrumentation point covering the whole RPC surface |
| `agent/agent-service.ts` | agent created (provider, model, cwd), turn started (prompt SIZE, never contents), turn finished (outcome + durationMs), provider session failures |
| `terminal/terminal-manager.ts` | terminal opened (slot, shell, cwd, size), kill requested, exited, spawn failures |
| `agent/providers/pi/rpc-transport.ts` | `pi` process spawned (pid, cwd), spawn failures, exits (code/signal; `error` when commands were in flight), request timeouts and SIGKILL escalation (`warn`) |

**Logs are metadata-only by convention**: prompt text, message contents, and terminal output are
user data — never log them (sizes/counts only). Connection metadata, ids, durations, and error
messages are fair game.

---

## Key invariants

- **`provider-contract.ts` is the only surface** the rest of the daemon sees. Never import
  `providers/pi/` or `providers/mock/` from outside `agent/`.
- **`HandlerRegistry` is explicit.** Register handlers in bootstrap/dev-bootstrap, not
  auto-discovery.
- **Teardown is a shutdown step.** New teardown in `startDaemon`/`startDevDaemon` is an entry in the
  `runShutdown` list at its place in the order (see "Daemon shutdown"), never a bare `await` in
  `close()`: a throwing or stuck step must not skip the PID file.
- **`AgentManager` is the only place that mutates or persists an agent record.** Status changes go
  through `manager.setStatus(agentId, newStatus)`; any other field (title, labels, config, …)
  goes through `manager.updateRecord(agentId, patch)`. Never mutate `managed.record` directly from
  an RPC handler — it will show up over the WS broadcast but silently fail to reach
  `agents/**.json` on disk (this exact bug broke session rename until both `update_agent` and
  `agent_set_session_name_request` were routed through `updateRecord`).
- **All entity schemas use `.passthrough()`.** Unknown fields from newer daemons must load silently.
- **New subsystems take the injected `Logger`, never `console.*`.** The daemon's one logger is
  created in bootstrap and threaded everywhere; a bare `console.log` bypasses level control,
  structure, and the rotating file. Log metadata only — never prompt text, message contents, or
  terminal output.
- **Terminal snapshot is optional for correctness.** A subscriber that arrives after PTY exit gets
  the last snapshot; no new Output frames will arrive.
- **`bootstrap.ts` must never import `dev-bootstrap.ts`** (the reverse is fine, and happens today —
  `dev-bootstrap.ts` imports the shared `wrapSessionEnvelope`/`broadcast` helpers from `bootstrap.ts`, nothing
  more). `bootstrap.ts` owns the full disk-backed feature surface (real provider,
  git) and is production-only; `dev-bootstrap.ts` stays intentionally minimal (in-memory,
  mock provider) for fast local iteration and must not grow that same surface.
- **A non-loopback bind with no password is refused.** `startDaemon` checks it right after resolving the listen address (before the pid lock or any service): it logs an error naming `PI_STUDIO_PASSWORD` and `daemon.auth.password`, sets `process.exitCode = 1`, calls `onFatalError` with an error whose `code` is `unprotected_bind`, and throws; nothing listens. `startDevDaemon` (no auth) refuses every non-loopback host the same way. There is no warning-and-start path.
- **`startDaemon` never calls `process.exit()`.** On an unrecoverable HTTP-server error (in
  practice `EADDRINUSE` on bind) it logs, sets `process.exitCode = 1`, tears down the WS server,
  and reports the error through the optional `DaemonOptions.onFatalError` callback; after a
  self-update's shutdown it calls `DaemonOptions.onUpdateRestart(0)`. Terminating is the *process
  entry point's* decision — `daemon/run.ts`'s `runDaemon()` (used by `daemon/main.ts`) passes
  `onFatalError: () => host.exit(1)` and `onUpdateRestart: host.exit` (`host` is `process` unless a
  test injects a `ProcessHost`, `run.test.ts`); any detached starter that owns a process must call
  `runDaemon` — the CLI's `subprocessStarter` does; a starter that called `startDaemon` directly
  would have no SIGTERM shutdown and its self-update apply would fail before installing. This matters because `startDaemon` is also
  booted **in-process**: `packages/desktop` embeds it, and `bootstrap.test.ts` starts ~35 daemons
  inside the vitest worker. It used to call `process.exit(1)` directly, which turned any bind
  failure into an opaque `"process.exit unexpectedly called with 1"` unhandled rejection,
  misattributed to whichever test happened to be running, **with every test still reported as
  passing** — see the regression test in `bootstrap.test.ts` § "fatal http-server error handling".
- **Tests must bind `port: 0` and read back the assigned port, never guess one.**
  `bootstrap.test.ts`, `agent-ui-e2e.test.ts`, and `cli`'s `agent-ui-sdk-e2e.test.ts` each define a
  local `listeningPort(server)` helper that awaits `listening` and returns
  `server.address().port`. These files previously picked `<base> + random(<span>)` out of
  overlapping ranges (`6800+200`, `6950+400`, `7400+400`); vitest runs test files in parallel
  *processes*, but those processes still share the machine's single port space, so two
  concurrently-booting daemons could collide — a real, reproduced ~1-in-6 suite flake. `port: 0`
  makes the collision impossible by construction; do not reintroduce a guessed port.

---

---

## Documentation

| Document | Scope |
| --- | --- |
| `docs/gateway-architecture.md` | System topology: client → WS → router → services → providers. The full flow of a user prompt from send to daemon to `pi` process to broadcast. **Read this for the big picture.** |
| `docs/rpc-communication.md` | RPC request/response mechanics: the two correlation layers (WebSocket ↔ daemon, daemon ↔ `pi`), the handler contract, broadcast semantics, client-side reconnect/backfill, and a recipe for adding a new RPC. **Read this to understand how the communication works.** |

## Testing

```bash
npx vitest run packages/server
```

Each subsystem has co-located `*.test.ts` files. Provider tests inject stub transports;
persistence tests use temporary directories; WS tests use in-memory session stubs.

**External-client fixtures, Layer B** (sprint-083): `daemon/external-fixtures-e2e.test.ts` boots one
`startDevDaemon({port: 0, mockTurnDelayMs: SCENARIO_MOCK_TURN_DELAY_MS})`, runs the shared
`test-support/external-fixtures-scenario.ts` and checks every fixture in
`packages/protocol/fixtures/external-clients/` (`shapeMatches`: extra daemon keys allowed and
reported, retyped/missing/literal-changed values fail, `volatile` pointers compare type only;
client-input fixtures are sent with live ids and must get the paired response shape; a fixture with
no scenario producer fails the coverage guard, and a manifest `exception` fixture must stay
unproduced). The `create_agent_request` and `send_agent_prompt` fixtures are also sent in a dedicated
test that proves the answer precedes the turn's end and the turn ends in exactly one `agent_update`
(`idle`/`error`); `send_agent_prompt` is sent to an agent the connection subscribed to and its answer
precedes the first `agent_stream` frame, while a `create` (no agent id to subscribe to beforehand)
streams to no one until the connection subscribes and its snapshot holds the whole turn. A daemon change that alters a fixtured shape fails here: update the fixture per the
bump + note rule (protocol AGENTS.md). `scripts/record-external-fixtures.ts` runs the same scenario
and prints candidates (`--write <dir> [--force]`); it imports the built `dist`, so run
`npm run build:server` first. Not run in CI. The scenario also drives file transfer (whole-file and ranged download by path with live `ifUnchanged`, a rejected download, a cancel on an idle stream,
`ack` upload with client-sent Begin/Chunk/End → `file_upload_complete`) and one `/bin/sh` PTY
(create/subscribe/list/rename/capture/kill, `terminals_update`) inside a temp dir, always killing
the terminal; `TestClient.binaryFrames` collects binary frames so they never hit the JSON parser.
Because `create_agent_request` and `send_agent_prompt` answer when the prompt is accepted, the
scenario waits for the agent's next `idle` / `error` `agent_update` after each send (and after the
interrupted turn), and e2e tests that act on a created agent (its session, a following send) wait
for the same update first.

## Direct-port Origin rule

`ws/ws-server.ts` refuses (`403 Origin not allowed`, socket destroyed, `warn` with origin + remote address) every upgrade carrying an `Origin` header that is not in `deps.allowedOrigins` (exact match; default none). Order: Host, Origin, password. CLI/desktop send no `Origin` and are unaffected. Developer switch: `daemon.devAllowedOrigins` in `config.json`, overridden by `PI_STUDIO_DEV_ALLOWED_ORIGINS` (comma-separated); `bootstrap.ts` logs one `warn` naming them when non-empty. `dev-bootstrap.ts` (`npm run dev:daemon`) hardcodes `http://localhost:5173` and `http://127.0.0.1:5173`.
