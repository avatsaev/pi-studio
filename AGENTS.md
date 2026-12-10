# Pi-Studio — Root AGENTS.md

> **Coding-agent orientation for the whole monorepo.**
> Read this file first, then open the per-package `AGENTS.md` for the area you are working in.

---

## What this project is

Pi-Studio is a **self-hosted, local-first system** for running and controlling the **Pi** AI coding
agent. A long-lived **daemon** process runs on a developer's machine, manages agent processes,
PTY terminals, git worktrees, and projects, and exposes a
**WebSocket JSON+binary API**. Clients — a CLI and web browser UI today, native mobile/desktop
apps in later sprints — connect to the daemon to observe and drive agents.

Your code never leaves your machine.

---

## Monorepo layout

```
packages/
  protocol/    Wire schemas (Zod), binary frame codecs, capability flags — zero runtime deps except zod.
  client/      Low-level WS driver (DaemonClient) + PiStudioClient SDK facade.
  server/      The daemon: agents, terminals, git, projects, WS/HTTP, persistence.
  cli/         pi-studio terminal client + local daemon lifecycle control (commander).
               It is also released as one compiled binary (`pi-studio`: CLI, daemon, Pi and the `skills` CLI, no Node
               needed; `npm run build:binary`, `npm run test:binary`; `swe/architecture/single-binary-daemon.md`).
  relay/       Relay protocol 2: standalone relay server (control/data/client sockets, pairing, limits) + E2EE channel (Curve25519 ECDH + NaCl box) shared by daemon + client.
  web-client/  The browser shell: a thin Vite SPA rendering `@av-pi-studio/workbench` with a browser host (`main.tsx`,
               build-time brand title/favicon override, pdf.js worker, `vite.config.ts`). Ships only the prebuilt
               static SPA (`dist/web`) that the Docker image serves. See packages/web-client/AGENTS.md.
  ui-library/  `@av-pi-studio/ui-library` — publishable React design system extracted from web-client: primitives,
               theme/tokens/appearance (`ThemeBoundary`), accent-only brand injection, breakpoints, toast/announcer
               stores; one prebuilt `dist/styles.css` + opt-in `reset.css`. See packages/ui-library/AGENTS.md.
  workbench/   `@av-pi-studio/workbench` — the client application as a library (connection, sessions, chat/timeline,
               composer, files and viewers, git, terminals, settings incl. Appearance (themes, window zoom); split panes with per-pane tab strips, persisted per
               workspace; `#agent=<id>` deep links; drag a Files-tree entry onto the composer to insert its path), consumed
               by web-client and the desktop app (`desktop/`) through one `WorkbenchHost` object
               (`swe/architecture/workbench-package.md`, `workbench-host-adapter.md`). Public API: shell components, three
               hooks, `createBrowserHost`; entries `.`, `./styles.css`, `./fonts.css`, `./vite`. See packages/workbench/README.md.
  ui-gallery/  Private (never published/deployed) Vite+React gallery app that consumes the BUILT ui-library `dist`
               through its package `exports`; theme switcher + a section per primitive family.

