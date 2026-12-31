# Pi-Studio — Root AGENTS.md

> Coding-agent orientation for the whole monorepo. Read this first, then the `AGENTS.md` of the area you work in.
> Feature history, sprint narrative and live-check results do **not** belong here: they live in `swe/` (specs),
> `packages/server/docs/*-live-results.md` and git history. Keep this file to rules, layout and gotchas.

## What this project is

A **self-hosted, local-first system** for running and controlling the **Pi** AI coding agent. A long-lived
**daemon** on a developer's machine manages agent processes, PTY terminals, git worktrees and projects, and exposes a
**WebSocket JSON+binary API**. Clients (CLI and the Tauri desktop app) connect to observe and drive agents.
Code never leaves the machine.

## Monorepo layout

```
packages/
  protocol/    Wire schemas (Zod), binary frame codecs, capability flags. Only runtime dep: zod.
  client/      DaemonClient (WS driver) + PiStudioClient SDK facade.
  server/      The daemon: agents, terminals, git, projects, WS/HTTP, persistence.
  cli/         pi-studio terminal client + daemon lifecycle (commander). Also released as one compiled binary
               (CLI + daemon + Pi + `skills` CLI, no Node needed; `npm run build:binary`, `npm run test:binary`;
               swe/architecture/single-binary-daemon.md).
  ui-library/  `@av-pi-studio/ui-library`: React design system (primitives, theme/tokens, `ThemeBoundary`); `piui-` class prefix.
  workbench/   `@av-pi-studio/workbench`: the client application as a library (chat, files, git, terminals, settings,
               split panes), consumed by the desktop app through one `WorkbenchHost`.
  ui-gallery/  Private Vite app consuming the BUILT ui-library `dist`; never published.
desktop/       Pi Studio Desktop: Cargo workspace (Tauri app, crates, xtask) with its own rules (desktop/AGENTS.md) and
               its own gate (`cargo xtask ci`, run inside desktop/). Its frontend `desktop/apps/pistudiodesktop` is a
               private npm workspace of this repo. Root lint/fmt/test/typecheck/build skip desktop/. A push touching only
               desktop/ does not publish npm (`paths-ignore` in release.yml) and runs desktop-ci.yml instead; that
               workflow also runs when workbench, ui-library, client or protocol change.
swe/           Specs (MAIN-SCOPE.md is the entry point; architecture/, features/, sprints/).
docs/          Monorepo-wide docs (build layering, validation conventions, agent stream events).
docker/        Dockerfile + compose for the daemon (docker/README.md).
fern/          User-facing docs site (Fern). Mirrors README.md / packages/cli/README.md / docker/README.md: update both.
changes/       Changelog fragments, one per user-visible change (format: changes/README.md).
```

### Dependency graph (from each package's `package.json`)

```
protocol, ui-library  → (no workspace deps)
client      → protocol
server      → protocol
cli         → protocol, client, server
workbench   → protocol, client, ui-library
ui-gallery  → ui-library
```

`protocol` is the single shared contract; nothing below it imports from above. `ui-library` and `workbench`
are private (never published). Published: protocol, client, server, cli.

