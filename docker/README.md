# Running Pi-Studio in Docker

One image, built from local monorepo source:

| Image | Package | Base | Contents |
|---|---|---|---|
| `pi-studio-daemon` | `@av-pi-studio/server` | `node:22-bookworm-slim` | daemon + compiled `node-pty` + `git` + bundled `pi` runtime |

The daemon binds `0.0.0.0`, is driven by environment variables, and shuts down cleanly on
`SIGTERM`. No source changes are needed to containerize it.

## Quick start (compose)

```bash
cd docker
PI_STUDIO_PASSWORD=choose-a-password docker compose up --build   # the password is required
```

This starts the daemon (`:6767`). It listens on `0.0.0.0` inside the container, so it
**refuses to start without
`PI_STUDIO_PASSWORD`** (compose fails with "set PI_STUDIO_PASSWORD" if it is unset). Then:

```bash
# drive it from the CLI, direct to the daemon port, with the password
pi-studio --host http://localhost:6767 --password "$PI_STUDIO_PASSWORD" ls
# health probes
curl http://localhost:6767/api/health   # → {"status":"ok","version":"<daemon version>"}
```

The desktop app and the CLI connect to the daemon port directly, with the password. The daemon
refuses any browser WebSocket (an upgrade that carries an `Origin`).

Compose knobs (env vars, all optional):

| Var | Default | Effect |
|---|---|---|
| `PI_STUDIO_DAEMON_PORT` | `6767` | Host port mapped to the daemon |
| `PI_STUDIO_PASSWORD` | **required** | Connection password (bcrypt-checked); the daemon refuses a network bind without it |
| `PI_STUDIO_INSTALL_GH` | `false` | Bundle the GitHub CLI (`gh`) into the daemon image |
| `ANTHROPIC_API_KEY` | _(unset)_ | pi provider credential (see [pi auth](#pi-provider-auth)) |

## Building the image directly

```bash
# from the repo root (build context MUST be the root — workspace deps resolve there)
docker build -f docker/daemon.Dockerfile -t pi-studio-daemon .

# with the GitHub CLI included:
docker build -f docker/daemon.Dockerfile --build-arg INSTALL_GH=true -t pi-studio-daemon .
```

> **Full release pipeline**: `npm run release` (`scripts/release.sh`) chains npm publish + this
> Docker build/push into one command, tagged consistently. See root `AGENTS.md`.

## Building + pushing to Docker Hub

`scripts/docker-publish.sh` (`npm run docker:publish`) builds the image from local source, then
tags and pushes it to `avatsaev/pi-studio-daemon`.

```bash
npm run docker:publish                    # build + push :latest
npm run docker:publish -- --tag 0.0.12    # also tag + push :0.0.12 alongside :latest
npm run docker:publish -- --dry-run       # build, skip the push
npm run docker:publish -- --no-build      # push the existing local image as-is
npm run docker:publish -- --install-gh    # bundle the GitHub CLI into the image
```

Requires `docker login` with push access to that repo first.

## Running without compose

```bash
docker run -d --name pi-studio-daemon \
  -p 6767:6767 \
  -e PI_STUDIO_PASSWORD=hunter2 \
  -e ANTHROPIC_API_KEY=sk-ant-... \
  -v pi-studio-data:/data \
  -v /abs/path/to/projects:/workspace \
  pi-studio-daemon
```

| Env | Default | Purpose |
|---|---|---|
| `PI_STUDIO_LISTEN` | `0.0.0.0:6767` | Bind address (the container sets it explicitly — the daemon's own default is loopback, which is unreachable from outside the container). A non-loopback bind **requires** `PI_STUDIO_PASSWORD`: the daemon refuses to start without it |
| `PI_STUDIO_INSTALL_KIND` | `docker` | Set by the image: the daemon never updates itself in a container; replace the image instead |
| `PI_STUDIO_HOME` | `/data` | State dir (mount a volume here) |
| `PI_STUDIO_PASSWORD` | **required** | Connection password |
| `PI_STUDIO_LOG_LEVEL` | `info` | pino level; `debug` adds per-RPC request lines |

A client that asks the container's daemon to update gets `cannot_update` with the command
`docker compose pull && docker compose up -d`; nothing is installed inside the container.

The daemon logs its full lifecycle to stdout as NDJSON (startup, client connect/disconnect, agent
create/turn lifecycle, terminal open/exit, `pi` process spawn/exit), so
`docker logs -f pi-studio-daemon` works out of the box; a rotating copy also lands in
`/data/logs/` on the data volume.

## Volumes

- **`/data`** (`PI_STUDIO_HOME`) — persistent daemon state: agent records,
  `server-id`, `pi-studio.pid`, `logs/`, the `projects/` registries, and
  `extensions-state.json` (preinstalled-extensions sync bookkeeping), `figures/` (figures the agents
  showed) and, with the Science pack selected, `python/` (its managed Python, about 350 MB). Use a named
  volume so agents, projects, extensions-sync history and the Python survive restarts.
- **`/workspace`** — bind-mount the host directories your agents operate on. Agents spawn their
  provider process (and terminals, git, worktrees) in these `cwd`s, so the paths you open via the
  client (e.g. `pi-studio open /workspace/my-repo`) must exist inside the container.
- **Preinstalled-extensions sync and `PI_STUDIO_HOME` vs. the pi-home**: the bundled `pi`'s own
  config dir (`~/.pi/agent`, holding `settings.json` — where recommended extensions actually get
  installed) is **separate** from `/data`/`PI_STUDIO_HOME` unless `daemon.piHome` /
  `PI_STUDIO_PI_HOME` redirects it under `/data` too. Neither is volume-mounted by this compose
  setup out of the box, so **every container recreate starts from a fresh pi-home**: sync sees no
  prior `extensions-state.json` entry for that pi-home and re-offers the full `core` set —
  harmless (idempotent `pi install`), but means the extension set is reinstalled on every
  recreate rather than persisted. To persist it, point `daemon.piHome` (or `PI_STUDIO_PI_HOME`) at
  a path under `/data` and keep the existing `/data` volume mounted.

## pi provider auth

The `pi` CLI is bundled in the image, but it still needs credentials. Either:

- set **`ANTHROPIC_API_KEY`** (or another provider key) in the daemon's environment, or
- mount your host credentials read-only — uncomment the `auth.json` line in `docker-compose.yml`:
  `- "${HOME}/.pi/agent/auth.json:/home/node/.pi/agent/auth.json:ro"`.

Without credentials the `pi` provider surfaces a clean `rpc_error`; the built-in **`mock`** provider
works with no credentials for smoke tests.

## Security notes

- The daemon port is a plain WebSocket endpoint: it requires `PI_STUDIO_PASSWORD` on a
  network bind, refuses browser upgrades, and should still be kept off untrusted networks. TLS
  (`wss`/`https`) is expected to be terminated by a reverse proxy in
  front of the daemon; the container itself speaks plaintext HTTP.
- The image runs as the non-root `node` user.
- `GET /api/health` is exempt from auth/host checks for probes.
