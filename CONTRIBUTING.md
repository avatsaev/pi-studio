# Contributing to Pi-Studio

Developer setup, running the daemon, the web UI and the desktop app from a checkout, tests, working
with a coding agent, and the monorepo layout. For using Pi-Studio as an end user, see
[`README.md`](README.md) and [`packages/cli/README.md`](packages/cli/README.md).

## Running from source

To work on Pi-Studio itself, use a checkout:

### Requirements

- **Node.js ≥ 22.20** (developed on Node 24)
- **npm** (workspaces)
- For the real `pi` provider: **pi credentials** only — the `pi` CLI itself is bundled as a dependency
  (`@earendil-works/pi-coding-agent`), so no global install is needed. Set an API key
  (`ANTHROPIC_API_KEY`, etc.) or configure `~/.pi/agent/auth.json`. A built-in `mock` provider works
  with no credentials at all.

### Install & build

```bash
npm install
npm run build          # builds all workspace packages in dependency order (protocol → … → cli)
```

You can also build just the daemon:

```bash
npm run build:server
```

### Start the daemon (server)

The daemon is the server. The simplest way to start it:

```bash
npm start              # builds the server, then starts the daemon in the foreground
```

`npm start` runs `build:server` first and then launches the daemon. If the server is already built,
start it directly without rebuilding:

```bash
npm run start:server   # node packages/server/dist/daemon/main.js
```

By default the production daemon:

- listens on **`127.0.0.1:6767`** (override with `PI_STUDIO_LISTEN`; an address beyond loopback is
  refused unless a password is set)
