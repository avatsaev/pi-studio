<p align="center">
  <img src="assets/icon.svg" alt="Pi-Studio icon" width="128">
</p>

# `@av-pi-studio/cli`

Pi-Studio's job is to drive [Pi](https://pi.dev) — the terminal coding agent by Earendil — locally
or remotely, through a long-lived daemon that manages agent processes, terminals, and git
worktrees. Three clients talk to that daemon: the desktop app
([download](https://github.com/avatsaev/pi-studio/releases/latest); it installs its own daemon and needs
no CLI), this CLI, and a browser client. `pi-studio` is the command line for servers, scripts and the
terminal: it starts the daemon and drives agents:

```bash
pi-studio daemon start   # start (or find) a local daemon, print a pairing QR
```

<p align="center">
  <img src="assets/screenshots/chat-workspace.webp" alt="Pi-Studio web UI — an agent reading, editing, and running shell commands, each as its own tool-call card" width="850">
</p>

---

## Install

```bash
npm install -g @av-pi-studio/cli
```

This exposes the `pi-studio` binary on your `PATH`. Without a global install, run it via:

```bash
npx @av-pi-studio/cli [options] [command] [args]
```

No Node or npm on the machine? Every release also publishes `pi-studio` as one executable per system (macOS
arm64 and x64, Linux x64 and arm64) on the `daemon-v<version>` releases of this repository: the CLI, the daemon,
Pi and the `skills` CLI together. The Linux ones need glibc 2.17 or newer (CentOS 7 works; Alpine does not).
`git` must be on the machine for `skills add owner/repo` and `pi install git:…`, with either install. The desktop
app downloads this binary by itself, so it does not need the CLI installed.

## Quick start

```bash
# log in to a model provider (the `pi` provider needs one before it can run a turn)
pi-studio auth login

# start a local daemon (if one isn't already running) and print a pairing QR code
pi-studio daemon start
# ...or stay in the terminal: run an agent, list it, attach to stream live output
pi-studio agent run --provider pi/claude-3-5-sonnet "implement user authentication"
pi-studio agent ls
pi-studio agent attach <agentId>

# target a remote daemon instead of the local one
pi-studio --host workstation.local:6767 agent ls
```

Run `pi-studio --help` (or `<command> --help`) for the full command tree.

## The web UI

The browser UI is not served by the CLI; use the desktop app or the hosted web client.

The hero shot above is real: every tool call an agent makes (read/edit/write/shell) renders as its
own card, with live diff stats, right in the chat.

Review what it changed without leaving the tab — a full diff view, line by line:

<p align="center">
  <img src="assets/screenshots/git-diff.webp" alt="Pi-Studio web UI — git changes diff view" width="850">
</p>

Split the workspace into multiple panes — chat next to a live terminal (backed by `node-pty`), a
file, or another session — and the layout persists across reloads:

<p align="center">
  <img src="assets/screenshots/split-panes.webp" alt="Pi-Studio web UI — split panes with chat and a live terminal side by side" width="850">
</p>

Every file opens with full syntax highlighting:

<p align="center">
  <img src="assets/screenshots/code-viewer.webp" alt="Pi-Studio web UI — syntax-highlighted code viewer" width="850">
</p>

## Global options

| Flag                    | Description                                                                                                                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-H, --host <host>`     | Daemon target — bare `host:port`, or a URL with a `ws://`/`wss://` or `http://`/`https://` scheme (e.g. `workstation.local:6767`, `https://box.local:6767`)                                                                       |
| `--password <password>` | Password for a password-protected daemon                                                                                                                                                                                          |
| `--home <dir>`          | Override `$PI_STUDIO_HOME` (used for the client-id store)                                                                                                                                                                         |
| `--pi-home <dir>`       | Override `$PI_STUDIO_PI_HOME` — the bundled Pi CLI's own `.pi` config dir. Selects the `auth.json` the `auth` group reads/writes, and is forwarded to a locally-spawned daemon and to `pi-studio pi`. Must precede the subcommand |
| `--json`                | Render command output as JSON instead of a table                                                                                                                                                                                  |
| `-v, --version`         | Print the installed CLI version and exit                                                                                                                                                                                          |

**Connection resolution**: `--host host:port` → `ws://host:port`; a `ws://`/`wss://` URL is used
as-is; `http://`/`https://` are accepted for familiarity and mapped to `ws://`/`wss://` (the daemon
is an HTTP server that upgrades to WebSocket on the same port); `wss://`/`https://` imply TLS. With
no `--host`, the CLI targets `ws://127.0.0.1:6767`.

**Default action** (no subcommand):

- `pi-studio <path>` — open that path as a project on the daemon.
- `pi-studio` (bare) — ensure a local daemon is running, then print a pairing QR code.

## Command tree

### `agent`

| Command                                              | Description                                    |
| ---------------------------------------------------- | ----------------------------------------------- |
| `agent run --provider pi/<model> "prompt" [--no-wait] [--timeout <seconds>]` | Create an agent, run the first turn and wait for it |
| `agent ls`                                           | List all agents                                |
| `agent attach <agentId>`                             | Stream an agent's live events                  |
| `agent send <agentId> "prompt" [--no-wait] [--timeout <seconds>]` | Send a follow-up prompt and wait for the turn |
| `agent steer <agentId> "message"`                    | Steer a running turn (after current tool calls) |
| `agent follow-up <agentId> "message"`                | Queue a message for after the agent stops      |
| `agent stop <agentId>`                               | Interrupt the current turn                     |
| `agent wait <agentId> [--timeout <seconds>]`         | Wait for the agent's turn to end (exit 0 when idle) |
| `agent logs <agentId> [-n <limit>]`                  | Print paged timeline history                   |
| `agent inspect <agentId>`                            | Print the full agent record                    |
| `agent update <agentId>`                             | Update model/thinking/title                    |
| `agent archive <agentId>`                            | Soft-delete                                    |
| `agent delete <agentId>`                             | Hard delete                                    |
| `agent reload <agentId>`                             | Resume a closed session                        |
| `agent import <sessionRef>`                          | Import a provider-native session by handle     |

`run`, `ls`, `attach`, `logs`, `send`, and `steer` also work without the `agent` prefix
(`pi-studio ls`, `pi-studio run …`).

`run`, `send` and `wait` follow the turn: `run` and `send` print the agent id at once, then wait for
the turn to end and exit 0 when the agent goes idle, non-zero when the turn failed (the reason goes to
stderr), the agent is closed, `--timeout <seconds>` runs out, or you press Ctrl-C (which only stops
waiting; the turn keeps running). `--no-wait` returns as soon as the daemon accepted the prompt.
With `--json` they print exactly one line at the end: `{"agentId", "status", "error"?}` (`status` is
`idle`, `error` or `closed`; a timeout or Ctrl-C gives `{"agentId", "error": "timeout"}` /
`"interrupted"`; `--no-wait` gives `{"agentId"}`). The answer text is not printed: use `agent logs`
or `agent attach`. `agent attach <agentId> --until-idle` also exits non-zero when the turn failed; `attach` exits non-zero with an error line for an unknown agent. A failed turn's reason comes from the agent's timeline.

Session management mirrors Pi's own slash commands — `agent session` (/session), `compact`,
`new-session`, `resume-session`, `fork`, `fork-messages`, `clone`, `name`, `export`, `model`,
`cycle-model`, `last-message`, and `commands` (list extensions/prompts/skills); run
`pi-studio agent --help` for the full set.

Provider spec parsing (`--provider`): `pi/claude-3-5-sonnet` → provider `pi`, model
`claude-3-5-sonnet`; bare `pi` → provider only; `mock` → the credential-free mock provider.

### `auth`

| Command                                                           | Description                                                                                                           |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `auth login [provider] [--type api_key\|oauth] [--api-key <key>]` | Log in to a model provider. With no arguments, pick one interactively; `--api-key` is the headless path               |
| `auth status [--json]`                                            | Show which providers are configured, how (api key / oauth), and from where (stored credential vs. an ambient env var) |
| `auth logout <provider>`                                          | Remove a stored credential. Idempotent, and tells you when an ambient env var still configures the provider           |

The `pi` provider needs a model-provider credential before it can run a turn. This is the
supported way to supply one — no hand-editing Pi's `auth.json`, no hunting for `/login` inside
`pi-studio pi`'s interactive TUI:

```bash
pi-studio auth login                          # interactive: filter the provider list, pick, enter key
pi-studio auth login openai --api-key sk-...  # headless — for scripts, CI, Dockerfiles
pi-studio auth status
```

**Local and daemon-free** — unlike every other group here, `auth` never opens a WebSocket. It
writes Pi's own credential store at `<piHome>/agent/auth.json` (see `--pi-home`), which is the
exact file the daemon's spawned agents read, so a credential you add here is picked up on the next
agent spawn with no daemon restart. Interactive prompts need a TTY; use `--api-key` with an
explicit provider for non-interactive setups. Secrets are never echoed, and the store is written
`0600`.

### `daemon`

| Command                    | Description                                                                     |
| -------------------------- | -------------------------------------------------------------------------------- |
| `daemon start`             | Spawn a local daemon if one isn't already running, then print a pairing QR      |
| `daemon stop`              | Send SIGTERM to the local daemon and wait up to 10 s for it to exit             |
| `daemon restart`           | Stop (waiting for the old process to exit), then start the local daemon        |
| `daemon status`            | Print health + PID                                                              |
| `daemon set-password <pw>` | Bcrypt-hash a password into `$PI_STUDIO_HOME/config.json`                       |
| `daemon pair`              | Print the pairing URL/QR for an already-running daemon                          |
| `daemon rotate-key`        | Mint a fresh pairing keypair — revokes every previously issued pairing link/QR |

`pi-studio onboard` (top-level) is an alias for `daemon start`'s behavior, and bare `pi-studio`
does the same thing.

With the global `--json` flag, `daemon start`, `restart`, `pair` and `stop` each print exactly one
line of JSON and nothing else (no QR): `start`/`restart` →
`{"up":true,"started":true|false,"host","port","pairingUrl","relay"}` (failure:
`{"up":false,"host","port","error":"not_healthy"}`, `"error":"unprotected_bind"` (a non-loopback `-H` host and no password: nothing is spawned), `"error":"config_unreadable"` (`config.json` is damaged or fails its schema: nothing is spawned or stopped, and the file is left as it is; `daemon pair` and `extensions list --local` refuse the same way, and `daemon set-password` refuses a file that is not valid JSON), or `"error":"no_keypair"` with `up:true` when
the daemon is healthy but has no key file yet), `pair` → `{"pairingUrl","relay"}` (failure
`{"error":"no_keypair"}`), `stop` → `{"stopped":true|false}`. Failures exit non-zero. `relay` is the
relay endpoint the link routes through, or `null`. `pairingUrl` is a credential on relay links.

### `relay`

| Command                               | Description                                                          |
| ------------------------------------- | -------------------------------------------------------------------- |
| `relay start [--listen <host:port>]`  | Spawn a local relay server (default `0.0.0.0:7000`), wait for health |
| `relay stop`                          | Send SIGTERM to the local relay                                      |
| `relay status [--listen <host:port>]` | Print up/down for the relay at that address                          |

A self-hosted, zero-knowledge relay (`@av-pi-studio/relay`) that lets a client reach a daemon
behind a firewall/NAT — the daemon dials out to it; see that package's README for the full
picture. Runs as its own managed process, entirely decoupled from daemon lifecycle: point a
daemon at it via `daemon.relay.endpoint` in `config.json` (`PI_STUDIO_RELAY_ENDPOINT` env), not
through this command.

### `pi`

| Command        | Description                                                              |
| -------------- | ------------------------------------------------------------------------ |
| `pi [args...]` | Run the embedded Pi coding-agent CLI, forwarding every argument verbatim |

A pure pass-through proxy to the exact `pi` binary bundled inside
`@earendil-works/pi-coding-agent` (the same one the daemon spawns) — so `pi-studio pi ...` is a
drop-in replacement for a globally-installed `pi`, with none of its flags, subcommands, or
interactive TUI reimplemented. `pi-studio pi` alone launches the interactive TUI, exactly like
bare `pi` (fullscreen by default since Pi 1.0.0 — `pi-studio pi --tui-mode regular`, or
`"tuiMode": "regular"` in Pi's `settings.json`, keeps the terminal's normal scrollback);
`pi-studio pi -p "prompt"` runs non-interactively. `--pi-home` (global option, must
come before `pi` on the command line) redirects the bundled CLI's `.pi` config dir, same as it
does for a locally-spawned daemon. Falls back to a global `pi` on `$PATH` if the bundled
dependency isn't installed. Never touches the daemon or the wire protocol.

### `extensions`

| Command                        | Description                                                                                         |
| ------------------------------ | --------------------------------------------------------------------------------------------------- |
| `extensions list [--local]`    | Table of every extension pack with its entries and statuses; a pack that is off is marked `(off)`   |
| `extensions select [packs...]` | Replace the selected packs (`core` is always on), then sync: installs the new ones, removes dropped ones |
| `extensions sync`              | Sync now without changing the selection; removes nothing (only a deselection removes)              |

```bash
pi-studio extensions list
pi-studio extensions select science     # switch the Science pack on and install it
pi-studio extensions select             # switch it off again: Pi Studio removes what it installed
```

`list` shows `science (off)` for a pack that is not selected, with its entries as `off` (package absent) or
`still installed` (package still in Pi's `settings.json`). `list --local` reads the same data in-process
without a daemon (`pi-studio --pi-home <dir> extensions list --local`).

`select` and `sync` print what the run did: `installed N of M recommended extensions`, `removed N`, one
`kept <source> (<pack>): changed by you` line per package you changed by hand (it is left installed), and one
`✗` line per failure (a failed removal reads `✗ remove <source> (<pack>): <reason> — <message>`). Exit code
`0` on `ok`/`noop`; non-zero otherwise, including a failed removal.

### `update`

| Command            | Description                                                            |
| ------------------ | ---------------------------------------------------------------------- |
| `update [--check]` | Self-update to the latest `@av-pi-studio/cli` version published on npm |

Shells out to the same `npm install -g @av-pi-studio/cli@<version>` path used to install the CLI
in the first place (see Install above), so it respects your npm config (registry mirrors, auth,
proxies) instead of reimplementing a registry client. `--check` reports whether an update is
available without installing anything.

After a successful install, a local daemon that answers at `--host` is restarted on the same
address and `daemon restarted: <version>` is printed. No running daemon means nothing is started;
a failed restart exits non-zero (the install stays).

The single-binary `pi-studio` updates the same way without npm: it reads
`https://github.com/avatsaev/pi-studio/releases/download/daemon-updates/latest.json`, installs the newer
version into `$PI_STUDIO_HOME/bin/versions/<version>`, points `bin/current` at it, restarts a running local
daemon from it and then removes the older version folders (the new and the previous one stay). A binary that
is not `$PI_STUDIO_HOME/bin/versions/<version>/pi-studio`, or whose `bin` folder is not writable, does not
update itself and prints the releases page instead. `PI_STUDIO_DAEMON_UPDATE_URL` replaces the manifest
address; it is for tests and self-hosted mirrors and is never set by a release.

A daemon installed this way can also be updated from a connected client: the web UI's "Daemon X" pill
installs inside the daemon and restarts it itself, without this command, while the desktop app's Daemons
screen runs this command (over SSH as `pi-studio -H 127.0.0.1:<port> update`, so the restart targets that
host's daemon) and then starts the daemon. `daemon stop` and `daemon restart` wait up to 15 s for the old
process to exit and report `still_running` if it does not.

### Feature groups

`terminal`, `provider`, and `worktree` are sibling top-level
command groups (there is no `feature` wrapper, and no `project` group — opening a project is the
top-level `open <path>` command shown above):

| Group      | Commands                                                                                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `terminal` | `ls`, `create [--workspace] [--cwd]`, `capture <slot>`, `send-keys <slot> <data>`, `kill <slot>`                                                            |
| `provider` | `ls`, `models <providerId>`                                                                                                                                 |
| `worktree` | `create <name> [--workspace]`, `ls`, `archive <name>`                                                                                                       |

## Using it as a library

The CLI's building blocks are also exported for programmatic use:

```ts
import { withDaemon } from "@av-pi-studio/cli";

await withDaemon(ctx, opts, async (daemonClient) => {
  // daemonClient is a connected @av-pi-studio/client DaemonClient
});
```

`withDaemon` resolves the target URL from `--host`/defaults, connects, runs your callback, then
disconnects — handling `RpcError`s and connection failures with clean stderr output and non-zero
exit codes along the way.

## How it talks to the daemon

The CLI process never runs daemon/relay code in-process — it only speaks the WebSocket API to
drive an existing daemon. It resolves `@av-pi-studio/server`'s/`@av-pi-studio/relay/server`'s
absolute module URL via `import.meta.resolve` (never `await import()`) purely to bake that URL
into a detached `node -e` subprocess it spawns for `daemon start`/`relay start` — see
`daemon-control.ts`'s `subprocessStarter` and `relay-control.ts`'s `subprocessRelayStarter`. A
stable per-machine `clientId` is generated on first use and stored at
`$PI_STUDIO_HOME/client-id`; `clientType` is always `"cli"`.

## Development

```bash
npx vitest run packages/cli
```

Tests cover command parsing, provider-spec parsing, stream-event formatting, the daemon-control
state machine, output rendering, pairing-URL construction, and the `auth` group (path resolution,
prompt/notify rendering, login/status/logout orchestration) — all against an injected `CliContext`
(stub output sink + mock `DaemonRuntime`, fake `AuthRuntime` and terminal I/O), never a real
spawned daemon and never a real credential store.

### Single binary

`npm run build && npm run build:binary -- --target linux-x64` (also `linux-arm64`, `darwin-arm64`,
`darwin-x64`) compiles the whole CLI, the daemon, the relay, Pi and `skills` into one `pi-studio`
executable with Bun, and writes `dist-binary/pi-studio-<version>-<target>/` plus its `.tar.gz`. The
folder also holds a `bun` script and Pi's runtime assets, so
it can be moved anywhere and needs no Node. macOS targets are ad-hoc signed only when built on
macOS. `scripts/binary-container-check.sh` runs the main commands from an unpacked folder in a
Node-less Docker container.

## License

MIT
