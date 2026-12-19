use # Pi-Studio — Clean Room Technical Scope

> Clean-room specification. Describes behavior and contracts for independent reimplementation.
> No source code is reproduced from the original project. Public names (routes, env vars, message
> types, config keys, table/field names) are reproduced where they are part of the interface.

## 1. Purpose & Summary

Pi-Studio is a self-hosted, local-first system for running, monitoring, and controlling the **Pi**
AI coding agent from desktop, mobile, web, and the terminal. The development workflow it targets is **orchestration of
agents** rather than direct file editing: a user launches one or more agents inside project
workspaces, watches their output stream in real time, approves tool-call permissions, and ships
results — from any device.

The core is a **daemon** (a long-lived Node.js process) that runs on the user's machine, spawns and
supervises the Pi agent process (`pi --mode rpc`), and exposes a single WebSocket API. Multiple **clients** (an Expo mobile/web app, an Electron desktop wrapper, and a
Commander.js CLI) connect to the daemon — directly on localhost/LAN, remotely through an
end-to-end encrypted **relay**, or from Electron desktop through an **SSH gateway tunnel** to a
remote daemon's localhost listener. Code never leaves the user's machine; Pi-Studio manages no API keys and
adds no inference cost (bring-your-own-keys). The daemon, CLI and relay have no telemetry and there is no forced
login; the published desktop app sends anonymous usage data, on by default and off in Settings → Privacy
([features/desktop-usage-data.md](features/desktop-usage-data.md)).

Guiding principles: cross-device, self-hosted, privacy-first, open source (MIT). The protocol
is append-only/backward-compatible; individual features may require a newer daemon and are gated by
capability flags.

## 2. Tech Stack & Runtime

| Concern             | Choice                                                            | Notes                                                         |
| ------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------- |
| Language(s)         | TypeScript (ESM)                                                  | Strict typing; Zod runtime validation at all boundaries       |
| Daemon runtime      | Node.js                                                           | Long-lived server process; spawns agent subprocesses          |
| Client framework    | **Pi-Studio: React 19 + Vite (DOM)** — web + Electron only (reference app uses Expo/React-Native-Web for iOS/Android/web) | Mobile dropped; see the render-stack note below |
| Desktop wrapper     | Electron                                                          | Bundles + manages its own daemon subprocess; wraps the Vite web build |
| CLI                 | Commander.js                                                      | Docker-style commands; same WS protocol                       |
| Transport           | WebSocket (JSON text frames + small binary framing)               | Direct, via relay, or tunneled through SSH in Electron        |
| Relay crypto        | Curve25519 ECDH + XSalsa20-Poly1305 (NaCl `box`), tweetnacl       | Zero-knowledge relay                                          |
| Persistence         | File-based JSON under `$PI_STUDIO_HOME`                           | Zod-validated, atomic temp-file rename; no DB, no migrations  |
| Package manager     | npm workspaces (monorepo)                                         | Cross-package generated `.d.ts` declarations                  |
| Lint/format         | oxlint / oxfmt                                                    |                                                               |
| Styling (app)       | **Pi-Studio: CSS custom properties (theme tokens) + CSS Modules** (reference app uses Unistyles) | Same token vocabulary; DOM medium |
| Build (web/desktop) | **Pi-Studio: Vite**, one `web` target (`dist/web`). The build-target switch and its `electron` target were removed 2026-11-14; the desktop client (Tauri, separate repo) consumes `@av-pi-studio/workbench` |                                                               |
| Website             | TanStack Router + Cloudflare Workers                              | Marketing/docs (`pi-studio.sh`), out of scope here            |

> **Render-stack decision (Pi-Studio).** The reference app is a cross-platform Expo / React-Native-Web
> codebase. Pi-Studio ships **web + Electron only (no iOS/Android)** and therefore renders its UI on a
> **React 19 + Vite DOM** stack: `View`/`Text` → `div`/`span`, Unistyles → CSS custom properties + CSS
> Modules, expo-router → `react-router`, Metro platform extensions → (historically) `getIsElectron()` +
> a build-time target flag + guarded dynamic `import()`. The visual language, theme tokens, six variants, screens,
> and interactions are preserved (UI/UX mirrors the reference). The sprint 012–016 UI **logic** is
> framework-agnostic view models; sprints 017–022 are the DOM **render layer**. See
> [architecture/design-system.md](architecture/design-system.md) § UI technology stack and
> [architecture/client-app-runtime.md](architecture/client-app-runtime.md) § Platform rules.

Runtime requirement: the Pi agent CLI installed and authenticated by the user. The daemon
defaults to listening on `127.0.0.1:6767`; `$PI_STUDIO_HOME` defaults to `~/.pi-studio`.

### Backend dependency policy

