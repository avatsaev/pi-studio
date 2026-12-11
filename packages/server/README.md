# `@av-pi-studio/server`

The **Pi-Studio daemon** — the long-lived server process that runs on a developer's machine and is
the heart of Pi-Studio. It supervises AI-agent processes, PTY terminals, git worktrees, and projects,
and exposes a single **WebSocket JSON+binary API** (plus a small
HTTP surface) that every client — the CLI, the web UI, and future native apps — connects to.

Your code never leaves your machine: the daemon runs locally, talks to the `pi` agent locally, and
persists all state under a local home directory.

---

## Table of contents

- [What the daemon does](#what-the-daemon-does)
- [Requirements](#requirements)
- [Install & build](#install--build)
- [Running the daemon](#running-the-daemon)
- [Configuration](#configuration)
- [The wire API](#the-wire-api)
- [Agent providers](#agent-providers)
- [Persistence](#persistence)
- [Architecture](#architecture)
- [Security model](#security-model)
- [Logging](#logging)
- [Development](#development)
- [Key invariants](#key-invariants)

---

## What the daemon does

A single daemon process owns all runtime state and mediates every operation:

- **Agents** — creates, runs, interrupts, updates, resumes, and archives AI coding-agent sessions
  through a provider-neutral interface. Streams every turn event (assistant messages, reasoning,
  tool calls, completion) to subscribed clients in real time.
- **Terminals** — spawns and multiplexes PTY processes over the same WebSocket using binary frames,
  with screen-buffer snapshots so late subscribers see the current screen.
- **Projects & git** — opens projects, tracks workspaces, runs git status/branch/diff/commit,
  manages worktrees, and integrates with the GitHub API for PRs/issues.
- **Files** — directory listing, text/binary file preview, and chunked file download by path (byte ranges, resume with `ifUnchanged`, cancel).

The daemon is **provider-agnostic**: the rest of the code only ever touches the `AgentClient` /
`AgentSession` interfaces in `src/agent/provider-contract.ts`. Two providers ship today — the real
`pi` provider and an in-process `mock`.

---

## Requirements

- **Node.js ≥ 20** (developed and tested on Node 24). ESM only (`"type": "module"`).
- **npm** with workspaces (this package lives in the Pi-Studio monorepo).
- For the real **`pi` provider**: pi *credentials* only. The `pi` CLI is bundled as a dependency
  (`@earendil-works/pi-coding-agent`) — the daemon launches `node <pkg>/<pi's declared bin> --mode
  rpc` (`dist/bundle/cli.js` as of Pi 0.84.4), so
  **no global `pi` install is required**. Provide credentials via an API key
  (`ANTHROPIC_API_KEY`, etc.) in the daemon's environment, or a configured `~/.pi/agent/auth.json`.
- The built-in **`mock` provider** needs **no credentials** and is ideal for smoke tests.

---

## Install & build

From the monorepo root:

```bash
npm install            # install all workspace deps
npm run build:server   # build this package (compiles protocol first via project refs)
```

Or build everything: `npm run build`.

The build emits `dist/`. The production entry point is `dist/daemon/main.js`, also exposed as the
`pi-studio-daemon` bin.

---

## Running the daemon

### Simplest (from monorepo root)

```bash
npm start              # builds the server, then runs the daemon in the foreground
npm run start:server   # runs the already-built daemon without rebuilding
```

Directly:

```bash
node packages/server/dist/daemon/main.js
```

On startup the daemon prints its identity and readiness:

```
pi-studio daemon listening on http://127.0.0.1:6767
  serverId: 3f2a…
  home:     /home/you/.pi-studio
  provider: pi
  ws: ready
  Press Ctrl+C to stop
```

By default the daemon:

- listens on **`127.0.0.1:6767`** (loopback only). Override with `PI_STUDIO_LISTEN` or `config.json` `daemon.listen` (env wins); for LAN access use `0.0.0.0:6767` **together with `PI_STUDIO_PASSWORD`** — a non-loopback bind without a password is **refused** (the daemon logs the reason, exits 1 and never listens)
- (**Upgrade note:** earlier builds bound `0.0.0.0` by default. To keep LAN access set `PI_STUDIO_LISTEN=0.0.0.0:6767` or `daemon.listen`, together with `PI_STUDIO_PASSWORD`.)
- stores all state under **`$PI_STUDIO_HOME`** (default **`~/.pi-studio`**)
- writes logs to **`$PI_STUDIO_HOME/logs/`**
- uses the **`pi`** provider

It runs in the foreground; **Ctrl-C** (SIGINT) or SIGTERM triggers a clean shutdown: it first stops
accepting (new connections get 503, a request on an open one gets `rpc_error` `shutting_down`), then
closes every live agent session (each limited to 7 s; a `pi` child is killed with its process tree),
kills the terminals (a shell that ignores SIGTERM gets SIGKILL after 2 s), stops the extension and
skill installs it started (their process trees are killed; an install waiting its turn is rejected),
ends the login flows and removes the half-written uploads, closes the sockets (a client that does not
answer the close frame is dropped after 1 s) and the HTTP server, and removes `pi-studio.pid`. The
whole is limited to 10 s; a step that fails or hangs is logged and the rest still run, and the PID
file is removed on every path.

### Verify it's up

```bash
curl http://127.0.0.1:6767/api/health
# → {"status":"ok","version":"<daemon version>"}
```

`/api/health` is exempt from Host-allowlist and auth checks, so it always answers.

### Updating the daemon

A connected client (workbench pill and dialog, the desktop Daemons screen, or any SDK client) can ask the
daemon to update itself with the `daemon_update_*` RPCs, gated by `server_info.features.daemonUpdate`.
The daemon checks the npm registry at start, every 6 h, and when a client connects whose last check is over
10 minutes old (`daemon.update.autoCheck`, env
`PI_STUDIO_UPDATE_AUTOCHECK`; "Check now" always works) and broadcasts every change as `daemon_update_status`.
Applying runs `npm install -g @av-pi-studio/cli@<version>`, then `pi update --extensions`, then hands over
to a detached helper that waits for the old daemon to exit (up to 30 s), starts the new version on the same
address and checks `/api/health` for the new `version`. If the new version does not start after three tries,
the helper reinstalls the previous one (`npm install -g … --prefer-offline`, so a dead registry does not
stall it) and starts that. The outcome is written to `update-result.json` and shown to clients as
`lastResult` (`updated`, `rolled_back` or `failed`); the helper logs to `$PI_STUDIO_HOME/logs/update-restart.log`.

Only a global npm install of `@av-pi-studio/cli` and the single compiled binary can update themselves (the
server sits nested under the CLI in the npm layout). Docker, a source checkout and an unknown install, a
read-only npm folder, a missing `npm` and Windows (`unsupported_platform`) report `cannot_update` with the
command to run by hand. The CLI starts the daemon
through `runDaemon` (SIGINT/SIGTERM close then exit, plus the restart hook the update needs); an embedder that
calls `startDaemon` without `onUpdateRestart` has its apply refused before anything is installed.
Live results: [`docs/daemon-update-live-results.md`](docs/daemon-update-live-results.md).

**The single binary** (`installKind: "binary"`) reads `daemon-updates/latest.json` (a GitHub release of this
repository; `PI_STUDIO_DAEMON_UPDATE_URL` replaces the address, for tests and private release channels) instead
of the npm registry. Applying downloads the archive for this system into `$PI_STUDIO_HOME/bin/tmp`, checks its
SHA-256, unpacks it into `bin/versions/<version>`, runs its `--version`, updates the extensions with the new
binary and then lets the helper point `bin/current` at it and start it; any failure leaves `current` alone, and a
new binary that does not start is rolled back. Only the executable at `$PI_STUDIO_HOME/bin/versions/<version>/pi-studio`
updates itself; a binary run from anywhere else reports `cannot_update` (`unmanaged_binary`) and names the
releases page. A version that was rolled back or failed is written to `update-skip.json`, shown as
`skippedVersion` and not offered again until a newer one appears ("Check now" still offers it). The Linux
binaries need glibc 2.17 or newer; `git` must be on the machine for `skills add owner/repo` and `pi install git:…`.

### Dev daemon

`src/daemon/dev-main.ts` is a development entry that wires only a **minimal handler subset**
(`dev-bootstrap.ts`: agent list/archive/delete, workspaces/projects listing, providers, file
read/diff — no terminals, git ops, worktrees, or relay), the mock
provider, and in-memory state, and binds `127.0.0.1:6767` (override with `PI_STUDIO_LISTEN`; non-loopback logs a no-auth warning) with developer-friendly defaults. From the root:

```bash
npm run dev:daemon
```

> `bootstrap.ts` (production) registers the **full** RPC surface — agents, terminals, git/worktrees/
> GitHub, files, rewind, optional outbound relay — with the
> real provider and disk persistence. `dev-bootstrap.ts` stays intentionally minimal for fast local
> iteration and **must never grow to duplicate that surface**; `bootstrap.ts` must never import
> `dev-bootstrap.ts` (the reverse — `dev-bootstrap.ts` importing one shared helper,
> `wrapSessionEnvelope`, from `bootstrap.ts` — is fine and is what happens today).

### Docker

A production daemon image (multi-stage, compiles the native `node-pty` addon, ships `git` + the
bundled `pi` runtime) lives at `docker/daemon.Dockerfile`, with a compose file that also runs the
relay. From the repo root:

```bash
cd docker && docker compose up --build   # daemon :6767 + relay :7000
```

`$PI_STUDIO_HOME` is `/data` (mount a volume); bind-mount your projects at `/workspace`. See
`docker/README.md` for the full env/volume/auth/security matrix.

---

## Configuration

Configuration comes from two sources, merged with **environment variables winning** over the file:

1. `$PI_STUDIO_HOME/config.json` (optional — a missing or corrupt file is treated as `{}`).
2. Environment variables (overlaid last).

### Environment variables

All optional.

| Variable | Default | Purpose |
|----------|---------|---------|
| `PI_STUDIO_HOME` | `~/.pi-studio` | State + config + logs directory |
| `PI_STUDIO_LISTEN` | `127.0.0.1:6767` | Daemon listen address (`host:port`); falls back to `config.json` `daemon.listen`, then the default |
| `PI_STUDIO_PASSWORD` | _(unset)_ | Require this password for connections (bcrypt-checked) |
| `PI_STUDIO_HOSTNAMES` | `localhost,*.localhost` | Allowed `Host` header values (comma-separated, or `true` to allow all) |
| `PI_STUDIO_DEV_ALLOWED_ORIGINS` | _(empty)_ | Developer switch: comma-separated browser `Origin`s (exact scheme+host+port) the direct WebSocket port accepts; overrides `config.json` `daemon.devAllowedOrigins`. Any other `Origin` gets `403 Origin not allowed`; requests without an `Origin` (CLI, desktop) are unaffected. Logs a `warn` at start when non-empty |
| `PI_STUDIO_SERVER_ID` | _(persisted/generated)_ | Stable server identity |
| `PI_STUDIO_RELAY_ENABLED` | `false` | Opt into the outbound relay dial (env equivalent of `daemon.relay.enabled`; `1`/`true`/`yes`/`on`) |
| `PI_STUDIO_RELAY_ENDPOINT` | _(unset)_ | Relay server to dial outbound to when `daemon.relay.enabled` (`host:port`) |
| `PI_STUDIO_RELAY_USE_TLS` | `false` | Use `wss://` for the outbound relay dial (`1`/`true`/`yes`/`on`) |
| `PI_STUDIO_RELAY_PUBLIC_ENDPOINT` | _(unset)_ | Client-facing relay address, if different from the daemon's own dial target |
| `PI_STUDIO_RELAY_PUBLIC_USE_TLS` | `false` | TLS setting for the client-facing relay address (independent of the outbound dial) |
| `PI_STUDIO_APP_BASE_URL` | `https://app.molagent.ai` | Pairing link origin (`daemon pair`) — set to your own web-client URL for self-hosted/local pairing |
| `PI_STUDIO_UPDATE_AUTOCHECK` | `true` | Daemon self-update checks (`daemon.update.autoCheck`): `false`/`0` means no check at start and no 6 h timer; "Check now" still works. Env wins over `config.json` |
| `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES` | `20` | Minutes without activity after which an agent's Pi process is closed (`agents.idleTimeoutMinutes`); its next prompt resumes it. `0` never closes; a value that is not a number ≥ 0 is ignored. An agent whose Pi process has child processes, or still holds a queued message, is never closed. Env wins over `config.json` |
| `PI_STUDIO_INSTALL_KIND` | _(detected)_ | `npm-global`, `docker`, `source`, `binary` or `unknown`; wins over detection and decides whether the daemon can update itself. The Docker image sets `docker`. The compiled single binary is detected as `binary` without it |
| `PI_STUDIO_DAEMON_UPDATE_URL` | `https://github.com/avatsaev/pi-studio/releases/download/daemon-updates/latest.json` | Where a single-binary daemon reads the newest release; for tests and private release channels |
| `PI_STUDIO_DEV_UPDATE` | _(unset)_ | Dev daemon only: `available`, `cannot`, `fail` or `rollback` scripts the update flow with no npm |

> Literal IP addresses always pass the Host allowlist, so binding `0.0.0.0` (opt-in) and connecting via the
> server's IP needs no extra config. To reach the daemon by **hostname**, add it to
> `PI_STUDIO_HOSTNAMES`.

Example — isolated home, custom port, password:

```bash
PI_STUDIO_HOME=/tmp/pi-studio-dev \
PI_STUDIO_LISTEN=127.0.0.1:6790 \
PI_STUDIO_PASSWORD=hunter2 \
node packages/server/dist/daemon/main.js
```

### `config.json`

The persisted config is validated by a Zod schema (`src/config/daemon-config.ts`) with sane
defaults and `.passthrough()` tolerance for unknown/future keys. Notable sections:

```json
{
  "version": 1,
  "daemon": {
    "listen": "127.0.0.1:6767",
    "hostnames": ["localhost", "*.localhost"],
    "auth": { "password": "$2b$…bcrypt-hash…" },
    "relay": { "enabled": false, "endpoint": "relay-host:7000", "useTls": false }
  },
  "agents": {
    "providers": {
      "pi": { "command": ["/abs/path/to/pi", "--mode", "rpc"] }
    }
  }
}
```

To use a **different `pi` binary** than the bundled one, set
`agents.providers.pi.command` to an absolute path as shown above. `agents.providers` accepts only
the `pi` key; any other key fails config load.

**Relay (opt-in, off by default):** with `daemon.relay.enabled: true`, the daemon dials outbound
to the `endpoint` (a self-hosted `@av-pi-studio/relay` server) after the WS server is up, so remote
clients can reach it without an inbound port. It keeps one **control socket** registered under a
**deterministic** rendezvous session id derived from its own persistent public key
(`deriveRelaySessionId`, `@av-pi-studio/relay`), so a pairing link printed once
(`pi-studio daemon pair`) keeps working across relay drops and restarts. A dropped control socket
is redialed with backoff (1 s doubling to 30 s, ±20 %); a relay that never answers the registration
within 10 s speaks an older protocol, and the daemon logs that the relay must be updated. See
`@av-pi-studio/relay`'s README for running a relay (`pi-studio-relay` bin / `pi-studio relay
start`). Direct WebSocket connections are completely unaffected either way — the relay only adds
an additional connection path.

Each client that opens the pairing link gets its **own** daemon connection: the relay asks the
daemon over the control socket to open a data socket for it, and the two run their own E2EE
handshake, `hello` and daemon-side `Session`. Several clients (up to 32) can be connected at once
and none replaces another; closing one disposes only its session. Terminal I/O and file-transfer
chunks work over a relay connection like over a direct one (the channel carries text and binary
application messages as encrypted binary frames; see `@av-pi-studio/relay`'s README § Wire
protocol), and file downloads are paced on the connection's queue, so no daemon or web-client
feature is direct-connection-only. A daemon on this version needs a protocol-2 relay (and clients
on protocol 2): older relays and clients cannot connect.

---

## The wire API

All communication rides a **single WebSocket connection** per client.

### Text frames — JSON envelopes discriminated by `type`

- `hello` (Client→Server, first frame) — handshake with `clientId`, `clientType`
  (`mobile`/`browser`/`cli`/`mcp`), `protocolVersion`, optional `capabilities` and `platform`. A
  connection receives `agent_stream` frames only for the agents it subscribed to
  (`agent_stream_subscribe_request`, which answers with the newest page of the agent's timeline).
- `status` (Server→Client) — `server_info` payload sent right after a successful hello.
- `ping` / `pong` — **JSON** liveness (not RFC 6455 ping, which browsers/RN can't send). Separately,
  the daemon sends an RFC 6455 ping to every direct socket every 30 s and closes one that showed no
  life (a pong or any frame) for two intervals; browsers, `ws` and tungstenite answer by themselves.
  A client that stops reading is cut off too: a session whose send queue passes 16 MiB is closed
  (1013, "send queue full") and terminated, and the client reconnects.
- `session` — the envelope wrapping every RPC request/response/broadcast (`{ type: "session",
  message }`).
- `rpc_error` — a correlated error response (carries the originating `requestId`).

A non-`hello` first frame closes the socket. RPC names follow a dotted convention —
`domain.provider.operation.direction` (e.g. `checkout.github.set_auto_merge.request`); legacy flat names
are accepted via aliases but never generated.

### Binary frames — terminal + file transfer

Layout: `[1-byte opcode][1-byte slot][payload]`. The `slot` (0–255) demultiplexes multiple
terminals over the one connection. Codecs use `Uint8Array` (not Node `Buffer`) so they run
unchanged in browsers and React Native. **File downloads** also ride binary frames: a client sends
`file_download_request { path, offset?, length?, ifUnchanged? }`, gets a `file_download_response` (with the file's
size) first, then `Begin → Chunk* → End`; `file_download_cancel_request { stream }` stops one
(`Error` `cancelled`). Advertised as `fileDownloadRanges`. Uploads consume the same frame format.

### HTTP surface

The HTTP server is intentionally minimal: it answers `GET /api/health` and nothing else.

| Route | Auth | Purpose |
|-------|------|---------|
| `GET /api/health` | none | Liveness — `{ "status": "ok", "version": "<daemon version>" }` |
| _other paths_ | none | `404` (after the Host-allowlist check, `403` on mismatch) |

The response carries no CORS headers.

The **schemas are the single source of truth** and are **append-only**: new fields are optional,
types are never narrowed, and fields/discriminants are never removed — so an older daemon can always
decode data written by a newer one. They live in `@av-pi-studio/protocol`.

---

## Agent providers

The daemon resolves a provider id string to an `AgentClient` via the `ProviderRegistry`. The only
surface the rest of the daemon depends on is `src/agent/provider-contract.ts`:

- `AgentClient.createSession(config, ctx)` → `AgentSession`
- `AgentSession.run(prompt, opts)` — start a turn; events emitted via `subscribe(handler)`
- `AgentSession.startTurn(prompt, opts)` — fire-and-forget turn start, returns `{ turnId }`
- `AgentSession.interrupt()` / `close()` / `update(patch)`
- `AgentSession.importSession(...)` — resume a provider-native session by its handle
- `RunOptions.images` carries `ImageAttachment[]` (wire shape `{ mimeType?, data? }`, base64); the
  provider translates it into its native prompt-image format at the boundary.

### `pi` (real)

- Spawns `pi --mode rpc` (bundled, or a configured `command`) and speaks **strict JSONL RPC** over
  stdin/stdout (`PiRpcTransport`).
- `event-mapper.ts` maps raw Pi events (`assistant_message`, `tool_call`, `turn_completed`, …) into
  the normalized `AgentStreamEvent` stream.
- Discovers models via the top-level `get_available_models` RPC (no scratch session).
- **Prompt images:** `startTurn` converts the wire shape `{ mimeType, data }` into Pi's
  `ImageContent` shape `{ type: "image", data, mimeType }` before the `prompt` RPC.
- **Resuming a session** (`resumeSession`, used by the lazy resume-on-send path and by
  `importSession`) spawns a fresh `pi --mode rpc` process, then issues `switch_session` to load
  the persisted JSONL file into it — RPC mode has no CLI flag to preload a session at spawn, only
  this RPC command.
- A literal `~` in `cwd` is expanded to the home directory before spawning.
- A missing/unresolvable `pi` surfaces as a clean `rpc_error` ("Pi provider unavailable…") rather
  than crashing the daemon.

### `mock` (in-process)

Emits synthetic events on a small timer loop. No credentials. Used for smoke tests and CI.

---

## Persistence

All state lives under `$PI_STUDIO_HOME/`. Every write goes through `AtomicStore`
(write-to-temp-then-rename) for crash safety.

```
config.json                      Daemon config (password hash, provider overrides, relay, …)
pi-studio.pid                    PID of the running daemon (removed on a clean shutdown when it still names that process)
update-result.json               Written by the update restart helper once the new daemon answers; read once and removed (`lastResult`), at the start or within 30 s after it
server-id                        Stable server identity (plain UUID via randomUUID())
daemon-keypair.json              Persistent Curve25519 keypair (pairing / outbound relay E2EE)
logs/                            Rotating NDJSON log files (pino)
logs/update-restart.log            The update restart helper's own log
agents/
  <sanitized-cwd>/
    <agentId>.json               Agent record (status, config, timeline seq, labels, …)
projects/projects.json           Project registry
projects/workspaces.json         Workspace registry
```

All entity schemas use `.passthrough()` and optional fields — unknown/future fields from a newer
daemon load silently, so there is no migration framework to maintain.

---

## Architecture

```
src/
  daemon/
    main.ts             Production entry: parse env, wire bootstrap.ts, listen, handle signals.
    dev-main.ts         Dev entry: wires dev-bootstrap.ts (all features, LAN bind).
    bootstrap.ts        Production handler wiring (full RPC surface, real provider, disk state).
    dev-bootstrap.ts    Dev handler wiring (local testing only).

  agent/                Agent lifecycle, provider registry, timeline.
    agent-manager.ts    Single source of truth for agent state + FSM + persistence + broadcast.
    agent-service.ts    RPC handler wiring for agent operations.
    provider-contract.ts  AgentClient / AgentSession interfaces (the ONLY provider surface).
    provider-registry.ts  Register/resolve AgentClient by provider id.
    timeline-store.ts   Append/page/cursor the agent event log.
    providers/pi/       Real Pi provider (spawn, JSONL transport, event mapper).
    providers/mock/     In-process synthetic provider.

  ws/                   WebSocket server, per-connection Session, HandlerRegistry + frame router.
  http/                 HTTP server (/api/health, downloads), Host allowlist.
  auth/                 PasswordAuth (bcrypt + WS subprotocol bearer token).
  config/               DaemonConfig (env + config.json merge) and per-project config.
  persistence/          Zod entity schemas, JSON stores, AtomicStore.
  terminal/             TerminalManager (PTY lifecycle, slot mux, snapshot, binary broadcast).
  projects/             Workspaces, projects, git ops, worktrees, GitHub.
  files/                File explorer + chunked download/upload transfer.
  logging/              Pino logger factory.
  util/                 Concurrency helpers.
```

### Lifecycle FSM

`AgentManager` enforces `initializing → idle ↔ running → error → closed`, plus the shortcut
`initializing → running` (a created agent's first prompt). Every transition persists the record
**and** broadcasts `agent_update` to subscribers; any other field (title, labels,
config) goes through `updateRecord(id, patch)`, which persists but leaves broadcasting to the RPC
call site. Archiving soft-deletes (sets `archivedAt`). On startup, persisted records are
rehydrated with no live session re-attached; any record still stuck at `running`/`initializing`
(daemon killed mid-turn) is reconciled back to `idle` since neither status is valid without a
session — `interrupt_agent` applies the same reconciliation as a second line of defense.

An agent that did nothing for the idle period (20 minutes by default, `agents.idleTimeoutMinutes`; env
`PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES`, `0` never closes) loses its Pi process: nothing is broadcast and its status does
not change, and its next prompt resumes it from the saved session file, the state every agent is in after a daemon
restart (what lives only in the Pi process is lost: the model name and session figures show again once it runs; the
thinking level does not). The sweep runs once a minute, so a process closes between the period and one minute after it. Running,
compacting, starting and dialog-waiting agents, agents holding a message Pi Studio queued (after a Stop the queue survives in Pi; a closed process would lose it), and agents whose Pi process has child processes (`pgrep -P`; an MCP
server, an extension's helper), are never closed, and nothing is closed where `pgrep` is missing. An agent's in-memory timeline that nobody watches (no stream
subscriber, no live session) is dropped after 10 idle minutes and rebuilt from the session file on the next read;
`list_agents_response` carries `hasHistory` so a client knows whether an agent has a conversation without fetching it.

For a deeper subsystem reference, see [`AGENTS.md`](AGENTS.md) in this package and the specs under
[`swe/`](../../swe/).

---

## Security model

- **Host-header allowlist** (`src/http/host-allowlist.ts`) rejects requests whose `Host` isn't
  allowed — DNS-rebinding protection. Literal IPs always pass; `localhost`/`*.localhost` are always
  allowed; add hostnames via `PI_STUDIO_HOSTNAMES`.
- **Password auth** (`src/auth/password-auth.ts`) — optional. When a password is configured it is
  bcrypt-checked against either a `password` query param on the WS upgrade URL or a
  `pi-studio-bearer.<base64(password)>` WS subprotocol. An unset password allows all connections
  (fine for a trusted localhost-only setup; set one before exposing the daemon beyond a trusted
  network).
- **RPC timeouts are operation-level**, never socket death — an `rpcTimeoutMs` expiry yields an
  `rpc_error`, it does not close or reconnect the WebSocket.

---

## Logging

The daemon logs its full operational lifecycle through one `pino` logger created in the bootstrap
(`src/logging/logger.ts`): startup (home, config, serverId), agent recovery, WS client
connect/disconnect (with close code + duration), upgrade/auth rejections, every RPC (at `debug`,
with duration; failures at `warn`), agent create/turn lifecycle (prompt *sizes*, never contents),
terminal open/kill/exit, `pi` provider process spawn/exit, and relay events (control socket connected/registered/closed with the next redial delay, replaced, outdated relay, ignored dials, data-socket close).

Output goes to **stdout always** — pretty on a TTY, NDJSON otherwise (so `docker logs` /
journald / PM2 work out of the box) — **plus** a rotating NDJSON file under
`$PI_STUDIO_HOME/logs/` in production (both destinations, never either/or). Level comes from
`PI_STUDIO_LOG_LEVEL` (`trace`|`debug`|`info`|`warn`|`error`|`fatal`|`silent`, default `info`);
`debug` adds per-RPC request lines, `trace` is the most verbose.

---

## Development

```bash
npx vitest run packages/server           # run this package's Vitest suite
npm run typecheck                        # tsc -b across all packages
npm run lint                             # oxlint
npm run fmt:check                        # oxfmt --check
```

Tests are co-located as `*.test.ts` next to their source. Provider tests inject stub transports;
persistence tests use temporary directories; WebSocket tests use in-memory session stubs. Avoid
real wall-clock timers in tests — await real completion signals instead.

---

## Key invariants

1. **`provider-contract.ts` is the only provider surface.** Never import `providers/pi/` or
   `providers/mock/` from outside `agent/`.
2. **Handler registration is explicit.** Register handlers in `bootstrap.ts`/`dev-bootstrap.ts`, not
   via auto-discovery.
3. **Agent status changes only via `AgentManager` transitions** — never mutate a record directly.
4. **All entity + wire schemas use `.passthrough()` and optional fields** — newer data must load on
   older daemons.
5. **The wire protocol is append-only.** Never remove or narrow a field, never change a discriminant.
6. **`bootstrap.ts` must never import `dev-bootstrap.ts`.** (The reverse — `dev-bootstrap.ts`
   importing the shared `wrapSessionEnvelope` helper from `bootstrap.ts` — is fine and is what
   happens today.)
7. **Binary frame codecs are cross-platform** (`Uint8Array`, no Node `Buffer`).
8. **`~` in `cwd` is expanded server-side** before it reaches a provider.