desktop/            Pi Studio Desktop: a Cargo workspace (Tauri app, crates, xtask) with its own rules
                    (desktop/AGENTS.md) and its own gate (`cargo xtask ci`, run inside desktop/). Its web frontend,
                    desktop/apps/pistudiodesktop, is a private npm workspace of this repository (dependencies in
                    the root package-lock.json; never published; not in scripts/publish.sh). The root lint, fmt,
                    test, typecheck and build commands skip desktop/; a push that touches only desktop/ does not
                    publish npm (`paths-ignore` in release.yml) and runs desktop-ci.yml instead. Its installers are
                    built and released by desktop-release.yml (see § Release & production deployment). Its window renders
                    `@av-pi-studio/workbench` from source (Vite aliases to packages/*/src, like web-client) with
                    a desktop host (the browser host with storage, dialogs, links, save-to-disk, the window's zoom, the HTML preview,
                    the daemon registry and, for every entry (local, direct, relay or SSH), the transport backed by Rust: Rust
                    opens the daemon's socket (a dial, the relay's encrypted channel, or a channel of an SSH connection to the
                    host) and the page's own WebSocket reaches it through a single-use loopback proxy; no pairing link or
                    other secret reaches the page; the Upload button's native file dialog and
                    saves to disk run in Rust, on a second connection of its own, through the transfer engine in
                    `crates/transfer`, and `--transfers page` turns that off), so desktop-ci.yml
                    also runs when workbench, ui-library, client, relay or protocol change; its Rust crates
                    (`model`, `store`, `secrets`, `engine`, `shell`, `net`, `transfer`, `relay`, `ssh`) hold the daemon registry, the settings,
                    the stored workbench state, the command registry, the secret store (OS keychain, else a 0600
                    file; no secret in daemons.json) and the sockets, and run this machine's daemon from the `pi-studio` binary
                    the app downloads and checks once the person chooses "This machine" in the onboarding, or on first use on an existing install (`crates/install`; pinned in `desktop/daemon-pin.json`, compiled in;
                    no CLI to install) or a remote SSH host's (the app sends the same binary over the SSH session). Milestones 1 to 4 are built; milestones 1 to 3 were checked on Linux
                    (milestone 3 on 2026-11-22); on macOS and Windows only the automated
                    checks of milestones 1 and 2 have run, and milestones 3 and 4 are not checked there (desktop/docs/platform-checks.md). The app's
                    `minDaemonVersion` is 0.0.143, the release that carries the generic `tool` tool-call kind and the `custom_message` event (0.0.141 added agent stream subscriptions: a daemon sends `agent_stream` only to subscribers). Milestone 5, the
                    app's own self-update (the Tauri updater plug-in; update files signed with the key of the GitHub
                    environment `desktop-release`; the `release` job of desktop-release.yml publishes and offers a build; the `update-check` job runs in pull requests only),
                    is built and was checked live on Linux and in a pull request's run on all three systems; the first
                    publishing run follows the merge. Milestone 6, the daemon as one compiled binary the app installs
                    locally and over SSH, and the optional command-line tool install from the daemon's Settings, is built.
                    The first-launch onboarding (welcome, Coding or Scientist, where the daemon runs, optional provider;
                    nothing downloads before the choice; `--onboarding` forces it in a scripted run) is built (sprints 159-163),
                    checked on Linux; macOS and Windows runs are pending (desktop/docs/platform-checks.md).
swe/                Technical specifications (MAIN-SCOPE.md is the entry point).
specs/              Additional spec documents.
docs/               Monorepo-wide documentation (build layering, validation conventions, agent
                    stream events). Server architecture docs live in `packages/server/docs/`.
docker/             Dockerfiles + compose for the daemon, relay, and web UI (see docker/README.md).
fern/               User-facing docs site (Fern): docs.yml navigation + MDX pages (install, CLI, web UI,
                    daemon config, relay, Docker). Preview `cd fern && fern docs dev`; validate
                    `fern check`. Content mirrors README.md / packages/cli/README.md / docker/README.md —
                    update both when user-facing behavior changes.
changes/            Changelog fragments: one file per user-visible change, added in its pull request
                    (`type`, `products: desktop|daemon`, a sentence for users; format in changes/README.md).
                    The release notes are rendered from them (§ Release, "Release notes").
```

### Dependency graph (compile-time, from each package's `package.json`)

```
protocol    ─────────────────────────────────────────► (no workspace deps)
relay       ─────────────────────────────────────────► (no workspace deps)
client      ──────► protocol, relay
server      ──────► protocol, relay
cli         ──────► protocol, client, relay, server
web-client  ──────► protocol, client, ui-library, workbench   (devDependencies, bundled into the SPA)
ui-library  ──────► (no workspace deps)
workbench   ──────► protocol, client, ui-library
ui-gallery  ──────► ui-library
```

`cli` depends on `server` primarily NOT to import its runtime code, but to
(a) resolve `@av-pi-studio/server`'s/`@av-pi-studio/relay/server`'s absolute module URL via
`import.meta.resolve` for spawning a detached daemon/relay subprocess. One narrow, deliberate
exception: `pi-studio extensions list --local` (sprint-057/task-005) imports `server`'s pure
extension-planning modules (`extensions/index.ts`'s `curated-packs`/`sync-planner`/
`extensions-state`, plus `daemon-config.ts`'s `loadConfig`) in-process, to run the same read-only
planner a connected daemon runs — no daemon lifecycle, no WS server, no `pi` process spawn. See
`packages/cli/AGENTS.md`'s Invariants section for the full boundary (also covers the pre-existing
auth-engine exception).

`protocol` is the single shared contract; nothing below it imports from above. `ui-library` is the
shared UI contract (no workspace deps); web-client resolves it, and `workbench`, from source through
Vite aliases; `ui-library`, `workbench` and `web-client` are private (never published to npm).

The daemon's self-update is proven end to end by `scripts/daemon-update-check/` (a real `npm i -g` in
containers against a local verdaccio registry, never the real one; recipe in its README, dated
results in `packages/server/docs/daemon-update-live-results.md`). Run it from a clean worktree after
changes to `packages/server/src/update/`, the daemon's shutdown or the CLI's start/stop. The single
binary's update path has its own: `scripts/binary-update-check/` (a Node-less container, a local HTTP
release channel; `build:binary` takes `--version`/`--out-dir` for it).
The ordered, bounded shutdown (`daemon/shutdown.ts`, 10 s) was stopped live under load (a running Pi turn, a
terminal, an install in flight, a client that stopped reading): `daemon stop` took 1.5 s, 3.1 s with a
terminal that ignores SIGTERM and SIGHUP, and left no process and no PID file; a second SIGTERM exits 1 at
once (the PID file stays, stale); a second daemon on the port exits 1 and leaves the first's PID file
untouched; requests during the stop get `shutting_down` (same results file, 2026-11-25).
What Pi, the `skills` CLI, an OAuth login and older glibc do inside the single binary (a Node-less
container; real agent turn, `pi install`, a failing extension) was checked live; results are in
`packages/server/docs/binary-live-results.md`.

---

## Tech stack

| Concern | Choice |
|---------|--------|
| Language | TypeScript 7 (ESM, `"type": "module"`) |
| Runtime | Node.js ≥ 22.20 (Node 24 in active development) |
| Single binary | Bun (`bun` 1.4.5, a root dev dependency; `bun build --compile` in `scripts/build-binary.mjs`) compiles the CLI, daemon, Pi and the `skills` CLI into one `pi-studio` executable for linux-x64, linux-arm64, darwin-arm64 and darwin-x64. The Linux ones need glibc ≥ 2.17 (seen live: CentOS 7 runs it, 2.12 does not; Alpine is not supported). Node stays the development and npm runtime |
| Build | `tsc -b` per package; root `npm run build` chains them in dependency order |
| Testing | Vitest (`npm test` at root) |
| Lint | oxlint (`npm run lint`) |
| Format | oxfmt (`npm run fmt`) |
| Schema validation | Zod 3 |
| WS library | `ws` (server), native `WebSocket` / injected transport (client) |
| Agent runtime | `@earendil-works/pi-coding-agent` (bundles `pi --mode rpc`, the `pi` provider spawns it) — ranged `^1.8.0`, see § Pi dependency posture |
| Agent Skills CLI | `skills` (vercel-labs, **exact-pinned** in `packages/server`; spawned, never imported — `resolveSkillsCli()` reads its own `bin`). 1.7.x needs Node ≥ 22.20, which is why the repo floor is 22.20 (Pi 1.8.0 alone needs 22.19). `remove` is spawned **without `-a`**; `add` needs the source **before** `-s` |
| PTY | `node-pty` |
| Terminal emulation | `@xterm/headless` |
| Logging | `pino` + `pino-pretty` + `rotating-file-stream` |
| CLI framework | `commander` |
| Interactive terminal prompts | `@inquirer/prompts` (cli only — `auth login` picker/masked input; lazy-imported) |
| QR codes | `qrcode` |
| Auth | `bcryptjs` (password hashing), `tweetnacl` (keypair for relay pairing) |
| Molecular structure viewer | `@molviewer/core` (workbench only — molecule/crystal file viewer, lazy-loaded `vendor-molviewer` chunk) |
| PDF viewer | `pdfjs-dist` (workbench — PDF file viewer; the worker comes from the host and the cmaps/fonts/wasm/ICC data from the workbench's `./vite` plugin, shipped under `dist/web/pdfjs/`) |

---

## Pi dependency posture

`@earendil-works/pi-coding-agent` is ranged **`^1.8.0`** in `packages/server` and `packages/cli`
(kept identical — the CLI resolves the same bundled binary the daemon spawns).

Pi is 1.x, so ordinary semver applies: the caret accepts Pi's minor and patch releases and stops at
the next major, where Pi now puts breaking changes. Through 0.x this file carried an explicit
`>=0.85.1 <1.0.0` range instead (npm's caret pins a `0.x` range to patches only); that workaround
is obsolete — do not reintroduce it, and in particular note that its `<1.0.0` cap is what kept the
repo off Pi 1.x. The range is not the whole story: `package-lock.json` is committed, so a plain
`npm install` keeps whatever version the lock resolved. Picking up a newer Pi within the range is
an explicit `npm update @earendil-works/pi-coding-agent` (or `npm install
@earendil-works/pi-coding-agent@^1.x -w packages/server -w packages/cli`) plus a committed lockfile.

The daemon relies on RPC surface added during the 0.86–1.1 line, so `agents.providers.pi.command`
overrides must point at a Pi **≥ 1.1.0** too: `runSlashPrompt` reads the `prompt` ack's
`data.disposition` (Pi ≥ 0.99.0) to tell an inline extension command from a started run, and the
event mapper reads `agent_settled.aborted` (Pi ≥ 1.1.0). The `^1.8.0` floor is not an RPC
requirement — it matches the tested version, so a global `npm install -g @av-pi-studio/cli` (which
ignores the repo lockfile) cannot resolve an older Pi than the one tested. It includes 1.4.0's
compaction fixes (`/compact <instructions>` honoured across split turns, summaries no longer capped
by a fixed output limit) and 1.5–1.8's RPC fixes (linear-time line reading for large frames,
shutdown cleanup that a SIGTERM no longer cuts off, so an OAuth refresh in flight is saved). Pi
ships no `npm-shrinkwrap.json` (since 1.0.1), but since 1.3.0 it pins its own `@earendil-works/*`
dependencies to exact versions, so a global install gets a coherent Pi dependency set; the repo
lockfile pins them too.

Two consequences for anyone touching the Pi integration:

- **Never hardcode a path inside the Pi package.** Pi relocated its `bin` from `dist/cli.js` to
  `dist/bundle/cli.js` in 0.84.4. `resolveBundledPiCli()`
  (`packages/server/src/agent/providers/pi/rpc-transport.ts`) therefore reads the dependency's own
  `package.json` `bin.pi`, falling back to the two known entrypoints; a test asserts the resolved
  path equals the declared `bin` so a future relocation fails loudly instead of silently degrading
  to a global `pi` on `$PATH`.
- **Six places deliberately mirror Pi internals or its curated extensions** and must be re-checked after a Pi
  or extension bump, since
  none is importable: `providers/pi/thinking-levels.ts` (mirrors pi-ai's
  `getSupportedThinkingLevels` + its 7-level ladder), `extensions/pi-source.ts`'s
  `splitGitRef` (mirrors Pi's `splitRef`), `runtime/pi-overrides.ts` (sprint-139; the single binary
  replaces `SettingsManager.getNpmCommand` and filters `DefaultPackageManager.resolve()`'s package
  list in-process — checked at 1.8.0 inside a compiled binary by
  `packages/server/scripts/pi-overrides-proof/run.sh`), `resources/toggle-patterns.ts` (mirrors the
  skill enable/disable pattern derivation of `ResourceList` in
  `dist/modes/interactive/components/config-selector.js`, so a Settings → Skills toggle writes
  exactly what `pi config` writes; differential-tested at 1.4.0 against Pi's own component; at 1.8.0
  the component's diff touches only display paths and its internal selection key),
  `providers/pi/todos.ts` (sprint-079; mirrors **`@juicesharp/rpiv-todo`**'s `isTaskDetails`/
  `replayFromBranch`, its `todo` tool name and `rpiv-todo-state` entry type — verified at rpiv-todo
  2.15.0 on Pi 1.4.0 — so it is re-checked on an **rpiv-todo** bump too: the curated pack source is
  unpinned, so it can drift without a repo change, and drift fails closed to an unchanged or empty
  list; it also depends on Pi's `entry_appended`/`tool_execution_end` frame shapes), and the
  workbench's `features/questionnaire/rpiv-walker.ts` (sprint 172; mirrors
  **`@juicesharp/rpiv-ask-user-question`**'s RPC walker — `rpc-fallback.ts` dialog titles, option lines and
  reply parsing, `tool/types.ts` arguments, `tool/response-envelope.ts` result `details` — and is
  re-checked on an **rpiv-ask-user-question** bump: the `core` pack's source is unpinned, so it can change
  without a repo change, and drift fails closed to the ordinary tool card and ask cards; checked live
  against rpiv-ask-user-question 2.16.0 on Pi 1.8.0, `packages/server/docs/questionnaire-form-live-results.md`.
  The mock provider's `#ask` walk, `providers/mock/ask-script.ts`, is a test-side copy of the same source and
  moves with it).
  The first two were re-verified at 1.8.0: `splitRef` and pi-ai's
  `getSupportedThinkingLevels` (+ `EXTENDED_THINKING_LEVELS`) are unchanged since 0.85.1, where
  `deriveThinkingLevels` was differential-tested against Pi's own `get_available_thinking_levels`
  across all 199 models Pi reported — zero mismatches. `resources/pi-sdk.ts` is the single
  importer of the Pi SDK symbols `SettingsManager`, `DefaultPackageManager` and
  `loadSkillsFromDir` — re-check those exports and `DefaultPackageManager.resolve()`'s
  skill-resolution behaviour on a bump.

When bumping Pi, diff these surfaces against the previous version: `dist/modes/rpc/rpc-mode.js`
and `rpc-types.d.ts` (RPC command/event surface), `dist/index.d.ts` (the `SessionManager` /
`SessionEntry` / `ModelRuntime` symbols this repo imports), `dist/core/session-manager.d.ts`,
`dist/modes/json-event.d.ts` (stream-event shapes the event mapper consumes), and the `bin` field.
Also diff `dist/core/agent-session.d.ts`: 0.85.0 dropped `auto_retry_end` from the declared
session-event union while the bundle still emits it, so treat that file's event union as
advisory — `event-mapper.ts` switches on a loose `string`, and its `auto_retry_end` case is
still live (still emitted as of 1.8.0). A `.d.ts` deletion there is not proof an event stopped
being emitted; grep `dist/bundle/chunks/` before removing a mapper case. As of 1.1.0 Pi also
streams `message_start`/`message_end` for `role: "system"` messages and persists them as `message`
session entries (mid-conversation prompt/tool changes), alongside new `context_edit`/`usage` entry
types; the mapper and `session-hydration.ts` deliberately ignore all of these.

---

## Tooling commands (run from repo root)

```bash
npm install                   # install all workspace deps
npm run build                 # build all packages in dependency order
npm run build:<pkg>           # e.g. npm run build:server
npm test                      # vitest run (full suite)
npm run typecheck             # tsc -b across all packages
npm run lint                  # oxlint
npm run fmt:check             # oxfmt --check
npm run fmt                   # oxfmt (auto-fix)
npm run clean                 # rm dist/ and *.tsbuildinfo everywhere
npm run version:set -- <patch|minor|major|x.y.z|next>   # raise the committed floor of the lockstep npm/daemon version, or (`next`, CI) write the release's (see § Release)
npm run build:binary          # the single binary for one target (`-- --target <t>`, `--version`, `--out-dir`) -> dist-binary/
npm run test:binary           # smoke-test a built binary (daemon, mock turn, terminal, 1 MiB transfer, a `pi` agent record's timeline read in the session-file worker, `__pi`)
node --test 'scripts/release/*-test.mjs'   # the root release scripts (daemon-manifest, the version rules of set-version, changelog); CI: changelog.yml; the desktop's run from desktop/apps/pistudiodesktop
npm run docs:changelog       # regenerate fern/changelog/*.mdx from the published GitHub releases' notes (needs `gh`); run before publishing the docs

# Run the production daemon (real Pi provider, disk persistence, full RPC surface; builds server first)
npm start
# Start without rebuilding
npm run start:server          # node packages/server/dist/daemon/main.js

# Dev daemon (in-memory persistence, mock provider only, a handler subset that includes file transfer and terminals (real PTYs), binds 127.0.0.1:6767 by default; PI_STUDIO_LISTEN overrides, non-loopback logs a no-auth warning; PI_STUDIO_DEV_UPDATE=available|cannot|fail|rollback scripts the self-update family for UI work: no npm, no real restart)
npm run dev:daemon

# Docker: build + run daemon (:6767), relay (:7000), web UI (:8080); daemon dials the relay
cd docker && docker compose up --build   # see docker/README.md
```

---

## Release & production deployment

`npm run release` (`scripts/release.sh`) chains all three steps below end-to-end: publish npm
packages, build+push Docker images tagged to match, then pin+deploy production on that exact tag.
Pure orchestration — no logic beyond what the three scripts already do; each remains independently
runnable (and this is what `release.sh` calls under the hood). **CI (`release.yml`) currently runs step 1
only** (`--skip-docker --skip-deploy`): users run the desktop app against local or SSH daemons, so the
Docker images and the Dokploy deploy of relay/web-client are run by hand (steps 2 and 3 below) when needed.

**The npm/daemon version is computed on the release runner, never committed back** — the same rule as the
desktop's, with npm as the source instead of tags. The version committed in `packages/*/package.json` (one
lockstep line of 8 packages, also the daemon's `PACKAGE_VERSION`) is only a **floor**. Every push to `main`
(outside `desktop/`) runs `release.yml`, whose step `Next version` runs `scripts/set-version.mjs next`: the
release is the patch after the highest version npm has for any of the five published packages, or the floor
itself when that is higher (`scripts/release/version.mjs`, tested by `version-test.mjs`). It is written into
the runner's copy only, so there is no version-bump commit and nothing to pull after a release; the same
version names the npm packages, the Docker tags and the daemon binaries (the binaries job passes it as
`build:binary --version`, since the commit it checks out holds only the floor). The step **fails when npm
cannot answer** instead of guessing. A version some packages reached and `cli` did not is skipped over, never
completed from other code. A checkout therefore does not know the released version; a daemon run from source
is never offered an update (`UpdateService.resolveState`, `source` installs). For a minor or major release
(or when `MIN_CLI_VERSION` in `desktop/crates/shell/src/cli_answers.rs` is raised past the floor) raise the
floor with `npm run version:set -- minor|major|x.y.z` in a pull request. There is no manual trigger; a
failed run is retried by pushing again (the next run skips the half-published number). There are no git
tags for npm versions; locally, `release.sh` publishes the committed version and refuses one npm has.

**Release notes come from changelog fragments** (`changes/`, format in `changes/README.md`;
`scripts/release/changelog.mjs`, tested by `changelog-test.mjs`). A pull request adds one file per
user-visible change (`type`: `breaking|added|changed|fixed|removed`; `products`: `desktop` and/or
`daemon`), or carries the label `no-changelog`; the `Changelog` workflow (`changelog.yml`) fails
otherwise, and also fails on any malformed fragment. Nothing is committed back: a release's notes are the
fragments added between the product's previous release tag (`desktop-v*` / `daemon-v*`, the highest below
the version) and the released commit, rendered as a "What's changed" section between `<!-- changes:start -->`
and `<!-- changes:end -->` at the top of the GitHub release body (desktop-release.yml's `release` job,
daemon-binaries.yml's `publish` job; `daemon-v*` is the release page of the npm version too, titled
"Daemon and CLI"). Both release workflows render the notes once before building, so a malformed fragment
pushed straight to `main` fails the run before anything ships. A shipped fragment is never renamed (it
would be listed again); published notes are corrected by editing the GitHub release. The docs' changelog
(`fern/changelog/`, nav entry "Changelog") is generated from those release bodies by `npm run docs:changelog`
and committed; the private packages' own `CHANGELOG.md` files are gone (the protocol fixtures'
`CHANGELOG.md` is the wire-contract log, unrelated).

**The desktop client is released separately, and also automatically.** It has its own version line
and is in none of the three steps below. `.github/workflows/desktop-release.yml` runs on every push
to `main` that changes `desktop/` or a package the app builds from (workbench, ui-library, client,
relay, protocol, the root manifest or lock; the same paths as Desktop CI's pull-request trigger, plus
the release workflow and its action). It calls Desktop CI (`workflow_call`) as its `gate` job and, beside
it, builds the installers on Linux (deb, rpm, AppImage), macOS (one universal dmg) and Windows (msi,
nsis) with a Rust dependency cache per system (saved from `main`); only when the gate and every bundle
passed does it **publish** a GitHub Release holding them, which creates the tag `desktop-v<version>`
(public at once, fixed notes, no draft). Desktop CI itself no longer runs on a push to `main`. The
version is the patch after the highest `desktop-v*` tag, unless `[workspace.package] version` in
`desktop/Cargo.toml` is higher (raise it in a pull request for a minor or major release); it is
written into the runners' copy only, nothing is committed back. The release also holds the app's
signed update files (the key is the secret `TAURI_SIGNING_PRIVATE_KEY` of the environment
`desktop-release`, `main` only) and the manifests `latest.json` / `self-check.json`; the same `release`
job then offers the build to installed apps (the release `desktop-updates` and its `latest.json`). A
release run no longer runs the update check (dropped to shorten releases).
A manual run builds the installers as workflow artifacts only; a pull request that changes the
workflow, its action or the update scripts builds test builds and runs the update check against a
local server, and publishes nothing. The installers are not signed with a real identity. Runbook
(including the updater key): `desktop/docs/development.md` § Releasing.

**The daemon binary is released by the `binaries` job** of `release.yml` (it calls
`.github/workflows/daemon-binaries.yml` with `publish: true` on the commit that was released; npm never waits
for it). The workflow builds and smoke-tests `pi-studio` on four systems
(linux-x64 and linux-arm64 on Ubuntu 24.04, darwin-arm64 on macos-15, darwin-x64 on macos-15-intel; a pull request builds linux-x64 only); when all four pass it
publishes the GitHub release `daemon-v<version>` (the four `pi-studio-<version>-<target>.tar.gz` and `SHA256SUMS`;
never marked "latest", which stays the desktop's) and uploads `latest.json` to the release `daemon-updates`
(`scripts/release/daemon-manifest.mjs`). `latest.json` is what daemons (`PI_STUDIO_DAEMON_UPDATE_URL`) and the desktop
release read. A pull request that changes `packages/**` or the build scripts runs the same builds and publishes nothing.
The desktop release's `version` job then runs the pin step (`desktop/apps/pistudiodesktop/scripts/release/daemon-pin.mjs`):
it waits up to 30 minutes for a published daemon at or above the app's minimum and writes `desktop/daemon-pin.json`
(the version and each target's address, SHA-256 and size), which the installers compile in; the app downloads exactly that
binary on first use.

```bash
npm run version:set -- minor       # raise the committed FLOOR (`patch`|`minor`|`major`|`x.y.z`, must be higher; for a minor or major release)
                                   # Rewrites the 8 lockstep package.json files, the published packages' internal ranges, the committed `version.generated.ts` of
                                   # server/cli/relay and package-lock.json (`scripts/set-version.mjs`); commit it in a pull request
npm run version:set -- next        # what release.yml's runner does (needs npm): floor -> the version to release; never committed
npm run release                    # full pipeline: publish npm -> publish docker -> deploy
npm run release -- --dry-run       # steps 1+2 in dry-run; step 3 is skipped (nothing to deploy)
npm run release -- --skip-npm      # npm already published — start from the on-disk version
npm run release -- --skip-docker   # images already pushed for this version
npm run release -- --skip-deploy   # publish only; deploy separately/later
npm run release -- relay           # (forwarded to step 3) deploy relay only
npm run release -- web-client      # (forwarded to step 3) deploy web-client only
```

Or run the three steps individually — each is idempotent and safe to re-run on its own:

```bash
# 1. Publish npm packages — publishes the version in packages/*/package.json and
#    never changes it (in CI `scripts/set-version.mjs next` has just written it, see above). Refuses to run when the 8 lockstep
#    versions, or the published packages' internal @av-pi-studio/* ranges (`^<version>`, dependencies
#    AND devDependencies), do not match; private workspace packages (ui-library, workbench, web-client) keep
#    "*" ranges. Then builds+typechecks+tests, then publishes
#    protocol/relay/client/server/cli (5 packages) to npm in that dependency
#    order (`PUBLISH_ORDER` in scripts/publish.sh; `ALL_PACKAGES` there is the lockstep list and also
#    holds the three private packages; `ui-gallery` is private and neither versioned nor published). Published
#    packages must never depend on a private one.
#    The single version line lives in packages/*/package.json (the 8 listed in `ALL_PACKAGES` kept identical; the script
#    reads packages/protocol/package.json as the reference; web-client displays its own). The root package.json intentionally
#    has NO "version" field — it is a private workspace root that nothing publishes and nothing
#    reads; do not add one back, or it will silently drift from the real version. Every published
#    package's "files" excludes "dist/**/*.map" and "dist/.tsbuildinfo" — build caches and source
#    maps with no consumer at runtime — so tarballs only ship usable output. The whole repository is MIT
#    (root `LICENSE`; `"license": "MIT"` in every package.json; `license = "MIT"` in desktop/Cargo.toml, with
#    its own copy in `desktop/LICENSE`). Each of the five published packages holds a copy of `LICENSE`, because
#    npm packs a licence file only from the package's own folder: keep the copies identical to the root file.
#    Immediately before publishing it also rewrites relative README image paths (`src="assets/…"`)
#    to absolute, version-pinned jsDelivr URLs
#    (`cdn.jsdelivr.net/npm/@av-pi-studio/<pkg>@<version>/assets/…`) in the tarball only, restoring
#    the working-tree files via an EXIT trap, and aborting if a README references `assets/` while
#    that package's "files" omits "assets" (the images would 404 on the CDN). npmjs.com renders
#    READMEs through GitHub's GFM API, which has no repo context, so a relative image path renders
#    broken there even though it works on github.com; `repository.directory` (on packages/cli) only
#    fixes the source link, not image URLs. raw.githubusercontent was not an option when this was
#    built — the repo was private then, so those URLs 404ed for anonymous package-page visitors (it
#    is public now; jsDelivr stays because its URLs are pinned to the published version). jsDelivr mirrors published npm
#    packages publicly, so the screenshots ship in the cli tarball (`assets`, ~1 MB of webp) and
#    are served from there. Screenshots are webp at 2x their README display width: PNG at this size
#    was 1.9 MB for four images. All eleven are in `packages/cli/assets/screenshots/`: the root README uses
#    ten (every one but `code-viewer`), the cli README four (`chat-workspace`, `git-diff`, `split-panes`, `code-viewer`), and
#    `fern/images/` holds copies of those four.
#    Requires: npm login locally. In CI (.github/workflows/release.yml) it uses npm trusted
#    publishing (GitHub OIDC, `id-token: write`, npm >= 11.5.1) — no NPM_TOKEN secret; each of the
#    five published packages must list this repo + `release.yml` as a Trusted Publisher on npmjs.com.
#    A brand-new package cannot be registered as a Trusted
#    Publisher until it exists on npm: do a one-time placeholder `npm publish` and register
#    `release.yml` as its Trusted Publisher BEFORE merging the change that first publishes it.
#    Rehearsal rule: run `npm run publish -- --dry-run` in a throwaway git worktree (with a temporary
#    commit) before merging a branch that changes the package set. Any private workspace package must
#    depend on workspace packages with "*": a pinned range fails the lockfile sync with `ETARGET`
#    (how the 0.0.117 release first failed). Rollback: revert the merge commit, then `npm deprecate`
#    the bad versions (published versions cannot be unpublished reliably).
#    workbench, ui-library and web-client were published through 0.0.13x and are no longer: the
#    owner deprecates the old versions by hand (`npm deprecate`).
#    Aborts if the git working tree isn't clean.
npm run publish
npm run publish -- --dry-run     # do everything except the actual `npm publish`

# 2. Build + push Docker images — builds pi-studio-{relay,daemon,web-client} from local source,
#    boot-smoke-tests web-client (runs it, curls for a 200) before pushing anything, then tags
#    and pushes to Docker Hub under avatsaev/pi-studio-{relay,daemon,web-client}. ALWAYS pass
#    --tag matching step 1's version — step 3 deploys against that exact tag, not `:latest`
#    (see step 3's note on why `:latest` alone doesn't work).
#    Requires: docker login with push access.
npm run docker:publish -- --tag 0.0.13
npm run docker:publish -- --dry-run      # build+smoke-test, skip the push

# 3. Deploy to production — pins the `relay`/`web-client` compose stacks on Dokploy (project
#    `molagent`, https://infra.molagent.ai) to a CONCRETE version tag (default: the
#    repo's current package.json version) and redeploys. Pinning matters: Dokploy's deploy
#    command never runs `docker compose pull`, so a bare/`:latest` image reference already
#    cached on the host silently keeps serving the OLD container even after a "successful"
#    redeploy (real incident: 2026-07-22, app.molagent.ai served a two-day-old build through
#    multiple redeploys until this was found and fixed). Rewriting the compose file's tag on
#    every deploy forces Dokploy to detect a real diff and actually pull+recreate.
#    Requires the tag from step 2 to already exist on Docker Hub, and a Dokploy API key in
#    `DOKPLOY_TOKEN` (CI: the `DOKPLOY_TOKEN` repo secret; locally it falls back to a prior
#    `dokploy auth`). No `dokploy` CLI is needed — the script calls the REST API with `curl`.
#    Stacks are resolved BY NAME (project `molagent`, composes `relay` and `app`) on every run, not
#    by hardcoded id, so rebuilding Dokploy under the same names needs no repo change. Does NOT
#    build/push images itself — run AFTER step 2. The daemon is intentionally NOT deployed here
#    — only relay + web UI run on Dokploy; the daemon is self-hosted per user.
npm run docker:deploy
npm run docker:deploy -- relay        # one service only
npm run docker:deploy -- web-client
npm run docker:deploy -- --tag 0.0.12 # pin to a specific version (e.g. a hotfix rollback)
npm run docker:deploy -- --no-wait    # trigger, don't poll for completion
```

Production endpoints: `https://relay.molagent.ai` (relay, health at `/health`), `https://app.molagent.ai`
(web-client SPA). See `docker/README.md` for the full detail on all three scripts. History: the
script used to hardcode compose ids and drive the `@dokploy/cli`; the 2026-11-11 Dokploy rebuild
gave the stacks new ids and the 2026-11-14 release failed (404) after npm + Docker had already
published — hence name-based lookup and no CLI.

---

## Daemon configuration (environment variables)

| Variable | Default | Purpose |
|----------|---------|---------|
| `PI_STUDIO_HOME` | `~/.pi-studio` | State, config, logs directory |
| `PI_STUDIO_PI_HOME` | _(unset, Pi CLI defaults to `~/.pi`)_ | Redirects the bundled Pi CLI's own `.pi` config dir (`models.json`, `auth.json`, `settings.json`, session JSONL files, …) — separate from `PI_STUDIO_HOME`, which is Pi-Studio's own daemon state. Sets `PI_CODING_AGENT_DIR=<dir>/agent` and `PI_CODING_AGENT_SESSION_DIR=<dir>/agent/sessions` for every spawned `pi` process; also settable via `daemon.piHome` in `config.json`, or per-provider `agents.providers.pi.env` (which wins over both). `pi-studio --pi-home <dir> daemon start` sets this for a locally-spawned daemon (`--pi-home` is a **root** option — it must precede the subcommand, since the CLI's root program uses Commander's `enablePositionalOptions()`). The same `--pi-home`/env resolution selects the `auth.json` that `pi-studio auth login`/`status`/`logout` read and write (`packages/cli`'s `auth-runtime.ts`), so a credential entered via the CLI is the exact one a daemon started against the same `--pi-home` hands to its spawned `pi --mode rpc` agents — see `packages/cli/AGENTS.md`'s `auth` group section. |
| `PI_STUDIO_LISTEN` | `127.0.0.1:6767` | Daemon bind address (`host:port`). Precedence: `PI_STUDIO_LISTEN` → `config.json` `daemon.listen` → default; explicit `startDaemon` host/port win. A non-loopback bind with no password (`PI_STUDIO_PASSWORD` / `daemon.auth.password`) is refused: the daemon logs an error, exits 1 and never listens (`unprotected_bind`) |
| `PI_STUDIO_INSTALL_KIND` | _(detected)_ | `npm-global`, `docker`, `source`, `binary` or `unknown`; wins over detection (`packages/server/src/update/install-kind.ts`); a compiled binary is detected as `binary` without it. `docker/daemon.Dockerfile` sets `docker` |
|`PI_STUDIO_DAEMON_UPDATE_URL`|`https://github.com/avatsaev/pi-studio/releases/download/daemon-updates/latest.json`|Where a single-binary daemon, and `pi-studio update` of one, reads the newest release (`update/binary-manifest.ts`); for tests and private release channels only (`scripts/binary-update-check/` serves one locally)|
| `PI_STUDIO_PASSWORD` | _(unset)_ | Bcrypt-checked connection password |
| `PI_STUDIO_HOSTNAMES` | `localhost,*.localhost` | Allowed `Host` header values (`true` disables validation) |
| `PI_STUDIO_DEV_ALLOWED_ORIGINS` | _(empty)_ | Developer switch: comma-separated browser `Origin`s (exact scheme+host+port) the direct WebSocket port accepts; overrides `config.json` `daemon.devAllowedOrigins`. Any other `Origin` gets `403 Origin not allowed`; requests without an `Origin` (CLI, desktop) are unaffected. Logs a `warn` at start when non-empty |
| `PI_STUDIO_SERVER_ID` | _(generated UUID)_ | Stable server identity |
| `PI_STUDIO_LOG_LEVEL` | `info` | pino log level (`trace`\|`debug`\|`info`\|`warn`\|`error`\|`fatal`\|`silent`) |
| `PI_STUDIO_RELAY_ENABLED` | `false` | Opt into dialing the outbound relay (env equivalent of `daemon.relay.enabled`) |
| `PI_STUDIO_RELAY_ENDPOINT` / `PI_STUDIO_RELAY_PUBLIC_ENDPOINT` | _(unset)_ | Override `config.json`'s `daemon.relay.endpoint`/`publicEndpoint` (opt-in outbound relay) |
| `PI_STUDIO_RELAY_USE_TLS` / `PI_STUDIO_RELAY_PUBLIC_USE_TLS` | _(unset)_ | Override relay TLS flags |
|`PI_STUDIO_APP_BASE_URL`|`https://app.molagent.ai`|Pairing link origin (`pi-studio daemon pair`); self-hosted deployments should point this at their own reachable web-client URL|
|`PI_STUDIO_EXTENSIONS_AUTOSYNC`|`true`|Master switch for preinstalled-extensions sync (`daemon.extensions.autoSync`). `"false"`/`"0"` disables it — the daemon never touches pi's `settings.json` on boot/selection-change; a manual sync still works|
|`PI_STUDIO_UPDATE_AUTOCHECK`|`true`|Daemon self-update checks (`daemon.update.autoCheck`): `"false"`/`"0"` means no check at start, none when a client connects and no 6 h timer; "Check now" still works. Env wins over `config.json`; the `daemon_update_set_auto_check_request` RPC writes the file only|
|`PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES`|`20`|Minutes without activity after which an agent's Pi process is closed (`agents.idleTimeoutMinutes` in `config.json`); the next prompt resumes it. `0` never closes; a value that is not a number ≥ 0 is ignored. Env wins over `config.json`. An agent that is running, compacting, starting, waiting on an `agent_ui` dialog or whose Pi process has child processes is never closed|
|`PI_STUDIO_DEV_UPDATE`|_(unset)_|Dev daemon only (`npm run dev:daemon`, `packages/server/src/update/dev-update-script.ts`): `available`, `cannot`, `fail` or `rollback` scripts the whole daemon-update flow with no npm and no helper process; unset: install kind `source`, never offers an update. The production daemon ignores it|
|`PI_STUDIO_EXTENSION_PACKS`|_(unset, i.e. `core` only)_|CSV of extra audience pack slugs to select, additive to the always-implicit `core` (`daemon.extensions.packs`)|
|`PI_STUDIO_MANAGED_PYTHON`|`true`|The managed Python of the Science pack (`daemon.python.managed`): `"false"`/`"0"` means the daemon never installs or removes one (clusters, shared machines); the host's own `python3` is still used. Env wins over `config.json` (`swe/features/managed-python.md`)|

Also reads `$PI_STUDIO_HOME/config.json`; a damaged one stops the start (`config_unreadable`), it is never treated as empty.

---

## Protocol overview

> **Reading note.** Entries below that credit `web-client` with UI work (sprints 058–082) describe code
> that has lived in `packages/workbench` since sprint 092; `web-client` is now only the browser shell.
> Their `packages/web-client/AGENTS.md` pointers were retargeted to `packages/workbench/AGENTS.md`.

All communication uses a **single WebSocket connection** per client.

- **Text frames** carry JSON envelopes discriminated by `type`:
  - `hello` (Client→Server, first frame, handshake)
  - `status` (Server→Client, `server_info` payload after hello — carries `serverId`, feature flags,
    and `homeDir`, the daemon host's own home directory)
  - `ping` / `pong` (JSON liveness, NOT RFC 6455 ping — browser/RN cannot access protocol ping). The
    daemon itself sends RFC 6455 pings every 30 s on direct sockets and terminates one that showed
    no life for two intervals (a client frozen with `SIGSTOP` leaves `daemon_status` 30–60 s later;
    seen live at 51–56 s); browsers, `ws` and tungstenite answer them, so a client needs no code for
    it. A direct session with more than 16 MiB queued and unsent is cut off (close 1013, the peer
    sees 1006), see `swe/architecture/websocket-protocol.md` § Top-level envelopes for the limits.
  - `session` (envelope wrapping all RPC request/response/broadcast messages)
  - `rpc_error` (correlated error response)
- **Binary frames** carry terminal and file-transfer data with a 2-byte header `[opcode][slot]`.
- All schemas are **append-only**: new optional fields only, types never narrowed, fields never removed.
- RPC names are overwhelmingly **flat snake_case** (`create_agent_request`, `list_agents_request`,
  `create_terminal_request`, `checkout_commit_request`, …) — this is the actual convention in practice,
  not a "legacy" fallback. A small minority use a dotted `domain.provider.operation.direction` form
  (`agent.rewind.request`,
  `checkout.github.set_auto_merge.request`).
  Do not assume dotted is canonical when adding a new handler — match the flat convention unless
  there's a specific reason to nest.
- **Create and send answer at acceptance** (sprint 151, M4). `create_agent_request` and
  `send_agent_prompt` answer `create_agent_response {payload: {agentId}}` / `agent_prompt_response
  {payload: {agentId}}` as soon as the request is accepted (agent exists, busy claim taken, status
  `running`), before any event of the turn; neither answer carries a `status`, and neither means the
  turn finished. A refusal (`busy`, unknown or archived agent, invalid request) is an `rpc_error` and
  means nothing was started. The outcome is the turn's `agent_stream` rows (a failure ends in
  `turn_failed` with the reason) and exactly one `agent_update` with status `idle` or `error`; an
  inline-handled slash command has no `turn_*` rows and its `agent_update idle` is the end signal. No
  feature flag and no compatibility path. The four fixtures under
  `packages/protocol/fixtures/external-clients/` pin it (additive; dated `CHANGELOG.md` entry, which
  also records the behaviour change). Clients follow the end of a turn, not the answer: the SDK's
  `agent(id).send` resolves at acceptance and `agent(id).waitForIdle()` waits for the settle; the CLI's
  `agent run`/`send`/`wait` print the id at once, then wait (`--no-wait`, `--timeout`, one-line
  `--json`; non-zero when the turn failed); the workbench takes a turn's end only from
  `agent_update`, and sets no long request timeout. Seen live against a real Pi (sprint 152
  task 005): a 45 s tool call, a dropped socket mid-turn, a stale second tab refused with `busy`.
- **Per-path push subscription families** validate via the `sessionMessageBaseSchema` passthrough
  fallback rather than a `messages.ts` discriminated-union entry — `checkout_status_subscribe`/
  `_unsubscribe` + `checkout_status_update` (git status, per-session `send()`, not broadcast) and
  `file_watch_subscribe`/`_unsubscribe` + `file_changed` (filesystem changes, same per-session
  `send()` shape, `packages/server/src/files/file-watch-service.ts`) both follow this pattern. Not
  every push type needs a protocol-package schema entry — a local TypeScript interface + type guard
  at the point of use is the established convention for this family. `terminals_update`
  (`packages/server/src/terminal/terminal-rpc.ts`) is a variant of the same convention with no
  subscribe RPC at all: the daemon broadcasts it to **every** active session unconditionally on
  five terminal lifecycle events (create/rename/kill/self-exit/`start_workspace_script`,
  sprint-053/task-003), and a client just listens (`packages/workbench`'s
  `use-terminal-exit-watch.ts`) rather than subscribing per path. `agent_timeline_reset`
  (sprint-071, `packages/server/src/agent/slash-command-operations.ts`'s `handleFork`) is the same
  no-subscribe-RPC variant: `{ type: "agent_timeline_reset", agentId, reason }` broadcasts to
  **every** active session whenever a successful fork rebinds the agent's native session handle
  (persistence handle actually changed, not merely row count), telling clients that hold its timeline
  to replace it (a subscribed SDK subscribes again without `known`, so a page answers; the workbench's
  open tab takes the newest page); `reason` is currently always `"fork"`. An
  extension-cancelled fork rebinds nothing and emits neither the reset nor the broadcast.
  **Sprint-072 gave `web-client` the row/menu fork affordance and dialog** that actually emits
  `agent_fork_request` (`packages/workbench/AGENTS.md`'s "Conversation fork" invariant) —
  live-verified end to end including over the relay transport (task-006): two windows on the same
  agent, one direct and one relay-connected, both converged to the same truncated transcript the
  instant a fork was confirmed in the other, no reload.
- **`daemon_update_*`** (daemon self-update, roadmap 5b, sprints 135–138, `swe/features/self-update.md`) is a
  real `messages.ts` family, flat, gated by `server_info.features.daemonUpdate`: `daemon_update_status`/
  `_check`/`_apply`/`_set_auto_check_request` + responses, and the `daemon_update_status` broadcast the
  daemon sends to every session (direct and relay) on each change and right after `server_info`. The daemon
  looks for a newer version at start, every 6 h and when a client connects whose last attempt (any
  check, successful or not) is over 10 minutes old (`UpdateService.checkIfStale`, `swe/features/self-update.md`
  § Check); an automatic check is silent: no `checking` state, a failure shows nothing (the daemon log has
  one `info` line). The
  status is `{currentVersion, installKind, autoCheck, checkedAt?, checkError?, state, lastResult?}`; `state` is a
  closed union (`idle`, `checking`, `available`, `installing`, `updating_extensions`, `restarting`,
  `failed`, `cannot_update`). Any client may ask, so it works for local, direct, relay and SSH daemons and in the
  browser. On an `npm-global` install, writable npm folder, non-Windows host, apply runs `npm install -g`,
  `pi update --extensions`, a detached helper that waits for the old daemon, starts the new one on the same
  address and polls `/api/health` (which carries `version`) three times, and otherwise reinstalls the previous
  version (`--prefer-offline`) and starts that; the result lands in `update-result.json` and reaches clients as
  `lastResult`. Docker, a checkout, an unwritable folder, a missing npm and Windows are `cannot_update` with a
  reason (Windows: `unsupported_platform`; a binary outside `$PI_STUDIO_HOME/bin/versions/<v>/`: `unmanaged_binary`) and the command to run by hand. `installKind` also takes `binary` (the single compiled binary, milestone 6). The CLI starts the daemon through
  `runDaemon` (SIGINT/SIGTERM close then exit, plus the self-update restart hook), and `daemon stop`/`restart`
  wait up to 10 s for the exit and report `still_running`. **Shipped and live-verified**: the workbench pill,
  dialog and Settings → Daemon switch; the desktop Daemons screen's Update for a stopped or too-old local or
  SSH daemon (milestone 6: both install the app's pinned binary and restart on it; over SSH the app sends the archive through the session, `desktop/docs/architecture.md`). Seen live in a real `npm i -g` in
  containers against a local registry (`packages/server/docs/daemon-update-live-results.md`: update with
  clients reconnecting, rollback of a broken version, a rollback with the registry stopped, read-only folder,
  auto-check off) and in the desktop app's webview on Linux (`desktop/docs/platform-checks.md` § Daemon
  self-update rows). Not seen: macOS and Windows, a hoisted npm layout, a real old CLI, the pill on an SSH
  entry's daemon in the desktop webview (sprint 156: the binary started the way the app starts one over SSH
  gave a connecting client `available` at once; a failed or stale start-up check, which showed nothing until
  the next 6 h tick, is what the check on connect closes; the owner's own cause is not established,
  `swe/features/self-update.md` § Resolved by the build). No external-client fixture: the Rust clients do not consume this family.
- **`provider_auth_*`** (sprint-055) is the one RPC family that both gets real `messages.ts` request/
  response schemas AND has a passthrough-only push: the five `provider_auth_list/login/respond/
  cancel/logout` request/response pairs are real, durable, multi-client RPC schemas, while the
  per-flow progress push (`provider_auth_flow_event` — prompts, `auth_url`/`device_code` info,
  terminal `done`) rides the same `sessionMessageBaseSchema` passthrough fallback as
  `checkout_status_update`/`file_changed` above. Lets a client without CLI shell access (browser,
  relay-remote) drive the same Pi login flow `pi-studio auth login` drives locally
  (`packages/cli/AGENTS.md`'s `auth` group) — the daemon now runs Pi's `ModelRuntime` auth engine
  in-process too, lazily (only once the first `provider_auth_*` RPC arrives), writing Pi's
  `auth.json` on the **daemon host** at the same path a daemon-spawned `pi --mode rpc` agent reads
  (`packages/server/AGENTS.md`'s "Provider auth" subsystem section). **Shipped, not just
  wire-capable**: `web-client`'s Settings dialog (gear at `ConnectionBar`'s top-right → Model
  Providers, sprint-065, `packages/workbench/AGENTS.md`'s Provider auth invariants) is the
  concrete browser client for this family — live-verified end to end including over the relay
  transport (task-007): a credential entered in the browser lands in the exact `auth.json` a
  daemon-spawned `pi --mode rpc` child reads, with no secret leaking into any log, frame beyond its
  own `provider_auth_respond_request`, `localStorage`, or the DOM. **`provider_custom_save_request` /
  `provider_custom_remove_request`** (same family, real schemas, production bootstrap only) add, edit
  and remove a custom OpenAI-compatible provider (Settings → Model Providers → Add custom provider:
  name, API base URL, optional API key): the daemon fetches `<baseUrl>/models`, writes the provider and
  its models into Pi's `models.json` and the key into `auth.json`; `ProviderAuthInfo.customEndpoint`
  marks those rows (`packages/server/AGENTS.md`'s "Provider auth" section). No feature flag.
- **`daemon_status_*` / `daemon_logs_*` / `daemon_log_lines`** (sprint-084/085,
  `swe/features/daemon-status-rpc.md`, `swe/features/daemon-log-streaming.md`) are the read-only
  observability family, advertised together as `server_info.features.daemonObservability`
  (`daemonStatusRpc` stays advertised with no handler). Authenticated sessions only, no role gate.
  Subscriptions are per-session and pushes go to subscribed sessions only (flat messages, no
  `requestId`, no broadcast): status every 5 s; logs flushed within ~100 ms from a 1000-line ring
  with a 200 lines/s per-subscriber cap and an incremental `dropped` counter. `minLevel` is clamped
  to the daemon's level; an injected logger without the tap (or `silentLogger()`) yields an empty
  stream. File and stdout output are unchanged; streamed copies are sanitised best-effort.
- **`agent_ui_*`** (sprint-066, `swe/features/extension-ui-rpc.md`) bridges Pi's generic extension
  UI protocol (`docs/rpc.md` § Extension UI Protocol) onto the daemon: **every** extension dialog
  (`select`/`confirm`/`input`/`editor`) and retained surface (`setStatus`/`setWidget`/`setTitle`)
  is forwarded as an opaque `agent_ui_request` broadcast — the daemon never interprets `payload`,
  all Pi-specific semantics (surface-key namespacing, clear-by-omission, dialog-vs-fire-and-forget)
  live entirely in the Pi provider adapter. Unlike `provider_auth_*` above, this family is a real
  **`sessionMessageSchema` union member**, not a passthrough push — six schemas
  (`agentUiRequestSchema`, `agentUiResolvedSchema`, `agentUiRespondRequestSchema`/`-ResponseSchema`,
  `agentUiListRequestSchema`/`-ResponseSchema`) plus the `extensionUi` server feature flag
  (`packages/protocol/AGENTS.md`). Wire ids are always **daemon-minted** (a fresh UUID per
  emission), never the provider's own request id — the one field a client must never source from
  Pi's own protocol. Two lifecycle rules invert the family's nearest neighbours on purpose: a
  client **disconnecting** never cancels a pending dialog (opposite of `provider_auth_*`), and
  **interrupting** an agent touches nothing — dialogs and
  surfaces are agent-lifetime state, swept only on archive/delete/respawn
  (`packages/server/AGENTS.md`'s "Extension UI" subsystem section). **Sprint-066 shipped only the
  daemon side**; sprint-067 gave `packages/client` a consumer — `PiStudioClient`'s five-member
  facade surface, a pure reducer/controller (`agent-ui-state.ts`/`agent-ui-controller.ts`), proven
  end to end against both a real dev daemon and a real `pi --mode rpc` process
  (`packages/client/AGENTS.md`'s Extension UI sections). **Sprint-068 gave `web-client` a renderer**
  for the four dialog kinds (`select`/`confirm`/`input`/`editor`, plus an unrecognised-method
  fallback) — every lifecycle state (pending, in-flight, resolved, non-answerable, multiple at
  once, recovered-after-reload) and full keyboard/focus ownership, composed inline into the chat
  transcript (`packages/workbench/AGENTS.md`'s "Extension UI dialogs" invariant). **Sprint-069
  gave `web-client` discoverability and transients** — § 08's attention signals on four surfaces
  (session row, collapsed workspace header, pane tab strip, plus an `aria-live` screen-reader
  announcement region) so a pending dialog raised anywhere is no longer invisible outside its own
  transcript, and § 11's two fire-and-forget effects (`notify` toasts via a new app-wide toast
  host, and `set_editor_text` composer replacement) (`packages/workbench/AGENTS.md`'s "Toast
  host", "Both transient effects are now wired", and "Announcements" invariants). **Sprint-171
  rendered the retained surfaces** (`swe/features/extension-surfaces.md`): `setStatus` as status-bar chips, string
  `setWidget` as blocks above/below the composer, and `notify` as live-only notice rows in the transcript (a toast
  only when that chat is not on screen); the daemon strips ANSI from every UI payload string (and maps a styled
  `select` answer back to the extension's own string) and holds requests made before it subscribes. `setTitle`,
  `ctx.ui.custom()` and widget factories stay unrendered by decision.
- **`agent_set_thinking` / `agent_thinking_levels`** (sprint-070, `swe/features/
  thinking-level-selector.md`) is the thinking-level RPC pair: real `messages.ts` schemas,
  registered by `slash-command-operations.ts` in both bootstraps, advertised via the
  `thinkingLevels` server feature flag. Set mirrors `handleSetModel`'s two-branch shape (deferred
  draft → pin `config.thinkingOptionId` + broadcast; live session → apply, then answer/persist/
  broadcast the EFFECTIVE level the provider re-reads from Pi `get_state`, since Pi clamps
  silently); list is live-sessions-only (`requireSession`) because drafts answer from the model
  catalogue client-side. The daemon-side persistence chain (replay order model-then-thinking,
  clamp write-back on every model change) is task-003. **Task-005 shipped the composer
  consumer**: `web-client`'s `ThinkingMenu` (brain-icon picker in `.toolbarRight`, immediately
  after `ModelMenu`) — see `packages/workbench/AGENTS.md`'s "Thinking-level selector" invariant.
- **`viewer_settings_*`** (sprint-073) is the daemon-backed
  viewer-settings family — the runtime kill switch for the molecule viewer and the settings
  document every future viewer plugin reads. Five real `sessionMessageSchema` members **including
  the push**: unlike `provider_auth_flow_event` above, `viewer_settings_update` carries the same
  durable document the RPCs do and is parsed on the hot tab-layout replay path, so it gets a real
  schema, not the passthrough fallback. `get` answers the whole document (`{version, viewers}`);
  `set` takes a patch of per-id `{enabled?, config?}` rows applied in a serialized
  read-modify-write (present fields overwrite, absent fields preserved, new rows default
  `enabled: true`, rows are never deleted), answers the EFFECTIVE merged document — never an
  echo — and broadcasts it to every session including the caller **before** the response. The
  daemon knows nothing about plugins: `viewers` is an open record keyed by whatever id a client
  sends, an unknown id is a legal row, and `config` is an opaque blob (the `agent_ui_request`
  `payload` posture). The daemon stores only rows a user has touched and applies no defaults; the
  client decides what an absent row means (`VIEWER_DEFAULTS` in the workbench, sprint-160: `molviewer`
  off, every other id on). A capability-absent client, a failed fetch and a damaged state file all
  leave the document with no rows, so every viewer takes its client default (`viewers/viewer-settings-state.ts`'s
  loader sets a damaged file aside as `.corrupt-<timestamp>`, logs an error and returns an empty
  document — deliberately not `extensions-state.ts`'s `"unreadable"` sentinel; logged lazily per read, not at boot).
  Advertised via the `viewerSettings` feature flag; registered in both bootstraps. Consumed by
  `PiStudioClient` (`getViewerSettings`/`setViewerSettings`/`onViewerSettingsUpdate`/
  `hasViewerSettingsCapability`) and web-client's `viewer-plugins/viewer-settings-store.ts` +
  Settings → Viewers category (`isViewerEnabled(id)` is both a store state method and a
  module-level export for non-React callers). Rows are keyed by whatever id a client sends; the
  web-client reads two today: `molviewer` and `pdfviewer` (sprint-078, PDF file preview — a
  file-kind viewer gated through the file-viewer registry rather than a tab kind; a client default
  of on, with no daemon change). The molecule viewer is OFF by default in the workbench (sprint-160):
  with no row a molecule file opens as text, and Settings → Viewers turns it on by writing an
  `enabled: true` row; the daemon's record and wire are unchanged.
- **Extension packs** (sprints 159–160, `swe/features/extension-packs-settings.md`):
  `extension_packs_list_request` lists EVERY catalog pack (selected or not) with each entry's
  status and `syncInProgress`; the `science` pack (pi-molagent) replaced the old `molagent` slug
  (an old slug in a selection is reported as unknown). Deselecting a pack REMOVES what Pi Studio
  installed from it and the person left unchanged (`pi remove`; a changed or personally installed
  entry is reported `kept`), reported in the sync report's `removed`/`kept`. The daemon broadcasts
  `extension_packs_changed` (`reason` `selection` / `sync` / `update`) to every session, direct and
  relay, so a second client re-lists. `extensions_update_request` (Settings → Extensions → Update
  all) runs `pi update --extensions`, which updates every unpinned Pi package on the daemon host, and
  answers `{ok, error?}` with the list fields; it also broadcasts `skills_changed`. One daemon-wide
  lock serializes every change to Pi's packages: pack syncs, that update, and `ResourceService`'s
  queued changes (the Skills panel's install, remove and Update all, and the `pi_packages_*`
  install, uninstall and on/off below; the skill switch stays outside it). Consumed by
  `PiStudioClient` (`listExtensionPacks`/`setExtensionPacks`/`syncExtensionPacks`/
  `updateExtensions`/`onExtensionPacksChanged`), `pi-studio extensions` and the workbench's
  Settings → Extensions panel (`extension-packs` capability `extensionPacks`). **Prerequisites**
  (sprints 181–182, `swe/features/managed-python.md`): a selected pack that needs a Python with numpy,
  pandas and Matplotlib (`science`) lists `prerequisites: [{id:"python", title, state, …}]`
  (`host` | `installing` | `ready` | `failed` | `off`; `failed` carries `reason`, `message`, `command`,
  `retryAt?`), and the sync report carries `prerequisites` that never change its `outcome`. The sync pass
  uses the host's `python3` when it already has the three packages (a 10 s probe, no imports), else
  installs a pinned uv + CPython 3.13 + hash-locked set into `$PI_STUDIO_HOME/python/` at niceness 19,
  with bounded retries (3 attempts for network failures, 10-minute floor between automatic starts) and a
  busy-host check at start. A state change broadcasts `extension_packs_changed` reason `prerequisite`,
  which alone does not drop the model catalogue. Every Pi process gets `PI_STUDIO_PYTHON`
  (`<home>/python/current/bin/python`). The workbench shows it as the "Python for plots" line.
- **`pi_packages_*`** (Settings → Extensions → Your packages, `swe/features/
  extension-packs-settings.md` § Your packages) manages every Pi package on the daemon host:
  `pi_packages_list_request`, `_install_request` (`{source}`: the install field's text, a source or
  a pasted `pi install …`; the daemon re-parses it with `parsePiPackageSource` from
  `@av-pi-studio/protocol` and spawns `pi install` with no filter rewrite), `_remove_request`
  (`pi remove`) and `_set_enabled_request` (off writes every resource filter as `[]`, keeping the
  entry's previous filters in `$PI_STUDIO_HOME/package-filters.json`; on puts them back). Each
  answers `{ok, error?, message?, stderr?, packages}`; `PiPackageInfo` carries `enabled` and
  `resources` (what Pi loads from it, per type). Changes go through `ResourceService`'s queue and
  the shared lock and broadcast `skills_changed`. Consumed by `PiStudioClient`
  (`listPiPackages`/`installPiPackage`/`removePiPackage`/`setPiPackageEnabled`,
  `PI_PACKAGE_CHANGE_TIMEOUT_MS` 15 min). Not gated by a feature flag.
- **`compaction` stream event** (sprint-074, `swe/features/context-compaction.md`) makes every
  context compaction visible: a real `agentStreamEventSchema` kind with phases `started` /
  `completed` / `failed` / `canceled`, a `reason` (`manual` / `threshold` / `overflow`), and a
  daemon-minted `compactionId` that the web client upserts into **one** timeline row (a divider,
  `Context compacted · <before> → ~<after>`). Pi's `compaction_start`/`compaction_end` are mapped in
  `event-mapper.ts`; Pi's own `Compaction failed: ` / `Auto-compaction failed: ` prefix is stripped
  from `error` because the row label supplies it. A **manual** compaction runs outside any turn, so
  `handleCompact` (`slash-command-operations.ts`) opens its own subscription window to record and
  broadcast the events; **automatic** ones arrive inside `executeTurn`'s subscription. `agent_compact_request`
  is refused with a `busy` error while the agent is running or already compacting (it would abort the
  turn, since Pi's `compact()` aborts first), and a process-less record (after a daemon restart) is
  resumed before compacting, with its timeline seeded so history is intact. The response carries
  `estimatedTokensAfter`; Pi does not persist it, so after a daemon restart the divider rebuilds from
  Pi's `compaction` session entries as `Context compacted · <before> before` (failed/canceled
  attempts are not persisted). Advertised via the `compactionEvents` server feature flag: against a
  daemon without it the client still compacts but shows only a local in-progress state and the
  `~N%` estimate from the response, with no divider. The SDK uses a 10-minute `COMPACT_TIMEOUT_MS`.
  Consumed by `web-client`'s status-bar context meter (a loading bar; click opens a popover with
  Compact now / Cancel) and the composer's client-side `/compact [instructions]` built-in
  (`packages/workbench/AGENTS.md`); `pi-studio agent compact <id>` is the CLI path. `contextPercent`
  is Pi's 0–100 scale on every path.
- **`skills_*`** (sprint-075, `swe/features/skills-manager.md`) is the Settings → Skills family.
  `skills_list_request` re-derives the whole list from Pi on every call (Pi's
  `DefaultPackageManager.resolve()` over `<agentDir>/settings.json`, `<agentDir>/skills`,
  `~/.agents/skills`; no cache, no Pi-Studio state) and answers `{skills, packages}`;
  `skills_set_enabled_request` writes the same `±pattern` filter `pi config` writes, through Pi's
  own `SettingsManager` (the daemon never hand-edits `settings.json`), and answers the re-built
  list. `skills_changed` is a broadcast with a plain-string `reason` (`"mutation"` before the
  response to the caller, `"external"` after a debounced host-side edit of the watched files) —
  like `terminals_update` there is no subscribe RPC; a client just re-lists. Failures are domain
  `{ok:false, error}` answers (`not_found`, `settings_unreadable`), never `rpc_error`. **Production
  bootstrap only**: the dev daemon advertises the `skills` flag (it advertises every
  `SERVER_FEATURES` key) but answers `unknown_message_type`, so a client sees an error state
  rather than a hidden category there. Consumed by `PiStudioClient`
  (`listSkills`/`setSkillEnabled`/`removeSkill`/`updateAllSkills`/`onSkillsChanged`/
  `hasSkillsCapability`) and web-client's Settings → Skills panel. **Sprint-076 added the two
  spawned mutations**: `skills_remove_request` (`path`: one top-level skill; whole packages are
  `pi_packages_remove_request`) and
  `skills_update_all_request` (answers one `ItemResult`, `agent-skills`: `skills update -g -y`
  only; Pi packages are updated by `extensions_update_request`). Both run through the daemon's
  single FIFO queue (`list`/`set_enabled` bypass it), under the shared Pi packages lock,
  with 600 s per-spawn timeouts; SDK timeouts are 660 s / 660 s. Every source string on the
  wire (`PiPackageInfo.source`/`identity`, `SkillInfo.packageSource`, provenance) is passed
  through `redactSource` — git credentials never reach a client or a log — and a package request
  is matched on that redacted form. **Sprint-077 completed the family** with
  `skills_preview_request` (stateless: a shallow clone into `$PI_STUDIO_HOME/tmp/preview-*` or an
  in-place scan of a host folder, scratch removed in `finally`) and `skills_install_request`
  (`{source, skills?, replace?}`; the daemon re-runs `detectSkillSource` from
  `@av-pi-studio/protocol` and never trusts a client-sent kind). `npm:`/`git:` sources are refused
  by both (`pi_package_source`): Pi packages are installed from Settings → Extensions. Agent Skills
  repos go through
  `skills add <src> -g -a pi -y -s <picked…>`; a host folder is registered as a bare
  `settings.skills` entry and never copied. Failures come back as per-item `ItemResult`s
  (`ok:false` answers still carry the re-listed `skills`/`packages`), with the redacted tail of
  the child's output — the `skills` CLI reports failures on stdout, which the runner now
  captures. SDK timeouts: preview 150 s, install 660 s.
- **`agent_todos_*`** (sprint-079, `swe/features/agent-todos.md`) carries an agent's todo list.
  rpiv-todo's overlay is a factory `setWidget` Pi never forwards (see `agent_ui_*` above), so the
  daemon derives the list itself from Pi's `todo` tool results and `rpiv-todo-state` session
  entries and serves it as three real `sessionMessageSchema` members — `agent_todos_list_request`/
  `_response` (works for live **and** process-less agents; the response is flat: `{snapshot}` on
  success, `{ok:false, error:"not_found"}` otherwise, never `rpc_error`) and the
  `agent_todos_update` broadcast to **every** session (no subscribe RPC, like `skills_changed`).
  Snapshots are whole-list, last-value-wins, with a `seq` that is per agent **per daemon process**
  (restarts at 1): a client resets its tracked seq on reconnect and refetches (`resetAgentTodosSeq`).
  Advertised by the `agentTodos` flag; `AgentCapabilityFlags.supportsTodos` lives in
  `protocol/provider-manifest.ts`. Registered in **both** bootstraps (the mock provider produces
  scripted lists through `#todo plan|advance|done|many|blocked|literal|huge|clear|help` prompts).
  Live-verified end to end against a real `pi --mode rpc` + rpiv-todo 2.15.0 (sprint-079/task-009):
  frames, settle/compaction/fork reconcile, process-less list after a daemon restart, archive sweep,
  no task text in debug logs. **Consumer**: `PiStudioClient` (`listAgentTodos`/`onAgentTodosUpdate`/
  `hasAgentTodosCapability`, `AgentTodosError`) and the pure `agent-todos-state.ts` reducer. **Sprint-080 shipped the web
  panel** (`packages/workbench`'s `TodoPanel`, between the timeline and the composer; per-agent collapse in
  localStorage `pi-studio-agent-todos-ui`; see `packages/workbench/AGENTS.md`'s "Agent todo panel").
- **Desktop-client protocol follow-ups (sprint-096, `swe/features/desktop-client-protocol-followups.md`).**
  Three additive changes for the Rust desktop client. (1) `hello.platform`: an optional free-form string
  (max 32 chars; a bad value is dropped, not rejected) carried to `Session.platform` and `daemon_status`
  client entries; `clientType` stays a closed enum (the desktop app connects as `browser` +
  `platform: "desktop"`) because a 0.0.117 daemon rejects an unknown value (over the relay protocol 1 that
  rejection was silent; a pre-protocol-2 daemon is now parked at the relay and a client sees `daemon_outdated`).
  (2) File-transfer flow control: the daemon paces a download on the socket's buffered amount (direct
  connections and relay data sockets — both report a real `bufferedAmount`), sends `Error` without a trailing `End`
  on a read error, and ignores upload frames from a session that does not own the stream; an upload
  request with `ack: true` is answered by a `file_upload_complete` push (`fileTransferAck` flag; a real
  `sessionMessageSchema` member although the rest of `file_*` is schema-less). An upload is written to
  `.pistudio-upload-<32 hex>.part` beside its target and renamed on `End`; a failed, cancelled or
  abandoned upload leaves the old target unchanged and no temporary file. The daemon also paces an upload: it
  stops reading the session's socket while more than 1 MiB of the upload is unwritten and resumes below 256 KiB
  (sprint-118; the relay's per-client data socket is paced the same way). (3) Fixture coverage for file transfer and terminals, JSON and binary (see the fixtures bullet below).
- **Download by path, ranged and cancellable (sprint-097, `swe/features/desktop-client-protocol-followups-2.md` § 1).**
  The one deliberate break of the append-only rule (decision D4; `swe/architecture/websocket-protocol.md`).
  `file_download_request { path, stream?, offset?, length?, ifUnchanged? }` replaces the token flow:
  `file_download_token_request`/`_response`, `DownloadTokenStore`, `transferToken` and
  `invalid_or_expired_token` are deleted with no compatibility path. `file_download_response` is sent
  **before** the binary frames (`{ ok:true, stream, transferId, totalBytes, mtimeMs, offset, length }`
  or `{ ok:false, error }`; router hook `ctx.afterReply`), `Begin` carries the same size/mtime/range
  fields, and `End` is sent only when exactly `length` bytes went out (`Error` `read_failed` |
  `changed` | `cancelled`). `file_download_cancel_request { stream }` stops one download; download
  stream ids are per session (uploads keep the daemon-wide pool). Advertised as
  `server_info.features.fileDownloadRanges`. SDK: `FileTransferClient.downloadTo`/`download`
  (offset, length, `ifUnchanged`, `signal`, `onProgress`); the browser host builds Blobs from the
  chunks. The external fixtures took their first breaking bump, `formatVersion` 2.
- **Lazy history (sprint-167, `swe/features/daemon-performance.md` § C).** A client loads an agent's
  history only when it shows it. `agent_stream_subscribe_request { agentId, limit?, known? }` answers with
  the newest `limit` projected items plus `timelineId`, `seqStart`, `seqEnd`, `hasOlder` (or `unchanged`
  when `known` is still current) and registers the session for that agent's `agent_stream` frames in the
  same step; older rows come from `fetch_agent_timeline_request { direction: "before", cursor }`.
  `list_agents_response.agents[].hasHistory` (a prompt was accepted, `lastUserMessageAt`, or the record has
  a persistence handle) tells a client whether an agent with nothing loaded is empty. The workbench sends
  `list_agents_request` and nothing else at connect, subscribes with `limit: 100` when a chat tab mounts,
  and loads one older page of 100 when the user scrolls near the top. The daemon reads a Pi session file
  (timeline rows, todo list) in one worker thread (`SessionFileReader`, ends after 30 s without work; an
  extra entry of the single binary's build) so a 10 MB file does not block the event loop, and a timeline
  that is unwatched, has no live session and was not used for 10 minutes leaves memory (a later read
  rebuilds it with a new `timelineId`).
- **Agent stream mode and CLI `--json` (sprint-098, `swe/features/desktop-client-protocol-followups-2.md`).**
  **Replaced in sprint 166 (`swe/features/daemon-performance.md` § B):** `hello.agentStreams`, `agentStreamsMode`,
  `Session.agentStreams`, `agentStreamRecipients()`, the `daemon_status` `agentStreams` member and the fixture
  `hello.agentStreams.json` are gone; a connection receives an agent's `agent_stream` frames only after
  `agent_stream_subscribe_request`. The text below describes the retired mechanism (the CLI `--json` part still holds).
  `hello.agentStreams?: "all" | "none"` (server feature flag `agentStreamsMode`, 0.0.119; other values
  mean `"all"`) is fixed per connection on both the direct and relay `hello` paths
  (`Session.agentStreams`). A `"none"` session gets no `agent_stream` frame (all five send sites go
  through `agentStreamRecipients()` in `ws/session.ts`) but still gets RPC replies, `agent_update`,
  `agent_ui_*`, `agent_timeline_reset`, `agent_todos_update`, `terminals_update` and history; the
  timeline is appended to regardless. `daemon_status` client entries carry `agentStreams` only when
  not `"all"`. SDK option `DaemonClientOptions.agentStreams`; the workbench does not send it.
  Fixture `hello.agentStreams.json`. CLI: `pi-studio --json daemon start|restart|pair|stop` prints
  exactly one JSON line (`{up, started, host, port, pairingUrl, relay}`; failures `error:
  "not_healthy" | "no_keypair" | "unprotected_bind" | "config_unreadable"` with a non-zero exit; `pair` `{pairingUrl, relay}`; `stop`
  `{stopped}`). `pairingUrl` is a credential on relay links.
- **Relay protocol 2 (`swe/architecture/relay-protocol.md`, `swe/features/relay-multi-client.md`).**
  A daemon holds one relay control socket (`relay_daemon_register` → `relay_registered`) and opens one
  data socket per client connection (`relay_dial` → `relay_daemon_attach` → `relay_paired`); a client sends
  `relay_client_connect`. After `relay_paired` every frame is a binary NaCl-box channel frame (hello/ready,
  counter nonces, daemon salt), so up to 32 clients share one daemon. The relay refuses with close codes
  4100–4109 (channel failures 4200) and applies flow control (1 MiB/256 KiB marks) and 30 s pings; the client's
  15 s connect limit surfaces as `RelayConnectError` reasons. The old per-frame JSON encryption envelope, the session
  bridge and the Cloudflare adapter are gone; a 0.0.120 daemon is parked and shown as `daemon_outdated`. Package detail:
  `packages/relay/AGENTS.md`.
- **Extension activity in the timeline (sprints 169–170, `swe/features/extension-activity-timeline.md`,
  `extension-tool-calls.md`).** Pi extensions add to a conversation without a client asking: `pi.sendMessage` becomes a
  `custom_message` row (`display: true` only; `details` and `detailsCut` since sprint 174, additive), `pi.sendUserMessage` a plain
  `user_message` row, and a run Pi starts on its own is a turn like a client's: the agent is `running` (so a prompt is
  refused with `busy`, Interrupt works, the idle sweep skips it), with `turn_started`…`turn_completed` and one
  `agent_update idle`. One `SessionRecorder` per attached session (`AgentManager.observeSessions`) holds the daemon's
  single subscription to a session and writes every event; a client prompt's echo is matched (`expectedEchoes`) so it
  is recorded once. An unmatched event from Pi is the extension's. `stripAnsi` lives in `@av-pi-studio/protocol`.
  Live results: `packages/server/docs/extension-activity-live-results.md`.
- **Ephemeral `agent_stream` events (sprint-058, `swe/features/tool-output-streaming.md`).** Two
  `AgentStreamEvent`s are live-only: a `tool_call` with `partial: true` (in-flight tool output
  snapshot) and `queue_update`. They are broadcast with a daemon-owned `timestamp` and **no `seq`**
  (`agent_stream.seq` is optional) and are never appended to the `AgentTimelineStore`, so they never
  appear in `fetch_agent_timeline_request` pages or the provider's replay history.
  `appendStreamEvent` (`packages/server/src/agent/agent-service.ts`) is the single rule site for the
  persisted-vs-ephemeral decision. Partials are throttled upstream by the Pi provider's
  `tool-output-coalescer.ts` (200 ms per call, 64 KiB tail cap). The mock provider's `#tool` prompt
  (`#tool` / `#tool shell|empty|fail|slow|ext|help`) emits a scripted start → partials → end
  tool call for credential-free smoke tests; `#ask` / `#ask one|cut|big|two|help` plays
  `ask_user_question` as rpiv-ask-user-question's RPC walk does (a running call, one awaited dialog per
  question, then rpiv's envelope text as `output` and the result as `details`); `#stream
  reasoning|fail|error` emits the `reasoning`,
  `turn_failed` and `error` kinds the normal mock turn never produces; `#stream svg` writes an assistant
  message with a ` ```svg ` block in 12-character deltas, one per 40 ms, for watching the workbench's live
  SVG rendering. See `docs/agent-stream-events.md`.
- **External-client wire fixtures (sprint-083, `swe/architecture/external-client-fixtures.md`).**
  `packages/protocol/fixtures/external-clients/` holds one canonical JSON frame per wire message an
  external client (the Rust dashboard) consumes or sends, shipped in the protocol package's npm
  `files`. **A fixture's shape is a published contract**: additive changes just edit/add the file; a
  breaking change (removed/renamed/retyped field, removed variant) needs the fixture edited in the
  same commit, a `formatVersion` bump in `manifest.json` and a dated `CHANGELOG.md` entry. Layer A
  (`packages/protocol/src/external-fixtures.test.ts`) validates the files and guards the signature;
  Layer B (`packages/server/src/daemon/external-fixtures-e2e.test.ts`) proves a live dev daemon still
  matches. Regenerate signatures with `npm run fixtures:update -w @av-pi-studio/protocol`; print
  candidates with `node packages/server/scripts/record-external-fixtures.ts` (after `npm run
  build:server`). See `packages/protocol/fixtures/external-clients/README.md`. Coverage includes the
  file-transfer RPCs (`file_download_*`, `file_upload_*`, `file_upload_complete`) and the terminal
  RPCs/broadcast (`*_terminal_request`/`_response`, `terminals_update`), `since` 0.0.118 (sprint-096);
  sprint-097 reshaped the download fixtures (`formatVersion` 2, `since` 0.0.119; see the sprint-097
  bullet above) and added the range, rejected and cancel fixtures.
  Sprint 170 (`formatVersion` 4, `since` 0.0.143) removed the `fetch` and `task` tool-call kinds (a tool that is not
  a Pi built-in is `{kind:"tool", name, arguments?, argumentsCut?, output?, images?, imagesOmitted?, details?, detailsCut?}`;
  `details`/`detailsCut` are the completed call's result `details` trimmed like the arguments, added in sprint 172
  as the additive `agent_stream.tool_call.tool.details.json`, `formatVersion` stays 4, absent on a start or partial
  event, `swe/features/questionnaire-form.md` § Wire) and added
  `agent_stream.tool_call.tool.json` and `agent_stream.custom_message.json`; sprint 174 added `agent_stream.custom_message.details.json` (additive, `formatVersion` stays 4).
  Sprint 166 (`formatVersion` 3, `since` 0.0.141) removed `hello.agentStreams.json`, added the six stream
  subscribe/unsubscribe fixtures (`agent_stream_subscribe_request`, `_response` with its `.unchanged` and
  `.refused` variants, `agent_stream_unsubscribe_request`/`_response`) and gave
  `fetch_agent_timeline_response.json` `timelineId` and `hasOlder`.
  The ten file-transfer/terminal **binary frames** (including `file_transfer.begin.download`) are fixtured in the `binary/` subdirectory (own
  manifest and `formatVersion`, round-trip-tested against the real codecs by
  `external-binary-fixtures.test.ts`); a subdirectory because the dashboard's vendored test rejects
  unlisted top-level `*.json`.

---

## Agent provider model

The daemon is **provider-agnostic**. The `AgentClient` / `AgentSession` interfaces in
`packages/server/src/agent/provider-contract.ts` are the only surface the rest of the daemon touches.
Two providers ship today:

- **`pi`** — spawns `pi --mode rpc` (bundled inside `@earendil-works/pi-coding-agent`), speaks the
  Pi JSONL RPC protocol, maps Pi events to `AgentStreamEvent`s.
- **`mock`** — in-process stub that emits synthetic events; needs no credentials; used for smoke
  testing.

`agents.providers` in `config.json` holds only the `pi` entry (`command`, `env`); any other key fails config load. A `config.json` that exists but is not valid JSON, is not an object, or fails the schema is never read as empty: `loadConfig` throws `ConfigUnreadableError` (`config_unreadable`, naming the file), the daemon logs it, exits 1 and never listens, no writer (`persistExtensionPacks`, `persistUpdateAutoCheck`, the CLI's `set-password` and relay-env persist) touches the file, and `pi-studio daemon start|restart|pair` and `extensions list --local` report it (`--json`: `{up:false, host, port, error:"config_unreadable"}`). A missing file is still an empty config.
`pi` needs a model-provider credential before it can run a turn — `pi-studio auth login` (CLI-local,
no daemon required; `packages/cli/AGENTS.md`'s `auth` group) is the supported way to provide one
without hand-editing Pi's `auth.json` or discovering `/login` inside `pi-studio pi`'s pass-through
TUI. A remote client without shell access reaches the same underlying Pi auth engine over the
WebSocket instead — the `provider_auth_*` RPC family (§ Protocol overview above,
`packages/server/AGENTS.md`'s "Provider auth" subsystem section); both paths write to the same
`auth.json`/`models.json` a daemon-spawned `pi --mode rpc` process reads (`resolvePiAuthPaths`).

**Built-in extension: `show_figure`** (sprints 179–180, `swe/features/timeline-figures.md`). Every Pi session the
daemon starts loads `providers/pi/builtin-extensions/figures.ts` with `-e` (the single binary ships it as
`builtin-extensions/figures.js` in its version folder); the model-list process does not. The tool copies an image
(PNG, JPEG, WebP, GIF, SVG) into `figures/<agentId>/<sha256>.<ext>` and a script of at most 1 MiB beside it (data
files are never opened), returns `details.figure` (`figureDetailsSchema`, `@av-pi-studio/protocol`), and gives a vision
model a resized look (≤ 1024 px, ≤ 128 KiB; at most three per assistant message; never in client frames). Calls run
one after another; the folder is capped at 500 MiB per agent. Env for Pi: `PI_STUDIO_FIGURES_DIR`, `PI_STUDIO_AGENT_ID`.
The workbench renders the call as a figure card (Open, Save as `<title>.<ext>`, saved and current file links). Live
check: `packages/server/docs/timeline-figures-live-results.md`.

**Idle Pi processes.** A `pi` agent whose process has seen no activity for `agents.idleTimeoutMinutes` (default **20**;
env `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES` wins; `0` never closes) loses its process: the production daemon sweeps once a
minute (`packages/server/src/agent/idle-session-reaper.ts`), so a process closes between the period and one minute
after it. Never closed: an agent that is running, compacting or starting, one with a pending `agent_ui` dialog, and one
whose Pi process has child processes (`pgrep -P <pid>`; no `pgrep`, no pid or Windows means "cannot tell" and nothing
is closed, one `warn` per daemon). The handle is saved on the record, nothing is broadcast and the status stays `idle`: a
closed agent is an agent after a daemon restart, and the next prompt (or any `ensureSession` caller) resumes it from
the saved session (`turn_started` about 0.25 s after the request, also for a 10 MB session). What lives only in the Pi
process is lost: the live model/thinking-level/context figures (a closed agent has no session, so
`agent_session_stats_request` and `agent_thinking_levels_request` answer `rpc_error`, which the workbench shows as
an empty status bar and an unmarked thinking menu). A background job started by the bash tool is reparented away from
Pi when the tool's shell exits, so it neither keeps the agent open nor dies with the close (live check
`packages/server/docs/idle-processes-live-results.md`). The dev daemon (mock sessions) never closes.

---

## Persistence layout (`$PI_STUDIO_HOME/`)

```
config.json           Daemon config (password hash, provider overrides, relay, …) — written 0600
pi-studio.pid         PID of the running daemon (written once the daemon is listening, so a second daemon that loses the port never names itself in it; removed on a clean shutdown only when it still names that process)
update-result.json    Written by the update restart helper once the new daemon answers; the daemon reads and removes it at start and, while it has no result, polls for it for 30 s → `lastResult` of the update status (unreadable → removed and logged)
update-skip.json      The one version a rollback or failed update names (`{version}`, written atomically); that version is not offered again until a newer one appears (any install kind; `skippedVersion` on the status; a manual check still offers it; unreadable → removed and logged)
bin/                  The single binary's own folders (only where the binary was installed here, by the app or a binary update):
                       `versions/<x.y.z>/pi-studio` one folder per installed version, `current` a symbolic link to the one in use
                       (switched by rename; the app and the optional `~/.local/bin/pi-studio` link run through it), `tmp/` downloads and unpacking
logs/update-restart.log  The update restart helper's own log (written outside the daemon's pino logs, so it survives the old daemon's exit)
server-id             Stable server identity (plain UUID via randomUUID()), unless PI_STUDIO_SERVER_ID is set; an empty or
                       unreadable file is set aside as `server-id.corrupt-<timestamp>`, logged, and a new id is written
daemon-keypair.json   Persistent Curve25519 keypair (pairing / outbound relay E2EE) — written 0600;
                       replace via `pi-studio daemon rotate-key` (revokes all pairing links); a damaged file is set aside as
                       `daemon-keypair.json.corrupt-<timestamp>`, logged, and a new pair is written 0600 (pairings are lost)
extensions-state.json Preinstalled-extensions sync bookkeeping: per-pi-home offered/failures/
                       lastSync (features/preinstalled-extensions.md § State file)
viewer-settings.json Daemon-backed per-viewer kill switch + opaque config for the viewer plugin
                       registry (viewers/ subsystem); a damaged file is set aside as
                       `viewer-settings.json.corrupt-<timestamp>` and loads as an empty document (client defaults)
package-filters.json  The resource filters a Pi package entry had when it was switched off in Settings → Extensions,
                       per Pi home and package identity, so switching it on puts them back; a damaged file is set aside
                       as `package-filters.json.corrupt-<timestamp>` and loads empty (those packages come back with no filters)
pending-uploads.json  Temporary files of the uploads in progress (`.pistudio-upload-<hex>.part`);
                       the next daemon removes every listed file at start, then this file
figures/<agentId>/    `show_figure` snapshots (`<sha256>.<ext>`) and script copies; removed with the agent (not on
                       archive), a folder with no agent is removed at the next start; at most 500 MiB per agent
python/               The managed Python of the Science pack (only when the host's `python3` lacks the packages):
                       `uv/`, `interpreters/`, `envs/<setId>/`, `current` (link to the ready environment), `state.json`
                       (attempts per set; a damaged file is set aside as `.corrupt-<timestamp>`), `install.lock`, `tmp/`
                       (uv's cache, removed after an install); about 350 MB; removed when no selected pack needs it
logs/                 Rotating NDJSON log files (pino)
agents/
  <sanitized-cwd>/
    <agentId>.json    Agent record (status, config, labels, persistence handle, `lastUserMessageAt` stamped when a prompt is accepted, …); no timeline rows; a damaged record is set
                       aside as `<agentId>.json.corrupt-<timestamp>`; an unreadable entry (dangling symlink) is logged and skipped
projects/
  projects.json       Project registry (a record that fails its schema is dropped; the rest are kept, the original set aside as `.corrupt-<timestamp>`)
  workspaces.json     Workspace registry (same rule)
```

All entity files use `.passthrough()` schemas and optional fields — unknown/future fields are
tolerated without a migration framework. A damaged entity, identity or settings file above (registries, agent records,
`server-id`, `daemon-keypair.json`, `viewer-settings.json`) is set aside as `<name>.corrupt-<timestamp>` (never overwritten
by the next save) and replaced by defaults; `config.json` is never set aside or rewritten, it stops the start (`config_unreadable`).

---

## Key invariants / coding conventions

1. **Append-only wire protocol.** Never remove or narrow a field in `packages/protocol`. Add new
   optional fields only.
2. **`protocol` has zero workspace imports.** It must remain usable by browser/RN clients.
3. **Provider isolation.** `packages/server/src/agent/provider-contract.ts` is the only interface
   the server imports; never import `pi/` or `mock/` directly from outside the `agent/` directory.
4. **RPC handler registration is explicit.** Use `HandlerRegistry.register()` in a bootstrap/
   dev-bootstrap module, not auto-discovery.
5. **All schemas use `.passthrough()` and optional fields** so old daemons can load data written by
   newer ones.
6. **`rpcTimeoutMs` ≠ socket death.** An RPC timeout is an operation-level failure; it must not
   close or trigger reconnect on the WebSocket.
7. **`~` in a `cwd`/path is expanded server-side** to the daemon host's home directory before
   passing to the agent or touching the filesystem — one helper,
   `packages/server/src/files/resolve-path.ts`'s `expandHome`, used by every file RPC (including the
   file explorer) and by agent spawn. The client half of the same rule: a client MUST take the home
   directory from `server_info.homeDir` and never derive one locally (a browser on macOS may be
   driving a Linux daemon, and vice versa); an absent `homeDir` means "leave the tilde alone", not
   "guess".
8. **Binary frame codec is cross-platform** (Uint8Array, no Node Buffer) so it runs in browsers
   and React Native as well as Node.

---

## Where to find specifications

- `swe/MAIN-SCOPE.md` — system overview and package responsibilities
- `swe/architecture/` — deep dives (websocket-protocol, persistence, agent-lifecycle,
  client-app-runtime, daemon-bootstrap, relay-e2ee, relay-protocol, …)
- `swe/features/` — feature-level specs (agent-sessions, terminals, cli, projects-
  workspaces, git-checkout, file-explorer-transfer, …)

---

## Package AGENTS.md index

| Package | File |
|---------|------|
| protocol | `packages/protocol/AGENTS.md` |
| client | `packages/client/AGENTS.md` |
| server | `packages/server/AGENTS.md` |
| cli | `packages/cli/AGENTS.md` |
| relay | `packages/relay/AGENTS.md` |
| web-client | `packages/web-client/AGENTS.md` |
| ui-library | `packages/ui-library/AGENTS.md` |
| workbench | `packages/workbench/AGENTS.md` |
| ui-gallery | `packages/ui-gallery/AGENTS.md` |