- stores all state under **`$PI_STUDIO_HOME`** (default **`~/.pi-studio`**)
- writes rotating NDJSON logs to **`$PI_STUDIO_HOME/logs/`**
- writes a PID lock at **`$PI_STUDIO_HOME/pi-studio.pid`**
- generates a persistent Curve25519 keypair at **`$PI_STUDIO_HOME/daemon-keypair.json`** (used for
  relay pairing; see [Relay](README.md#optional-e2ee-relay-reaching-a-daemon-behind-natfirewall))
- registers the **full** RPC surface (agents, terminals, git/worktrees, projects, files,
  providers) — this is the real daemon (`bootstrap.ts`), not a stub

It runs in the foreground; press **Ctrl-C** (SIGINT) or send SIGTERM to shut down cleanly (the PID
lock is released and the HTTP/WS servers close).

### Verify it's running

```bash
curl http://127.0.0.1:6767/api/health
# → {"status":"ok","version":"<daemon version>"}
```

`GET /api/health` is exempt from the Host-header allowlist and password auth.

### Configuration (environment variables)

All are optional; the daemon also reads `$PI_STUDIO_HOME/config.json`. The variables and their
defaults are listed once, in [Daemon configuration](README.md#daemon-configuration) in the README
(the full list, with the developer switches, is in [`AGENTS.md`](AGENTS.md)).

Example — run on a different port with a password and an isolated home:

```bash
PI_STUDIO_HOME=/tmp/pi-studio-dev \
PI_STUDIO_LISTEN=127.0.0.1:6790 \
PI_STUDIO_PASSWORD=hunter2 \
npm run start:server
```

### Drive it from the CLI (without installing it)

From a checkout you can run the CLI through the workspace bin instead of a global install — this is
what the CLI README's `pi-studio` commands map to:

```bash
# log in to a model provider (the `pi` provider needs one — see [The `pi` provider](README.md#the-pi-provider) in the README)
node packages/cli/dist/cli.js auth login

# start a local daemon (if one isn't already running) and print a pairing QR code
node packages/cli/dist/cli.js daemon start

# report daemon health / stop it
node packages/cli/dist/cli.js daemon status
node packages/cli/dist/cli.js daemon stop

# set a daemon password (bcrypt-hashed into config.json; enforced on next start)
node packages/cli/dist/cli.js daemon set-password hunter2

# revoke every pairing link/QR ever issued (e.g. one leaked) — mints a fresh keypair and restarts
node packages/cli/dist/cli.js daemon rotate-key
```

> Tip: `npm link` inside `packages/cli` (or installing the package) exposes the `pi-studio` binary on
> your `PATH` so you can run `pi-studio daemon start` directly.

Once a daemon is running, drive agents:

```bash
node packages/cli/dist/cli.js run --provider pi/<model> "implement user authentication"
node packages/cli/dist/cli.js ls                 # list agents
node packages/cli/dist/cli.js attach <agentId>   # stream the live timeline
node packages/cli/dist/cli.js --host workstation.local:6767 ls   # target a remote daemon
```

Run `node packages/cli/dist/cli.js --help` for the full command tree (`agent` and its aliases
`run`/`ls`/`attach`/`logs`/`send`/`steer`, `auth`, `daemon`, `extensions`, `terminal`, `provider`,
`worktree`, `relay`, `pi`, `update`).

### Web UI dev server

`@av-pi-studio/web-client` is the production browser shell: a thin Vite 6 app that renders
`@av-pi-studio/workbench` (the React 19 application shown in the README's screenshots) with a
browser host. The UI code lives in `packages/workbench`; both are resolved from source, so edits
there hot-reload. It talks to the daemon only through the `@av-pi-studio/client` SDK (never a raw
WebSocket).
For UI work, run it under Vite with hot reload:

```bash
# run the dev daemon (mock provider, no credentials) in one terminal
npm run dev:daemon

# run the Vite dev server in another
npm run dev -w packages/web-client        # http://localhost:5173
```

The dev page has no address or password field: it connects by itself to the Vite server's
`/daemon-ws` proxy, which forwards to the daemon at `127.0.0.1:6767`. When another daemon already
owns that port, start the dev daemon elsewhere (`PI_STUDIO_LISTEN=127.0.0.1:6790 npm run dev:daemon`)
and point the proxy at it (`PI_STUDIO_DAEMON_PORT=6790`, also `PI_STUDIO_DAEMON_HOST`). Keep the page
on port 5173: the dev daemon accepts a browser only from `http://localhost:5173` and
`http://127.0.0.1:5173`. To build the static bundle: `npm run build:web-client` (emits
`packages/web-client/dist/web`).

> `npm run dev:daemon` runs `dev-main.js` → `dev-bootstrap.ts`, a **reduced** dev daemon (mock
> provider, in-memory state, a subset of the handlers that includes terminals and file transfer) for
> iterating on the UI without credentials. It is **not** the production daemon — `npm start` /
> `main.ts` / `bootstrap.ts` is. To put the dev page in front of the production daemon (a real Pi),
> start that daemon with `PI_STUDIO_DEV_ALLOWED_ORIGINS=http://localhost:5173`.

### Desktop app

`desktop/` is a Cargo workspace (Tauri 2) with its own rules and its own gate. Its window renders the
same `packages/workbench` source, so most UI work can be done in the browser as above. To run the
app itself: `npm run app` in `desktop/apps/pistudiodesktop`. Read
[`desktop/AGENTS.md`](desktop/AGENTS.md) first, then
[`desktop/docs/development.md`](desktop/docs/development.md) and
[`desktop/docs/contributing.md`](desktop/docs/contributing.md).

## Tests, lint, typecheck

```bash
npm test            # run the full test suite (Vitest)
npm run typecheck   # tsc -b across all packages
npm run lint        # oxlint
npm run fmt:check   # oxfmt --check
```

Per-package tests run with `npx vitest run packages/<pkg>` (this repo has no vitest
`--project` workspace config). Format only the files you changed (`npx oxfmt <files>`), not the
whole repository.

These root commands skip `desktop/`. A change under `desktop/` is checked there:

```bash
cd desktop && cargo fmt --all && cargo xtask ci
```

## Working with a coding agent

If you develop with a coding agent (Pi, Claude Code, Codex or another), use the **av-swe** skill for
the work. The project is planned and built with it: the specifications and the sprint plan under
[`swe/`](swe/) are in its layout, and [`swe/av-swe.config.json`](swe/av-swe.config.json) holds this
project's settings (the gates, where the specifications live, how parallel tasks share the working
tree). An agent that follows the skill plans a change the way the rest of the project was planned
and leaves the same trail.

Install it once:

```bash
npx skills add avatsaev/av-swe-skill
```

Then ask the agent for the step you are at:

| Step | What it produces |
| --- | --- |
| `av-swe grill <idea>` | The decisions behind a rough idea (edge cases, what it touches, non-goals), in `swe/grills/` |
| `av-swe scope` | A specification in `swe/features/` or `swe/architecture/`, linked from `swe/MAIN-SCOPE.md` |
| `av-swe plan` | A sprint of small tasks in `swe/sprints/sprint-NNN-<name>/`, and its entry in `swe/sprints/PLAN.md` |
| `av-swe implement <sprint>` | The code. Each task moves `backlog/` → `in_progress/` → `done/` with a summary; a task is never done with a failing build or failing tests |
| `av-swe status`, `av-swe validate` | Where the plan stands, and whether it is consistent |

Commit the specification, the sprint folder and the task summaries with the code they describe.

The agent must also read [`AGENTS.md`](AGENTS.md) and the `AGENTS.md` of each package it changes
(`desktop/AGENTS.md` for the app): they hold the invariants. A change that alters what one of them or
a `README.md` says updates that file in the same change.

## Pull requests

Every push to `main` publishes a release (npm, the daemon binaries and, when the app is affected, the
desktop installers), so a change goes through a pull request. Before opening one:

- the checks above pass, for the root and, when `desktop/` or a package the app builds from changed
  (workbench, ui-library, client, relay, protocol), for the desktop;
- a bug fix comes with a test that fails without it;
- each change a user sees has a changelog fragment in `changes/` (format in
  [`changes/README.md`](changes/README.md)); a pull request that changes nothing a user sees gets the
  label `no-changelog` instead;
- the documentation the change makes untrue is updated.

Do not change the version in `packages/*/package.json`: the release computes it. Contributions are
accepted under the project's [MIT licence](LICENSE).

## Project layout

```
packages/
  protocol/    wire schemas + shared protocol types (zero workspace deps)
  client/      low-level daemon WS driver + PiStudioClient SDK facade
  server/      the daemon (agents, terminals, git, projects, relay transport)
  cli/         pi-studio terminal client + local daemon/relay lifecycle control
  relay/       relay protocol 2 (standalone relay server, E2EE channel primitives shared by daemon and client)
  web-client/  browser shell: renders the workbench, ships the static SPA
  ui-library/  React design system (primitives, themes, tokens)
  workbench/   the client application as a library (web-client and the desktop app consume it)
  ui-gallery/  private gallery app that renders the built ui-library
desktop/   Pi Studio Desktop: a Cargo workspace (Tauri) with its own gate; see desktop/AGENTS.md
swe/       specifications + the sprint implementation plan (av-swe layout)
docker/    Dockerfiles + compose for the daemon, relay and web UI
changes/   changelog fragments, one per user-visible change; the release notes are made from them
fern/      the user-facing docs site
scripts/   release, publish and single-binary build scripts
```

Compile-time dependency graph:

```
protocol  ─────────────────────────────► (no workspace deps)
relay     ─────────────────────────────► (no workspace deps)
client    ──────► protocol, relay
server    ──────► protocol, relay
cli       ──────► protocol, client, relay, server  (server: to start the daemon, not to import its runtime)
ui-library ─────────────────────────────► (no workspace deps)
workbench ──────► protocol, client, ui-library
web-client──────► protocol, client, ui-library, workbench
ui-gallery──────► ui-library
```

The detailed specifications live under [`swe/`](swe/) —
[`MAIN-SCOPE.md`](swe/MAIN-SCOPE.md) is the entry point. Each package also has its own
`README.md` and `AGENTS.md`.