The daemon prefers small, well-scoped third-party libraries over hand-rolled equivalents where they
improve correctness or operability, and is **not** restricted to pure-JS dependencies. Adopted
backend libraries (mirroring the reference daemon's stack):

| Concern                  | Library                                                     | Why                                                                                                                                                            |
| ------------------------ | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PTY terminals            | **`node-pty`** (native)                                     | Real TTY: `isatty`, SIGWINCH on resize, full-screen apps (vim/htop) work. Falls back to a piped `child_process` backend when the native module is unavailable. |
| Terminal screen model    | **`@xterm/headless`**                                       | Server-side grid for screen-accurate `capture` (cursor moves / clears / redraws).                                                                              |
| Process teardown         | **`tree-kill`**                                             | Kill the whole PTY / agent process tree so dev servers and helpers don't orphan.                                                                               |
| Binary resolution        | **`which`**                                                 | Cross-platform `$PATH` lookup (honors Windows PATHEXT) for shells/providers.                                                                                   |
| Output sanitization      | **`strip-ansi`**                                            | Clean captured terminal text.                                                                                                                                  |
| Logging                  | **`pino`** + **`pino-pretty`** + **`rotating-file-stream`** | Structured leveled logs; pretty in dev, rotating NDJSON to `$PI_STUDIO_HOME/logs/` for the daemon.                                                             |
| Bounded growth / fan-out | **`lru-cache`**, **`p-limit`**                              | Bounded caches + capped concurrency for multi-workspace I/O.                                                                                                   |

Crypto stays pure-JS (`tweetnacl`); `bcryptjs` and `ws` are unchanged. `node-pty` is the one native
module and ships prebuilt binaries for common platforms.

## 3. High-Level Architecture

```
   ┌──────────────┐   ┌──────────────┐   ┌──────────────┐   ┌──────────────┐
   │  Mobile App  │   │   Web App    │   │ Desktop App  │   │     CLI      │
   │   (Expo RN)  │   │  (browser)   │   │  (Electron)  │   │ (Commander)  │
   └──────┬───────┘   └──────┬───────┘   └──────┬───────┘   └──────┬───────┘
          │                  │                  │ (also spawns      │
          │   WebSocket (direct on LAN, via E2EE relay, or Electron SSH tunnel) │
          └──────────────────┴───────┬──────────┴──────────────────────────────┘
                                      │
                              ┌───────▼────────┐        outbound, E2EE
                              │     Daemon     │◄──────────────────────┐
                              │   (Node.js)    │                       │
                              └───────┬────────┘                 ┌─────┴─────┐
        ┌──────────────┬─────────────┼──────────────────────┤   Relay   │
        │              │             │                      └───────────┘
   ┌────▼───┐    ┌─────▼────┐  ┌─────▼─────┐   (zero-knowledge
   │  Pi    │    │ Timeline │  │ Terminals │    bridge for remote
   │ Agent  │    │  Store   │  │  (PTY)    │    access)
   └────┬───┘    └──────────┘  └───────────┘
        │ child process (RPC)
   ┌────▼──────────────────────────────────────────────┐
   │ Pi agent  (pi --mode rpc)                           │
   │ (+ in-process mock provider for tests)              │
   └─────────────────────────────────────────────────────┘

                File-based JSON state under $PI_STUDIO_HOME
```

- **Daemon** — Source of truth. Spawns/supervises agent sessions, owns the canonical timeline,
  exposes the WebSocket API, manages terminals/workspaces/git, optionally
  dials a relay. (`packages/server`)
- **Protocol** — Shared wire schemas, binary frame codecs, endpoint parsing, provider manifest,
  capability flags. Depended on by everyone; depends on no one. (`packages/protocol`)
- **Client** — Low-level daemon WebSocket driver + higher-level `Pi-StudioClient` SDK facade used by
  the web client and CLI. (`packages/client`)
- **Web Client** — The browser shell: a thin Vite SPA that renders the workbench with a browser host
  (build-time brand title/favicon, pdf.js worker). Ships the static `dist/web` that the
  Docker image serves. (`packages/web-client`)
- **UI Library** — Publishable React design system extracted from the web client: primitives,
  theme/tokens/appearance, accent-only brand injection, one prebuilt stylesheet. Depends on no
  workspace package; see `swe/grills/ui-library.md`. (`packages/ui-library`)
- **UI Gallery** — Private Vite+React gallery app that renders every primitive family against the
  built ui-library `dist` across all six themes; never published or deployed. (`packages/ui-gallery`)
- **Workbench** — *Built (sprints 091–094, release wiring in 095; first npm release with the merge of `feat/workbench`).*
  Publishable library holding the application itself (connection, sessions, chat/timeline, composer,
  files and viewers, git, terminals, settings; features, stores, reducers) behind a host adapter, so
  the browser shell and the desktop app share one UI; see `architecture/workbench-package.md` and
  `architecture/workbench-host-adapter.md`. (`packages/workbench`)
- **CLI** — Terminal client; can also start/manage a local daemon. (`packages/cli`)
- **Desktop** — Native shell around the same UI. *Direction changed 2026-11-14:* built as a Tauri
  app with a Rust backend in a separate repository (`pi-studio-desktop`), consuming the workbench
  from npm. The Electron shell described in
  `features/desktop-app.md` was never built in this repository (`packages/desktop` does not exist).
- **Relay** — E2EE bridge for remote access. Client and daemon channels with identical API.
  (`packages/relay`)
- **SSH gateway** — Electron-only SSH local-port tunnel to a remote daemon's localhost WebSocket
  listener; keeps the daemon protocol unchanged. (`packages/desktop`, app runtime integration)

## 4. Directory / Module Map

| Path                                                                              | Responsibility                                                     |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `packages/server/src/server/bootstrap.ts`                                         | Daemon init: HTTP server, WS server, agent manager, storage, relay |
| `packages/server/src/server/websocket-server.ts`                                  | WS connection mgmt, hello handshake, binary frame routing          |
| `packages/server/src/server/session.ts`                                           | Per-client session state, subscriptions, terminal ops              |
| `packages/server/src/server/agent/agent-manager.ts`                               | Agent lifecycle state machine, timeline tracking, subscribers      |
| `packages/server/src/server/agent/agent-storage.ts`                               | File-backed agent JSON persistence                                 |
| `packages/server/src/server/agent/agent-timeline-store.ts`                        | Append-only timeline rows + sequence numbers + paging              |
| `packages/server/src/server/agent/providers/`                                     | Pi provider adapter (+ in-process mock for tests)                  |
| `packages/server/src/server/agent/provider-manifest.ts`                           | Provider/mode UI metadata + definitions                            |
| `packages/server/src/server/agent/provider-registry.ts`                           | Provider client factories                                          |
| `packages/server/src/daemon/relay-transport.ts`                                   | Outbound relay connection (control + per-client data sockets)      |
| `packages/server/src/server/checkout/`, `workspace-git-service.ts`                | Git status/diff/branch/PR operations                               |
| `packages/server/src/server/worktree/`, `pi-studio-worktree-service.ts`           | Pi-Studio-managed git worktrees                                    |
| `packages/server/src/server/workspace-registry.ts`, `*-reconciliation-service.ts` | Project/workspace registries                                       |
| `packages/server/src/server/file-explorer/`, `file-download/`, `file-upload/`     | File browsing + transfer                                           |
| `packages/server/src/terminal/`                                                   | PTY terminal manager (worker process), capture, restore            |
| `packages/protocol/src/messages.ts`                                               | All WebSocket message Zod schemas                                  |
| `packages/protocol/src/binary-frames/`, `terminal-stream-protocol.ts`             | Binary frame codecs                                                |
| `packages/protocol/src/client-capabilities.ts`                                    | Client capability flag constants                                   |
| `packages/client/src/daemon-client.ts`                                            | Low-level WS driver                                                |
| `packages/client/src/index.ts`                                                    | `Pi-StudioClient` SDK facade                                       |
| `packages/workbench/src/`                                                         | The client application (features, stores, timeline, workspace, host adapter, shell components) |
| `packages/web-client/src/`                                                        | Browser shell: `main.tsx`, brand override, build config |
| `packages/cli/src/commands/`                                                      | CLI command tree                                                   |
| _(separate repo `pi-studio-desktop`)_                                              | Tauri + Rust desktop app; consumes `@av-pi-studio/workbench` |
| `packages/relay/src/`                                                             | Relay server, E2EE channel, control frames, session id             |

## 5. Data Model Overview

All server state is **file-based JSON under `$PI_STUDIO_HOME`** (default `~/.pi-studio`), validated with
Zod, written atomically (temp file + rename) except where noted. No migration framework — forward
compatibility via optional fields + defaults + small inline normalization.

```
Project (1) ──< (N) Workspace ──< (N) Agent
   │                  │                 │ (pi-studio.parent-agent-id label)
   │                  │                 └──< (N) Agent (subagent, cascade-archived)
   │                  └── cwd, git state, workspaceKind
   └── rootPath, git remote → projectKey

Agent ── timeline rows (append-only, epoched, sequence-numbered)
Agent ── PersistenceHandle (provider session resume)
Terminal (PTY) ── workspace-scoped, binary stream
```

Key files on disk:

```
$PI_STUDIO_HOME/
├── config.json                        # Daemon config (mutable, Zod-validated)
├── server-id                          # Stable daemon id "srv_<base64url>"
├── daemon-keypair.json                # E2EE relay keypair (mode 0600)
├── pi-studio.pid                          # PID lock
├── daemon.log                         # Rotating logs
├── agents/{sanitized-cwd}/{id}.json   # One file per agent (record + timeline rows)
├── projects/projects.json             # Project registry
└── projects/workspaces.json           # Workspace registry
```

Full per-entity schemas are in [architecture/persistence.md](architecture/persistence.md). The agent
record, project, workspace shapes are reproduced there as field tables.

## 6. External Integrations & Configuration

| Integration | Purpose                                     | Protocol/SDK           | Notes                                                                                        |
| ----------- | ------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------- |
| Pi          | Provider (the only agent provider in scope) | `pi --mode rpc`        | Process-backed; `--append-system-prompt`; reads JSONL session dir for import |
| GitHub      | PR/issue attach, PR create/merge            | `gh` CLI / GitHub API  | `services/github-service.ts`                                                                 |
| Relay       | Remote access                               | WebSocket + NaCl box   | Self-hosted (`packages/relay`, Node)                                                         |
| SSH gateway | Desktop remote access via existing SSH host | SSH direct-tcpip tunnel | **Not built.** Desktop app only (the Tauri client, desktop milestone 4; the owner's decisions of 2026-11-21 are at the top of `architecture/ssh-gateway-connections.md`, whose body was written for the Electron plan); daemon remains bound to remote `127.0.0.1:6767` |

### Configuration surface (selected env vars)

| Env var / key                                                | Required | Purpose                                            | Default                                 |
| ------------------------------------------------------------ | -------- | -------------------------------------------------- | --------------------------------------- |
| `PI_STUDIO_HOME`                                             | No       | State directory                                    | `~/.pi-studio`                          |
| `PI_STUDIO_LISTEN`                                           | No       | Daemon listen address                              | `127.0.0.1:6767`                        |
| `PI_STUDIO_SERVER_ID`                                        | No       | Override stable daemon id                          | generated                               |
| `PI_STUDIO_PASSWORD`                                         | No       | Shared-secret daemon password (bcrypt-hashed)      | none                                    |
| `PI_STUDIO_HOSTNAMES`                                        | No       | Host header allowlist (comma-sep; `true` disables) | `localhost`, `*.localhost`, literal IPs |
| `PI_STUDIO_PI_HOME`                                           | No       | Redirect the bundled Pi CLI's own `.pi` config dir | `~/.pi` (Pi CLI's own default)          |
| `PI_STUDIO_RELAY_ENDPOINT`                                   | No       | Relay internal endpoint                            | —                                       |
| `PI_STUDIO_RELAY_PUBLIC_ENDPOINT`                            | No       | Relay client-facing endpoint                       | —                                       |
| `PI_STUDIO_RELAY_USE_TLS` / `PI_STUDIO_RELAY_PUBLIC_USE_TLS` | No       | Relay TLS                                          | `false`                                 |

Config file `config.json` (`PersistedConfigSchema`) holds daemon listen/auth/relay/devAllowedOrigins,
provider overrides (`agents.providers`), and `app.baseUrl`. Per-project `pi-studio.json` holds worktree `setup`/`teardown` commands and named
`scripts` (including `type: "service"` entries). See
[architecture/config.md](architecture/config.md).

## 7. Build / Run / Test / Deploy

- **Install:** `npm install` at repo root (npm workspaces). Patches applied via postinstall.
- **Run (dev):** `npm run dev` (daemon on `127.0.0.1:6768`), `npm run dev:app` (Expo),
  `npm run dev:desktop` (Electron). Repo dev state lives under `.dev/pi-studio-home`.
- **Run (prod):** desktop app auto-starts a bundled daemon; or `npm install -g @av-pi-studio/cli` then
  `pi-studio` / `pi-studio daemon start` (on `127.0.0.1:6767`).
- **Build:** layered — `build:protocol` → `build:client` → `build:server` (also builds relay, cli).
  Always build owning packages before diagnosing cross-package type errors.
- **Test:** Vitest per-file (`npx vitest run <file>`). Maestro for mobile. Never run the whole suite
  locally; use CI.
- **Deploy:** desktop via Electron release + EAS for mobile; npm publish for daemon/CLI packages
  (`release:*` scripts); website on Cloudflare.

## 8. Sub-Scope Index

### Features

| Scope file                                                               | Kind         | Description                                                                   |
| ------------------------------------------------------------------------ | ------------ | ----------------------------------------------------------------------------- |
| [features/agent-sessions.md](features/agent-sessions.md)                 | feature      | Create/run/stop/resume agents; prompts, modes, models, thinking, attachments  |
| [features/agent-providers.md](features/agent-providers.md)               | feature      | Pi provider adapter, modes/models/features, configuration                     |
| [features/timeline-streaming.md](features/timeline-streaming.md)         | feature      | Append-only timeline, live stream, authoritative paged catch-up sync          |
| [features/tool-output-streaming.md](features/tool-output-streaming.md)   | feature      | Live in-flight tool output: ephemeral coalesced `tool_call` partial snapshots (+ small protocol amendment) |
| [features/tool-permissions.md](features/tool-permissions.md)             | feature      | **Retired (sprint-086)** — tool-call permission flow                                |
| [features/projects-workspaces.md](features/projects-workspaces.md)       | feature      | Project/workspace registries, reconciliation, open-project                    |
| [features/worktrees.md](features/worktrees.md)                           | feature      | Pi-Studio-managed git worktrees, setup/teardown, auto-archive                 |
| [features/git-checkout.md](features/git-checkout.md)                     | feature      | Git status/diff/branch/commit/push/pull/stash + GitHub PRs                    |
| [features/terminals.md](features/terminals.md)                           | feature      | Workspace PTY terminals over binary stream protocol                           |
| [features/chat-rooms.md](features/chat-rooms.md)                         | feature      | **Retired (2026-11-24)** — agent↔agent chat rooms                             |
| [features/schedules-heartbeats.md](features/schedules-heartbeats.md)     | feature      | **Retired (2026-11-24)** — cron/interval scheduled agents                     |
| [features/loops.md](features/loops.md)                                   | feature      | **Retired (2026-11-24)** — iterative agent loops                              |
| [features/mcp-server.md](features/mcp-server.md)                         | feature      | **Retired (2026-11-24)** — MCP tools exposing the daemon to agents            |
| [features/service-proxy.md](features/service-proxy.md)                   | feature      | **Retired (2026-11-24)** — HTTP proxy to workspace dev services              |
| [features/file-explorer-transfer.md](features/file-explorer-transfer.md) | feature      | File browser + download/upload binary streams                                 |
| [features/file-explorer-move.md](features/file-explorer-move.md)         | feature      | Move/rename files and directories, explorer drag-and-drop                     |
| [features/subagents.md](features/subagents.md)                           | feature      | Parent/child agents, subagents track, cascade archive                         |
| [features/cli.md](features/cli.md)                                       | feature      | Commander.js CLI command surface                                              |
| [features/provider-auth-cli.md](features/provider-auth-cli.md)           | feature      | `pi-studio auth` login/status/logout reusing Pi's ModelRuntime locally (no daemon) |
| [features/provider-auth-rpc.md](features/provider-auth-rpc.md)           | feature      | Daemon-side provider auth RPCs: list/login/respond/cancel/logout + flow-event push |
| [features/extension-ui-rpc.md](features/extension-ui-rpc.md)             | feature      | Daemon-side generic `agent_ui_*` bridge for Pi extension UI (dialogs, retained widget/status surfaces) |
| [features/extension-activity-timeline.md](features/extension-activity-timeline.md) | feature | Extension activity in the timeline: `custom_message` stream event (live + hydrated), injected user messages as user rows, one recorder per session so a turn Pi starts on its own runs like a client's (`running`, `busy`, settle) — **built** (sprint 169, live-checked 2026-12-08) |
| [features/extension-tool-calls.md](features/extension-tool-calls.md)     | feature      | Generic `tool` kind for extension tools (name, JSON arguments capped at 64 KiB, output, images); built-in kinds narrowed to Pi's own tools; `fetch`/`task` removed (breaking, fixtures `formatVersion` 4) — **built** (sprint 170, live-checked 2026-12-08) |
| [features/extension-surfaces.md](features/extension-surfaces.md)         | feature      | Extension `setStatus` chips, `setWidget` blocks, `notify` as live-only transcript notices; ANSI removed daemon-side; early `session_start` UI calls held — **built** (sprint 171, live-checked 2026-12-08) |
| [features/questionnaire-form.md](features/questionnaire-form.md)         | feature (UI) | `ask_user_question` (rpiv) as one form: tabs, Back, Review, a single Submit that answers the extension's dialogs in order; the finished call as questions and answers from the tool result's `details` (new on the `tool` kind); every ask card shows its title — **built** (sprint 172, live-checked 2026-12-08) |
| [features/custom-message-rows.md](features/custom-message-rows.md)       | feature (UI) | Extension custom messages without extension-specific code: `details`/`detailsCut` on `custom_message` (trimmed like tool details, reverses D4); one quiet line per message with a humanised label; markup-only text (XML/JSON object) summarised by value shape (sentence title, status chips, path links, ids last) in a card that folds by the tool-call rule; Details behind a footer link; same-type runs stacked into one line and a compact log with the shared text once — **built** (sprint 174; browser-checked 2026-12-08, real Pi extension not run) |
| [features/timeline-row-folding.md](features/timeline-row-folding.md)     | feature (UI) | Tool calls and thinking rows stay open while newest and fold once anything appears below them (not while the reader is scrolled up); thinking becomes a muted disclosure line over a `surface2` tint — **built** (sprint 168, live-checked 2026-12-08) |
| [features/connection-resilience.md](features/connection-resilience.md)   | feature      | Background-tab reconnect (worker timers), resume triggers, stale-socket probe |
| [features/preinstalled-extensions.md](features/preinstalled-extensions.md) | feature      | Curated Pi extension packs auto-installed/updated by the daemon (additive-only sync) |
| [features/extensions-manager.md](features/extensions-manager.md)         | feature      | Settings-panel Extensions manager: render curated-pack status/sync (existing RPCs); Phase B `pi_packages_*` superseded by architecture/pi-resource-management.md |
| [features/skills-manager.md](features/skills-manager.md)                 | feature      | Settings → Skills: list/enable/disable/remove/install/update-all Pi skills (npm/git packages skills-only, Agent Skills repos, host paths) |
| [features/skill-categories.md](features/skill-categories.md)             | feature      | Planned 2026-12-15 (sprints 193–197), from the PM's MolAgent onboarding request: a package declares skill categories (`piStudio.skillCategories` → a version-2 catalog); the daemon lists them and stores a category that is off as `!<folder>/**` rules in Pi's `skills` filter (flag `skillCategories`, `skills_set_categories_request`); Settings → Skills groups by category; a `skills`-only filter no longer reads "Changed by you"; the onboarding's "Your research interests" step replaces `/molagent:onboarding` (`desktop-onboarding.md` § Addition 2026-12-15); pi-molagent drops its work profile |
| [features/self-update.md](features/self-update.md)                       | feature      | Daemon self-update (roadmap 5b): the daemon checks npm, every client shows a "Daemon X" pill, one confirmed click installs, updates extensions and restarts through a helper with rollback; `daemon_update_*` RPCs; clean shutdown (agents closed, PID file removed); CLI restart waits for the exit — **built and verified on Linux 2026-11-24 (sprints 135–138); amended 2026-11-24 for milestone 6, built and verified on Linux (sprint 142): the `binary` install kind and a rolled-back version skipped** |
| [features/desktop-app.md](features/desktop-app.md)                       | feature      | **Superseded (2026-11-14)** — Electron shell: daemon supervision, windows, browser panes, updates. Desktop is now a Tauri app in a separate repository |
| [features/desktop-client-protocol-followups.md](features/desktop-client-protocol-followups.md) | feature      | Additive protocol work the desktop client needs: `hello.platform`, paced file transfer with an upload completion push, fixtures for file transfer and terminals (incl. binary frames) — **shipped (sprint-096; first carried by 0.0.118)** |
| [features/desktop-client-protocol-followups-2.md](features/desktop-client-protocol-followups-2.md) | feature      | Second round for the desktop client: download by path with ranges, size, resume validator and cancel (the download token is **removed**), `hello.agentStreams` (`all`/`none`), `--json` on `daemon start/restart/pair/stop`, fixtures `formatVersion` 2 — **shipped (sprints 097 and 098, 2026-11-15; first carried by 0.0.119)** |
| [features/relay-multi-client.md](features/relay-multi-client.md) | feature      | Several clients per daemon through the relay, with transfer parity: one daemon socket per client piped by the relay, binary frames, backpressure, message counters on the NaCl box, refusal reasons, fixed-key fixtures; hard cut, pairing unchanged — **built (sprints 099–101, 2026-11-15); ships with the next release after 0.0.120** |
| [features/desktop-native-host.md](features/desktop-native-host.md) | feature      | Desktop milestone 1, part 1: a desktop `WorkbenchHost` (settings and per-daemon state in Rust-owned files, native confirm/alert, external links, save to disk through a native dialog, HTML preview on its own origin), in-app session rename for both clients, and removal of the template's sample from the Rust side — **built on `feat/desktop-client` (sprints 102–106), checked live on Linux 2026-11-20; every criterion ticked on Linux evidence but the OS file drag; macOS and Windows not run** |
| [features/desktop-daemon-registry.md](features/desktop-daemon-registry.md) | feature      | Desktop milestone 1, part 2: a daemon registry owned by Rust (local, direct, relay entries), switching from the native menu and the connection bar, a Daemons screen, and supervision of this machine's daemon through an installed `pi-studio` CLI — **built (sprints 107–111, merged), checked live on Linux 2026-11-20 and by the automated checks on macOS and Windows; 15 of 17 criteria ticked, two open (a real version manager and a Dock launch, `wrong_key` live); desktop milestone 1 done for Linux** |
| [features/desktop-transport-bridge.md](features/desktop-transport-bridge.md) | feature      | Desktop milestone 2: the socket to the daemon of a local or direct entry moves into Rust behind `connection.createTransport` (relay entries stay on the webview's socket), secrets move to the OS keychain, and Rust signals wake and network changes; started with an IPC benchmark that was a gate — **built and checked 2026-11-22 (sprints 112–117): the gate failed for a bridge over Tauri's channel, the owner chose a loopback WebSocket proxy owned by Rust (decision T5), and it is built and checked on Linux and on the macOS and Windows runners; open: a real-machine sleep, an unsigned macOS build's keychain prompts, a firewall prompt and the upload's `bufferedAmount` pause on Windows (`notes/desktop-ipc-benchmark.md`, `desktop/docs/platform-checks.md`)** |
| [features/desktop-transfer-engine.md](features/desktop-transfer-engine.md) | feature      | Desktop milestone 3: uploads (from a native picker) and saves to disk run in Rust on a second, quiet connection to the daemon of a local or direct entry, up to three at once, with recovery after a dropped connection; the explorer shows a line per activity with a percentage and Cancel, in the browser client too; the daemon writes an upload to a temporary file, renames it when complete, and paces it — **built (sprints 118–123) and checked on Linux 2026-11-22; from the grill `grills/desktop-transfer-engine.md` (D1–D20, S1–S12), revised for the owner's no-compatibility rule (R1–R4). macOS and Windows not checked (owner, 2026-11-22). One mark missed, open for the owner: the daemon grew 94 MiB against 64 MiB on a fresh daemon's first 5 GiB upload** |
| [features/desktop-relay-ssh.md](features/desktop-relay-ssh.md) | feature      | Desktop milestone 4: relay protocol 2 moves into Rust (the pairing link no longer reaches the page; transfers for a relay entry run in the engine), and a new entry kind `ssh` reaches a loopback daemon over an SSH `direct-tcpip` channel (key file, agent, password, `~/.ssh/config` with jump hosts, the app's own `known_hosts`), with a Start button that runs `pi-studio daemon start` on the host — **built (sprints 124–130) and checked on Linux 2026-11-22; from the grill `grills/desktop-relay-ssh.md` (D1–D23, S1–S16). macOS and Windows built, not run (owner). Installing the daemon over SSH is deferred to milestone 6 (owner). Open: `-lic` seen on bash only** |
| [features/desktop-self-update.md](features/desktop-self-update.md) | feature      | Desktop app self-update through the Tauri updater: the app checks at launch and once a day, shows "Update <N>" next to the version, installs after one click (a `.deb` through `pkexec`) and restarts after a second; every release proves on GitHub's Linux, macOS and Windows machines that it can update and be updated before the manifest offers it — **built (sprints 131–134), released and seen working on macOS by the owner (0.3.0 → 0.3.1, 2026-11-24). OS code signing is last on the roadmap (owner)** |
| [features/single-binary-daemon.md](features/single-binary-daemon.md) | feature      | Desktop milestone 6: `pi-studio` as one executable per system (macOS arm64/x64, Linux x64/arm64) in every release; the desktop app downloads the version pinned in its build, checks it and runs the local daemon from it (no Node, no installed CLI); the binary takes over an npm daemon's folder and port; "Install the command-line tool" — **built 2026-11-24 (sprints 139–145), checked live on Linux; macOS only by the smoke test on a runner; from the grill `grills/single-binary-daemon.md`** |
| [features/desktop-ssh-daemon-install.md](features/desktop-ssh-daemon-install.md) | feature      | Desktop milestone 6: Install on an SSH host — the app sends the pinned binary over the SSH connection, unpacks it under the host's `~/.pi-studio/bin/` and starts it; a running npm daemon is used until it stops — **built 2026-11-24 (sprints 143–145), checked live on Linux against real OpenSSH hosts** |
| [features/desktop-ssh-daemon-stop-restart.md](features/desktop-ssh-daemon-stop-restart.md) | feature      | The Daemons screen stops and restarts the current SSH entry's daemon like the local one: `daemon.remote.stop` / `.restart` run the app's binary on the host, the window disconnects on a stop and reconnects after a restart — **built 2026-12-11 (sprint 183), live-checked on Linux against a real OpenSSH host; macOS and Windows hosts not run** |
| [features/steering-queue-controls.md](features/steering-queue-controls.md) | feature      | Edit, Send now and Send all now on queued steering messages: Edit takes one back into the composer (text and images, merged before the draft), Send now stops the turn and sends it, Send all now (a bar above the composer) does that with the oldest and leaves the rest queued in order; the daemon keeps a copy of each agent's queue and puts the other messages back after Pi's whole-queue clear; queued rows show in every window — **built 2026-12-11 (sprint 184), live-checked with real Pi in two browser windows; desktop window not run** |
| [features/desktop-usage-data.md](features/desktop-usage-data.md) | feature      | Anonymous usage data from the desktop app to PostHog Cloud EU: a random ID, system, CPU, version, installer, language, daemon entries by kind; `app_started`, a daily event, `app_closed` with the duration; country only, no IP; on by default, off in Settings → Privacy, published installers only, off under `DO_NOT_TRACK`, `CI` and scripted runs — **specified 2026-11-25, not built; from the grill `grills/desktop-usage-telemetry.md` (D1–D17, P1–P11)** |
| [features/desktop-onboarding.md](features/desktop-onboarding.md) | feature      | Desktop first-launch onboarding filling the window: five welcome screens, persona ("Coding" / "Scientist"), where the daemon runs (this machine, SSH with install, address, pairing link) with nothing downloaded before the choice, a skippable model-provider step, a summary; existing installs skip the daemon step; Help → "Show the Welcome Tour" — **built 2026-11-30 (sprints 159–163); checked live on Linux (not SSH, not the Help item end to end), macOS and Windows pending; from the grill `grills/desktop-onboarding.md` (D1–D27, P1–P18)**. Addition 2026-12-06 (grill round 6, D28–D34): "Scientist" runs pi-molagent's `/molagent:onboarding` in a step of its own, and the app is named "MolAgent" — **built 2026-12-06 (sprint 164), checked live on Linux** |
| [features/extension-packs-settings.md](features/extension-packs-settings.md) | feature      | The `molagent` pack renamed `science`, an explicit deselection uninstalls what Pi Studio installed, every pack listed with `syncInProgress` and an `extension_packs_changed` broadcast, and a Settings → Extensions panel with pack switches — **built 2026-11-30 (sprints 159–163); live-checked** |
| [features/timeline-figures.md](features/timeline-figures.md) | feature | A `show_figure` tool built into the daemon (a Pi extension loaded with `-e`): the agent shows a plot or image as a timeline row with title, caption and links to its script and data; the image is a snapshot under `$PI_STUDIO_HOME/figures/`; the model looks at a downscaled copy by default; inline `![](path)` images refresh when their file changes — **built 2026-12-10 (sprints 179–180)** |
| [features/managed-python.md](features/managed-python.md) | feature | The Science pack brings its Python: where the host's `python3` lacks numpy, pandas or Matplotlib, the daemon installs a pinned environment with `uv` under `$PI_STUDIO_HOME/python/`, in the background, shown on the pack's row; `PI_STUDIO_PYTHON` tells the pack — **built 2026-12-10 (sprints 181–182)** |
| [features/molecule-viewer-default.md](features/molecule-viewer-default.md) | feature (UI) | The molecule viewer is off unless turned on: a per-viewer default in the workbench, no daemon change, no migration — **built 2026-11-30 (sprints 159–163); live-checked** |
| [features/daemon-performance.md](features/daemon-performance.md) | feature      | Daemon performance: Pi processes idle for 20 minutes are closed unless they have child processes; `agent_stream` goes only to sessions subscribed to the agent (`agent_stream_subscribe`, replacing `hello.agentStreams`, breaking) with text deltas batched; history is loaded per open chat tab, newest page first, and Pi's session file is read in a worker thread — **built 2026-12-07 (sprints 165–167); live-checked on Linux; owner choices O1–O4** |
| [features/app-navigation-screens.md](features/app-navigation-screens.md) | feature (UI) | Route map, navigation shell, onboarding/pairing, settings/projects IA         |
| [features/workspace-ui.md](features/workspace-ui.md)                     | feature (UI) | Workspace screen, tab model, pane/split layout, headers, draft seeding        |
| [features/workspace-split-panes.md](features/workspace-split-panes.md)   | feature (UI) | Drag-a-tab-to-split panes: drop regions, resize, per-workspace persistence     |
| [features/timeline-rendering.md](features/timeline-rendering.md)         | feature (UI) | Per-row rendering, tool-call cards, diffs, markdown, autoscroll, footers      |
| [features/inline-image-rendering.md](features/inline-image-rendering.md) | feature (UI) | Markdown images in chat resolved from local paths + capability-gated agent instruction |
| [features/file-link-rendering.md](features/file-link-rendering.md)     | feature (UI) | Markdown file links in chat opened as an actionable file-tab dispatch + drag-to-split, capability-gated agent instruction |
| [features/mermaid-diagram-rendering.md](features/mermaid-diagram-rendering.md) | feature (UI) | Fenced `mermaid` code blocks in chat rendered as live diagrams, capability-gated agent instruction |
| [features/svg-diagram-rendering.md](features/svg-diagram-rendering.md) | feature (UI) | Fenced `svg` code blocks in chat rendered as a `data:` image with the theme's colours substituted in (recoloured on theme change), source toggle, drawn live while the agent writes the block (new elements fade in), capability-gated agent instruction — **built** (sprint 173; live rendering 2026-12-08; browser-checked in headless WebKit, desktop webview not run) |
| [features/composer-ui.md](features/composer-ui.md)                       | feature (UI) | Composer regions, submit/queue, autocomplete, controls, attachments, voice    |
| [features/composer-path-drop.md](features/composer-path-drop.md)         | feature (UI) | Drag a Files-tree file/folder onto the composer to insert its workspace-relative path at the caret (new composer-only path-ref drag payload) — **shipped (sprint-081)** |
| [features/feature-panels-ui.md](features/feature-panels-ui.md)           | feature (UI) | File explorer/preview, git diff/PR/review, terminal, browser, subagents track |
| [features/html-file-preview.md](features/html-file-preview.md)           | feature (UI) | HTML files previewed in a sandboxed iframe; descriptor-driven file-viewer registry; workspace-confined local asset inlining |
| [features/pdf-file-preview.md](features/pdf-file-preview.md)             | feature (UI) | PDF files rendered in place with pdf.js (lazy pages, text selection, zoom, live refresh); `pdfviewer` viewer-settings toggle, on by default |
| [features/viewer-unbound-tabs.md](features/viewer-unbound-tabs.md)       | feature (UI) | Viewer plugin tabs opened without a file and saved to a new one: host Save-As dialog, tab rebind, exclusive-create write (phase 5 of the viewer decoupling plan) |
| [features/ui-components.md](features/ui-components.md)                   | feature (UI) | Shared primitives: pressables, inputs, overlays, headers, feedback            |
| [features/conversation-fork.md](features/conversation-fork.md)           | feature      | Built 2026-12-14 (sprints 186-189). "Fork from here" creates a new, independent session (daemon branches the session file without a process, `<title> (Fork N)`, composer prefilled with the message); the in-place fork, `agent_timeline_reset` and `forkTimelineSync` are removed |
| [features/open-workspace-dialog.md](features/open-workspace-dialog.md)   | feature (UI) | Built 2026-12-14 (sprints 186-189). Fixed-size Open Workspace dialog: scrolling listing area, previous rows kept under a spinner while loading, readable path errors, seed once per open |
| [features/file-explorer-multi-select.md](features/file-explorer-multi-select.md) | feature | Built 2026-12-14 (sprints 186-189). Project panel multi-select (Ctrl/Cmd+click, Shift+click), multi-item drag, cut/copy/paste (new `file_copy_request`, `file_move_request.overwrite`), batch delete with one confirm, explorer shortcuts |
| [features/cancel-prompt-restore.md](features/cancel-prompt-restore.md)   | feature (UI) | Built 2026-12-14 (sprints 186-189). Stop / Esc Esc puts the cancelled prompt (text and images) back in the composer of the window that sent and stopped it |
| [features/session-tree-navigation.md](features/session-tree-navigation.md) | feature      | Pi `/tree` in the web app: session-tree view + in-place time-travel navigation (Phase 2 gated on an upstream `navigate_tree` Pi RPC) |
| [features/provider-usage.md](features/provider-usage.md)                 | feature (UI) | Per-provider spend/quota balances + rate-limit windows (+ small protocol amendment) |
| [features/context-compaction.md](features/context-compaction.md)         | feature      | Manual `/compact` + status-bar trigger, live `compaction` stream events (manual + auto), context-usage meter bar |
| [features/context-shake.md](features/context-shake.md)                   | feature      | Planned 2026-12-14 (sprints 190–192). "Shake": local, model-free context reduction ported from oh-my-pi, manual (daemon appends Pi `context_edit` entries) and automatic (built-in Pi extension at turn end), originals saved for recovery, new Context settings category; resume after an external edit proven |
| [features/agent-todos.md](features/agent-todos.md)                       | feature      | Daemon derives the `rpiv-todo` list (live `entry_appended`/`tool_execution_end` + session-file replay) into a typed `agent_todos_*` family (list + broadcast) + SDK — **shipped (sprint-079)** |
| [features/agent-todos-ui.md](features/agent-todos-ui.md)                 | feature (UI) | Read-only, collapsible agent todo panel above the composer in each chat pane — **shipped (sprint-080)** |
| [features/provider-auth-ui.md](features/provider-auth-ui.md)             | feature (UI) | Client SDK login-flow methods + settings dialog shell (Model Providers category), login dialog, onboarding nudge |
| [features/keyboard-shortcuts.md](features/keyboard-shortcuts.md)         | feature (UI) | Global shortcut registry, focus-scope dispatch, customizable overrides        |
| [features/localization.md](features/localization.md)                     | feature (UI) | i18next-based multi-language UI, live language switching                      |
| [features/white-label-branding.md](features/white-label-branding.md)     | feature (UI) | Build-time brand config: product name/title, accent colors, logo/icons        |
| [features/web-ui-agent-deep-link.md](features/web-ui-agent-deep-link.md) | feature (UI) | shipped (sprint-082) — Web UI `#agent=<agentId>` URL-fragment deep link: selects that agent's chat after connect + restore, coexists with `#offer=`, unknown-agent notice |
| [features/daemon-status-rpc.md](features/daemon-status-rpc.md)           | feature      | **Shipped (sprint-084/085).** `daemonObservability` flag: `daemon_status_*` (version, uptime, cpu/mem, event-loop lag, agents by status, connected clients) + 5 s subscribe push |
| [features/daemon-log-streaming.md](features/daemon-log-streaming.md)     | feature      | **Shipped (sprint-085).** `daemon_logs_subscribe/_unsubscribe` + `daemon_log_lines`: pino tap, in-memory tail ≤ 1000, minLevel filter, 200 lines/s cap with dropped counter |
| [features/agent-status-line.md](features/agent-status-line.md)           | feature (UI) | Built 2026-12-08. One status line above the composer: current activity, elapsed time, double-Esc stop, waiting-for-answer; absorbs compaction status, replaces the turn sweep |
| [features/composer-prompt-history.md](features/composer-prompt-history.md) | feature (UI) | Built 2026-12-08. ↑/↓ recall from loaded user rows, drafts persisted in `host.storage`, failed send/steer puts the text back |
| [features/timeline-copy-actions.md](features/timeline-copy-actions.md)   | feature (UI) | Built 2026-12-08. Copy on code blocks, tables (Markdown/CSV), assistant and user rows |
| [features/model-favourites.md](features/model-favourites.md)             | feature (UI) | Built 2026-12-08. Star models in the menu (listed first), Settings → Models to reorder/remove, Alt+] / Alt+[ cycle; per device |
| [features/mcp-servers.md](features/mcp-servers.md)                       | feature      | Scoped and planned 2026-12-19 (sprints 201–205), not built (grill `grills/mcp-servers.md`). Settings → MCP Servers manages Pi's built-in MCP config (`<agentDir>/mcp.json`, global only) on local and remote daemons: `mcp_servers_*` family, write-only secrets, single-flight `pi mcp list` status, hidden `pi-studio-reload`, reaper ignores MCP children, `server › tool` cards with nested codemode calls (`parentCallId`); panel OAuth sign-in deferred |

### Architecture

| Scope file                                                                     | Kind         | Description                                                                   |
| ------------------------------------------------------------------------------ | ------------ | ----------------------------------------------------------------------------- |
| [architecture/daemon-bootstrap.md](architecture/daemon-bootstrap.md)           | architecture | Daemon startup, PID lock, server id, shutdown                                 |
| [architecture/single-binary-daemon.md](architecture/single-binary-daemon.md)   | architecture | The daemon, Pi, the `skills` CLI and the CLI as one Bun-compiled executable: the build, the hidden sub-commands, the runtime seam for spawn sites, the Bun terminal backend, Pi's settings replaced in-process; the spike's measurements of 2026-11-22 — **built 2026-11-24 (sprints 139–145)** |
| [architecture/websocket-protocol.md](architecture/websocket-protocol.md)       | architecture | Wire envelopes, handshake, RPC namespacing, capability gating, compat rules   |
| [architecture/relay-e2ee.md](architecture/relay-e2ee.md)                       | architecture | Relay transport, ECDH/NaCl box encryption, pairing                            |
| [architecture/relay-protocol.md](architecture/relay-protocol.md)               | architecture | Relay protocol 2: control frames, pairing, close codes, limits, the encrypted channel (key exchange, salt and counter nonce, records) — **built (sprints 099–101, 2026-11-15)**; replaces the wire sections of `relay-e2ee.md` |
| [architecture/persistence.md](architecture/persistence.md)                     | architecture | File-based JSON stores, Zod schemas, atomic writes, all entity shapes         |
| [architecture/auth-security.md](architecture/auth-security.md)                 | architecture | Password auth, host allowlist, WebSocket Origin check, DNS rebinding, trust boundaries |
| [architecture/agent-lifecycle.md](architecture/agent-lifecycle.md)             | architecture | Lifecycle state machine, archive (soft delete), cascade                       |
| [architecture/config.md](architecture/config.md)                               | architecture | `config.json`, `pi-studio.json`, env-var precedence, provider overrides       |
| [architecture/client-app-runtime.md](architecture/client-app-runtime.md)       | architecture | Host runtime controller, session context, reconnection, platform gating       |
| [architecture/design-system.md](architecture/design-system.md)                 | architecture | Theme tokens, six theme variants, breakpoints, styling-engine rules, overlays |
| [architecture/structured-generation.md](architecture/structured-generation.md) | architecture | Daemon-side metadata generation (titles, commit messages, branch names)       |
| [architecture/viewer-plugin-system.md](architecture/viewer-plugin-system.md) | architecture | Viewer plugin contract/registry/barrel; molviewer as plugin #1 (phase 1 of the viewer decoupling plan) |
| [architecture/pi-resource-management.md](architecture/pi-resource-management.md) | architecture | Daemon backend over Pi's resolver/settings + pinned `skills` CLI: single `skills_*` family, toggle mirror, stateless preview, FIFO queue, watcher (supersedes extensions-manager Phase B) |
| [architecture/external-client-fixtures.md](architecture/external-client-fixtures.md) | architecture | Canonical JSON fixtures of every wire message external clients (Pi Studio Dashboard) consume + in-process daemon contract test; changing a fixture shape is a breaking change — **shipped (sprint-083)** |
| [architecture/workbench-package.md](architecture/workbench-package.md) | architecture | `@av-pi-studio/workbench`: the application moved out of `web-client` into a prebuilt library (whole app + shell regions), `web-client` reduced to a browser shell, `electron` target removed — **shipped (sprints 091, 092, 094, 095; released with the merge of `feat/workbench`)** |
| [architecture/workbench-host-adapter.md](architecture/workbench-host-adapter.md) | architecture | The one object a shell supplies to the workbench: storage, clipboard, dialogs, links, launch intent, transport factory, reconnect timing, file transfer, pdf.js runtime, and (sprints 103–110) HTML preview origin, daemon registry, save target; `createBrowserHost` reproduces today's behaviour — **shipped (sprint-093); extended and checked on Linux for the desktop host (sprints 103–110)** |

## 9. Cross-Cutting Conventions

- **Validation:** every wire and disk boundary parses through Zod; invalid input is rejected or
  defaulted, never trusted.
- **Protocol compatibility (always):** schemas are append-only. New fields are optional with
  defaults/transforms. Never flip optional→required, remove fields, or narrow types. A 6-month-old
  client must still parse new-daemon messages and vice versa.
- **Feature compatibility (per-feature):** new capabilities are advertised in
  `server_info.features.*`; clients detect the flag and either run the feature or show "update the
  host." No degraded fallback paths.
- **Back-compat shims** are tagged `COMPAT(name)` with version + removal date; one grep lists all
  cleanup work.
- **RPC naming:** new session RPCs use dotted namespaces with direction suffixes
  (`domain.provider.operation.request` / `.response`), correlated by `requestId`. Legacy flat names
  remain accepted.
- **Errors:** RPC failures surface as `rpc_error` correlated by `requestId`; operation timeouts are
  not treated as socket death (liveness uses the top-level `ping`/`pong` envelope).
- **Timestamps:** timeline row timestamps are canonical daemon-owned; clients must not apply local
  clock heuristics.
- **Platform gating (app):** cross-platform by default; gate with `isWeb`/`isNative`/
  `getIsElectron()`/`useIsCompactFormFactor()` or Metro file extensions. Hover only works on web.

## 10. Open Questions — TODO(verify)

- [ ] Exact set of WebSocket message types is large; sub-scopes enumerate the principal ones but
      the full union in `packages/protocol/src/messages.ts` should be cross-checked when
      reimplementing the wire layer.
- [ ] Precise capability-flag floor versions and `COMPAT(...)` removal dates change over time;
      verify against the current `ServerInfoStatusPayloadSchema` and `CLIENT_CAPS`.
- [ ] The Pi session file format / session dir is version-sensitive; verify the current layout
      against the live Pi CLI.
- [ ] Desktop milestone 6 (built 2026-11-24): the `SettingsManager` replacements, the failing-extension
      behaviour (P16), the glibc floor (2.17), the Intel macOS runner label (`macos-15-intel`) and the
      exec channel carrying the file were answered by the build; open: a macOS binary is never started
      on a real Mac in this milestone (owner's choice of proof), and the server suite never ran under
      Bun — see [features/single-binary-daemon.md § TODO(verify)](features/single-binary-daemon.md)
      and [features/desktop-ssh-daemon-install.md § TODO(verify)](features/desktop-ssh-daemon-install.md).
- [x] Replay protection within a live relay session: closed by relay protocol 2 (counter nonces,
      strict order, daemon-chosen salt; a second client no longer evicts the first) — see
      [architecture/relay-protocol.md](architecture/relay-protocol.md).
- [ ] Window-state persistence and per-window browser panes in desktop are v1-limited; confirm
      current scope before reimplementing multi-window.
- [x] Skills manager backend: whether `pi install` preserves an existing same-identity entry's
      filter arrays — see
      [architecture/pi-resource-management.md § TODO(verify)](architecture/pi-resource-management.md).
      **Resolved (sprint-077/task-001): it preserves them** — only `source` is rewritten.
- [x] Agent todos, daemon half: Pi RPC frames, `getBranch()` entries, settle ordering and nested/sub-agent
      events — see [features/agent-todos.md § TODO(verify)](features/agent-todos.md).
      **Resolved (sprint-079/task-001): verified against Pi 1.4.0 + rpiv-todo 2.15.0**; nested
      `ctx.executeTool` calls are same-session and are accepted (`parentToolCallId` is not a child list);
      Pi also emits `entry_appended` for every state change, which the adapter uses alongside
      `tool_execution_end`.
- [x] Agent todos, UI half: persistence slot (sibling localStorage record) and visual sign-off (given)
      ([features/agent-todos-ui.md](features/agent-todos-ui.md)).
- [x] Composer path drop shipped (sprint-081): `execCommand('insertText')` spike (Chromium), pane
      focus on drop and the never-focused-caret rule resolved — see
      [features/composer-path-drop.md § TODO(verify)](features/composer-path-drop.md).
- [ ] Composer path drop, still open: Firefox and Safari checks of native undo (not run; no such
      browser was available), and the `relativeToRoot` sibling-prefix bug (also affects the tree's
      *Copy Relative Path*).
- [x] Daemon `listen` default bug: `packages/server/src/daemon/main.ts` defaults `listen` to
      `0.0.0.0:6767` while `config/daemon-config.ts`, `daemon/index.ts` and the docs say
      `127.0.0.1:6767`; no password by default. Separate fix, outside the dashboard effort
      (dashboard brief D35, [daemon-monitoring-dashboard.md](../../pi-studio-dashboard/swe/grills/daemon-monitoring-dashboard.md)).
      **Decided 2026-11-13: loopback default, `daemon.listen` honoured, warn on an unprotected
      non-loopback bind (no refusal, because Docker binds `0.0.0.0`), dev daemon included.** Planned
      as sprint-087. **Shipped in sprint-087** (daemon now binds `127.0.0.1:6767` by default).
- [x] Tool-permission channel is dormant in production: `PermissionService.requestPermission` and
      `cancelPending` have no non-test caller, the Pi adapter's `getPendingPermissions()` returns
      `[]`, `interrupt_agent` does not call `cancelPending`, and the web client has no permission UI.
      Pi's questions travel on `agent_ui_*` instead ([features/extension-ui-rpc.md](features/extension-ui-rpc.md));
      the dashboard answers those (brief D36). **Decided 2026-11-13: retire the family** (daemon
      service, contract members, MCP tools, CLI `permit`; wire schemas kept unread). **Resolved: retired in sprint-086.**
- [x] Workbench packaging: katex stylesheet inlining in library mode, consumer dev-server
      pre-bundling, the form of the packed-tarball smoke consumer — **resolved in sprint-091**
      (`swe/notes/workbench-packaging-spike.md`). The public region names `PaneArea` and
      `WorkspaceShell` were kept (proposed as-is; the engineer said "proceed" on 2026-11-14 without asking for changes); see
      [architecture/workbench-package.md § TODO(verify)](architecture/workbench-package.md).
- [x] Workbench host: `window.confirm`/`alert`/`prompt` and `target="_blank"` in a Tauri webview —
      **resolved on Linux (sprint-104)** by the desktop host (native confirm/alert, in-app rename,
      `links.openExternal`); not run on macOS or Windows (`desktop/docs/platform-checks.md`).
      Drag-and-drop upload sources and StrictMode-safe host installation were resolved in
      sprint-093 — see
      [architecture/workbench-host-adapter.md § TODO(verify)](architecture/workbench-host-adapter.md).
- [ ] Desktop native host, still open after the Linux run (2026-11-20): a file dragged from the OS
      and the Upload button's picker (neither verified in the headless container), the save
      dialog's start folder, the close-time layout flush (a change in the last ~250 ms before
      closing is lost; fix proposed, not done), the preview kind on macOS and Windows (`inert`
      until measured), and everything else on macOS and Windows — the list is
      `desktop/docs/platform-checks.md`; sprint-106/task-002 waits for a person with those
      machines. Answered on Linux: the preview spike (`origin`), the clipboard, native dialogs
      from an asynchronous call, HTML5 drops, `pagehide` on reload, 1 GiB save (6.5 s, memory
      flat) — see [features/desktop-native-host.md § TODO(verify)](features/desktop-native-host.md).
- [ ] Desktop daemon registry, still open after the Linux run (2026-11-20): a real Node version
      manager (nvm, fnm, volta, Homebrew) and a launch from the macOS Dock, `wrong_key` reaching
      the client (a rotated key looked like `daemon_offline`), a slow first `daemon start` against
      the 90 s limit, daemons with another `PI_STUDIO_HOME`, WSL2, `minDaemonVersion` at first
      release, mode 0600 on macOS and Windows behaviour — sprint-111/task-002 (blocked). Answered
      on Linux: the shell environment under bash, zsh and fish, start-up files that print or take
      8 s, the first start (1.2–2.1 s) — see
      [features/desktop-daemon-registry.md § TODO(verify)](features/desktop-daemon-registry.md).
- [ ] Desktop transport bridge (built 2026-11-22, sprints 112–117; the questions below were open at planning): the benchmark's thresholds
      and frame sizes, which IPC path each webview uses, the keychain and TLS crates and their
      licences, the keychain on an unsigned macOS build, how the engine reaches the secret store
      off the owner thread, the largest frame either side sends — see
      [features/desktop-transport-bridge.md § TODO(verify)](features/desktop-transport-bridge.md).
- [ ] Desktop transfer engine (built and checked on Linux 2026-11-22, sprints 118–123): open for the
      owner — the 5 GiB upload's daemon-growth mark missed (94 MiB against 64 MiB on a fresh
      daemon's first upload, also seen on the page's path: decide whether the mark stands); the
      upload's `.pistudio-upload-<hex>.part` file shows in the explorer while an upload runs (a
      `kill -9`ed daemon's is removed at its next start); a command left pending for hours across a sleep (631 s tried); a sleep during a
      transfer, the native open dialog on macOS and Windows, and the runner scripts on macOS
      (not checked, owner's decision); where standard error goes from a desktop launch.
      `minDaemonVersion` is 0.0.127, the release this branch's merge publishes (0.0.126 went out
      from older code meanwhile) — see
      [features/desktop-transfer-engine.md § TODO(verify)](features/desktop-transfer-engine.md).
- [x] Desktop protocol follow-ups: dev-daemon coverage, buffered amount on the relay path, partial
      file after a failed upload, binary fixtures vs the dashboard — **resolved in sprint-096**. The
      water marks (1 MiB / 256 KiB / 10 ms) were chosen, not measured; relay downloads were unpaced
      until relay protocol 2, which paces them via the data socket's real `bufferedAmount` — see
      [features/desktop-client-protocol-followups.md § TODO(verify)](features/desktop-client-protocol-followups.md).
- [x] Desktop protocol follow-ups II: a second binary `Begin` fixture under one opcode passes the
      round-trip test; out-of-tree readers of `transferToken` were not checked; the agent-stream mode
      was live-checked with the mock provider only (no real Pi turn, no live relay) — see
      [features/desktop-client-protocol-followups-2.md § TODO(verify)](features/desktop-client-protocol-followups-2.md).
- [ ] Relay multi-client, still open: the 100 MiB frame-size limit is confirmed but rests on no
      measurement; S9 (outdated daemon vs stale browser tab by silence) still awaits the owner's
      confirmation (it was built as specified and checked live with the 0.0.120 SDK, not a 0.0.120
      browser tab); relay throughput was measured on loopback only; `fern check` was not run. An
      old daemon answering the relay's pings was run (8+ minutes, no redial) — see
      [features/relay-multi-client.md § TODO(verify)](features/relay-multi-client.md) and
      [architecture/relay-protocol.md § TODO(verify)](architecture/relay-protocol.md).
- [ ] Desktop onboarding (built 2026-11-30): C1 (direct and relay daemons older than the minimum keep
      connecting with a toast) awaits the owner; not yet checked: the SSH choice, the Help item end to end,
      the provider step with a credential, the release's `update-check` and the macOS/Windows runners
      (sprint 163 tasks 002 and 003 are blocked on them); `ResourceService`'s `skills_changed` after a pack
      removal; pi-molagent's repository public before the release (owner) — see
      [features/desktop-onboarding.md § TODO(verify)](features/desktop-onboarding.md),
      [features/extension-packs-settings.md § TODO(verify)](features/extension-packs-settings.md) and
      [features/molecule-viewer-default.md § TODO(verify)](features/molecule-viewer-default.md).
- [ ] Custom message rows (specified 2026-12-08): Pi's RPC `message_end` for a custom message carrying
      `details` on the wire (the 1.8.0 source sets it), and the 50-member bound of an open stack — see
      [features/custom-message-rows.md § TODO(verify)](features/custom-message-rows.md).
- [ ] Composer and timeline features (built 2026-12-08, browser-checked on Chromium): the desktop webview, Firefox and
      macOS Option, reduced motion and a narrow pane, a spreadsheet paste, drag and drop and the `F` key were not run — see
      [features/agent-status-line.md](features/agent-status-line.md),
      [features/composer-prompt-history.md](features/composer-prompt-history.md),
      [features/timeline-copy-actions.md](features/timeline-copy-actions.md) and
      [features/model-favourites.md](features/model-favourites.md) § TODO(verify).
- [ ] MCP servers (scoped 2026-12-19): `builtin:mcp` and `pi mcp` inside the single binary, `/pi-studio-reload`
      (`ctx.reload()`) safety for the daemon's extensions, the reaper's argv-tail matcher on Linux and macOS, the
      real `pi mcp list --json` output, `pi mcp logout` without credentials, `parentToolCallId` on live codemode
      calls — see [features/mcp-servers.md § TODO(verify)](features/mcp-servers.md).
- [x] Timeline figures and the managed Python (built 2026-12-10; answers in the two live-results files under
      `packages/server/docs/`, open remainders in each spec's § TODO(verify)): `-e` with a file beside the compiled binary,
      Pi's `resizeImage` inside it, the static uv build with glibc wheels, uv's limits (wheels only, parallelism,
      priority) and its memory on 1 CPU, the environment's size, file count and install time — see
      [features/timeline-figures.md § TODO(verify)](features/timeline-figures.md) and
      [features/managed-python.md § TODO(verify)](features/managed-python.md).