`cli` depends on `server` only to resolve module URLs (`import.meta.resolve`) for spawning the detached daemon.
Two narrow in-process exceptions: `extensions list --local` (server's pure extension-planning modules + `loadConfig`) and
the auth engine. Boundary details: `packages/cli/AGENTS.md` Invariants.

## Tech stack

| Concern | Choice |
|---|---|
| Language / runtime | TypeScript 7 (ESM), Node ≥ 22.20 (the `skills` CLI 1.7.x needs it; Node 24 in development) |
| Single binary | Bun (`bun build --compile`, `scripts/build-binary.mjs`): linux-x64/arm64 (glibc ≥ 2.17, no Alpine), darwin-arm64/x64. Node stays the dev and npm runtime |
| Build / test / lint / fmt | `tsc -b` per package; Vitest; oxlint; oxfmt |
| Validation / WS | Zod 3; `ws` (server), native WebSocket or injected transport (client) |
| Agent runtime | `@earendil-works/pi-coding-agent` `^1.11.0` (see below); `pi --mode rpc` |
| Agent Skills CLI | `skills` (vercel-labs), **exact-pinned** in `packages/server`; spawned, never imported. `remove` runs **without `-a`**; `add` needs the source **before** `-s` |
| PTY / terminal emulation | `node-pty`, `@xterm/headless` |
| Logging / CLI | `pino` (+ pretty, rotating-file-stream); `commander`; `@inquirer/prompts` (cli `auth login` only, lazy) |
| Auth / QR | `bcryptjs`; `qrcode` |
| Viewers (workbench) | `@molviewer/core` (lazy chunk), `pdfjs-dist` (worker from the host, data from the `./vite` plugin) |

## Pi dependency posture

`@earendil-works/pi-coding-agent` is ranged **`^1.11.0`** in `packages/server` and `packages/cli` (kept identical; the CLI
resolves the same bundled binary the daemon spawns). Ordinary semver applies (Pi 1.x); do not reintroduce the old
`>=0.85.1 <1.0.0` range. `package-lock.json` is committed, so a plain `npm install` keeps the locked version; bump with
`npm update @earendil-works/pi-coding-agent` plus a committed lockfile.

`agents.providers.pi.command` overrides must point at Pi **≥ 1.1.0**: `runSlashPrompt` reads the `prompt` ack's
`data.disposition` (≥ 0.99.0) and the event mapper reads `agent_settled.aborted` (≥ 1.1.0).

- **Never hardcode a path inside the Pi package.** `resolveBundledPiCli()` (`packages/server/src/agent/providers/pi/rpc-transport.ts`)
  reads the dependency's `package.json` `bin.pi`; a test asserts it equals the declared `bin`.
- **Places that mirror Pi internals or curated extensions** (none importable); re-check on a Pi or extension bump:
  - `providers/pi/thinking-levels.ts` (pi-ai `getSupportedThinkingLevels` + 7-level ladder)
  - `scripts/build-binary.mjs` `PI_WORKERS` (the `./src/...` names Pi starts its workers by in a Bun binary; a test reads them from Pi's `dist/`)
  - `extensions/pi-source.ts` `splitGitRef` (Pi's `splitRef`)
  - `runtime/pi-overrides.ts` (single binary patches `SettingsManager.getNpmCommand` and filters `DefaultPackageManager.resolve()`; proof: `packages/server/scripts/pi-overrides-proof/run.sh`)
  - `resources/toggle-patterns.ts` (skill enable/disable patterns of Pi's `config-selector.js` `ResourceList`)
  - `providers/pi/session-fork.ts` (Pi's `fork()` in `dist/core/agent-session-runtime.js`: `SessionManager.open(file, dir, cwd)` + `createBranchedSession(parentId)` + `appendSessionInfo`, without the process rebind; its message list mirrors `getUserMessagesForForking` except that it also lists image-only messages)
  - `providers/pi/todos.ts` (**`@juicesharp/rpiv-todo`**: `isTaskDetails`/`replayFromBranch`, `todo` tool, `rpiv-todo-state` entry; the pack source is unpinned, drift fails closed to an empty list)
  - workbench `features/questionnaire/rpiv-walker.ts` (**`@juicesharp/rpiv-ask-user-question`** RPC walker; drift fails closed to the ordinary tool card; mock provider's `#ask` walk `providers/mock/ask-script.ts` is a copy and moves with it)
  - `providers/pi/builtin-extensions/shake/` (**oh-my-pi's shake**, MIT: text helpers, region scoring, presets, planner; loaded by the daemon (`session-shake.ts`) and the built-in `maintenance.ts` extension, so it imports only `node:`, Pi and itself; `MANUAL_PRESET`/`AUTO_PRESET` mirror omp's aggressive/default; a Pi `context_edit` entry plus the `pi-studio-shake` marker are what a session file records; the daemon closes the idle Pi process before a manual shake, `swe/features/context-shake.md` P1)
  - `resources/pi-sdk.ts` is the single importer of Pi SDK `SettingsManager`, `DefaultPackageManager`, `loadSkillsFromDir`.
  - the hidden `pi-studio-refresh-models` command (`maintenance.ts`, sent by `PiAgentSession.reloadModels`) relies on Pi acking an extension command's `prompt` after its handler ran and on `ctx.modelRegistry.refresh()` rebuilding the `get_available_models` snapshot (`swe/features/model-list-refresh.md`; real-Pi test in `maintenance.pi.test.ts`)
  - `packages/protocol/src/mcp-servers.ts` (the Zod mirror of Pi's `mcp.json` entry shape: stdio xor HTTP, `type` consistency, exposures and alias, header values, `auth`/`oauth` rules; `.passthrough()` everywhere; checked by the daemon and the workbench)
  - `mcp/mcp-config.ts` + `mcp/mcp-operations.ts` (the `mcp.json` writer: fresh read under `piPackagesLock`, atomic temp+fsync+rename with mode 0600, keeps `$schema`/unknown fields/other entries, never rewrites a damaged file; pure save/patch/remove/import/set-options with hash checks, a 64 KiB cap on a saved entry, and 64-entry / 256 KiB import caps)
  - `mcp/mcp-status.ts` (the `pi mcp list --json` parser: passthrough shape, effective exposure per tool, 2 KiB error cap, credential-safe fixed error text, single-flight 60 s cache, 90 s cap, 1 MiB stdout)
  - `providers/pi/builtin-extensions/maintenance.ts` `pi-studio-reload` (`PiAgentSession.reloadResources` asks `get_commands` first and sends it as a correlated prompt; Pi's `handled` ack arrives after `ctx.reload()` finished, which is the done signal; hidden from `listCommands`)
  - `providers/pi/child-processes.ts` + `npx-process-title.ts` (the idle reaper's argv matcher: direct children from `pgrep -P` + `/proc/<pid>/cmdline` on Linux or `ps -A -o pid=,ppid=,args=` on macOS; an enabled stdio MCP entry is matched by its argv tail, npm 11's rewritten `npm exec …` title, or an interpreter running the command/script; any unreadable or unknown shape blocks)
- **When bumping Pi, diff:** `dist/modes/rpc/rpc-mode.js` + `rpc-types.d.ts`, `dist/index.d.ts` (`SessionManager`/`SessionEntry`/`ModelRuntime`), `dist/core/session-manager.d.ts`, `dist/modes/json-event.d.ts`, the `bin` field. `dist/core/agent-session.d.ts`'s event union is advisory only (`auto_retry_end` is still emitted though undeclared; `event-mapper.ts` switches on a loose string; grep `dist/bundle/chunks/` before removing a mapper case). Pi's `role: "system"` messages and `context_edit`/`usage` entries are deliberately ignored by the mapper and `session-hydration.ts`.

## Tooling commands (repo root)

```bash
npm install                  # all workspace deps
npm run build                # all packages in dependency order; build:<pkg> for one
npm test                     # vitest, full suite
npm run typecheck            # tsc -b (use `tsc -b --force` / `npm run clean` after signature changes)
npm run lint | fmt:check | fmt   # oxlint | oxfmt --check | oxfmt (scope fixes to changed files)
npm run clean                # rm dist/ and *.tsbuildinfo
npm run version:set -- <patch|minor|major|x.y.z|next>   # see Release
npm run build:binary         # single binary for one target (`-- --target <t> --version <v> --out-dir <d>`)
npm run test:binary          # smoke-test a built binary
node --test 'scripts/release/*-test.mjs'   # release scripts (CI: changelog.yml)
npm run docs:changelog       # regenerate fern/changelog/*.mdx from GitHub release notes (needs `gh`)
npm start                    # production daemon (real Pi, disk persistence); start:server skips the build
npm run dev:ui               # workbench UI on the desktop frontend in a browser, :5173 (proxies /daemon-ws to 127.0.0.1:6767)
npm run dev:daemon           # dev daemon: in-memory, mock provider, handler subset, 127.0.0.1:6767 (PI_STUDIO_LISTEN overrides;
                             # PI_STUDIO_DEV_UPDATE=available|cannot|fail|rollback scripts the self-update family)
cd docker && docker compose up --build   # daemon :6767
```

Self-update and shutdown are proven by `scripts/daemon-update-check/` (real `npm i -g` in containers against a local
verdaccio, never the real registry) and `scripts/binary-update-check/`; run from a clean worktree after changing
`packages/server/src/update/`, `daemon/shutdown.ts` or the CLI's start/stop. Results: `packages/server/docs/*-live-results.md`.

## Release

`npm run release` (`scripts/release.sh`) chains: publish npm → build+push the daemon's Docker image. Each step is
independently runnable. **CI (`release.yml`) runs step 1 only** (`--skip-docker`); Docker is manual.

**npm/daemon version.** `packages/*/package.json` (6 lockstep packages, also the daemon's `PACKAGE_VERSION`) holds only a
**floor**. Every push to `main` outside `desktop/` runs `release.yml`, whose `scripts/set-version.mjs next` picks the patch after
the highest npm version of any published package or `daemon-v*` release tag on origin (or the floor if higher; `scripts/release/version.mjs`). It is written into the
runner's copy only: no version-bump commit, no git tags for npm versions. It **fails when npm or origin cannot answer**; a version some
packages reached and `cli` did not, or that only has a `daemon-v*` release, is skipped. A checkout does not know the released version (a source daemon is never offered
an update). For a minor/major release, or when `MIN_CLI_VERSION` in `desktop/crates/shell/src/cli_answers.rs` passes the floor,
raise the floor in a PR: `npm run version:set -- minor|major|x.y.z`. No manual trigger; retry by pushing again.

**Release notes** come from `changes/` fragments (`type`: `breaking|added|changed|fixed|removed`; `products`: `desktop` and/or `daemon`),
or the PR label `no-changelog`; `changelog.yml` fails otherwise. Notes are rendered between `<!-- changes:start -->`/`<!-- changes:end -->`
in the GitHub release body (`desktop-v*` / `daemon-v*` tags; `daemon-v*` is also the npm release page). Never rename a shipped fragment.

**Desktop** has its own version line and is released by `desktop-release.yml` on pushes to `main` touching `desktop/` or a package
the app builds from: Desktop CI as `gate`, installers on Linux/macOS/Windows, then a GitHub Release `desktop-v<version>` (patch after the
highest tag unless `desktop/Cargo.toml` `[workspace.package] version` is higher) with signed update files and manifests. A pull
request builds test builds and publishes nothing. Runbook (incl. updater key): `desktop/docs/development.md` § Releasing.

**Daemon binary** is released by the `binaries` job of `release.yml` (calls `daemon-binaries.yml` with `publish: true`): four targets
built and smoke-tested, then GitHub release `daemon-v<version>` (tarballs + `SHA256SUMS`, never "latest") and `latest.json` in the
release `daemon-updates` (`scripts/release/daemon-manifest.mjs`). The desktop release's `version` job pins the binary into
`desktop/daemon-pin.json` (waits up to 30 min for a published daemon ≥ the app's minimum, and checks that the release serves the pinned
sizes and digests). **A published `daemon-v<version>` is immutable**: its archives' SHA-256 are compiled into desktop builds, so a re-run of
the binaries job only adds missing files and fails on one whose bytes differ (`scripts/release/daemon-assets.mjs`); never `--clobber` an archive.

**Publishing rules** (`scripts/publish.sh`, `npm run publish [-- --dry-run]`):
- Refuses mismatched lockstep versions or internal `@av-pi-studio/*` ranges (`^<version>`); private packages use `"*"`. Aborts on a dirty tree.
- Publish order protocol → client → server → cli. Published packages must never depend on a private one.
- CI uses npm trusted publishing (OIDC, no `NPM_TOKEN`); each published package must list this repo + `release.yml` as Trusted Publisher. A brand-new package needs a placeholder publish + registration BEFORE the PR that first publishes it. Rehearse package-set changes with `--dry-run` in a throwaway worktree.
- The root `package.json` intentionally has NO `version`. Each published package carries a copy of the root `LICENSE` (MIT; keep identical). `files` excludes `dist/**/*.map` and `dist/.tsbuildinfo`.
- README `assets/` image paths are rewritten to version-pinned jsDelivr URLs in the tarball only; `assets` must be in that package's `files`.
- Rollback: revert the merge, then `npm deprecate` bad versions.

**Docker** (manual):
```bash
npm run docker:publish -- --tag <version>   # builds the daemon image, pushes avatsaev/pi-studio-daemon; ALWAYS pass --tag
```
Detail: `docker/README.md`.

## Daemon configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PI_STUDIO_HOME` | `~/.pi-studio` | State, config, logs |
| `PI_STUDIO_PI_HOME` | unset (Pi uses `~/.pi`) | Redirects Pi's config dir via `PI_CODING_AGENT_DIR=<dir>/agent` and `PI_CODING_AGENT_SESSION_DIR`; also `daemon.piHome`; per-provider `agents.providers.pi.env` wins. `pi-studio --pi-home <dir> daemon start` (root option, must precede the subcommand). The CLI's `auth` commands use the same resolution |
| `PI_STUDIO_LISTEN` | `127.0.0.1:6767` | Bind `host:port`. Order: env → `daemon.listen` → default; explicit `startDaemon` host/port win. Non-loopback without a password is refused (`unprotected_bind`, exit 1) |
| `PI_STUDIO_PASSWORD` | unset | Bcrypt-checked connection password |
| `PI_STUDIO_HOSTNAMES` | `localhost,*.localhost` | Allowed `Host` values (`true` disables) |
| `PI_STUDIO_DEV_ALLOWED_ORIGINS` | empty | Browser `Origin`s the direct port accepts (others get 403; no-`Origin` clients unaffected); overrides `daemon.devAllowedOrigins`; warns at start |
| `PI_STUDIO_SERVER_ID` | generated UUID | Stable server identity |
| `PI_STUDIO_LOG_LEVEL` | `info` | pino level |
| `PI_STUDIO_INSTALL_KIND` | detected | `npm-global`, `docker`, `source`, `binary`, `unknown` (`update/install-kind.ts`) |
| `PI_STUDIO_DAEMON_UPDATE_URL` | GitHub `daemon-updates/latest.json` | Binary daemon's update manifest; tests/private channels only |
| `PI_STUDIO_UPDATE_AUTOCHECK` | `true` | Self-update checks (`daemon.update.autoCheck`); env wins over file |
| `PI_STUDIO_EXTENSIONS_AUTOSYNC` | `true` | Preinstalled-extensions sync on boot/selection change (`daemon.extensions.autoSync`); manual sync still works |
| `PI_STUDIO_EXTENSION_PACKS` | unset (`core` only) | CSV of extra pack slugs (`daemon.extensions.packs`) |
| `PI_STUDIO_MANAGED_PYTHON` | `true` | Managed Python of the Science pack (`daemon.python.managed`); `false` = never install/remove one |
| `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES` | `20` | Idle Pi process close (`agents.idleTimeoutMinutes`); `0` never; invalid ignored; env wins |
| `PI_STUDIO_DEV_UPDATE` | unset | Dev daemon only (see Tooling); production ignores it |

Also reads `$PI_STUDIO_HOME/config.json`. A damaged one stops the start (`config_unreadable`) and is never treated as empty,
set aside or rewritten; a missing file is an empty config. Details: `swe/architecture/config.md`.

## Protocol overview

One WebSocket per client. **Text frames** are JSON envelopes discriminated by `type`: `hello` (client→server, first), `status`
(server→client, `server_info`: `serverId`, feature flags, `homeDir`), `ping`/`pong` (JSON liveness; browsers cannot send RFC 6455
pings), `session` (wraps all RPC request/response/broadcast messages), `rpc_error` (correlated error). The daemon also sends RFC 6455
pings every 30 s and terminates a socket silent for two intervals; a direct session with >16 MiB queued is closed (1013).
**Binary frames** carry terminal and file-transfer data with a 2-byte header `[opcode][slot]`.
Limits and envelopes: `swe/architecture/websocket-protocol.md`.

**Conventions**
- Schemas are **append-only**: new optional fields only, never narrowed or removed. The one deliberate break was download-by-path (sprint 097, fixtures `formatVersion` 2); a breaking change needs fixtures edited in the same commit, a `formatVersion` bump and a dated `CHANGELOG.md` entry (`packages/protocol/fixtures/external-clients/`; `swe/architecture/external-client-fixtures.md`; regenerate signatures with `npm run fixtures:update -w @av-pi-studio/protocol`).
- RPC names are flat snake_case (`create_agent_request`); a few use dotted `agent.rewind.request`. Match flat unless there is a reason.
- **Push families without a subscribe RPC or `messages.ts` entry** validate via the `sessionMessageBaseSchema` passthrough fallback with a local TS interface + type guard: `checkout_status_*`, `file_watch_*`/`file_changed`, `terminals_update` (broadcast to all sessions), `skills_changed`, `extension_packs_changed`, `provider_auth_flow_event`. Push families with real schemas: `agent_ui_*`, `viewer_settings_update`, `agent_todos_update`, `daemon_update_status`, `file_upload_complete`, `mcp_servers_changed`, `mcp_servers_status_update`.
- **`create_agent_request` and `send_agent_prompt` answer at acceptance** (agent exists, busy claim taken, status `running`), before any turn event; the answer carries no `status` and does not mean the turn finished. A refusal (`busy`, unknown/archived agent, invalid) is an `rpc_error`. The outcome is the turn's `agent_stream` rows (failure ends in `turn_failed`) and exactly one `agent_update` `idle` or `error`; an inline slash command has no `turn_*` rows. Clients follow the end of a turn, not the answer (SDK `agent(id).waitForIdle()`; CLI `agent run/send/wait`; the workbench takes turn end only from `agent_update`).
- **Agent streams are subscription-based and history is lazy.** A connection receives an agent's `agent_stream` only after `agent_stream_subscribe_request {agentId, limit?, known?}`, which answers with the newest page (`timelineId`, `seqStart`, `seqEnd`, `hasOlder`, or `unchanged`); older rows via `fetch_agent_timeline_request {direction:"before", cursor}`. `list_agents_response.agents[].hasHistory` says whether an unloaded agent is empty. Session files are read in a worker thread (`SessionFileReader`). The workbench subscribes with `limit: 100` per mounted chat tab. (`swe/features/daemon-performance.md`)
- **Ephemeral `agent_stream` events** (`tool_call` with `partial: true`, `queue_update`) carry a daemon `timestamp` and no `seq`, and are never stored; `appendStreamEvent` (`packages/server/src/agent/agent-service.ts`) is the single rule site. See `docs/agent-stream-events.md`, `swe/features/tool-output-streaming.md`.
- **Extensions add timeline content** without a client asking: `pi.sendMessage` → `custom_message` row (`display: true` only), `pi.sendUserMessage` → `user_message` row, a Pi-started run is a normal turn (agent `running`, prompts refused `busy`). One `SessionRecorder` per attached session owns the single subscription (`swe/features/extension-activity-timeline.md`). A tool that is not a Pi built-in is `{kind:"tool", name, arguments?, output?, details?…}` (`swe/features/extension-tool-calls.md`).
- **Desktop-oriented additions:** `hello.platform` (free-form, ≤ 32 chars; `clientType` stays a closed enum, the desktop connects as `browser` + `platform: "desktop"`); file transfer is paced on the socket buffer, uploads land in `.pistudio-upload-<32 hex>.part` then rename on `End`, `ack: true` uploads answer `file_upload_complete` (`fileTransferAck`); downloads are `file_download_request {path, stream?, offset?, length?, ifUnchanged?}` with `file_download_response` sent **before** the binary frames and `file_download_cancel_request {stream}` (`fileDownloadRanges`). `swe/features/desktop-client-protocol-followups*.md`.

**RPC families** (each is advertised by a `server_info.features` flag; spec is authoritative):

| Family | Gotchas | Spec |
|---|---|---|
| `daemon_update_*` | Closed `state` union; `installKind` `npm-global`/`binary` can apply, Docker/source/unwritable/Windows are `cannot_update` with a reason and a manual command; failed update rolls back and is not re-offered (`update-skip.json`); the daemon checks at start, every 6 h and on client connect when stale (>10 min), automatic checks are silent | `swe/features/self-update.md` |
| `provider_auth_*`, `provider_custom_*` | Runs Pi's `ModelRuntime` auth engine in-process, lazily; writes the same `auth.json`/`models.json` a spawned `pi` reads (`resolvePiAuthPaths`); disconnect cancels a flow | `swe/features/provider-auth-rpc.md` |
| `daemon_status_*`, `daemon_logs_*` | Read-only observability (`daemonObservability`), per-session subscriptions, 1000-line ring, 200 lines/s cap | `swe/features/daemon-status-rpc.md`, `daemon-log-streaming.md` |
| `agent_ui_*` | Forwards Pi extension UI opaquely; wire ids are always **daemon-minted**; a client disconnect or an interrupt never cancels a pending dialog; swept on archive/delete/respawn; the daemon strips ANSI; `setTitle`, `ctx.ui.custom()` and widget factories stay unrendered | `swe/features/extension-ui-rpc.md`, `extension-surfaces.md` |
| `agent_set_thinking`, `agent_thinking_levels` | Set answers/persists the EFFECTIVE level (Pi clamps silently); list is live-sessions-only | `swe/features/thinking-level-selector.md` |
| `viewer_settings_*` | Open record keyed by any id with opaque `config`; daemon stores touched rows only and applies no defaults; client defaults live in the workbench `VIEWER_DEFAULTS` (`molviewer` off, others on) | `swe/features/molecule-viewer-default.md`, `pdf-file-preview.md` |
| `extension_packs_*`, `extensions_update_request` | Deselecting a pack removes what Pi Studio installed; one daemon-wide lock serializes every change to Pi's packages and every write of Pi's settings (pack syncs, update, `ResourceService` queue, skill toggles, category switches and their reconcile); prerequisites (managed Python) never change a sync `outcome`; a package entry whose only difference is a `skills` filter stays `installed` (a skill or category switch is not "Changed by you"), and removing the pack drops the category rules | `swe/features/extension-packs-settings.md`, `managed-python.md` |
| `pi_packages_*` | install/remove/set-enabled over `pi install`/`pi remove`; off writes every filter as `[]` and keeps the old ones in `package-filters.json`; re-parses with `parsePiPackageSource` | `extension-packs-settings.md` § Your packages |
| `skills_*` | List is re-derived from Pi on every call (no cache); mutations go through the FIFO queue + shared lock (600 s per spawn); failures are `{ok:false}` answers, not `rpc_error`; `npm:`/`git:` sources are refused (install Pi packages from Extensions); every source string passes `redactSource`; production bootstrap only. A package that declares `piStudio.skillCategories` in its `package.json` gets `category` on its skills and `skillCategories` on the list (`skillCategories` flag); `skills_set_categories_request` writes one `!<folder>/**` rule per folder of an off category into that entry's `skills` filter (a per-skill toggle inside an off category is refused `category_off`), and the daemon re-applies the rules to folders a manifest gained after a sync, update or start; each category of the manifest lists its `folders` | `swe/features/skills-manager.md` |
| `agent_todos_*` | Daemon derives the list from Pi `todo` tool results + `rpiv-todo-state`; snapshots are whole-list with `seq` per agent per daemon process (clients reset on reconnect) | `swe/features/agent-todos.md` |
| `compaction` stream event, `agent_compact_request` | One timeline row per `compactionId`; refused `busy` while running/compacting; manual compaction opens its own subscription window; `contextPercent` is Pi's 0–100 | `swe/features/context-compaction.md` |
| `agent_shake_*`, `context_settings_*` | Manual shake replaces heavy old tool output with placeholders and spill files without a model call (`contextShake`); the daemon closes the idle Pi process, edits the session file, and the next prompt resumes; one completed `compaction` row (`method: "shake"`) is the divider; refused `busy`/`not_found`, answers `shaken` or `nothing_to_shake`. `context_settings_*` (`contextSettings`) holds Auto-Compact, method order, threshold percent and token limit in `context-settings.json`, broadcast to every session; the built-in `maintenance.ts` extension shakes (then summarizes if still above 0.8 × trigger) at the turn that crosses the trigger and holds back Pi's own threshold compaction | `swe/features/context-shake.md` |
| `steer_retract_*`, `steer_force_*` | Edit / Send now on queued steers (`steeringControls`); the daemon keeps each agent's queue copy (`messageId`s ride `queue_update`), one change at a time per agent; extension-queued strings are never a target; a force cancels the turn (30 s → `cancel_timeout`); refusals are `{ok:false, reason}` answers | `swe/features/steering-queue-controls.md` |
| `agent_fork_request` | Creates a NEW idle agent on a branched session file (title `<title> (Fork N)`, copied config and labels, no process spawned) and answers `{agent, text, images?}`; the source is untouched; errors are `rpc_error` `not_found`/`busy`/`not_forkable`/`invalid_entry`; the UI is gated by `forkNewSession` | `swe/features/conversation-fork.md` |
| `mcp_servers_*` | Domain answers `{ok, error?, message?, …}`; malformed requests are `{ok:false,error:"invalid"}`, never `rpc_error`. Manages Pi's global `<agentDir>/mcp.json` under `piPackagesLock`: read-modify-write keeps other entries, unknown fields and `$schema`; atomic 0600 rename; a damaged file answers `config_unreadable` and every write is refused with its bytes unchanged; replace/patch/remove carry `expectedHash` (`stale` on mismatch) and import carries `replace` hashes. `env`/`headers` values cross the wire only as `${NAME}`, `Word ${NAME}` or `!command` references, otherwise `{kind:"set"}`, and `oauth` never does. Status is one single-flight `pi mcp list --json` run (60 s cache, 90 s cap, 1 MiB stdout; `refresh:true` = Test; `unavailable` is `ok:true` with `status.state:"unavailable"`). Every successful write broadcasts `mcp_servers_changed`, invalidates/starts the status run and reloads live agents by `mcp.json` fingerprint (idle agents now, busy ones before their next prompt, new/switch/clone wait up to 15 s; a failed/skipped reload logs one warning and counts as applied, keeping the old MCP set until the next `mcp.json` fingerprint change or spawn). `mcpServers` gates the family; `tool_call.parentCallId` has no flag | `swe/features/mcp-servers.md` |

External clients (the Rust desktop) consume the fixtures in `packages/protocol/fixtures/external-clients/` (JSON + `binary/`, shipped
in the protocol package's `files`). Layer A `packages/protocol/src/external-fixtures.test.ts` validates files; Layer B
`packages/server/src/daemon/external-fixtures-e2e.test.ts` proves a live dev daemon matches.

## Agent provider model

The daemon is **provider-agnostic**: `AgentClient`/`AgentSession` in `packages/server/src/agent/provider-contract.ts` are the only surface
the rest of the daemon touches. Providers: **`pi`** (spawns `pi --mode rpc`, maps Pi events to `AgentStreamEvent`s) and **`mock`**
(in-process, no credentials; scripted prompts `#tool`, `#ask`, `#todo`, `#stream`). `agents.providers` holds only `pi` (`command`, `env`);
any other key fails config load. `pi` needs a model credential: `pi-studio auth login` (local) or the `provider_auth_*` RPCs (remote).

**Built-in extension `show_figure`** (`providers/pi/builtin-extensions/figures.ts`, loaded with `-e` by every Pi session, not by the model-list
process; the binary ships `builtin-extensions/figures.js`; a second built-in, `maintenance.ts`, runs automatic shake/summary per the Context settings and registers the hidden `pi-studio-reload` and `pi-studio-refresh-models` commands, see `packages/server/AGENTS.md`): copies an image (PNG, JPEG, WebP, GIF, SVG) to `figures/<agentId>/<sha256>.<ext>`
plus a ≤ 1 MiB script, returns `details.figure` (`figureDetailsSchema`), gives a vision model a ≤ 1024 px / ≤ 128 KiB look (≤ 3 per assistant
message, never in client frames); folder capped at 500 MiB per agent. Env: `PI_STUDIO_FIGURES_DIR`, `PI_STUDIO_AGENT_ID`. `swe/features/timeline-figures.md`.

**Idle Pi processes.** A `pi` agent with no activity for `agents.idleTimeoutMinutes` loses its process (the reaper sweeps every minute,
`agent/idle-session-reaper.ts`). Never closed: running, compacting or starting agents, a pending `agent_ui` dialog, a queued message the daemon holds,
or a Pi process with a child process other than its own enabled stdio MCP servers (`hasBlockingChildProcesses`: Linux `pgrep -P` +
`/proc/<pid>/cmdline`, macOS `ps -A -o pid=,ppid=,args=`; an unreadable argv or check that cannot run keeps the process). Status stays `idle`, nothing is broadcast, and the next prompt resumes
from the saved handle. Live-only state is lost (`agent_session_stats_request` and `agent_thinking_levels_request` answer `rpc_error`). The dev daemon never closes.

## Persistence layout (`$PI_STUDIO_HOME/`)

```
config.json            Daemon config (0600)
pi-studio.pid          Written once listening; removed on clean shutdown only if it still names this process
update-result.json     Written by the update restart helper; the daemon reads/removes it at start (polls 30 s)
update-skip.json       The one version a rollback/failed update names; not offered again until a newer one
bin/                   Single binary only: versions/<x.y.z>/pi-studio, `current` symlink, tmp/
logs/                  Rotating NDJSON (pino); update-restart.log is the helper's own log
server-id              Stable UUID (unless PI_STUDIO_SERVER_ID)
extensions-state.json  Preinstalled-extensions sync bookkeeping
viewer-settings.json   Per-viewer kill switch + opaque config
context-settings.json  Automatic-compaction policy (0600); the Pi extension reads it via `PI_STUDIO_CONTEXT_SETTINGS`
package-filters.json   Filters of packages switched off in Settings → Extensions
pending-uploads.json   Temp `.part` files of in-flight uploads; the next daemon removes them at start
figures/<agentId>/     show_figure snapshots; removed with the agent unless a fork's `figureSources` lists it, orphans at next start
shake/<agentId>/       Context-shake spill files (`<shakeId>.log`, originals of shaken regions); same removal, fork and sweep rules as figures/
python/                Managed Python (only when the host lacks the packages): uv/, interpreters/, envs/, current, state.json
agents/<sanitized-cwd>/<agentId>.json   Agent record (no timeline rows)
projects/projects.json, workspaces.json Registries
```

Entity files use `.passthrough()` schemas and optional fields (no migration framework). A damaged entity, identity or settings file
(registries, agent records, `server-id`, viewer/package settings) is set aside as `<name>.corrupt-<timestamp>` and replaced by
defaults (a registry record failing its schema is dropped, the rest kept); `config.json` instead stops the start.

## Key invariants / coding conventions

1. **Append-only wire protocol.** Never remove or narrow a field in `packages/protocol`; add optional fields.
2. **`protocol` has zero workspace imports** (usable by browser/RN clients).
3. **Provider isolation.** Only `agent/provider-contract.ts` is imported from outside `agent/`; never import `pi/` or `mock/` directly.
4. **RPC handler registration is explicit** (`HandlerRegistry.register()` in a bootstrap/dev-bootstrap module; no auto-discovery).
5. **All schemas use `.passthrough()` and optional fields** so old daemons load data written by newer ones.
6. **`rpcTimeoutMs` ≠ socket death.** An RPC timeout never closes or reconnects the socket.
7. **`~` in a `cwd`/path is expanded server-side** (`packages/server/src/files/resolve-path.ts` `expandHome`, used by every file RPC and agent spawn). Clients take the home dir from `server_info.homeDir`, never derive it; absent means leave the tilde alone.
8. **Binary frame codec is cross-platform** (Uint8Array, no Node Buffer).
9. **All client networking goes through `@av-pi-studio/client`**; no raw WebSocket elsewhere.
10. **Shared-server safety:** design failure paths so a feature cannot overload a user's host: single-flight work, bounded concurrency, persisted capped backoff, no per-request process spawns.

## Where to find specifications

`swe/MAIN-SCOPE.md` (system overview), `swe/architecture/` (websocket-protocol, persistence, agent-lifecycle, daemon-bootstrap,
config, …), `swe/features/` (per-feature specs), `docs/` (build layering, validation conventions, agent stream events).

## Package AGENTS.md index

| Package | File |
|---|---|
| protocol | `packages/protocol/AGENTS.md` |
| client | `packages/client/AGENTS.md` |
| server | `packages/server/AGENTS.md` |
| cli | `packages/cli/AGENTS.md` |
| ui-library | `packages/ui-library/AGENTS.md` |
| workbench | `packages/workbench/AGENTS.md` |
| ui-gallery | `packages/ui-gallery/AGENTS.md` |
| desktop | `desktop/AGENTS.md` |
