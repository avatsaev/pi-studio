# Implementation Plan

> Derived from the clean-room scope in `swe/`. Sprints and tasks are listed in
> implementation order. Execute with the `clean-room-implement` agent, one sprint at a time.
> Task numbering restarts at 001 within each sprint; numeric order = execution order.

## Strategy

Build bottom-up so a later task never depends on something unbuilt:
1. **Foundation** (sprint 001–003): monorepo + tooling, the shared `protocol` wire contract, then
   persistence + configuration.
2. **Daemon core** (sprint 004–006): bootstrap/security/WS server, provider + lifecycle, then agent
   sessions/timeline/permissions — the runnable heart of the system.
3. **Client SDK** (sprint 007): the `@av-pi-studio/client` driver + facade so CLI and app share one
   client.
4. **Workspace & orchestration features** (sprint 008–010): projects/worktrees/git, then
   terminals/proxy/files, then MCP/chat/schedules/loops.
5. **Client logic** (sprint 011–016): CLI, then the visual UI *logic layer* — design system, screens,
   workspace shell, timeline/composer, and feature panels built as **framework-agnostic view models**
   (pure TypeScript, Vitest-tested).
6. **UI render layer** (sprint 017–022): a **React 19 + Vite DOM** app (web + Electron only, no mobile)
   that renders the sprint 012–016 view models — runtime foundation, primitives + nav chrome, navigation
   screens, the workspace shell, timeline/composer, and feature panels. The UI/UX mirrors the reference
   app (Paseo); the DOM stack replaces its Expo/React-Native-Web stack (see
   `architecture/design-system.md` § UI technology stack).
7. **Remote access & desktop** (sprint 023–025): relay E2EE, the Electron desktop shell (which wraps the
   Vite web build), then Electron-only SSH gateway connections after the desktop shell exists.

Each sprint ends in a buildable, testable state. Tests run per-file with Vitest
(`npx vitest run <file>`); the daemon is exercised in tests via the in-process `mock` provider.

## Sprint overview
| # | Sprint | Goal | Tasks |
|---|--------|------|-------|
| 001 | `sprint-001-foundation` | Monorepo, tooling, build layering, validation conventions | 3 |
| 002 | `sprint-002-protocol` | Shared wire contract: envelopes, caps, session schemas, binary codecs | 5 |
| 003 | `sprint-003-persistence-config` | File-based JSON stores + daemon/project config | 4 |
| 004 | `sprint-004-daemon-bootstrap-security` | PID lock/identity, HTTP+WS servers, auth, routing, bootstrap | 5 |
| 005 | `sprint-005-provider-lifecycle` | Provider contracts + Pi adapter + registry/snapshot + AgentManager + archive | 5 |
| 006 | `sprint-006-agent-sessions-timeline` | Timeline store, create/run/stream, fetch, ops, permissions, structured-gen | 6 |
| 007 | `sprint-007-client-sdk` | DaemonClient driver, Pi-StudioClient facade, terminal router/reconnect | 3 |
| 008 | `sprint-008-projects-worktrees-git` | Projects/workspaces, worktrees, git status/ops, GitHub PRs | 6 |
| 009 | `sprint-009-terminals-proxy-files` | PTY terminals, service proxy, file explorer/transfer, highlight | 6 |
| 010 | `sprint-010-orchestration` | MCP server, chat rooms, schedules/heartbeats, loops | 4 |
| 011 | `sprint-011-cli` | Commander CLI: core, agent, daemon, feature command groups | 4 |
| 012 | `sprint-012-ui-foundation` | Design-system tokens/themes, styling-engine conventions, shared primitives, localization + keyboard-shortcut infra, white-label branding | 6 |
| 013 | `sprint-013-app-navigation-screens` | Host runtime/app shell, routing, onboarding/pairing, open-project/new-workspace, settings/projects/sidebar, cross-host sessions/schedules + command center | 5 |
| 014 | `sprint-014-workspace-shell` | Tab model/registry, pane/split + DnD, screen composition/headers, seeding/pinned-targets/gating/mobile switcher | 4 |
| 015 | `sprint-015-timeline-and-composer-ui` | Timeline reducers/render model + rows + tool-cards + diffs/permissions + markdown, composer surface/stores, rewind | 7 |
| 016 | `sprint-016-feature-panels-ui` | Panel contract, file explorer/preview, git panel (+ PR activity/context-attach), terminal pane, browser pane + subagents track | 5 |
| 017 | `sprint-017-app-runtime-foundation` | Vite+React DOM app scaffold + build targets, theme→CSS bridge, providers/stores, router shell + boot gating | 4 |
| 018 | `sprint-018-ui-primitives-nav-chrome` | Core DOM primitives, overlay/portal/feedback infra, left sidebar + command center | 3 |
| 019 | `sprint-019-navigation-screens` | Onboarding/pairing, home/sessions, open-project/new-workspace, settings/projects/hosts, schedules + command-center wiring | 5 |
| 020 | `sprint-020-workspace-shell-screens` | Workspace scaffold + route gating, tab strip + pins, pane/split tree + web DnD, header/switcher/bulk-close | 4 |
| 021 | `sprint-021-timeline-composer-screens` | Virtualized timeline + rows/markdown + tool/diff/permission cards, composer surface, rewind UI | 5 |
| 022 | `sprint-022-feature-panel-screens` | Explorer + file preview, git panel (+PR activity/attach), terminal pane (xterm), browser pane + subagents track | 4 |
| 023 | `sprint-023-data-hooks-integration` | Session store (Zustand), React Query hooks for all entities, terminal stream controller, connection provider wiring | 5 |
| 024 | `sprint-024-workspace-wiring` | Workspace route state, tab layout store, pane content router with keepalive, timeline subscription, header/sidebar live wiring | 4 |
| 025 | `sprint-025-composer-full` | Draft persistence (IndexedDB), full submission pipeline, attachments (image/GitHub/browser), autocomplete with real data, voice dictation, provider usage | 4 |
| 026 | `sprint-026-timeline-full` | Streaming message render, syntax highlighting, tool call detail sheets + permission RPC, thinking/activity/compaction, rewind/fork integration | 4 |
| 027 | `sprint-027-git-full` | Production diff viewer (unified/split + word-level), commit box, branch switcher, PR panel with real data, checkout status, worktree UI | 4 |
| 029 | `sprint-029-final-app-shell` | Assemble the real root shell (theme boundary, left sidebar, command center, shortcuts) replacing the ad hoc placeholder; wire real screens (Home/Sessions/Schedules/Settings) to live data via adapters; assemble the real Workspace screen (tab strip/pane tree/header); wire boot gating + route grammar + onboarding | 4 |
| 030 | `sprint-030-integration-gap-closure` | Close integration gaps in the shipped web app: agent-detail route, new-agent provider picker, tab context actions + pinned quick-launch, schedule detail view, live header fields + bundle code-splitting | 5 |
| 032 | `sprint-032-relay-e2ee` | Relay crypto/channels, daemon+client transports, Cloudflare server | 4 |
| 035 | `sprint-035-production-daemon` | Real production daemon: bootstrap + real Pi provider + disk persistence, register ALL handlers, terminals/binary frames, security + E2E (no mocks) | 4 |
| 036 | `sprint-036-paseo-ux-parity` | Full Paseo UX/UI parity for the whole app: design tokens, sidebar redesign, navigation screens, workspace shell, timeline/composer, feature panels + wiring gaps | 6 |
| 037 | `sprint-037-agent-slash-commands` | Server+SDK+CLI support for Pi built-in slash commands that have RPC equivalents (`/session`, `/compact`, `/new`, `/resume`, `/fork`, `/clone`, `/name`, `/export`, `/model`, `/copy`): protocol schemas, provider-contract + Pi adapter, daemon handlers, mock, SDK facade, CLI (web-client deferred) | 6 |
| 038 | `sprint-038-tab-strip-new-tab-menu` | web-client: TabStrip "+" button opening a New chat / New terminal menu, scoped to the active workspace (GitHub issue #8); dedupes the New-chat-tab creation path into one shared helper alongside the existing `openNewTerminal` | 3 |
| 039 | `sprint-039-agent-turn-steering` | Steer a live agent turn end-to-end: inject a message mid-turn (Pi `steer`/`follow_up`) + `queue_update` event — protocol schemas, provider-contract + Pi adapter, daemon handlers, mock, SDK facade, CLI, and web-client (Send→Steer swap + queued badge) | 8 |
| 040 | `sprint-040-agent-command-discovery` | Server-only: surface Pi's `get_commands` (extension commands, prompt templates, skills) as a per-session `agent_list_commands_request` discovery RPC — protocol schemas, enriched command-definition contract + Pi adapter `listCommands`, daemon handler, mock + docs (SDK/CLI/UI deferred) | 4 |
| 041 | `sprint-041-agent-turn-settlement` | Fix premature turn termination: the Pi adapter declares a turn terminal on the first `agent_end`, but Pi emits one `agent_end` per low-level run (with `willRetry`) and a single `agent_settled` at the true end — retried/compaction/continued turns appear finished mid-flight, lose post-retry stream rows, flip status to idle early, and can auto-archive a live agent. Make the event-mapper settlement-driven (honour `willRetry`, derive terminal kind from the settled run's `stopReason`), wire it per-session, add a fake-transport `agent_settled` + retry-subscription regression, and sync scope/AGENTS docs | 3 |
| 042 | `sprint-042-workspace-status-bar` | web-client: a full-width ~75px bottom powerline status bar for the active session — icon-prefixed segments (model · cwd · git branch+ahead/behind/dirty/conflict · context % · token total · cost), fully swapping on session switch with live branch and per-session-cached stats. UI-primary: adds optional `model`/`provider` to `list_agents_response` and a poll-reconciled `model` to `agent_session_stats` (append-only); retains git branch meta in git-store, adds `SessionEntry.model` + a per-session stats-store, a `use-session-stats` poll, pure formatters, the `StatusBar` component, and docs | 7 |
| 043 | `sprint-043-model-selector` | web-client: a per-conversation model selector in the chat composer (left of the input) showing the current model, opening an anchored popup with a fuzzy search filter, checkmark on the selected model (sorted first), and rows of `label (id)` with the id in muted text. Unblocks the picker by registering the previously-unserved `list_provider_models` daemon RPC (both bootstraps, via `AgentClient.listModels`), types the client SDK response, and reuses the fully-wired `agent_set_model_request` for selection. | 5 |
| 044 | `sprint-044-molecule-viewer-live-files` | web-client + daemon: a **molecule viewer** tab type built on `@molviewer/core` — molecular files (`.pdb`/`.cif`/`.xyz`/`.mol`/`.mol2`/`.gro`/`.lammpstrj`/`.xsf`/POSCAR) open in a 3D viewer instead of the text viewer, plus an empty "New molecule view" from the TabStrip "+" menu. Adds the daemon's **first real filesystem watcher** (`FileWatchService`, `fs.watch` per directory, ref-counted, 150 ms coalescing) behind a `file_watch_*` subscription family, which powers both an edit-gated live reload of open molecule tabs (`sourceMode="update"` preserves camera/selection; skipped while the user has unsaved in-viewer edits) and a **live file tree** (expanded directories refresh on create/delete/rename from any writer, not just agent tools). Also raises the file-read ceiling — 512 KiB → 5 MiB inline (async, so a big read no longer blocks the event loop), streamed uncapped above that, 30 MiB display cap. Fixes a pre-existing per-session subscription leak on disconnect on the way past. | 10 |
| 045 | `sprint-045-inline-image-rendering` | web-client + daemon + protocol: **inline images in the chat timeline**. `![alt](path)` in a finalized assistant message renders the real image, with bytes streamed over the existing chunked binary file-transfer path — workspace-relative, absolute, and `~` paths all resolve; remote URLs pass through untouched; non-image extensions and missing files degrade to readable text, never a broken-image glyph. Reuses the seam that already exists (`react-markdown`'s per-tag override map, currently holding only `code`) plus a new ref-counted LRU object-URL cache, because the file-viewer download hook's revoke-on-unmount ownership is wrong under timeline virtualization. Second half: a new client→daemon `inline_image_markdown` capability advertised in `hello` (web-client currently advertises none) that makes the daemon append a short image-rendering instruction to the session's system prompt at create time, so only surfaces that can render images are told to emit them. Also closes two pre-existing defects the feature trips over: `file_download_token_request` never expanded `~` (unlike `file_read_request`), and session **resume** dropped the per-session `systemPrompt`. | 7 |
| 046 | `sprint-046-file-explorer-move` | web-client + daemon: **drag-and-drop move/rename in the file explorer**. Adds the file surface's first mutation of this kind — a `fs.rename`-shaped `file_move_request` on `FileExplorerService` with all eight rejections decided server-side (`empty_path`, `invalid_name`, `not_found`, `not_a_directory`, `same_path`, `into_descendant`, `exists`, `cross_device`), and **parent-only** symlink resolution so a symlink row moves as the link, not its target. A same-parent destination is a rename, so no second RPC is ever needed for that. Collision is a hard error — never overwrite, never merge. On the client it extends the **native HTML5** drop zone already serving OS-file uploads with an `application/x-pi-studio-path` MIME type (dnd-kit is deliberately not used: it fits `TabStrip`'s flat reordering, not re-parenting into a virtualized tree), puts every legality rule in one pure `resolveMoveTarget`, carries expanded paths + selection to the new prefix via `repathAfterMove`, invalidates exactly the two affected listings, and reopens an open tab at its new path. | 6 |
| 047 | `sprint-047-file-explorer-rename` | web-client + daemon: **explicit rename in the file explorer**, completing item 9 of the improvements triage. Rename is a same-parent `file_move_request`, so no new RPC is needed — the work is a row-substituting inline editor (`file-tree.ts` replaces the edited row rather than inserting one, keeping `TreeNode` hook-free), sibling `renaming` state in `explorer-store` that is mutually exclusive with the create draft, and a context-menu-only trigger (**no F2** — recorded decision). Extracts `moveDropped`'s post-move sequence into a shared `applyMove` and corrects two defects in it: the daemon-echoed destination was discarded, and diff tabs on the moved path closed **silently** — they now stay closed (a per-path `git diff` after a rename renders the whole file as additions) but the status line reports the count. One daemon fix: `moveEntry` validated the trimmed destination basename but joined the untrimmed one. | 6 |
| 050 | `sprint-050-connection-resilience` | web-client + client SDK: fix two connection-layer failure modes that browsers impose and this app's core usage pattern (watch long-running agents while doing something else) makes constant. **(a)** Hidden-tab timer throttling stretches the reconnect ladder from sub-second to minute-granularity — fixed by backing `ReconnectionManager`'s backoff with a Web Worker through the `setTimer`/`clearTimer` seam it already exposes for tests, so no SDK change is needed for it. **(b)** A half-open socket after laptop sleep / NAT expiry leaves the UI reading `open` forever, because the web client has **no client→server liveness loop** and socket events are its only inputs — fixed by a `ping` probe fired on tab-visible/network-online that closes the socket (code 4000) when it times out. That probe is the one caller permitted to conclude socket death from a timeout; the reconciliation against invariant 6 (`rpcTimeoutMs` ≠ socket death) is written into the scope and must be commented at the call site. Adds one additive SDK method, `ReconnectionManager.reconnectNow()`, so a resume signal can bypass the remaining backoff rung instead of waiting it out. No protocol, daemon, or persistence change. | 4 |
| 051 | `sprint-051-file-link-rendering` | web-client + daemon + protocol: **actionable file links in the chat timeline** (`[label](path)` opens the file as a tab), the sibling feature to sprint-045's inline images sharing its capability→instruction→markdown-override shape. Fixes a shared pane-targeting defect along the way — click-to-open (both this feature's and the pre-existing inline-image one) currently lands in whichever pane is globally focused rather than the pane the message is rendered in, because no component between the pane host and a markdown node-override carries a pane id — and fixes a shared classifier gap (`classifyImageSrc`'s `local` results were unnormalized and not percent-decoded, which would have silently broken this feature's tab-reuse acceptance criteria). Drag-to-split reuses the existing Files-tree `path` payload with zero drop-side changes. Generalizes the daemon's single-capability system-prompt ternary into an ordered, N-capability composition so both instructions compose deterministically. | 6 |
| 052 | `sprint-052-terminal-sizing` | web-client + daemon: fix the terminal's **PTY size handshake**, the single root cause behind unused horizontal space, mangled long-command editing, ghost characters on backspace, and scrambled redraws. The PTY runs at the 80×24 default for its whole life while xterm renders ~140×35, because `TerminalPanel` calls `fitAddon.fit()` *before* attaching `onResize` and `FitAddon` only resizes on a dimension **change** — so the one size-changing fit of the panel's life fires with no listener, and every later refit is a silent no-op. Implements all three size-claim triggers the scope has always specified and the code has never had (create-time `cols`/`rows`, genuine viewport change, focus/tap), with dedupe, coalescing, and the explicit non-triggers enforced. Second, independent garbling cause fixed too: the daemon's 64 KiB snapshot ring is cut on a raw byte boundary (frequently mid-escape-sequence) and the client `clear()`s instead of `reset()`ing before replay. Zero protocol change; the daemon already forwards `cols`/`rows`. | 6 |
| 053 | `sprint-053-terminal-fidelity` | web-client + daemon + protocol: the terminal's remaining conformance gaps, all against **already-written** scope. **(a)** The emulator ignores the appearance system entirely — a hardcoded 19-colour dark literal and the *unscaled* `baseFontSize.sm` — while `colors.terminal` already builds a full per-variant xterm ANSI map and `theme.ts` already scales every rung from the user's 10–24 px setting; unreachable from a component because `ThemeBoundary` keeps the controller private and only emits CSS vars, so a theme context lands first. A font change alters cell metrics, hence refit + size claim. **(b)** An exited PTY leaves a zombie tab: there is no close opcode, `onExit` only clears subscribers, and the `terminals_update` broadcast has zero web-client consumers (and isn't even sent on self-exit). **(c)** Implements restore **tier 2** — `Restore` (`0x05`), `terminal-restore-modes`, and `terminal_reflowable_snapshot` have all existed since sprint-002 and are wholly dead: no server path emits the frame, no client advertises the capability. A serialized headless-grid redraw makes reattach width-correct instead of approximate. | 6 |
| 054 | `sprint-054-provider-auth-cli` | cli only: **`pi-studio auth login/status/logout`** — close the post-install onboarding gap where a user must hand-edit Pi's `auth.json` or discover `/login` inside the foreign `pi-studio pi` TUI before any agent can run. Pi's own CLI has **no headless login** (`pi auth` is read-side only: `check`/`api_key`/`bearer_token`), but its auth engine is fully programmatic and exported from the package main entry: `ModelRuntime.create({authPath})` + `getProviders`/`checkAuth`/`login`/`logout`, driven by a UI-agnostic `AuthInteraction` (`prompt` over text/secret/select/manual_code, `notify` over info/auth_url/device_code/progress). So this sprint reimplements **nothing** — it supplies a readline interaction (masked secrets, numbered selects, QR for OAuth URLs and device codes) and the path resolution that makes CLI-written credentials the exact ones daemon-spawned `pi --mode rpc` processes read (`<piHome>/agent/auth.json`, parity with the server's `piHomeEnv()`). Pi loads **lazily** — its main entry drags the whole TUI graph, so `--help` must not pay for it. Local and daemon-free by construction: no protocol, no RPC, no WebSocket. Scope: `features/provider-auth-cli.md`; the daemon-mediated (`provider-auth-rpc.md`) and browser (`provider-auth-ui.md`) siblings are deliberately separate, later, and independent. | 6 |
| 055 | `sprint-055-provider-auth-rpc` | protocol + daemon (no client, no CLI): the **daemon-side half** of provider auth — five flat RPC pairs (`provider_auth_list`/`login`/`respond`/`cancel`/`logout`) plus a `provider_auth_flow_event` per-session push, letting a browser or relay-remote client authenticate a model provider **on the daemon host**, which is the only place credentials are useful (that is where `pi --mode rpc` children spawn and read `auth.json`). Sprint-054 closed the same gap for someone with a shell on that machine; this closes it for everyone else. The inversion is the work: Pi drives login by *calling back* (`notify(event)` synchronous, `prompt(p): Promise<string>`), so the daemon parks the promise, pushes an event, and resolves it from a later RPC — with one flow per session, a 10-min TTL, opaque `not_found` for cross-session access, and disconnect-cancels-flow riding `SessionSubscriptions`'s existing close hook for free. Three planning-time source findings reshaped the scope doc before any task was written: a handler **cannot choose an `rpc_error` code** (only `unknown_message_type`/`handler_error` exist, from a module-private sender), so domain failures use `{ ok, error }` payloads per `file_watch_subscribe_response`'s precedent; `checkAuth()` really can hang (sprint-054 shipped a 3 s bound degrading to `"unknown"`); and Pi's own `login()` races `interaction.signal` and throws its **own** `AbortError`, so cancellation must be judged by `signal.aborted`, never by error type. Lazy `import()` of `ModelRuntime` is **not** a startup win here (the daemon already statically imports the package via `session-hydration.ts`) — it exists so a daemon whose Pi runtime fails to construct still boots and serves everything else, retrying on the next call. Production bootstrap only; `dev-bootstrap.ts` stays mock-only, so the dev daemon answers `unknown_message_type` with no `if (dev)` branch anywhere. | 5 |
| 056 | `sprint-056-extensions-sync-engine` | server only (no protocol, no client, no CLI): the **engine half** of curated preinstalled Pi extensions — a fresh install runs a bare `pi`, and every user repeats the same manual hunt through `pi.dev/packages`. The daemon now ensures a curated set is present in the bundled Pi's global settings: one `core` pack of 7 **unpinned** npm sources, installed once via `pi install` and then left alone forever. Unpinned is forced, not lazy — `pi update` skips pinned npm specs (`if (!parsed.pinned)`, pi 0.84.1 `package-manager.js:840`), so a Pi-Studio pin would permanently exclude that extension from the user's own updater. The whole design is one rule: **sync installs an identity exactly once, ever**; `offered`-as-intent plus a byte-compare against what sync last wrote means a `pi remove` sticks forever and any hand-edit transfers ownership permanently, so a user who also runs `pi` standalone never fights the daemon over `settings.json`. Failure isolation is a hard requirement, not a nicety: one 404/401/timeout/crashing-postinstall never aborts the run, never blocks the other packages, and never fails the sync — `partial` is a normal end state. Fire-and-forget after the WS listener binds, so readiness is never delayed; `dev-bootstrap` deliberately untouched. Kill switch is one config key or one env var. Task 001 front-loads the five open `TODO(verify)` probes against the live pi CLI because the path-parity guarantee (install location == the dir spawned agents load from) is the one unverified assumption every later task is built on. Pack **selection** ships fully built with nothing yet to select — `core` is implicit, `swe`/`science`/`data` are comments awaiting a pure data edit. The RPC/SDK/CLI surface is sprint-057. | 6 |
| 057 | `sprint-057-extensions-cli-rpc` | protocol + daemon + client + cli: the **surface half** of curated preinstalled extensions. Sprint-056's engine is fully functional but only reachable by hand-editing `config.json` or exporting env vars — nobody discovers a feature that has no command. This adds two flat RPC pairs (`extension_packs_list`/`_set`), an `extensionPacks` feature flag, two `PiStudioClient` methods, and `pi-studio extensions list/select/sync`. Three findings shape it. **(a)** The daemon has **no config writer at all** — only the CLI writes `config.json` (`setDaemonPassword`, `persistRelayEnvOverrides`), so persisting a selection is new capability with a real trap: `loadConfig` returns `overlayEnv(file, env)`, so persisting the *loaded* config would bake every `PI_STUDIO_*` override permanently onto disk, turning a one-shot `PI_STUDIO_EXTENSIONS_AUTOSYNC=false` into a permanent kill switch. Task 002 isolates a raw-file read-merge-write for exactly that reason, and its headline test asserts env vars never reach the file. **(b)** `bootstrap.ts` loads config **once** into long-lived services, so a handler that only persists to disk leaves the running daemon syncing the *old* selection until restart — invisibly, since the file looks right. The service owns both halves. **(c)** `set` returns only after its sync completes, which on a first run exceeds the SDK's default 30 s `rpcTimeoutMs`; the CLI passes 600 s explicitly rather than widening `runRpc`, so the flagship first-run command can't print "timed out" while installs are actually succeeding. `list --local` runs the pure planner in-process with no daemon (mirroring the `auth` group) — which contradicts root `AGENTS.md`'s cli→server "no runtime imports" sentence, so task 005 must amend that sentence or drop the flag, explicitly. Exit codes stay dumb: `0` on `ok`/`noop`, error otherwise — the earlier draft's carve-out died with the private package that motivated it. | 6 |
| 058 | `sprint-058-tool-output-streaming` | server + protocol + web-client + cli: **live in-flight tool output**. A long-running tool call is silent dead air today — Pi streams `tool_execution_update` with the *accumulated* partial result, but the event mapper drops it, so a `ToolCard` for a 2-minute `npm test` shows a bare `running` badge until the tool ends, indistinguishable from a hang. The design is deliberately minimal: **no new event kind**. Partials ride the existing `tool_call` event with `status: "running"` plus one new optional `partial: true` field, because the client's `mergeTool()` already replaces `output` with the latest non-empty value per `callId` — an unmodified client renders streamed output with zero changes, and an old daemon simply never sends partials. Snapshots are **ephemeral**, exactly like `queue_update`: broadcast with no `seq` (already optional on the wire), never appended to the timeline, never in fetched history, never in the provider's replay buffer — `projectRows` collapses a tool call into one item anyway, so persisting superseded snapshots would pay storage and frame cost for data discarded at projection time. Because each snapshot is accumulated rather than a delta, coalescing is lossless: a per-`callId` throttle (200 ms leading+trailing, latest-wins) with a 64 KiB **tail** cap bounds rate and frame size. Two traps found while scoping carry their own tasks: `outputOf` reads `result.content`, but update events carry `partialResult.content`, so left unchanged the feature silently produces empty snapshots; and a trailing-edge timer firing after `tool_execution_end` regresses the card's badge from `completed` back to `running`, since `onToolCall` derives status from the latest event — cancellation on the terminal event is an acceptance criterion with its own race test, not a footnote. Also closes a spec-vs-code contradiction found in passing: `queue_update` is *specified* as never-persisted but is appended like everything else; it joins the same ephemeral branch (safe — a row's `queued` flag is set only by the client-local optimistic echo, so replayed history never needs one cleared). A post-planning adversarial review added three fixes the first pass missed, all at the edges of the consumer set and terminal states: the CLI's `agent attach` prints one line per stream event and would spam ~600 duplicate lines per long tool (new task 006 suppresses partials at the subscription site, both render modes); a canceled/failed turn never delivers `tool_execution_end`, leaving the row `running` and the tail pinned forever (task 005 closes open tool rows on turn terminal — also fixing the pre-existing stale-badge defect); and a terminal event with empty output would leave the last partial masquerading as final, diverging from a post-reload hydration (task 005 makes terminal `output` authoritative). | 7 |
| 059 | `sprint-059-chat-timeline-redesign` | web-client only: the **chat timeline** half of the 0.1.0 UI redesign (`swe/UI design/redesign 0.1.0/Redesign Handoff Spec.dc.html`), and the first of six PRs from that handoff spec. The timeline stops being a chat-bubble log and becomes a threaded event rail: a 20px gutter with an 18px disc per row and a continuous connector, full-width content, and a meta line replacing the uppercase `.who` label. The assistant row loses its bubble entirely; the user's becomes an `inline-block` accent-tinted one that hugs short prompts; reasoning goes frameless italic with a `final` chip; the tool card is rebuilt around a kind badge (READ/EDIT/SHELL/…), the tool's full primary field, inline status, a `surface0` `output · N lines` strip, and `+N −N` diff counts with an open-file affordance. **Nothing is invented:** every row maps 1:1 onto a `TimelineRow` the reducer already produces — no plan/checklist row, no batched action log, neither of which exists in `AgentStreamEvent` (and neither of which this codebase ever built). **No new tokens and no protocol work:** every value in the mock already exists in `theme/tokens.ts`/`colors.ts`, verified rung by rung during planning. Two token traps drive real decisions rather than footnotes: `success` aliases the accent on dark variants, so every green signal uses `statusSuccess` (else the WRITE badge is indistinguishable from READ), and the `zinc` variant's near-white accent means content on accent fills must use `accentForeground`, never a hardcoded white. Free-form wire status is the third: `reducer.ts` collapses it to `running`/`completed`/`error`, so the raw string rides along as `statusText` for the card to render unknown values as muted text instead of mislabelling them `running`. Display logic that deserves a test lands in pure `.ts` modules (no jsdom, per project convention); the components stay thin and are verified in a real browser across `dark`/`light`/`zinc`, compact width, and a live streaming turn | 5 |
| 060 | `sprint-060-turn-progress-bar` | web-client only: the **turn-progress indicator** from § 05 of the same 0.1.0 handoff spec — the top-of-chat loading bar, taken out of § 05 ahead of the rest of that section because it is the one piece with no dependency on the composer/`ModelMenu` move. An indeterminate 2px bar (track `accent` 22%, a 38%-wide accent→`accentBright` gradient sweeping on a 1.5s linear loop) appears across the top of a chat pane's body for exactly as long as that pane's session is running, and retires the "Agent is working…" bouncing dots that `sprint-059/task-002` deliberately kept alive until this sprint existed. Three planning decisions the mock could not make: the bar mounts at the top of **`ChatPanel`**, not in pane chrome (`TabPanelHost` already lays each panel out directly beneath its pane's `TabStrip`, `ChatPanel` already holds the session, and § 06's pane-header sprint rewrites that chrome — a chrome mount would collide with it); it is **absolutely positioned**, because a 2px flex child would reflow the virtualized timeline on every `turn_started` and fight stick-to-bottom autoscroll for a decorative element; and its trigger is **`session.status === "running"`** rather than a `turn_started` listener, which is both exactly § 05's mount rule (`hooks/agent-stream-events.ts:32-43` maps the four turn events onto status) and the only version that survives a mid-turn page reload (`use-session-restore.ts:151` hydrates the daemon's own status). Also the codebase's first `prefers-reduced-motion` block (§ 05 specifies the static fallback) and the first a11y-parity question of the redesign: the dots were a `role="status"` live region, so the bar must expose the running state by name instead of silently dropping it. No protocol change, no new token, no new scale key — `--pi-border-width-2` and `--pi-opacity-50` already exist, and durations stay CSS literals because this project has no motion-token family and § 07 forbids inventing scale keys. § 05's queue chips, the composer/`ModelMenu` move and stripping `StatusBar`'s model chip are **not** here — they are the composer sprint. | 3 |
| 061 | `sprint-061-workspace-tab-strip-redesign` | web-client only: § 07 of the same 0.1.0 handoff spec (`swe/UI design/redesign 0.1.0/Redesign Handoff Spec.dc.html`) — the **workspace tab strip**, taken next because it is the last § of that spec with no dependency on the sidebar (§ 03), the composer (§ 05) or the Files panel (§ 06), and because it fixes a live defect rather than only restyling one: `.tab` is `flex-shrink: 0` with a 160px label clamp, so a long file name reserves ~210px and refuses to give any of it back, and § 07 names that "the single worst defect of the current strip". Tabs become 24px soft pills (`radius-md`, `spacing-10` padding, `spacing-7` gaps, `2xs` rung, `surface2` fill when active, no border and no underline — the underline treatment stays exclusive to § 06's Files/Changes tabs so the two never read as one control) that shrink and ellipsise their own label, with a floor and a 200px cap so `.tabs`' horizontal scroll survives as the last-resort fallback written scope has always specified. The 33px band becomes the 36px `WORKSPACE_SECONDARY_HEADER_HEIGHT` the constant and `features/workspace-ui.md` have both always said, declared **once** as `--pane-strip-height` (deliberately not a `--pi-*` name: `token-integrity.test.ts` fails any `var(--pi-…)` the theme does not emit) so `pane-layout-view`'s symbolic `calc()`s and its tests need no edit; ＋ moves back beside the last pill with the split buttons pinned right via a `.stripActions` cluster, and every glyph routes through the `Icon` primitive at `icon-size-xs`/`sm` instead of raw lucide `size={13}`. Two decisions the mock could not make: § 07's 26px pill lands as `spacing-24` (no `26` rung exists, the spec's own CSS block writes `spacing-24`, and § 07 forbids scale churn), and the attention `StatusDot` is a **projection of session status** for background chat tabs only — there is no per-tab unread state to invent, `TurnProgressBar` already covers the active tab, and this app's protocol enum has no `waiting`, so only running/errored are shown. The bar itself does not move: § 07's "hangs off the strip's bottom edge" is already literally where sprint-060 mounted it (a panel's rect starts at `calc(<pane top> + var(--pane-strip-height))`). Five tasks: band geometry, pill tabs + truncation, row model + trailing chrome, attention dot (the sprint's one unit-tested pure module), docs + § 07 pre-ship sweep. | 5 |
| 062 | `sprint-062-workspace-sidebar-redesign` | web-client only: § 03 of the same 0.1.0 handoff spec (`swe/UI design/redesign 0.1.0/Redesign Handoff Spec.dc.html`) — the **workspace/sessions sidebar**, and § 07's own step 1 ("largest visual win, no protocol work"), now unblocked because 059/060/061 took the sections that did not depend on it. Workspace headers become full-bleed `surface2` bands (1px `border` top and bottom, no card frame, no radius, identical expanded or collapsed — only the chevron rotates), carrying a 16px `surface3` chevron tile, a 20px `Avatar`, a bold ellipsised name, a `radius-full` `surface3` count pill, and an attention `StatusDot` **only** while collapsed. Session rows lose their frame, their border and their indent: a 60%-`surface0` mix that hovers to solid, `radius-sm`, even `spacing-7`/`spacing-10` padding, and a two-line body whose meta carries **status only** — today's `cwd · agentId · N msgs` is exactly what § 03's "no timestamps, no cost" forbids. Selection becomes unmistakable (34% accent fill + 32% `accentBright` inset ring + `accentForeground` bold title + a 2px `accentBright` left bar) and is deliberately orthogonal to activity: a running-but-unselected row keeps the idle fill and gets the ring plus a half-opacity bar, so fill means *selected* and ring means *working*. Three decisions the mock could not make. **(a)** § 03's `needs input` state has **no source** — nothing in `packages/web-client/src` touches the daemon's `agent.permission.*` RPCs and the stored status enum (`initializing\|idle\|running\|error\|closed`) has no `waiting`, so it is documented as unsourced, exactly as sprint-061/task-004 handled the same dot on tabs. **(b)** `turn failed · <short reason>`, by contrast, needs **no** protocol work: `agent-stream-events.ts:41-42` already sets `status: "error"` and `reducer.ts:202-205` already appends the failure text as an error row to the timeline the sidebar entry carries, so the reason is the last error row's first line, looked up only in the failed branch. **(c)** The mock's header `＋` and its footer `＋ Add workspace` are one action in this app (`openCwdPicker`) and its `⚙` is the reference app's Settings route, which this client does not have at all — so the sidebar ships **one** labeled, pinned footer affordance and no gear, with the gap recorded rather than faked. The band moves to `surface2` per § 02, which retires `surfaceWorkspace` (its only two consumers are the rules being rewritten; the theme key stays emitted). Header stays 36px to keep sitting flush with sprint-061's tab strip. No new token, no new scale key, no store field, no protocol change; the one piece of real logic — status → row state, meta, dot, failure reason — lands as a pure `session-presentation.ts` with a unit test, components stay thin and are verified in a real browser. | 5 |
| 063 | `sprint-063-html-file-preview` | web-client only: **HTML files render in the Files panel**, inside an iframe isolated from the app, instead of opening as source. Derived from `features/html-file-preview.md`, whose design is grounded in behavior measured in headless Chromium (see the sprint section below): with `sandbox="allow-scripts"` and no `allow-same-origin` the document's origin is `"null"` and both `parent.document` and `localStorage` throw — which matters because this app's origin holds the daemon password and a live authenticated socket. Two structural fixes ship with it, because the first new viewer since molecule support exposed them: the registry's four parallel registration sites (three tables plus `LIVE_REFRESH_KINDS` in another directory, silently defaulted when forgotten) collapse into one descriptor table with derived lookups and a **required** `liveRefresh` field, and `ViewerProps` gains the `workspaceCwd` a viewer needs to resolve sibling files — which incidentally fixes a live defect, relative images in a previewed `.md` file never resolving because `MarkdownFileViewer` passes no `assetBase`. `TextViewer`'s three-tier size ladder is extracted so markdown and HTML also stream files over the daemon's 5 MiB inline-read cap. Remote loading is allowed by default with an explicit per-tab "Block remote resources" toggle (an injected meta CSP); an injected `.invalid` `<base>` keeps un-inlined relative refs off the app origin, where the SPA fallback would answer them with `index.html` | 4 |
| 064 | `sprint-064-html-preview-local-assets` | web-client only: the second half of `features/html-file-preview.md` — a previewed HTML document's **local assets** (`./style.css`, `./app.js`, `./img/logo.png`, `url()` inside an inlined stylesheet) are fetched over the existing chunked binary file-transfer path and inlined as `data:` URIs, so a multi-file report renders as authored rather than unstyled. `data:` is not a stylistic choice: a sandboxed opaque-origin document **cannot** fetch a parent-created `blob:` URL (measured), so the object-URL approach the file viewers use everywhere else is unavailable here. The security-relevant half is the confinement gate — a candidate ref is resolved against the document's directory, lexically normalized, percent-decoded, and must land under the workspace root, or it is skipped and never requested; without it a hostile document could name `../../../.ssh/id_rsa`, have the app fetch it, read it back out of its own inlined `data:` URI, and (remote loading being on by default) post it anywhere. Caps (64 refs / 2 MiB each / 16 MiB total) plus a muted "not inlined" note keep a skipped ref visible instead of silent. All extraction/confinement/rewriting is pure and node-testable; the sandbox, not the rewriting, remains the security boundary | 3 |
| 065 | `sprint-065-provider-auth-ui` | client + web-client (no protocol, no daemon, no CLI): the **browser half** of provider auth, consuming sprint-055's wire contract verbatim. Sprint-054 gave a shell user `pi-studio auth login`; sprint-055 puts the same Pi engine behind five RPC pairs; this makes it usable by the people who actually need it — web and relay-remote users with no shell on the daemon host. Four `PiStudioClient` methods hide flowId/promptId correlation behind a callback interface deliberately shaped like Pi's own `AuthInteraction`, and **no `DaemonClient` change is needed**: `request()`, `onSessionMessage()` and `hasFeature()` are already exactly the three seams required. Three things the scope could not assume and planning had to settle: **(a)** web-client has **no settings screen and no router at all** — `WorkspacePage.tsx` is a single shell and `appearance-store.ts` has no panel — so this sprint ships the **settings dialog shell itself**: a gear icon at the ConnectionBar's top-right opens a large `Dialog`-primitive modal with a category sidebar (`OpenWorkspaceDialog` pattern for the primitive), Model Providers as the sole category today; future categories (Appearance is the obvious next) add a registry entry rather than a new surface, and `app-navigation-screens.md`'s `/settings/hosts/[serverId]/providers` renders the same category panels when that IA exists; **(b)** there is **no QR component** in web-client (`qrcode` is daemon/CLI terminal-side only), so a small browser one wrapping `toDataURL` is new here, with `qrcode` as a devDependency because web-client ships no runtime deps; **(c)** the onboarding nudge lands in `Timeline.tsx`'s existing empty state via the `EmptyState` primitive — there is no app-wide banner pattern to reuse. One correctness detail carries its own regression lock: the SDK **must subscribe to `onSessionMessage` before sending the login request and buffer until `flowId` is known**, because the daemon starts Pi's flow immediately and a `prompt` can legitimately precede the login response — subscribing after the await drops it and the dialog hangs forever. The login dialog splits across two tasks so the common case lands first: task-004 finishes API-key login end-to-end, task-005 adds the OAuth presentation surface (`auth_url` + QR + copy, `device_code` countdown) that must render **concurrently** with a live `manual_code` prompt, because over the relay any localhost callback binds on the daemon host and Pi's contract races the url against the manual code. Nothing persists client-side — no secret, no flow state, no `localStorage`. | 7 |
| 066 | `sprint-066-extension-ui-rpc` | protocol + daemon (no client SDK, no web-client, no CLI): the **server side** of Pi's extension UI. `providers/pi/agent.ts:127-142` is a POC stub that answers every `extension_ui_request` dialog with `{cancelled:true}` and drops the five fire-and-forget methods through the same `return` — so every interactive extension is inert, and the daemon is cancelling UI **it installed itself**: `rpiv-todo` is a `core`-pack member whose panel rides `setWidget`. One generic, method-agnostic `agent_ui_*` family replaces it (two broadcast pushes + two RPC pairs), because the dormant permission family cannot host this: half of Pi's surface is fire-and-forget (an unanswerable "permission" is a contradiction), `setStatus`/`setWidget`/`setTitle` are *retained state* rather than events, and permission vocabulary is decision-shaped where `input`/`editor` return free text. **All nine methods' semantics live in the Pi adapter, nothing above it** — which is what makes an unknown future fire-and-forget method work with zero changes; a future *dialog* method is the honest ceiling (Pi's wire carries no blocking marker) and costs one constant. Five findings drive real tasks rather than footnotes. **(a)** Surface keys **must** be namespaced by method: Pi's own docs use the same key for both kinds (`statusKey:"my-ext"` at `rpc.md:1273`, `widgetKey:"my-ext"` at `:1289`), so un-namespaced an extension's status tick silently deletes its own widget. **(b)** Clearing is protocol, not an edge case — `statusText`/`widgetLines` absent *clears* (`rpc.md:1278`,`:1295`), so without a `removed` flag every cleared surface is retained as a husk forever and fed to reconnecting clients. **(c)** Wire ids are **daemon-minted**: `ProviderUiRequest.requestId` is provider-scoped by contract (Pi uses UUIDs, the mock uses counters), so a daemon-global map keyed by it routes one agent's answer into another's process. **(d)** The response body is deliberately passthrough, so `extension_ui_response` must stamp `id` **after** spreading it — `{id, ...response}` lets a client answer dialog A while resolving dialog B. **(e)** Attach rides a new `AgentManager.onSessionAttached` hook rather than the two `agent-service.ts` construction sites, because `spawnOrResumeSession` is a free function called from three deps objects and a future import path would silently skip attach. Two lifecycle rules are inverted from their nearest neighbours on purpose: a **client disconnect must not cancel** a pending dialog (the opposite of `provider_auth` — a question belongs to the agent, so a tab reload must not kill the turn), and **interrupt touches nothing** (dialogs are not turn-scoped — `pi-background-tasks` raises them outside any turn — and surfaces are agent-lifetime state, so sweeps run only on archive/delete/re-attach). Registered in **both** bootstraps, unlike `provider-auth`/`file-watch`, because the mock provider is this family's producer and the dev daemon is mock-only. | 6 |
| 067 | `sprint-067-extension-ui-sdk` | client only (no protocol, no daemon, no web-client, no CLI command): the **client-side consumer** of sprint-066's `agent_ui_*` contract — an SDK surface on `PiStudioClient`, a pure reducer, and a controller — with **no rendering at all**, deliberately. Sprint-066 shipped the whole server side and it has **zero consumers**: `packages/client` has no `agent_ui` surface, so a real dialog is received, retained and broadcast to nobody while the turn blocks until Pi's timeout (observed live in 066/t006 — five real turns, `status: "running"` for minutes, until a hand-driven `ws` client answered). The split is the point: everything genuinely hard here is state, not pixels — reconnect rehydration ordering, first-answer-wins across clients, countdown display under cross-host clock skew, and methods Pi has not invented yet — so it is solved and unit-tested under Node (no jsdom in this runner) and the sibling UI scope becomes component work over a tested machine. Four decisions planning had to settle. **(a)** The **error convention splits**: `listAgentUi` throws (a failed snapshot is exceptional) but `respondToUi` **returns** `{ ok: false, reason }`, because `not_found` is the *normal* outcome when another client answered first — throwing would put a routine race in the exception path; and the daemon's reason string is forwarded **verbatim**, never relabeled `already_resolved`, since the daemon returns `not_found` for answered-elsewhere, bogus id and swept agent alike. **(b)** Rehydration is **replace/discard/apply**, not merge-then-drain: the socket is one ordered stream and the snapshot postdates every broadcast on it, so queued dialog/surface events are already reflected and replaying them would roll a widget back (surfaces are last-write-wins on `(agentId, surfaceKey)`, not `requestId`-deduped) — while queued *transients* are in no snapshot and must apply exactly once. **(c)** Reconnect belongs to the **controller**, not the consumer: `disconnected` marks dialogs `answerable: false` and only a snapshot re-enables them, so a forgotten `resync()` would ship permanently dead dialogs failing silently after a network blip — and the existing public `get connection()` is already the seam, so no new facade method. **(d)** Surface pruning is **client-side by necessity**: the daemon broadcasts `resolved` per dialog on archive/delete but sweeps surfaces with a bare `surfaces.delete(agentId)` and **no broadcast**, so a connected client would keep an archived agent's widgets forever. Routing is by wire predicate (`expectsResponse`/`surfaceKey`/`removed`) with **no method table**, which is what makes an unknown future *dialog* still answerable instead of a silent hang. Zero user-visible change — infrastructure held for exactly one sprint, worth shipping only if the UI scope follows promptly. | 4 |
| 068 | `sprint-068-extension-ui-dialogs` | web-client only (no protocol, no daemon, no client SDK beyond consumption; one dev-only server change): the **renderer** the previous two sprints were built for — § 00–§ 07, § 12 and § 13 of `swe/UI design/redesign 0.1.0/Extension Dialogs Visual Spec.html`, which is the **visual authority** for this and its two sibling sprints. An interactive extension currently blocks an agent's turn with nothing on screen: s066 shipped the daemon family, s067 shipped the state layer, and neither renders a pixel. This sprint puts the four dialog kinds plus the unrecognised-method card into the transcript in the existing tool-card row language, takes them through in-flight/resolved/non-answerable, handles several at once, and settles the keyboard. Four planning findings shape it, each carried by a task. **(a)** There is **no way to raise a dialog from a browser** — `MockAgentSession.emitUiRequest` is in-process test-only, and the one real extension proven to work (`@juicesharp/rpiv-ask-user-question`) emits only `select`/`input` with fixed payloads, so `confirm`, `editor`, unknown methods, nine options, empty options, deadlines and concurrency are all unreachable; a prompt-driven scripted trigger comes first (t001) because visual sign-off is the **user's**, not the implementer's, and every later hand-off is written in terms of its recipes. **(b)** The s067 `createAgent`-blocks-the-turn deadlock **cannot occur in this client** — verified during review: the web-client materializes drafts with a no-`initialPrompt` `createAgent` (`stores/materialize.ts`, daemon deferred-draft branch), renders tabs synchronously, and sends the first prompt via `agent().send()` with a swallowed rejection; the *unverified* hazard is what `send()`'s promise gates when a dialog-blocked turn outlives `rpcTimeoutMs`, so t002 investigates that seam and locks whichever answer it finds. **(c)** **No extension name exists anywhere on the wire** — Pi's `extension_ui_request` carries `type`/`id`/`method` plus the method's own fields, and the RPC-mode UI context is one object shared by every extension, so the calling extension's identity is gone before the message leaves Pi; § 00 states this as permanent and cards show the method alone. **(d)** Cards are **not** timeline rows: UI requests are deliberately never persisted, so they are composed into the virtualizer after the last persisted row, and resolved cards are live-session-only and bounded at the SDK's 50-per-agent cap — § 04/§ 06 forbid any question-history affordance built on them. Deferred by design: attention badging and transients (s069), retained surfaces (a later sprint; 070 became the thinking-level selector). | 9 |
| 069 | `sprint-069-extension-ui-attention` | web-client only: § 08 and § 11 of the same visual authority — **discoverability and transients**. Sprint-068 renders a question card only inside the session you are looking at, so a dialog raised anywhere else is invisible while the agent sits blocked; that is the largest gap it knowingly left, and this closes it on four surfaces at once (session row, collapsed workspace header, pane tab strip, screen-reader announcements) plus the two fire-and-forget methods that touch the user directly. The sidebar half is mostly **pre-seamed**: `ui/status-dot.ts` already maps `waiting → statusWarning` and exports `STATUS_DOT_SIZE = 8` (which § 08 adopts, correcting rev 1's 7px), `features/workspace/tab-attention.ts` already exists, and `session-presentation.ts`'s `workspaceAttentionDot` documents this very gap in a comment — "needs-input unsourceable in this client, `error` is the only real attention signal available" — which s068's store is what makes sourceable. Three findings shape the plan. **(a) The app has no toast UI at all.** `ui/toast.ts` is complete as *logic* (variants, `buildToastEntry`, hover-pause `remainingMs`, sticky support) and has **zero importers**; no host, store or component named `Toast*`/`Snackbar*`/`Notification*` exists anywhere in `features/`, `routes/` or `components/`, while `features/ui-components.md` § Feedback specifies the viewport in detail. So § 11's `notify` is not "add a `warning` variant" — it is building the toast surface, which is why it is its own task ahead of its only caller. **(b)** The status-dot vocabulary needs a real `attentionReason: "question"`: `AttentionReason` is `"finished" \| "error" \| "permission"`, and `features/extension-ui-rpc.md` argues at length that permissions and extension questions are different concepts — conflating them would leave a future tool-permission surface unable to tell them apart. **(c)** `set_editor_text` is the one surface that mutates something the user is mid-way through using, and it always replaces; § 11's flash/note/caret exist to make that legible — and the draft it replaces is today component-local `useState` in `Composer.tsx` with no per-session store, so t007 builds that seam; the background-pane case gets **no flash at all**, only the note, deferred to the pane's next reveal so feedback is not spent on an empty room. Review also found § 08 assumes a per-tab context menu that s061's docs explicitly mark unimplemented, so t004 ships a minimal one (right-click, Close). The § 08 row-wash self-contradiction filed by s068/t009 lands on t001 here, which ships the unambiguous accent bar and defaults to *no* wash if unanswered rather than stalling. | 9 |
| 070 | `sprint-070-thinking-level-selector` | cross-package (protocol, server, client, web-client): a **thinking-level selector** in the composer, with the level persisted per session across reloads, daemon restarts, and resumes. Ships `swe/features/thinking-level-selector.md`, which is grounded in verified Pi RPC behavior rather than docs alone (three findings drive the design: `set_model`'s response carries NO `thinkingLevel` even though a model switch is exactly when Pi clamps, so the adapter must re-read `get_state` after every switch; `get_available_models` returns raw full Model objects with `reasoning`/`thinkingLevelMap`, so draft-time level discovery is a lookup in the model list the client already caches — zero new spawns, no transient-process cache; and Pi clamps `set_thinking_level` silently, so the daemon persists/broadcasts the **effective** level, never the requested one). Fixes a live bug as a side effect: `AgentSession.setThinkingOption` is declared and called via `?.` but implemented by nobody, so `update_agent_request`/`pi-studio agent update --thinking` persists config and applies nothing. Two correctness rules the tasks encode: replay order is model THEN thinking (Pi clamps thinking against the model), and every model change writes the clamped level back to `record.config.thinkingOptionId` + broadcasts it, or dead-session `list_agents` lies. | 6 |
| 071 | `sprint-071-conversation-fork-daemon` | server + protocol only (no web-client): the **daemon half** of `features/conversation-fork.md` — post-fork timeline resync, so a fork stops leaving every connected transcript on the abandoned branch. Sprint-037 already shipped the fork RPCs (`agent_fork_request`/`agent_fork_messages_request` in both bootstraps, `PiAgentSession.fork()`'s `get_state` re-read, `persistSessionHandle` following the branch, protocol schemas, tested SDK facades) and **nothing consumes them**, so the gap is real but unhit. Adds `agent-service.resetTimeline` (unconditional replace, unlike `seedTimeline`'s no-op-if-exists — a fork always has a live store), the `agent_timeline_reset` passthrough broadcast (`terminals_update` convention: every session incl. relay, no subscribe RPC, no `messages.ts` union member), and the `forkTimelineSync` flag the UI gates on. Also deletes the dead rewind surface this feature supersedes. | 4 |
| 072 | `sprint-072-conversation-fork-ui` | web-client only (consumes 071, adds no protocol): the **fork UI** — hover affordance on confirmed user rows, one dialog with two steps (confirm + "Fork from…" picker), composer prefill, multi-client convergence. Correlation is **ordinal, never id-based**: live `user_message` rows carry the client-minted `clientMessageId` echo while Pi's `entryId` is its own JSONL id — disjoint spaces nothing correlates today — so the clicked row's index among confirmed user rows indexes `get_fork_messages`, the confirm dialog displays the matched entry's own text, and a whitespace-normalized mismatch opens the picker rather than ever forking an unverified entry. Refresh is broadcast-driven for **every** client including the requester, so two windows and a relay phone converge through one handler. | 6 |
| 073 | `sprint-073-viewer-settings` | cross-package (protocol, server, client, web-client): **chunk A of `docs/MOLVIEWER_DECOUPLING.md`** — a runtime kill switch for the molecule viewer, and the daemon-backed settings family every future viewer plugin will read. Molviewer is currently unconditional: a `.cif` always opens in a 3D viewer, with no way to turn that off. The toggle lives **on the daemon**, not in `localStorage`, because a phone over the relay and a desktop browser talking to the same daemon must not disagree about which viewers exist — so this ships five real `sessionMessageSchema` members (the push included, unlike `provider_auth_flow_event`, because it carries the same durable document on a hot parse path), a `viewerSettings` flag, a new `packages/server/src/viewers/` subsystem over `$PI_STUDIO_HOME/viewer-settings.json`, four `PiStudioClient` methods, a Zustand store, five gated dispatch points, and a Viewers settings category. Three rules carry the design: **the daemon knows nothing about plugins** (rows keyed by whatever id arrives, unknown ids valid, `config` opaque — § 3's dependency rule applied across the wire), **absent row = enabled** (defaults never written, so a fresh daemon and a daemon without the feature look identical to a client), and **every degrade direction offers the viewer** (no capability, failed fetch, corrupt file, pre-hydration — never hide a file behind a daemon version). Two things are load-bearing beyond the obvious: `tabFromIdentity` takes the enabled-predicate as an **injected parameter** rather than reading the store, staying the pure synchronous inverse of `tabIdentity` that phase 3's registry will reuse unchanged; and the layout replay gains a `loaded` condition, because otherwise a persisted `molecule:<path>` races the settings fetch and reopens as a viewer tab the user turned off. Fixes a live bug on the way: `ConnectionBar` gates the settings gear on `providerAuthCapable`, so the first capability-free category would be unreachable against a daemon without `providerAuth`. Hard prerequisite for phase 1 (`swe/architecture/viewer-plugin-system.md`), whose registry reads this store. | 7 |
| 074 | `sprint-074-context-compaction` | cross-package (protocol, server, client, cli, web-client): **context compaction in the UI** — Compact now from a status-bar context meter (a loading bar replacing the `42% (84k/200k)` text) and `/compact [instructions]` as a client-side composer built-in, plus every compaction (manual **and** Pi's automatic threshold/overflow ones) rendered live as a timeline divider in every connected client. Ships `swe/features/context-compaction.md`. The core finding: the daemon records stream events only inside `runTurn`'s subscription, so manual compactions (which run outside a turn) would be dropped even once mapped; `handleCompact` gets its own subscription window, `busy` guards (Pi's `compact()` aborts a running turn and cancels a concurrent compaction), and resume-on-compact for never-resumed sessions. Fixes two latent bugs on the way: a 30 s RPC timeout that fails long compactions, and a percent-scale guess that renders a 0.7% context as `70%` | 9 |
| 075 | `sprint-075-skills-list-toggle` | cross-package (protocol, server, client, web-client): **Skills manager, slice 1** — Settings → Skills lists every global skill Pi loads, grouped by origin, with enable/disable that writes exactly what `pi config` writes, and live refresh on host-side edits. Ships the `resources/` backend core (Pi-SDK boundary, toggle mirror, catalog, watcher). | 7 |
| 076 | `sprint-076-skills-remove-update` | cross-package (protocol, server, client, web-client): **Skills manager, slice 2** — origin-aware Remove, Remove package, Update all; the spawn/queue/redaction machinery; pinned `skills` CLI; Node floor ≥22.20. | 8 |
| 077 | `sprint-077-skills-install` | cross-package (protocol, server, client, web-client): **Skills manager, slice 3** — install from `npm:`/`git:` Pi packages (skills-only), Agent Skills repos (stateless preview & pick), and host paths. | 8 |
| 078 | `sprint-078-pdf-viewer` | web-client only: **PDF viewer**. `.pdf` files render in place with pdf.js (lazy pages, selectable text, fit-width/zoom, live refresh) instead of the download card, behind a `pdfviewer` viewer-settings row that is on by default. No daemon/protocol change. | 5 |
| 079 | `sprint-079-agent-todos-daemon` | protocol, server, client: **Agent todos, slice 1**. The daemon derives an agent's todo list from rpiv-todo's `todo` tool results and `rpiv-todo-state` session entries, then serves it as the `agent_todos_*` family (list RPC + seq'd broadcast, `agentTodos` flag) with SDK members and a pure reducer. The mock gets `#todo` dev recipes. | 9 |
| 080 | `sprint-080-agent-todos-ui` | web-client only: **Agent todos, slice 2**. `TodoPanel` between the timeline and the composer in every chat pane: header count and collapsed summary, status rows, completed-task grouping, capped height with in-panel scroll, per-agent collapse persisted. No daemon change. | 4 |
| 081 | `sprint-081-composer-path-drop` | web-client only: **Composer path drop**. Drag a Files-tree file or folder onto the composer card to insert its workspace-relative path at the textarea caret. Smart spacing, folder `/`, backtick-wrapping only for whitespace/backtick, native undo, refusal outside the workspace root. A new composer-only path-ref drag payload; the pane host yields to the composer for it. No daemon/protocol change. | 6 |
| 082 | `sprint-082-agent-deep-link` | web-client only: **Agent deep link** (dashboard stage 1). A `#agent=<id>` URL fragment selects that agent's chat, as a sidebar click would, once the connection is open and session restore has hydrated the list. Unknown agent → one toast. Applied once; the `agent` key is then stripped from the address bar. Coexists with `#offer=` and the existing `?host=&connect=1`. A bare link never connects. No daemon/protocol change. | 3 |
| 083 | `sprint-083-external-client-fixtures` | protocol + server tests: **External-client wire fixtures** (dashboard stage 1). Canonical JSON fixtures for every message the dashboard consumes or sends, in `packages/protocol/fixtures/external-clients/` (manifest, README rule, CHANGELOG, shape signatures). Layer A (Zod, manifest, secret scan, breaking-change guard) and Layer B (live dev-daemon match, including the schema-less types). Changing a fixture's shape is a breaking change. | 7 |
| 084 | `sprint-084-daemon-status-rpc` | protocol + server: **Daemon status RPC** (dashboard stage 2, part 1). `daemon_status_*` one-shot plus a 5 s per-session push (version, uptime, cpu, memory, event-loop lag, agents by status, connected clients incl. `appVersion`/transport/address). `SERVER_VERSION` moves to `version.ts` and replaces the `"1.0.0"`/`"0.1.0-dev"` handshake placeholders. Registered but **not advertised** until s085. | 6 |
| 085 | `sprint-085-daemon-log-streaming` | protocol + server: **Daemon log streaming** (dashboard stage 2, part 2). A pino tap with a 1000-line in-memory ring (truncated, sanitised copy; file/stdout byte-identical), `daemon_logs_subscribe/_unsubscribe` + `daemon_log_lines` with a `minLevel` filter and 200 lines/s per-subscriber cap + `dropped`. Then flips `daemonObservability` on for both families and adds the stage 2 fixtures. | 6 |
| 086 | `sprint-086-retire-permission-channel` | server + cli (+ docs): **Retire the tool-permission channel** (MAIN-SCOPE § 10, decided 2026-11-13). Nothing produces a permission request: Pi gates tools through extensions over `agent_ui_*`, and Pi does not implement `respond_to_permission`. Removes `PermissionService`, the provider-contract members, the MCP permission tools and the CLI `permit` group. Wire schemas are kept unread (append-only; rewind precedent, s071/t001). Independent of 082–085. | 3 |
| 087 | `sprint-087-daemon-loopback-default` | server (+ docs): **Daemon loopback default** (MAIN-SCOPE § 10, D35; decided 2026-11-13). `main.ts` and `dev-main.ts` hard-code `0.0.0.0:6767` while everything else says `127.0.0.1:6767`, and literal IPs always pass the Host allowlist, so a password-less daemon is drivable from the LAN. Default becomes loopback; `config.json` `daemon.listen` finally takes effect (`PI_STUDIO_LISTEN` → config → default); an unprotected non-loopback bind logs a loud warning (warn, not refuse: Docker binds `0.0.0.0` on purpose). | 3 |
| 088 | `sprint-088-ui-library-extract` | web-client + new package (feature branch `feat/ui-library`, D31): **UI library, slice 1 — extract.** Build baseline, scaffold `@av-pi-studio/ui-library`, `git mv` theme/`ui`/brand runtime/breakpoints/kv-store, then primitives + toast/announcer stores + generic reset CSS out of web-client; web-client consumes them through a source alias. Renames web-client's internal `@pi-studio-ui/*` alias to `@web-client/*`. Behaviour-neutral. | 5 |
| 089 | `sprint-089-ui-library-build-api` | ui-library (+ web-client wiring): **UI library, slice 2 — build + API.** Vite library mode (ESM entries, single prebuilt `styles.css` with `piui-` scoped names, `reset.css`, `.d.ts`, `exports`); optional `ThemeBoundary.store` + `storageKey`; brand trimmed to accent-only with warn-and-fallback validation; dev-only missing-CSS / second-boundary warnings; exported token-guard checker. | 5 |
| 090 | `sprint-090-ui-library-consumers-release` | ui-gallery (new, private) + release: **UI library, slice 3 — consumers + release.** Gallery app against the built `dist`; `npm pack` smoke in a scratch app + README bootstrap; `publish.sh`/Dockerfile/CHANGELOG wiring; ±2% size budget + acceptance sweep; docs (DESIGN_SYSTEM.md moves). Single merge to `main` after the engineer's placeholder publish and visual check. | 5 |
| 091 | `sprint-091-workbench-spike-scaffold` | new package (feature branch `feat/workbench`): **Workbench, slice 1 — spike + scaffold.** Pre-move baselines; a throwaway library build that settles the packaging unknowns (katex stylesheet, font inlining, lazy chunks, consumer pre-bundling, smoke form); empty `@av-pi-studio/workbench` wired into the root build, vitest and `web-client`'s source alias. | 3 |
| 092 | `sprint-092-workbench-move` | web-client → workbench: **Workbench, slice 2 — the move.** `@web-client/*` converted to relative imports (452 imports), application code and tests moved with `git mv`, shell components (`Workbench`, `WorkbenchProvider`, `WorkbenchBoot`, `WorkspaceShell`), fonts and stylesheet rules moved, `electron` target removed, parity gate against the baseline. Browser client unchanged. | 5 |
| 093 | `sprint-093-workbench-host` | workbench (+ web-client wiring): **Workbench, slice 3 — host adapter.** One host object for everything browser-bound: `app`, `storage`, `clipboard`, `dialogs` (21 call sites), `links`, `launch`, `connection` (transport factory, timers, resume), `files`, `pdf` + the pdf.js Vite plugin as a package export; a source-scan guard and a recording test host. `createBrowserHost` reproduces today's behaviour. | 7 |
| 094 | `sprint-094-workbench-build-api` | workbench: **Workbench, slice 4 — build + API.** Library build (`piwb-` scoped `styles.css`, copied fonts, `./vite` entry, strict `exports`) with `dist` assertions; public API (whole app, shell regions, three hooks, guards); packed-tarball smoke consumer (whole app + custom shell); package docs with `web-client`'s AGENTS slimmed. | 4 |
| 095 | `sprint-095-workbench-release` | scripts, docker, docs: **Workbench, slice 5 — release.** `publish.sh` order + Dockerfile, a rehearsed `--dry-run` publish in a throwaway worktree, repository-level docs and the desktop handoff doc, acceptance sweep. Single merge to `main` after the engineer's placeholder publish + Trusted Publisher registration. | 3 |
| 096 | `sprint-096-desktop-protocol-followups` | protocol + server + client (+ workbench browser host): **Desktop-client protocol follow-ups.** `hello.platform`; daemon transfer hardening (paced download, `Error` without `End`, session-owned upload streams); `fileTransferAck` + `file_upload_complete`; SDK paced streaming upload with progress and cancel; browser upload without reading the file into memory; dev-daemon file/terminal handlers + JSON fixtures; binary frame fixtures; docs + live checks. **Done (2026-11-14)** on `feat/desktop-protocol-followups`, cut from `feat/workbench` (stacked, so its browser-host task is not blocked on the 095 merge); merge after it. | 8 |
| 097 | `sprint-097-download-ranges` | protocol + server + client + workbench browser host: **Desktop-client protocol follow-ups II, download half.** `Begin` gains `mtimeMs`/`offset`/`length`; `file_download_request` by path with a byte range, answered before the stream, with the file's size; the download token removed (fixtures `formatVersion` 2); `ifUnchanged`, per-session download tracking, `file_download_cancel_request`; SDK `downloadTo` with range, progress and abort; additive JSON and binary fixtures; browser host builds Blobs from chunks; docs + live checks. **Done (2026-11-15)** on `feat/desktop-protocol-followups-2`; live-checked against an isolated production daemon (600 MiB download, ranges, abort + resume, cancel, paused client +37 MiB RSS) and in headless Chromium (image, PDF, Download). | 7 |
| 098 | `sprint-098-agent-stream-mode-cli-json` | protocol + server + client + cli: **Desktop-client protocol follow-ups II, the rest.** `hello.agentStreams` (`all`/`none`) honoured at every `agent_stream` site and reported in `daemon_status`; SDK option + `hello.agentStreams.json`; `--json` on `daemon start/restart/pair/stop`; docs, spec close + live checks. **Done (2026-11-15)** on `feat/desktop-protocol-followups-2`; live-checked against an isolated production daemon (quiet vs normal connection during a mock turn, `daemon_status`, CLI JSON on a scratch home). Closes the follow-ups II scope. | 4 |
| 099 | `sprint-099-relay-protocol-primitives` | relay (+ protocol fixtures): **Relay multi-client, slice 1 — protocol 2 primitives.** Shared control-protocol module (frames, close codes 4100–4109/4200, limits); the shipped channel parked under `Legacy` names; channel v2 (binary frames, NaCl box with salt ‖ direction ‖ counter nonces, encrypted `ready`); relay server pairing one client socket with one daemon data socket, refusals, old-protocol parking (S9), close forwarding; flow control, pings, shutdown; fixed-key `external-clients/relay/` fixtures. `RelaySessionBridge` and the Cloudflare adapter deleted. Branch `feat/relay-multi-pair`. **Done (2026-11-15).** | 6 |
| 100 | `sprint-100-relay-daemon-sdk` | server + client (+ cli tests): **Relay multi-client, slice 2 — daemon and SDK.** Daemon `RelayConnection` per data socket; one `Session` per relay connection (real `bufferedAmount`, 1008 on a bad `hello`); control socket with backoff, silence check, 32-socket cap, bootstrap cut over; SDK `createRelayTransport` on protocol 2 with a 15 s limit and `RelayConnectError`; protocol-1 channel deleted; SDK ↔ relay ↔ daemon end-to-end tests. **Done (2026-11-15).** | 6 |
| 101 | `sprint-101-relay-multi-client-close` | docs + live checks: **Relay multi-client, slice 3 — close.** 600 MiB transfer and memory proof through a local relay; every relay document rewritten to protocol 2 (specs, root/package docs, fern, docker, handoff doc); compose-stack live check with two tabs, old-version rollout checks (0.0.120 daemon and tab), spec close. **Done (2026-11-15)**; live-checked on an isolated compose stack, which found and fixed two SDK reconnect defects (see s101/t003). Merge to `main` releases relay, daemon, SDK and web client together (D21); not merged. | 3 |
| 102 | `sprint-102-desktop-rust-model` | desktop (Rust crates, app, CLI): **Desktop native host, slice 1 — the Rust model.** New `model` crate (settings, per-entry state, storage scope rule, caps) and `store` crate (read with set-aside, atomic write); engine `Session` holding settings and the workbench's stored keys, `settings.get` / `settings.set`; the checklist sample deleted (crates `doc`, `ops`, `format`; item, undo and file commands); Rust-side documents. | 5 |
| 103 | `sprint-103-desktop-host-boot-storage` | desktop (app + frontend): **Desktop native host, slice 2 — boot and storage.** Configuration directory, `boot` and `storage_set` as the page's only commands, 1 s coalesced flush and flush on exit; dropped-file handling off, single instance, navigation rule; the frontend's desktop host (`app`, `storage`, `launch`), host selection, boot error, reset notices; live checks in the Linux webview. | 4 |
| 104 | `sprint-104-desktop-dialogs-links-save` | workbench + desktop: **Desktop native host, slice 3 — dialogs, links, save.** Workbench: in-app session rename (`dialogs.prompt` removed), external links through the host, ranged save into a shell-supplied target. Desktop: native confirm and alert, scheme-checked `open_external`, save-to-disk backend with a temporary file, the host members, a confirm before closing during a transfer; live checks (1 GiB save). | 8 |
| 105 | `sprint-105-desktop-html-preview-origin` | workbench + desktop: **Desktop native host, slice 4 — HTML preview origin.** Spike on a sandboxed frame from a custom scheme (Linux measured); workbench `HostPreview` seam; Rust document store, scheme handler, `preview_mount` / `preview_release`, `frame-src`; the host member; live isolation checks. | 5 |
| 106 | `sprint-106-desktop-native-host-close` | desktop + docs: **Desktop native host, slice 5 — close.** Linux acceptance run, `desktop/docs/platform-checks.md`, automated checks on macOS and Windows CI runners, the manual macOS and Windows run (needs a person with those machines), documents and spec close. | 4 |
| 107 | `sprint-107-desktop-registry-model` | desktop (Rust crates, CLI): **Desktop daemon registry, slice 1 — the registry.** Registry document, rules and secret-free views in the `model` crate; private (0600) files in `store`; the registry in the engine `Session` with a real current entry; `daemon.list` / `.switch` / `.add` / `.update` / `.remove`; `ui.inspect` gains the registry view; a guard test that no answer or log line holds a secret. | 5 |
| 108 | `sprint-108-desktop-local-daemon` | desktop (Rust) + cli: **Desktop daemon registry, slice 2 — the local daemon.** Pure reading of the `pi-studio --json` answers; shell environment, CLI lookup and a time-limited process runner behind hooks; `daemon.local.start` / `.stop` / `.restart` / `.refresh` as queued requests; the supervisor and "what do I dial"; contract tests in `packages/cli` for the output the app reads. | 5 |
| 109 | `sprint-109-desktop-registry-wiring` | workbench + desktop (app + frontend): **Desktop daemon registry, slice 3 — wiring.** `HostDaemons` contract + in-memory registry for tests; registry and first probe at launch, boot snapshot `daemons` + `minDaemonVersion`, page commands and events; the switch (confirm, flush, reload); the native "Daemons" menu; the frontend's `daemons` member; live checks with the real CLI. | 6 |
| 110 | `sprint-110-workbench-daemons-ui` | workbench: **Desktop daemon registry, slice 4 — the workbench surfaces.** Connection boot through `resolveCurrent`; the connection bar as a switcher; the Daemons screen (entries, local daemon, settings, remove); add and edit forms that never show a secret; reactions to stop, removal, a dead pairing link and the menu; the outdated-daemon notice; live checks in the desktop webview, web client unchanged. | 7 |
| 111 | `sprint-111-desktop-daemon-registry-close` | desktop + docs: **Desktop daemon registry, slice 5 — close.** Linux acceptance run (also the three native-host criteria that needed a registry), the platform checklist's registry section, automated registry checks on macOS and Windows CI runners, the manual macOS and Windows run (needs a person), documents and spec close: desktop milestone 1 done for Linux. | 4 |
| 112 | `sprint-112-desktop-ipc-benchmark` | desktop: **Desktop transport bridge, slice 1 — the IPC benchmark (a gate).** What a daemon really sends (frame sizes), a benchmark application with a local WebSocket server and a baseline over the page's own socket, the pure parts of a `net` crate (frame codec, inbound window, outbound order), the bridge candidates over Tauri channels and raw invokes, load and hidden-window rows, a workflow for macOS and Windows runners, then the runs, the note and the verdict. **The gate failed for the channel design (2026-11-22)**; in t008 the owner chose a loopback WebSocket proxy owned by Rust, and the spec and sprints 115–116 were rewritten for it. | 8 |
| 113 | `sprint-113-desktop-secret-store` | desktop + workbench: **Desktop transport bridge, slice 2 — secrets leave `daemons.json`.** A `secrets` crate (memory, file and keychain backends), registry file version 2, migration at launch, engine commands writing secrets to the store, the backend choice and `--secret-store`, the Daemons screen's line for the file backend, Linux live checks and documents. Independent of the gate. | 8 |
| 114 | `sprint-114-desktop-resume-signals` | desktop: **Desktop transport bridge, slice 3 — wake and network signals.** Wake detected from a clock gap, network changes from polled interface addresses, the `connection_resume` event, a desktop `connection` member whose `onResume` hears it, and a Linux live check by stopping and continuing the app. Independent of the gate. | 4 |
| 115 | `sprint-115-desktop-bridge-core` | desktop: **Desktop transport bridge, slice 4 — the proxy's parts.** Dialling in the `net` crate (TCP, TLS on the system's certificates, the upgrade with the bearer password, error classes), the loopback proxy (a per-connection listener with a single-use token and origin and host checks, the pump, limits, the set of connections), the address rule in Rust with vectors shared with the workbench, and the proxied `Transport` in TypeScript. Rewritten 2026-11-22 for the design the owner chose after the gate failed. | 4 |
| 116 | `sprint-116-desktop-bridge-wiring` | desktop: **Desktop transport bridge, slice 5 — wiring.** The one page command (`transport_open`), `ui.inspect` reporting connections, `createTransport` choosing the proxy for local and direct entries, `daemon_resolve_current` without a password, and Linux live checks (terminal flood, 1 GiB transfers, errors, reload, relay entries unchanged, a stranger at the local port). | 5 |
| 117 | `sprint-117-desktop-transport-bridge-close` | desktop + docs: **Desktop transport bridge, slice 6 — close.** Linux acceptance run with everything built, the checklist's milestone 2 section, automated checks on macOS and Windows runners, sleep and wake on real machines (needs a person), documents and spec close: desktop milestone 2. | 4 |
| 118 | `sprint-118-upload-atomic-paced` | server: **Desktop transfer engine, slice 1 — the daemon's uploads.** An upload is written to a temporary file beside its target and renamed when complete, so a failed or cancelled upload leaves nothing and a replaced file keeps its content until then (R3); an upload is paced by not reading the session's socket above 1 MiB unwritten (R4); live check with the SDK, the web client and the relay. The wire is unchanged. | 3 |
| 119 | `sprint-119-workbench-transfer-activities` | workbench: **Desktop transfer engine, slice 2 — the contract and the lines.** `TransferOptions` (progress, state, abort) on `files.upload` and `files.saveToDisk`, replacing `UploadOptions` (R2); the browser host cancels and reports saves; an activity store; the explorer draws one line per batch and per save with a percentage and Cancel, in both clients; live check in the web client. | 4 |
| 120 | `sprint-120-desktop-transfer-wire` | desktop: **Desktop transfer engine, slice 3 — the protocol in Rust.** New crate `pistudiodesktop-transfer` (layer 8, may use `net`), `net::dial` with a message limit, the envelopes and file-transfer frames tested against the published fixtures, a stand-in daemon for tests, and the bulk connection (handshake with `agentStreams: "none"`, requests, liveness). | 4 |
| 121 | `sprint-121-desktop-transfer-engine` | desktop: **Desktop transfer engine, slice 4 — the engine.** Upload and save over the connection, the queue (three at once), the connection opened on demand and closed when idle, progress and the snapshot, recovery (reconnect without a limit, resume a save, restart an upload, final errors), and the hardening tests. | 5 |
| 122 | `sprint-122-desktop-transfer-wiring` | desktop: **Desktop transfer engine, slice 5 — wiring.** `--transfers` and `boot.transfers`, the native open dialog and `upload_pick`, `Saves` as the engine's sink, the `transfers` view in `ui.inspect`, the three transfer commands with the `transfer_progress` event and the leave and wake wiring, the desktop host's engine-backed `files`, and Linux live checks in the real webview. | 7 |
| 123 | `sprint-123-desktop-transfer-engine-close` | desktop + docs: **Desktop transfer engine, slice 6 — close.** The 5 GiB check with its pass marks, the checklist's milestone 3 section, documents, `minDaemonVersion` and spec close: desktop milestone 3 (Linux only; the macOS/Windows checks were dropped by the owner); the daemon removes a killed daemon's upload temporary files at start. | 3 |
| 124 | `sprint-124-desktop-relay-ssh-foundation` | desktop: **Desktop relay and SSH, slice 1 — foundation.** The crates `relay` and `ssh` with their dependencies (russh with `ring`, no `aws-lc`), licences and layer rows; the macOS and Windows build of them; the pairing-link parser in `model` with vectors shared with the SDK; `net`'s `DaemonSocket` and `dial_over`, taken by the proxy and the engine. | 4 |
| 125 | `sprint-125-desktop-relay-client` | desktop: **Desktop relay and SSH, slice 2 — the relay client.** Session id and the encrypted channel against the relay fixtures; connect and the SDK's reasons against a relay stand-in; the open channel as a `DaemonSocket`. | 3 |
| 126 | `sprint-126-desktop-relay-wiring` | desktop: **Desktop relay and SSH, slice 3 — relay entries in Rust.** The engine's relay plan without the link; `transport_open` and the transfer connector for relay; the desktop host (every kind proxied, `RelayConnectError` rethrown, the engine for relay, the CSP); Linux live checks. | 4 |
| 127 | `sprint-127-desktop-ssh-client` | desktop: **Desktop relay and SSH, slice 4 — the SSH client.** `~/.ssh/config` resolution and the host list; known hosts; connect, hops, login and keepalive against an in-process server; the daemon channel and remote commands. | 4 |
| 128 | `sprint-128-desktop-ssh-entry` | desktop: **Desktop relay and SSH, slice 5 — SSH entries in the app.** Registry version 3 with kind `ssh` and two secret kinds; engine commands and `daemon.remote.*`; the remote supervisor; the shared SSH session with `transport_open` and the connector; the host-key dialog, `ssh_config_hosts` and `ui.inspect`. | 5 |
| 129 | `sprint-129-desktop-ssh-ui` | desktop + workbench: **Desktop relay and SSH, slice 6 — the SSH screens.** The host contract; the form with the config's hosts; the row's state, Start and the install command; the desktop host's members; Linux live checks against OpenSSH. | 5 |
| 130 | `sprint-130-desktop-relay-ssh-close` | desktop + docs: **Desktop relay and SSH, slice 7 — close.** Memory and rates for relay and SSH transfers; documents and spec close: desktop milestone 4. | 2 |
| 131 | `sprint-131-desktop-update-foundation` | desktop: **Desktop self-update, slice 1 — foundation.** `tauri-plugin-updater`, its configuration and a test overlay, version 0.3.0; the updater key in a `main`-only environment; the manifest script with a contract test against the plug-in's types. | 3 |
| 132 | `sprint-132-desktop-update-app` | desktop: **Desktop self-update, slice 2 — the app.** The setting, state machine and schedule in the shell; `update.*` commands, the menu item, `boot`/`ui.inspect`; the check, install kind and `--update-manifest`; download, install (`pkexec` for `.deb`/`.rpm`) and restart. | 4 |
| 133 | `sprint-133-desktop-update-ui` | desktop + workbench: **Desktop self-update, slice 3 — the indicator.** The optional `updates` host member and the connection bar's indicator; the desktop host's member; Linux live checks with test builds. | 3 |
| 134 | `sprint-134-desktop-update-release` | desktop + CI + docs: **Desktop self-update, slice 4 — releases.** The release check script; `desktop-release.yml` with signed update files, per-release manifests, the check on three systems and promotion; documents and close; after the owner's merge, the first two publishing runs. | 4 |
| 135 | `sprint-135-daemon-update-foundation` | server + cli: **Daemon self-update, slice 1 — foundation.** Shutdown closes agent sessions and removes the PID file; `/api/health` carries the version; stop and restart wait for the exit; the update engine moves to the server with the install kind; `pi-studio update` restarts a running daemon. | 4 |
| 136 | `sprint-136-daemon-update-service` | protocol + client + server: **Daemon self-update, slice 2 — the daemon.** The `daemon_update_*` family and SDK; the service (check, timer, setting, result); apply, the helper, restart and rollback; a live run with a real global npm install and a local registry; a scripted dev daemon. | 6 |
| 137 | `sprint-137-daemon-update-ui` | workbench: **Daemon self-update, slice 3 — the UI.** The second pill, the dialog with counts, progress and result, Settings → Daemon; a browser check. | 4 |
| 138 | `sprint-138-daemon-update-desktop` | desktop + workbench + docs: **Daemon self-update, slice 4 — the desktop and close.** `daemon.local.update` and `daemon.remote.update`; Update on the Daemons screen; the live desktop run; documents and close. | 5 |
| 139 | `sprint-139-binary-foundation` | server + cli: **Single-binary daemon, slice 1 — foundation.** The gate: Pi's settings replaced in-process, proven in a compiled binary; one runtime seam for every spawn site; no `createRequire`; a terminal backend for Bun. | 4 |
| 140 | `sprint-140-binary-build` | cli + server + scripts: **Single-binary daemon, slice 2 — the binary.** Its entry and sub-commands and `npm run build:binary`; the baseline sync leaves out what the binary cannot load; the smoke test; a live check with a real Pi. | 3 |
| 141 | `sprint-141-binary-release` | CI + scripts: **Single-binary daemon, slice 3 — releases.** `SHA256SUMS` and `latest.json`; the binaries workflow on four systems with publishing; the desktop release's pin step; a pull request run on all four. | 4 |
| 142 | `sprint-142-binary-self-update` | protocol + server + workbench: **Single-binary daemon, slice 4 — self-update.** The `binary` kind and `skippedVersion`; a rolled-back version skipped; the workbench lines; check, install, helper and rollback for a binary; a live run; the first published binaries after the owner's merge. | 6 |
| 143 | `sprint-143-desktop-local-binary` | desktop + workbench: **Single-binary daemon, slice 5 — the app's local daemon.** The pin and new states; the `install` crate; the supervisor runs the binary (the CLI search removed); the Daemons screen; the command-line tool. | 5 |
| 144 | `sprint-144-desktop-ssh-install` | desktop + workbench: **Single-binary daemon, slice 6 — SSH hosts.** Sending a file over SSH; the remote supervisor's Install; the SSH row. | 3 |
| 145 | `sprint-145-single-binary-close` | desktop + docs: **Single-binary daemon, slice 7 — close.** The live desktop run on Linux; documents and specs; the first desktop release with a pinned daemon after the owner's merge. | 3 |
| 146 | `sprint-146-close-the-door` | server + workbench + web-client + cli + docker: **Daemon audit M1 — close the door.** Upgrades carrying an `Origin` refused (developer switch); no network bind without a password; the web client relay-only; `pi-studio ui` removed; Docker with a required password; live check. | 6 |
| 147 | `sprint-147-drop-dead-subsystems` | server + protocol + client + cli: **Daemon audit M2, part 1 — the approved drops.** Chat, loops, schedules; service proxy, CORS, HTTP password; MCP server; modes; `extends: "pi"` profiles; four uncalled pieces and dead config keys. | 6 |
| 148 | `sprint-148-shims-and-packaging` | server + protocol + cli + release: **Daemon audit M2, part 2.** Compatibility shims; the legacy permission schema; the CLI and binary without the web app; three packages no longer published; close of M2. | 5 |
| 149 | `sprint-149-agent-recovery` | server: **Daemon audit M3, part 1 — agents that recover.** A dead Pi ends its turn and is replaced; request timeouts and a real stop; one turn at a time; one Pi process per agent; live check with a real Pi. | 5 |
| 150 | `sprint-150-lean-timeline` | server: **Daemon audit M3, part 2 — a leaner timeline.** History loaded before the first turn; the timeline file design (written, not adopted); one row per message in memory; eviction on archive and delete and the dead `record.timeline` removed; live check and close of M3. | 5 |
| 151 | `sprint-151-instant-replies-daemon` | protocol + server: **Daemon audit M4, part 1 — instant replies.** Schemas for send and the two "accepted" answers; every accepted prompt leaves its outcome in the timeline and the status; create and send answer at once; external fixtures and changelog. | 4 |
| 152 | `sprint-152-instant-replies-clients` | client + cli + workbench: **Daemon audit M4, part 2.** SDK `send` on acceptance and `waitForIdle`; CLI `run`/`send`/`wait` on events; workbench status from `agent_update` and a composer busy from acceptance; the 30-minute request timeout removed; live check and close of M4. | 5 |
| 153 | `sprint-153-bounded-shutdown` | server + cli + desktop: **Daemon audit M5, part 1 — a stop that always finishes.** A deterministic update test; an ordered, bounded shutdown; signals, fatal errors and the PID file; no child, timer or upload left behind; stop budgets in the CLI and the desktop app; live check and the update recipes. | 6 |
| 154 | `sprint-154-socket-limits` | server: **Daemon audit M5, part 2 — connections.** A time limit for `hello`, a frame size limit, a cap on requests in flight; dead connections noticed; slow clients cut off; terminal subscriptions end with their session; live check. | 5 |
| 155 | `sprint-155-damaged-files` | server + cli + desktop: **Daemon audit M5, part 3 — damaged files.** Set a damaged file aside and serialise writes; stores keep what is valid; a damaged `config.json` stops the daemon; identity files; the desktop app shows why a daemon did not start. | 5 |
| 156 | `sprint-156-small-fixes-and-close-m5` | server: **Daemon audit M5, part 4.** Symlink delete; `file_read_request` on regular files only; no credentials in extension error text; an update check when a client connects (owner addition); live check and close of M5. | 5 |
| 157 | `sprint-157-desktop-usage-data` | desktop + workbench + CI: **Desktop usage data, part 1.** `shareUsageData`/`usageId` settings; the shell's usage state, event and view; Settings → Privacy; the PostHog sender and its moments; the desktop host member; the token in published builds only. | 6 |
| 158 | `sprint-158-usage-data-close` | desktop + docs: **Desktop usage data, part 2 — close.** Live check against a local endpoint; the public "Usage data" page and corrected statements; the first release's check in PostHog. | 3 |
| 159 | `sprint-159-extension-packs-daemon` | protocol + client + server + cli: **Onboarding, part 1 — packs on the daemon.** The wire's new pack fields and `extension_packs_changed`; `molagent` becomes `science`; every pack listed with off statuses and `syncInProgress`; an explicit deselection uninstalls what Pi Studio installed; the broadcast; the CLI's output. | 6 |
| 160 | `sprint-160-extensions-panel-viewer-default` | workbench + docs: **Onboarding, part 2.** The molecule viewer off by default; the Extensions presentation module; Settings → Extensions; live check against a real daemon and the documents. | 4 |
| 161 | `sprint-161-onboarding-foundations` | workbench + desktop: **Onboarding, part 3 — foundations.** The `onboarding` host member and `DaemonForm` props; the `onboarding` setting, classification and attempt cleanup; the shell's stage, `boot`/`ui.inspect` parts, requests and menu model; `--onboarding`, the launch-probe gate, commands and the Help item; the desktop host member. | 5 |
| 162 | `sprint-162-onboarding-ui` | workbench: **Onboarding, part 4 — the screens.** The flow as pure TypeScript; welcome screens, images and the tour; the onboarding in place of the shell with the persona; the daemon step; finish, persona, provider step, summary and the pack toast. | 5 |
| 163 | `sprint-163-onboarding-close` | versions + desktop + docs: **Onboarding, part 5 — close.** The version floor and `MIN_CLI_VERSION`; the Linux live check; macOS and Windows runners; documents and spec close. | 4 |
| 164 | `sprint-164-science-work-step` | workbench + desktop + docs: **Onboarding, addition (grill round 6).** "Scientist" runs pi-molagent's `/molagent:onboarding` in a step of its own through a temporary agent (deleted after), waiting for the `science` install; the summary names the kind of work and `/molagent:init`; the app is named "MolAgent" in the toolbar and window title after "Scientist". | 5 |
| 165 | `sprint-165-idle-pi-processes` | server: **Daemon performance, part 1 — idle Pi processes.** A provider session says whether it has child processes (probed first against the curated packs); an idle clock, a config key and a sweep close a Pi process after 20 idle minutes unless it is busy, has a pending dialog or has children; live check on a real Pi and the documents. | 3 |
| 166 | `sprint-166-agent-stream-subscriptions` | protocol + server + client + cli + desktop: **Daemon performance, part 2 — stream subscriptions.** `agent_stream_subscribe`/`unsubscribe` replace `hello.agentStreams` (breaking); a timeline id and `hasOlder`; frames to subscribers only, with a gap-free newest page at subscribe; text deltas batched for 40 ms; the SDK subscribes and resubscribes; the CLI on subscriptions; fixtures `formatVersion` 3, the desktop transfer handshake, the version floor; live check with frame and byte counts. | 8 |
| 167 | `sprint-167-lazy-history` | server + protocol + workbench + versions: **Daemon performance, part 3 — lazy history.** Pi's session file read in a worker thread; `hasHistory` in the agent list and idle timelines evicted; the workbench's timeline as a window (pure TypeScript); nothing fetched at connect and a tab loading its newest page; older pages on scroll-up; the version floor, a measured live check and the spec close. | 6 |
| 168 | `sprint-168-timeline-row-folding` | workbench: **Timeline row folding.** The fold rule in pure TypeScript (open while newest, never folded under the reader); tool cards fold by position; thinking as a muted disclosure line over a `surface2` tint; documents and browser check. | 3 |
| 169 | `sprint-169-extension-activity` | protocol + server + workbench + cli: **Extension compatibility, part 1 — activity in the timeline.** `custom_message` and `stripAnsi`; the Pi adapter maps user and custom messages, reports every run and holds early events; `#ext` mock recipes; one recorder per attached session with echo matching; a turn Pi starts runs like a client's; custom rows in the workbench and CLI; live check against a real Pi. | 7 |
| 170 | `sprint-170-extension-tool-calls` | protocol + server + workbench + cli + versions + desktop: **Extension compatibility, part 2 — tool calls.** Argument trimming and image picking; the `tool` kind with built-in names narrowed and `fetch`/`task` removed (breaking, fixtures `formatVersion` 4); the generic card (preview, labels, field list, images); version floor, live check, close. | 4 |
| 171 | `sprint-171-extension-surfaces` | server + client + workbench: **Extension compatibility, part 3 — surfaces.** UI text cleaned of ANSI with `select` answers mapped back and early requests held; SDK selectors and placeable `notify`; notice rows; status chips and widget blocks; live check against a real Pi. | 5 |
| 172 | `sprint-172-questionnaire-form` | protocol + server + workbench: **Questionnaire form for `ask_user_question`.** The tool result's `details` on the `tool` kind; `#ask` mock recipes mirroring rpiv's dialog walk; dialog titles on every ask card; the mirror, binding and submit logic in pure TypeScript; the form (tabs, Back, Review, one Submit); the answered group from `details`; live check against a real Pi. | 7 |
| 173 | `sprint-173-svg-diagrams` | protocol + server + workbench: **SVG diagrams in chat.** The `svg_diagram_markdown` capability and its agent instruction; theme substitution into a `data:` image (pure TypeScript); `SvgBlock` with a source toggle and recolouring on theme change; live check in the browser and the desktop webview, hostile SVGs included. | 4 |
| 174 | `sprint-174-custom-message-rows` | protocol + server + workbench: **Custom message rows.** `details` on `custom_message` (additive, no floor); `#ext` recipes and a fixture; markup detection and value-shape summaries (pure); stacking, shared prefix and the `custom` fold kind (pure); the row as a line, card, code view and Details; the stack item; live check with `pi-patty-bg-tasks`. | 7 |
| 175 | `sprint-175-agent-status-line` | workbench: **Agent status line.** Pure `deriveStatusLine` and the double-Esc step; the line above the composer (activity, timer, waiting-for-answer, compaction moved in, the sweep removed); double Esc stops; live check. | 4 |
| 176 | `sprint-176-prompt-history-drafts` | workbench: **Prompt history, persisted drafts, failed-send restore.** Pure history helpers; drafts in `host.storage`; ↑/↓ recall; a refused send or steer refills an empty composer; live check. | 5 |
| 177 | `sprint-177-copy-actions` | workbench: **Copy actions.** Table serializers (pure); the copy button and code block header; table Markdown/CSV actions; Copy on assistant and user rows; live check in the browser and desktop. | 5 |
| 178 | `sprint-178-model-favourites` | workbench: **Model favourites.** Store and helpers (per device); star and Favourites section in the model menu; Settings → Models to reorder and remove; Alt+] / Alt+[ cycle; live check. | 5 |
| 179 | `sprint-179-figures-tool` | protocol + server + scripts: **Figures in the timeline, part 1 — the tool.** `figureDetailsSchema`; the built-in `show_figure` extension (image and script snapshots, look with three per reply, sequential, 500 MiB per agent); loaded with `-e` into every session and the single binary; no look on the wire; folders removed with their agent; `#figure` mock recipes. | 5 |
| 180 | `sprint-180-figure-row` | workbench + host + server: **Figures in the timeline, part 2 — the row.** `parseFigure` and link groups (pure); inline image cache limits (two downloads, cancel, no automatic retry); the figure card; inline images refresh on change without downloads; live check against a real Pi and close. | 5 |
| 181 | `sprint-181-managed-python-daemon` | protocol + server: **Managed Python, part 1 — the daemon.** Prerequisites on the wire and the off switch; the pinned set (uv, Python 3.13, hash lock for four targets); state, lock and retry policy (pure); the probe and the uv installer under the load limits; the sync pass, `PI_STUDIO_PYTHON`, the `prerequisite` broadcast and shutdown. | 5 |
| 182 | `sprint-182-managed-python-close` | workbench + pi-molagent + scripts: **Managed Python, part 2 — UI, pack and close.** The "Python for plots" line in Settings and onboarding; pi-molagent uses `PI_STUDIO_PYTHON` and shows figures; container live check of every failure path; documents. | 3 |
| 183 | `sprint-183-ssh-daemon-stop-restart` | desktop + workbench: **Stop and Restart for an SSH host's daemon.** `daemon.remote.stop` / `.restart`, `stopping`, `foreign_daemon`, `stop_failed`; the remote supervisor reads the host first, runs `daemon stop` / `restart` with the app's binary, and asks the port after a stop; the app forgets a stopped daemon and reconnects after a restart; the SSH row's buttons and the window's reaction; live check against a real OpenSSH host. | 6 |
| 184 | `sprint-184-steering-queue-controls` | protocol + client + server + workbench: **Edit, Send now and Send all now for queued steering messages.** `queue_update` ids, `user_message_retracted`, `steer_retract_*` / `steer_force_*` behind `steeringControls`; steer and follow-up become Pi requests; the daemon keeps a copy of each agent's queue, puts the rest back after a clear, cancels and sends for Send now (without a message id: the oldest one); queued rows in every window get Edit and Send now, a bar above the composer offers Send all now, and an edited message merges back into the composer with its images; live check with real Pi. | 7 |
| 185 | `sprint-185-ssh-daemon-pid-check` | server + desktop: **SSH Stop/Restart refuse a daemon from another folder.** `/api/health` reports `pid`; the facts script reads the folder's `pi-studio.pid`; Stop and Restart answer `foreign_daemon` when the two differ (closes sprint 183's known limit); minimal tests by owner request; live check of the known-limit case only. | 4 |
| 186 | `sprint-186-open-workspace-dialog` | workbench: **Stable Open Workspace dialog.** Pure picker state (listing states, readable messages, parent path); fixed 640 × min(560px, 80vh) card with a scrolling listing area, previous rows under a spinner while loading, New-folder editor inside the list, Open disabled for bad paths, resolved path in the field, seed once per open; browser check. | 3 |
| 187 | `sprint-187-cancel-prompt-restore` | workbench: **Stop puts the prompt back.** Pure own-sends record and restore intent; the composer arms on Stop / Esc Esc and merges the cancelled prompt (text and images) before the draft when `turn_canceled` arrives, only in the window that sent and stopped it; failed interrupts toast; live check. | 3 |
| 188 | `sprint-188-fork-new-session` | protocol + client + server + workbench: **Fork to a new session.** Fork answer carries the new agent and the message's images (`forkNewSession`); providers branch the session file without a process; figure folders kept while a fork references them; the daemon creates an idle agent with `<title> (Fork N)` and the source's settings; the workbench opens it with a prefilled composer, no confirm; the in-place fork, `agent_timeline_reset` (fixtures formatVersion 5) and `forkTimelineSync` removed; live check with real Pi, direct and relay. | 8 |
| 189 | `sprint-189-explorer-multi-select` | server + workbench: **Multi-select in the Project panel.** `file_copy_request` (VS Code copy names) and `file_move_request.overwrite` behind `fileCopy`; pure selection model and batch planner; sequential batch runner with one failure report; Ctrl/Cmd+click, Shift+click, multi-item drag (Alt copies), explorer shortcuts; context menu, Replace/Skip/Cancel conflict dialog, one delete confirm; live check local and SSH. | 6 |
| 190 | `sprint-190-context-shake-engine` | server: **Context shake, part 1 — the engine.** Port of omp's shake (MIT): text helpers and placeholders, region collection and scoring over a Pi branch, planner with omp's presets producing cumulative `context_edit` drafts, the per-agent spill store (cap, cleanup, fork sources), shipping the modules in npm and the binary. | 5 |
| 191 | `sprint-191-manual-shake` | protocol + client + server + workbench: **Context shake, part 2 — manual shake.** `agent_shake_*` and shake fields on `compaction` behind `contextShake`; process-less `shakeSession` in the session file worker; mock shake; daemon handler that closes the idle Pi process first; divider hydration; Shake button, `/shake`, divider label; live check with real Pi. | 7 |
| 192 | `sprint-192-auto-maintenance-settings` | protocol + client + server + workbench: **Context shake, part 3 — automatic maintenance and Settings → Context.** Proofs T7/T10/T11; `context_settings_*` behind `contextSettings`; daemon settings file; built-in `maintenance.ts` extension (shake at the crossing turn, summary fallback, Pi threshold compaction held to Pi Studio's trigger); live "(auto)" divider, hidden held-back compactions; omp-style Compaction controls; live check. | 7 |
| 193 | `sprint-193-skill-categories-daemon` | protocol + client + server: **Skill categories, part 1 — the daemon.** Proofs P1–P8 of Pi 1.9.1's folder rules; `skillCategories` flag, `category`/`skillCategories` on the skill list, `skills_set_categories_*`, SDK; catalog reader (`piStudio.skillCategories` → catalog v2); category writer (`!<folder>/**`, `+` dropped, never `[]`); `category_off`; reconcile after syncs, updates and at start; planner reads a `skills`-only filter as `installed`. | 6 |
| 194 | `sprint-194-molagent-categories` | pi-molagent (`../pi-molagent`, branch `skill-categories`): **Skill categories, part 2 — MolAgent.** Catalog v2 with the PM's nine categories and `setup`; `piStudio.skillCategories`; `/molagent:onboarding` and the work profile removed (old keys ignored); readiness names only skills Pi loaded; `/molagent:init` for every skill; pipeline texts; docs, 4.0.0. Merged after the Pi Studio release. | 5 |
| 195 | `sprint-195-skills-panel-categories` | workbench: **Skill categories, part 3 — Settings → Skills.** Category rows (Core locked, switches, flat skill lists, "No skills yet."), search, optimistic switch, curated confirmation removed; live check against a real daemon. | 4 |
| 196 | `sprint-196-research-interests-step` | workbench + desktop: **Skill categories, part 4 — onboarding.** "Choose your workspace" texts and icons; the "Your research interests" step replacing the science step (wait, checkboxes from the catalog, one request per package); summary rows and "Start using MolAgent"; temporary-agent code removed; live check in the desktop app. | 4 |
| 197 | `sprint-197-skill-categories-close` | docs + gates: **Skill categories, part 5 — close.** Root/package docs, fern, changelog fragments; acceptance 11–12 and P7 live; full npm and desktop gates; specs closed. | 2 |
| 198 | `sprint-198-skill-categories-review-daemon` | server + pi-molagent: **Skill categories review, part 1 — daemon.** Folder contract and `CategoryManifest` (K17), pure write/reconcile planners, manifests from Pi's installed path (K20); every Pi settings write under the Pi packages lock and Pi's own load error (K18); explicit start reconcile (K19); pi-molagent categories list folders. | 4 |
| 199 | `sprint-199-skill-categories-review-workbench` | workbench: **Skill categories review, part 2 — workbench.** One-pass skills presentation, package-off switches and error texts (K21); one optimistic-mutation helper; onboarding ticks follow the daemon (K22). | 3 |
| 200 | `sprint-200-skill-categories-review-close` | docs + gates: **Skill categories review, part 3 — close.** Docs, full gates, live check, the branch split into layered commits. | 3 |
| 201 | `sprint-201-mcp-servers-wire-proofs` | server + protocol + client: **MCP servers, part 1 — Pi 1.11.0 checks, proofs and wire.** Checks left over from the Pi 1.11.0 bump (PR #98); live proofs T2/T4/T5/T6 against it (T2 gates D15); Zod mirror of Pi's `mcp.json` entry; `mcp_servers_*` family, two pushes, `mcpServers` flag, `parentCallId` on `tool_call`; SDK facade. | 5 |
| 202 | `sprint-202-mcp-servers-daemon` | server: **MCP servers, part 2 — daemon.** `mcp.json` reader/writer under the Pi-config lock with pure ops and secret-free views; single-flight `pi mcp list --json` status runner; service, handlers, pushes, sign-out. | 3 |
| 203 | `sprint-203-mcp-servers-agents` | server: **MCP servers, part 3 — agents.** Hidden `pi-studio-reload` + `reloadResources`; fingerprint reload of live agents; reaper's `hasBlockingChildProcesses` with the argv-tail matcher; `parentCallId` live and hydrated. | 4 |
| 204 | `sprint-204-mcp-servers-workbench` | workbench: **MCP servers, part 4 — Settings → MCP Servers.** Pure view/form/import modules; panel with status, switches, remove; form and Paste JSON dialogs; `server › tool` titles, MCP badge, nested codemode cards. | 4 |
| 205 | `sprint-205-mcp-servers-close` | docs + gates: **MCP servers, part 5 — close.** Docs, fern, changelog; gates; live T1 (binary) and T3 (reaper matcher); the 12 acceptance criteria live. | 2 |
| 206 | `sprint-206-sunset-desktop-rust` | desktop: **Sunset of relay and web client, part 1 — the Rust side.** Relay entries dropped from `daemons.json` at open with their secrets and stored state, every other entry kept; the `relay` kind, the pairing-link parser and the relay crate removed; desktop docs. | 3 |
| 207 | `sprint-207-sunset-ui-web-client` | workbench + desktop frontend: **Sunset, part 2 — the UI.** Relay out of the daemon form, onboarding, connection bar and host contract; browser development on the desktop frontend; `packages/web-client` deleted. | 4 |
| 208 | `sprint-208-sunset-daemon-cli` | server + cli: **Sunset, part 3 — daemon and CLI.** Relay modules, config and keypair removed; `relay *`, `daemon pair`, `daemon rotate-key`, QR and the JSON pairing fields removed. | 2 |
| 209 | `sprint-209-sunset-sdk-protocol-relay` | client + protocol + relay: **Sunset, part 4 — SDK and packages.** One transport in the SDK; relay fixtures retired with a `formatVersion` bump; `packages/relay` deleted, four published packages. | 3 |
| 210 | `sprint-210-sunset-close` | docker + docs + gates: **Sunset, part 5 — close.** One Docker image, no Dokploy step; docs, fern, specs, changelog; full gates and live check. | 3 |

Total: **204 sprints, 1008 tasks** (by 206–210, +5/+15, 2026-12-23; by 201–205, +5/+18 incl. the Pi 1.10.0 upgrade, 2026-12-19; by 198–200, +3/+10, 2026-12-15; by 193–197, +5/+21, 2026-12-15; by 190–192, +3/+19, 2026-12-14; by 186–189, +4/+20, 2026-12-14; by 185, +1/+4, 2026-12-11; by 184, +1/+7, 2026-12-11; by 183, +1/+6, 2026-12-11, recomputed from the table; recomputed from the table on 2026-12-10 when 179–182 were added, +4/+18; the previous figure, 172/856, had drifted from the table's 172/870; by 175–178, +4/+19, 2026-12-08; by 174, +1/+7, 2026-12-08; by 173, +1/+4, 2026-12-08; by 172, +1/+7, 2026-12-08; recomputed from the table on 2026-12-08 when 168–171 were added, +4/+19; the previous figure, 161/814, had drifted from the table's 161/800; earlier bumps: by 165–167, +3/+17, 2026-12-07; by 164, +1/+5, 2026-12-06; by 159–163, +5/+24, 2026-11-30; by 157–158, +2/+9, 2026-11-25; by 151–156, +6/+30, 2026-11-25), recomputed from the table above when sprints 082–087 were added
(2026-11-13), bumped by 088–090 (+3/+15, 2026-11-14), by 091–096 (+6/+30, 2026-11-14), by 097–098 (+2/+11, 2026-11-15), by 099–101 (+3/+15, 2026-11-15), by 102–106 (+5/+25, 2026-11-20), by 107–111 (+5/+26, 2026-11-20), by two CI tasks in 106 and 111 (+0/+2, 2026-11-20), by 112–117 (+6/+32, 2026-11-21), by the design task 112/t008 (+0/+1, 2026-11-22), by 118–123 (+6/+27, 2026-11-22), by dropping 123/t002–t003 (+0/−2, 2026-11-22), by adding 123/t005 (+0/+1, 2026-11-22), by 124–130 (+7/+27, 2026-11-22), by 131–134 (+4/+14, 2026-11-23), by 135–138 (+4/+19, 2026-11-23), by 139–145 (+7/+29, 2026-11-24) and by 146–150 (+5/+27, 2026-11-24), less 140/t002 (dropped: pi-background-tasks left the baseline, +0/−1, 2026-11-24; the table sums to 144/729). The previous hand-maintained figure (79/420) had drifted. Numbers 028, 031, 033 and
034 were never used (no folder exists), and 048/049 exist on disk but have no rows (gap below).
Recompute from the table rather than trusting a hand-maintained figure.

> **Index gap (found while planning sprint 050, not introduced by it):**
> `sprint-048-workspace-split-panes-model` and `sprint-049-workspace-split-panes-ui` exist on disk
> with completed tasks but appear in neither the table above nor the task index below, so the
> totals here exclude them. Reconstructing those two sections from their `done/` folders is a
> separate housekeeping pass — deliberately not folded into this sprint's planning.

> **UI audit note:** sprints 012–016 (the UI client) were re-audited against the live Paseo reference
> after this plan's initial draft (Paseo had moved on in the interim — rewind, provider usage,
> cross-host Sessions/Schedules + command center, localization, the keyboard-shortcut system, pinned
> quick-launch targets, and the PR activity timeline/context-attach were all added or corrected as a
> result; `features/rewind.md` was later deleted — see `features/conversation-fork.md`). See the
> new/updated scope files: `features/provider-usage.md`,
> `features/keyboard-shortcuts.md`, `features/localization.md`, and the updated
> `features/app-navigation-screens.md`, `features/workspace-ui.md`, `features/composer-ui.md`,
> `features/feature-panels-ui.md`, `features/desktop-app.md`.

## Task index

### sprint-001-foundation
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Monorepo workspaces + tooling skeleton | none | MAIN-SCOPE §2,§4,§7 |
| task-002 | Layered build + cross-package declarations | task-001 | MAIN-SCOPE §3,§7 |
| task-003 | Shared validation conventions + base types | task-001 | MAIN-SCOPE §9; architecture/persistence, websocket-protocol |

### sprint-002-protocol
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Top-level envelopes + handshake schemas | s001/task-003 | architecture/websocket-protocol |
| task-002 | Capability flags + compatibility gating | task-001 | architecture/websocket-protocol; MAIN-SCOPE §9 |
| task-003 | Session message family schemas | task-001 | architecture/websocket-protocol; features/agent-sessions, timeline-streaming, tool-permissions |
| task-004 | Terminal stream binary frame codec | task-001 | architecture/websocket-protocol; features/terminals |
| task-005 | File-transfer frames, endpoint parsing, manifest types | task-004 | architecture/websocket-protocol; features/file-explorer-transfer, agent-providers |

### sprint-003-persistence-config
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Atomic JSON store primitive | s001/task-003 | architecture/persistence |
| task-002 | Daemon config (config.json) + env precedence | task-001 | architecture/config; MAIN-SCOPE §6 |
| task-003 | Per-project pi-studio.json + revision model | task-001 | architecture/config; features/worktrees, service-proxy |
| task-004 | Entity store schemas + accessors | task-001 | architecture/persistence; MAIN-SCOPE §5 |

### sprint-004-daemon-bootstrap-security
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | PID lock, server id, keypair, directory layout | s003/task-001,002 | architecture/daemon-bootstrap, relay-e2ee, persistence |
| task-002 | HTTP server, health, host allowlist, CORS | task-001 | architecture/auth-security, daemon-bootstrap |
| task-003 | Optional password auth (bcrypt + bearer) | task-002 | architecture/auth-security, config |
| task-004 | WS server: handshake, sessions, capability rehydrate | task-003; s002/task-001,002 | architecture/websocket-protocol |
| task-005 | Frame routing, ping/pong, rpc_error, bootstrap wiring | task-004 | architecture/websocket-protocol, daemon-bootstrap |

### sprint-005-provider-lifecycle
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | AgentClient/AgentSession contracts + mock provider | s004/task-005; s002/task-004 | features/agent-providers, agent-sessions |
| task-002 | Pi provider adapter (pi --mode rpc) | task-001 | features/agent-providers, agent-sessions |
| task-003 | Provider manifest/registry + snapshot refresh | task-002; s003/task-002 | features/agent-providers; architecture/config |
| task-004 | AgentManager lifecycle state machine + recovery | task-003; s003/task-004 | architecture/agent-lifecycle, daemon-bootstrap |
| task-005 | Archive (soft delete) + cascade | task-004 | architecture/agent-lifecycle; features/subagents |

### sprint-006-agent-sessions-timeline
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Append-only timeline store | s005/task-004; s003/task-004 | features/timeline-streaming; architecture/persistence |
| task-002 | Create agent + run turn + stream broadcast | task-001; s005/task-002 | features/agent-sessions; architecture/websocket-protocol |
| task-003 | Authoritative paged timeline fetch RPC | task-002 | features/timeline-streaming |
| task-004 | Session operations: prompt/interrupt/update/resume/import | task-002 | features/agent-sessions, agent-providers |
| task-005 | Tool-call permission flow + question bridge | task-002 | features/tool-permissions, agent-providers |
| task-006 | Structured generation (daemon-side metadata) | task-002; s005/task-003 | architecture/structured-generation, config |

### sprint-007-client-sdk
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | DaemonClient low-level WS driver | s002/task-005 | architecture/client-app-runtime, websocket-protocol |
| task-002 | Pi-StudioClient facade + handles | task-001 | architecture/client-app-runtime; features/agent-sessions |
| task-003 | Terminal-stream router + reconnection/rehydrate | task-001 | architecture/client-app-runtime; features/terminals |

### sprint-008-projects-worktrees-git
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Project/workspace registries + key + reconciliation | s003/task-004; s005/task-005 | features/projects-workspaces; architecture/persistence |
| task-002 | Open-project flow + workspace updates | task-001 | features/projects-workspaces; architecture/agent-lifecycle |
| task-003 | Pi-Studio worktree service + auto-archive coupling | task-002; s003/task-003; s006/task-006 | features/worktrees; architecture/agent-lifecycle |
| task-004 | Git status/diff projections + streaming | task-002 | features/git-checkout; architecture/websocket-protocol |
| task-005 | Git operations (commit/push/pull/merge/branch/stash) | task-004; s006/task-006 | features/git-checkout; architecture/structured-generation |
| task-006 | GitHub PR operations + auto-archive-on-merge | task-005 | features/git-checkout; architecture/websocket-protocol |

### sprint-009-terminals-proxy-files
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | PTY terminal manager (worker) + binary stream | s004/task-005; s002/task-004 | features/terminals; architecture/websocket-protocol |
| task-002 | Terminal control RPCs + restore/capture | task-001 | features/terminals |
| task-003 | Service proxy (generated hostnames + routing) | task-002; s003/task-003 | features/service-proxy; architecture/config, auth-security |
| task-004 | File explorer (list/preview) + path safety | s004/task-005 | features/file-explorer-transfer; architecture/auth-security |
| task-005 | File download/upload binary transfer | task-004; s002/task-005 | features/file-explorer-transfer; architecture/websocket-protocol |
| task-006 | Highlight package (server-side syntax highlighting) | s001/task-002 | MAIN-SCOPE §3,§4; features/file-explorer-transfer, git-checkout |

### sprint-010-orchestration
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | MCP server + agent orchestration tools | s005/task-005; s006/task-005; s008/task-003 | features/mcp-server, agent-providers; architecture/agent-lifecycle |
| task-002 | Chat rooms | s003/task-004; s005/task-004 | features/chat-rooms |
| task-003 | Schedules & heartbeats (cron/interval) | s003/task-004; s006/task-002 | features/schedules-heartbeats |
| task-004 | Loops (iterative agent runs with verifiers) | s003/task-004; s006/task-002; s005/task-005 | features/loops; architecture/persistence |

### sprint-011-cli
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | CLI scaffolding + connection + output rendering | s007/task-002 | features/cli |
| task-002 | Agent commands (+ top-level) | task-001 | features/cli, agent-sessions |
| task-003 | Daemon command group + local spawn + QR pairing | task-001; s004/task-005 | features/cli; architecture/daemon-bootstrap, relay-e2ee |
| task-004 | Feature command groups (chat/terminal/loop/schedule/permit/provider/worktree) | task-001; s006,s008,s009,s010 | features/cli, chat-rooms, terminals, loops, schedules-heartbeats, tool-permissions, agent-providers, worktrees |

### sprint-012-ui-foundation
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Theme system: tokens, variants, appearance application | s007/task-002 | architecture/design-system |
| task-002 | Styling-engine conventions, platform gating, overlay/portal infra | task-001 | architecture/design-system; features/ui-components |
| task-003 | Core primitives: pressables, inputs, icons, surfaces | task-002 | features/ui-components |
| task-004 | Overlays, navigation chrome, feedback primitives | task-003 | features/ui-components |
| task-005 | Localization + keyboard-shortcut system infra | task-001 | features/localization, features/keyboard-shortcuts |
| task-006 | White-label branding (build-time brand config) | task-001,003,005 | features/white-label-branding; architecture/design-system; features/ui-components, localization |

### sprint-013-app-navigation-screens
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Host runtime, session context, route grammar, app shell, provider stack, boot resolver | s007/task-002,003; s012 | architecture/client-app-runtime; features/app-navigation-screens |
| task-002 | Onboarding & device-pairing screens | task-001 | features/app-navigation-screens; architecture/relay-e2ee |
| task-003 | Open-project screen (global + per-host) & new-workspace screen | task-001; s015/task-006 | features/app-navigation-screens, projects-workspaces, worktrees, composer-ui |
| task-004 | Settings IA (+ language/shortcuts/permissions/diagnostics/provider-usage/daemon-mode sections), projects screens, left-sidebar shell | task-001; s012/task-005 | features/app-navigation-screens; architecture/config, structured-generation; features/localization, keyboard-shortcuts, provider-usage, desktop-app (daemon-mode toggle UI) |
| task-005 | Cross-host Sessions & Schedules screens + Command center | task-001; task-004; s012/task-005 | features/app-navigation-screens, schedules-heartbeats, keyboard-shortcuts |

### sprint-014-workspace-shell
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Tab model, panel registry, subagents policy & reconciliation | s013/task-001 | features/workspace-ui, subagents |
| task-002 | Pane/split model, layout store & web DnD splits | task-001 | features/workspace-ui |
| task-003 | Workspace screen composition, headers & actions | task-002 | features/workspace-ui |
| task-004 | Empty-draft seeding, pinned quick-launch targets, route gating, mobile tab switcher | task-003 | features/workspace-ui |

### sprint-015-timeline-and-composer-ui
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Timeline reducers, sync planner, render model, virtualized list, row dispatch, autoscroll | s013/task-001; s012 | architecture/client-app-runtime; features/timeline-streaming; features/timeline-rendering |
| task-002 | Message rows, row treatments, turn grouping & footers | task-001 | features/timeline-rendering |
| task-003 | Tool-call cards | task-002 | features/timeline-rendering, tool-permissions |
| task-004 | Diff rows, permission prompts | task-003 | features/timeline-rendering, tool-permissions |
| task-005 | Markdown rendering & syntax highlighting | task-002 | features/timeline-rendering, feature-panels-ui |
| task-006 | Composer surface, composer logic, platform stores, submit/queue, autocomplete, controls, attachments, voice, create-agent preferences | task-001 | features/composer-ui; architecture/client-app-runtime; features/provider-usage |
| task-007 | Rewind (conversation & file time-travel) | task-002; task-006 | features/rewind; features/agent-providers (capability flags, additive) |

### sprint-016-feature-panels-ui
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Panel plug-in contract; file explorer panel | s014/task-001; s012 | features/feature-panels-ui, file-explorer-transfer |
| task-002 | File preview panel | task-001; s015/task-005 | features/feature-panels-ui, file-explorer-transfer |
| task-003 | Git panel: changes, diff viewer, inline review, PR (+ activity timeline, context-attach) | task-001; s015/task-004 | features/feature-panels-ui, git-checkout |
| task-004 | Terminal pane | task-001; s007/task-003 | features/feature-panels-ui, terminals |
| task-005 | Browser pane & subagents track | task-001; s014/task-001 | features/feature-panels-ui, subagents, service-proxy |

### sprint-017-app-runtime-foundation
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Vite + React app scaffold & build targets | s012; s016 | architecture/design-system, client-app-runtime; features/desktop-app |
| task-002 | Theme → CSS variables bridge & appearance | task-001; s012/task-001 | architecture/design-system; features/white-label-branding |
| task-003 | App providers, client wiring & global stores | task-001; s007; s013/task-001 | architecture/client-app-runtime; features/app-navigation-screens |
| task-004 | Router shell, boot resolver & route gating | task-002,003; s013/task-001 | features/app-navigation-screens; architecture/client-app-runtime |

### sprint-018-ui-primitives-nav-chrome
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Core DOM primitives | s017/task-002; s012/task-003 | features/ui-components; architecture/design-system |
| task-002 | Overlay, portal & feedback infrastructure | task-001; s012/task-002,004 | features/ui-components; architecture/design-system |
| task-003 | Left sidebar, nav chrome & command center | task-002; s013/task-004,005; s012/task-005 | features/app-navigation-screens, keyboard-shortcuts |

### sprint-019-navigation-screens
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Onboarding & device-pairing screens | s018; s013/task-002 | features/app-navigation-screens; architecture/relay-e2ee |
| task-002 | Home & Sessions screens | s018; s013/task-003,005 | features/app-navigation-screens |
| task-003 | Open-project & new-workspace screens | s018; s013/task-003; s015/task-006 | features/app-navigation-screens, projects-workspaces, worktrees, composer-ui |
| task-004 | Settings, projects & hosts screens | s018; s013/task-004 | features/app-navigation-screens, localization, keyboard-shortcuts, provider-usage, desktop-app |
| task-005 | Schedules screen & command-center wiring | task-002; s013/task-005 | features/app-navigation-screens, schedules-heartbeats |

### sprint-020-workspace-shell-screens
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Workspace scaffold & route gating | s019; s014/task-003,004 | features/workspace-ui |
| task-002 | Tab strip & pinned quick-launch | task-001; s014/task-001,004 | features/workspace-ui |
| task-003 | Pane/split tree renderer & web DnD | task-002; s014/task-002 | features/workspace-ui |
| task-004 | Header, compact switcher & bulk-close | task-003; s014/task-003,004 | features/workspace-ui |

### sprint-021-timeline-composer-screens
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Virtualized timeline, dispatch & autoscroll | s020; s015/task-001 | features/timeline-rendering; architecture/client-app-runtime |
| task-002 | Message rows, grouping/footers & markdown | task-001; s015/task-002,005 | features/timeline-rendering |
| task-003 | Tool-call cards, diff rows & permission prompts | task-002; s015/task-003,004 | features/timeline-rendering, tool-permissions |
| task-004 | Composer surface | task-001; s015/task-006; s013/task-004 | features/composer-ui, provider-usage |
| task-005 | Rewind UI | task-002,004; s015/task-007 | features/rewind, agent-providers |

### sprint-022-feature-panel-screens
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Explorer sidebar & file preview pane | s020,s021; s016/task-001,002 | features/feature-panels-ui, file-explorer-transfer |
| task-002 | Git panel (changes, diff, inline review, PR) | task-001; s016/task-003 | features/feature-panels-ui, git-checkout |
| task-003 | Terminal pane (xterm) | s020; s016/task-004; s007/task-003 | features/feature-panels-ui, terminals |
| task-004 | Browser pane & subagents track | s020; s016/task-005 | features/feature-panels-ui, subagents, service-proxy |

### sprint-032-relay-e2ee
| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Relay crypto + symmetric channels | s004/task-001 | architecture/relay-e2ee; MAIN-SCOPE §2 |
| task-002 | Daemon relay transport + bootstrap wiring | task-001; s004/task-005 | architecture/relay-e2ee, daemon-bootstrap, config |
| task-003 | Client relay transport + pairing (QR fragment) | task-001; s007/task-001 | architecture/relay-e2ee, client-app-runtime |
| task-004 | Cloudflare relay server adapter | task-002, task-003 | architecture/relay-e2ee; MAIN-SCOPE §6 |

### sprint-030-integration-gap-closure
> Added after a post-implementation audit of the shipped web app (sprints 017–029 done). Closes
> concrete integration gaps so the built app truly "uses all the features". Do before shipping.
>
> **Status: closed** (2026-11-07) — tasks 001–004 done; task-005 closed **partial**: code-splitting and
> the real `isElectron` shipped, but the live `scriptsCount`/`setupAvailable` header fields were never
> delivered. They needed the workspace scripts/setup surface of the former sprint-031/task-003, which was
> never built and has since been removed from the plan, and `packages/app` / `LiveWorkspacePage` have
> been replaced by `packages/web-client`. Any future header-field work is a new task scoped against
> `web-client`, not a resumption of this one. See t005's summary.

| Task | Title | Depends on | Covers (scope files) |
|------|-------|------------|----------------------|
| task-001 | Agent detail route & screen assembly | s024, s026, s029 | features/app-navigation-screens, agent-sessions, timeline-rendering, composer-ui |
| task-002 | New-agent provider/profile picker (replace hardcoded mock) | task-001; s005, s013/s019 | features/agent-providers, app-navigation-screens, composer-ui |
| task-003 | Workspace tab context actions & pinned quick-launch | s014/s020, s024 | features/workspace-ui, agent-sessions |
| task-004 | Schedule detail view | s019, s010 | features/schedules-heartbeats, app-navigation-screens |
| task-005 | Workspace header live fields & bundle code-splitting | task-001..004; s009 (s031/task-003 since removed) | features/workspace-ui, service-proxy; architecture/client-app-runtime |

### sprint-037-agent-slash-commands
> Server + SDK + CLI support for the subset of Pi built-in slash commands that have Pi RPC
> equivalents. Pi's TUI-only built-ins (`/settings`, `/hotkeys`, `/changelog`, `/login`, `/logout`,
> `/reload`, `/scoped-models`, `/trust`, `/share`, `/quit`) have no RPC and are excluded. web-client
> affordances are deferred to a later sprint. Grounded in the live Pi RPC contract
> (`node_modules/@earendil-works/pi-coding-agent/docs/rpc.md`), not a new scope doc.

| Task | Title | Depends on | Covers |
|------|-------|------------|--------|
| task-001 | Protocol schemas for slash-command RPCs | none | packages/protocol; architecture/websocket-protocol |
| task-002 | Provider-contract methods + Pi adapter RPC wiring | task-001 | provider-contract; providers/pi; features/agent-providers |
| task-003 | Daemon RPC handlers | task-001, task-002 | session-operations; daemon/bootstrap; features/agent-sessions |
| task-004 | Mock provider support + test fixtures | task-002, task-003 | providers/mock |
| task-005 | SDK / client facade methods | task-001, task-003 | packages/client (PiStudioClient AgentHandle) |
| task-006 | CLI slash-command subcommands | task-005 | packages/cli (agent group); features/cli |

### sprint-038-tab-strip-new-tab-menu
> web-client only. Real GitHub issue (#8), not derived from a `swe/features/*.md`
> spec — `features/workspace-ui.md`'s tab model describes a different, aspirational
> draft/agent/pane architecture not reflected in the current implementation; tasks below reference
> the live source files (`tab-store.ts`, `TabStrip.tsx`, `SessionList.tsx`, …) directly instead.

| Task | Title | Depends on | Covers |
|------|-------|------------|--------|
| task-001 | Shared `openNewChat` helper alongside `openNewTerminal` | none | packages/web-client (tab-store, session-store, SessionList, open-workspace, use-session-restore) |
| task-002 | TabStrip "+" button with New chat / New terminal menu | task-001 | packages/web-client (TabStrip, TabStrip.module.css, SessionContextMenu dropdown pattern) |
| task-003 | Docs sync + full verification pass | task-001, task-002 | packages/web-client/AGENTS.md |

### sprint-039-agent-turn-steering
> Full-stack "steer a running turn" feature: while an agent is mid-turn, inject additional
> instructions without waiting for it to finish. Grounded in the live Pi RPC contract
> (`node_modules/@earendil-works/pi-coding-agent/docs/rpc.md` § Prompting: `steer`/`follow_up`,
> `queue_update`). Dedicated fire-and-forget RPCs (like `interrupt_agent`), NOT a
> `send_agent_prompt` overload. web-client surfaces **steer only** (Send→Steer swap + queued
> badge); follow-up stays SDK/CLI-level for now.
>
> **Status:** COMPLETE — all 8 tasks done. Full workspace `build`/`typecheck`/`lint`/`vitest run`
> green (86 files, 699 tests). See `done/*-summary.md` for what each task actually shipped.

| Task | Title | Status | Depends on | Covers |
|------|-------|--------|------------|--------|
| task-001 | Protocol steering schemas + `queue_update` event + `supportsSteering` flag | done | none | packages/protocol; architecture/websocket-protocol |
| task-002 | Provider-contract `steer`/`followUp` + Pi adapter + `queue_update` mapping | done | task-001 | provider-contract; providers/pi; features/agent-providers |
| task-003 | Daemon `steer_agent_request`/`follow_up_agent_request` handlers | done | task-001, task-002 | session-operations; daemon/bootstrap; features/agent-sessions |
| task-004 | Mock provider steering support | done | task-002 | providers/mock |
| task-005 | SDK / client facade `steer`/`followUp` | done | task-001 | packages/client (PiStudioClient agent handle) |
| task-006 | CLI `steer` / `follow-up` commands + `queue_update` render | done | task-005 | packages/cli (agent group); features/cli |
| task-007 | web-client Composer Send→Steer swap + queued badge | done | task-005 | packages/web-client (Composer, timeline reducer/row-model, UserRow); features/composer-ui, timeline-rendering |
| task-008 | Docs sync + full verification pass | done | task-001,002,003,005,006,007 | AGENTS.md (web-client); features/agent-sessions, composer-ui, timeline-rendering, timeline-streaming |

### sprint-040-agent-command-discovery
> Server-only. Surfaces Pi's `get_commands` (extension commands, prompt templates, skills — the
> disjoint set from sprint-037's built-in slash commands) as a per-session discovery RPC. Grounded
> in the live Pi RPC contract (`node_modules/@earendil-works/pi-coding-agent/docs/rpc.md`
> § Commands: `get_commands`), not a new scope doc. `AgentSession.listCommands?` is already declared
> in the contract but unimplemented; this sprint wires it end-to-end server-side. SDK/CLI/MCP/web-
> client discovery surfaces are a deliberate follow-up.

| Task | Title | Depends on | Covers |
|------|-------|------------|--------|
| task-001 | Protocol schemas for `agent_list_commands_request`/`_response` | none | packages/protocol; architecture/websocket-protocol |
| task-002 | Enrich `AgentCommandDefinition` + implement Pi `listCommands` | task-001 | provider-contract; providers/pi; features/agent-providers |
| task-003 | Daemon `agent_list_commands_request` handler | task-001, task-002 | slash-command-operations; daemon/bootstrap; features/agent-sessions |
| task-004 | Mock support + docs sync + verification | task-002, task-003 | providers/mock; AGENTS.md (protocol, server) |

### sprint-041-agent-turn-settlement
> Bug fix, server-only. The Pi adapter's event-mapper treats every `agent_end` as the turn's terminal
> event (deriving the kind from that run's last assistant `stopReason`), but
> Pi emits one `agent_end` per low-level run — decorated with `willRetry` — and a single
> `agent_settled` at the true end of a session-level run (auto-retry, overflow-compaction, and
> queued steering/follow-up all loop before settle). Firing terminal on the first `agent_end` tears
> down the daemon's stream subscription mid-turn, drops post-retry rows, flips status to idle early,
> and can auto-archive a live agent. Grounded in the live Pi RPC contract
> (`node_modules/@earendil-works/pi-coding-agent/docs/rpc.md` § Events; `dist/core/agent-session.js`
> `_runAgentPrompt`/`_willRetryAfterAgentEnd`/`_emitAgentSettled`), not a new scope doc. Reuses the
> existing `turn_completed`/`turn_failed`/`turn_canceled` protocol kinds — no schema change. Closes
> the `agent_settled`/`willRetry` audit gap deferred in sprint-040/task-001.

| Task | Title | Depends on | Covers |
|------|-------|------------|--------|
| task-001 | Settlement-driven event-mapper (`willRetry` non-terminal; `agent_settled` → terminal by `stopReason`) + per-session wiring | none | providers/pi (event-mapper, agent); features/agent-sessions |
| task-002 | Fake-transport `agent_settled` wiring + retry-subscription regression test | task-001 | providers/pi (pi-adapter.test); agent-service (runTurn) |
| task-003 | Scope-doc + AGENTS.md sync and full verification | task-001, task-002 | features/agent-sessions; architecture/agent-lifecycle; AGENTS.md (server); packages/server/docs (gateway-architecture, rpc-communication) |

### sprint-042-workspace-status-bar
> web-client feature. A full-width, ~75px, bottom powerline status bar showing the **active
> session's** metadata as icon-prefixed segments (lucide): model · cwd · git branch (+ ahead/behind,
> dirty count, conflict flag) · context usage % · token total · session cost. Fully swaps on session
> switch; branch live-updates from the active-cwd checkout subscription; context/token/cost are
> pull-only (polled via the existing `agent_session_stats_request`) and cached per session. UI-primary
> — the only server change is two append-only optional fields (`list_agents_response` model/provider
> and a poll-reconciled `agent_session_stats` model). References the live source files
> (`git-store.ts`, `session-store.ts`, `use-checkout-status.ts`, `WorkspacePage.tsx`) directly.
> `features/workspace-ui.md` describes a different, aspirational Paseo-parity pane/tab/header
> architecture not reflected in the current implementation (same discrepancy sprint-038 already
> flagged) — its "Primary header" section doesn't cover a bottom status bar at all, so this sprint
> does NOT edit it; the shipped bar is documented at the AGENTS.md/live-source level instead
> (`packages/protocol/AGENTS.md`, `packages/server/AGENTS.md`, `packages/web-client/AGENTS.md`).

| Task | Title | Depends on | Covers |
|------|-------|------------|--------|
| task-001 | `list_agents_response` optional `model`/`provider` (protocol + both bootstraps) | none | packages/protocol; packages/server (bootstrap, dev-bootstrap); features/agent-sessions; architecture/websocket-protocol |
| task-002 | Poll-reconciled `model` in `agent_session_stats` payload (runtime-info fallback) | none | packages/protocol; packages/server (slash-command-operations); features/agent-sessions, agent-providers |
| task-003 | Client stores: git branch/ahead/behind/dirty retention, `SessionEntry.model`, per-session `stats-store` | none | packages/web-client (git-store, session-store, stats-store); features/git-checkout, workspace-ui |
| task-004 | `use-session-stats` poll + model wiring on create/restore/`agent_update` | task-003 | packages/web-client (use-session-stats, use-session-restore); features/agent-sessions, workspace-ui |
| task-005 | Pure status-bar value formatters (tokens/percent/cost/cwd/branch-meta) | none | packages/web-client (status-bar-format); features/workspace-ui |
| task-006 | `StatusBar` powerline component + WorkspacePage bottom mount | task-003, task-004, task-005 | packages/web-client (StatusBar, WorkspacePage); features/workspace-ui; architecture/design-system |
| task-007 | Docs sync (protocol/server/web-client AGENTS.md — NOT `workspace-ui.md`, see this sprint's header note) + E2E verification | task-001..006 | AGENTS.md (protocol, server, web-client) |

### sprint-043-model-selector
> web-client feature. A per-conversation **model selector** in the chat composer, placed left of the
> text input: a ghost button showing the current model (`session.model`, or a `"Model"` placeholder
> for a fresh session), opening a Radix-`DropdownMenu` popup with a top **fuzzy search filter**
> (reusing `filterOptions`), the current model **sorted first with a checkmark** (lucide `Check`
> idiom), and rows rendering `label` + `(id)` with the id in `--pi-color-foregroundMuted`. Reuses
> the visible-trigger menu pattern from `TabStrip`'s `NewTabMenu` (NOT the invisible-coordinate
> `SessionContextMenu` pattern). **Unblocks the picker** by registering the previously-unserved
> `list_provider_models` daemon RPC in both bootstraps (backed by the already-built
> `AgentClient.listModels`, no spawned agent needed) and typing the client SDK response; selection
> reuses the fully-wired `agent_set_model_request` → `setProviderModel` → `agent_update({model})`
> path, so `session.model` and the StatusBar reconcile for free. New sessions with no bound agent
> store the pick locally only (agent creation is not changed — out of scope).

| Task | Title | Depends on | Covers |
|------|-------|------------|--------|
| task-001 | Register `list_provider_models` daemon RPC (both bootstraps, via `AgentClient.listModels`) | none | packages/server (bootstrap, dev-bootstrap); features/provider-usage, agent-providers |
| task-002 | Type client SDK `providers.listModels` response (`ProviderModel`/`ListProviderModelsResponse`) | task-001 | packages/client (pistudio-client, index); features/provider-usage |
| task-003 | `ModelMenu` component: trigger button + anchored searchable picker with checkmark + muted `(id)` rows | task-002 | packages/web-client (features/chat/ModelMenu); features/composer-ui, provider-usage; architecture/design-system |
| task-004 | Mount `ModelMenu` in Composer + wire optimistic `setModel` | task-003 | packages/web-client (features/chat/Composer); features/composer-ui, provider-usage |
| task-005 | E2E verification + docs sync (server/client/web-client AGENTS.md) | task-001..004 | AGENTS.md (server, client, web-client); features/composer-ui, provider-usage |

### sprint-044-molecule-viewer-live-files
> Two coupled halves, planned so the first ships and smoke-tests without touching the daemon.
> **Molecule viewer (tasks 001-004, web-client only):** molecular files open a dedicated 3D viewer
> tab built on `@molviewer/core` (10 formats from its own reader registry, plus VASP
> POSCAR/CONTCAR by basename), and the TabStrip "+" menu gains "New molecule view" for an empty
> viewer. Molecule tabs get their **own `TabKind` + panel** rather than riding `FilePanel`: the
> empty tab has no path at all, and `FilePanel` is built entirely around one. Nothing is lost —
> `.pdb` diffs still come from the git Changes panel's independent `kind: "diff"` tabs. Format
> dispatch therefore happens at **tab-open** time (`isMoleculeFile` in the viewer registry, called
> from the single site that opens file tabs) rather than inside `FilePanel`. Content is fetched via
> the **chunked binary download** path, not `file_read_request`, whose 512 KiB cap would break the
> MD trajectories this viewer exists for; molviewer takes the resulting object URL directly as a
> `{ url, name }` source, so there is no decode step. The 4.3 MB bundle is split into a lazy
> `vendor-molviewer` chunk.
> **Live file updates (tasks 005-008, daemon + client):** the daemon has **no filesystem watcher
> today** — every "live" update in the product is client-initiated polling in disguise
> (`workspace-git-service.ts`'s "a filesystem watcher calls refresh()" comment is stale, and the
> file tree only refreshes on a debounced guess after an *agent tool* completes). This sprint adds
> the real thing: `FileWatchService` (always watches the *directory* so atomic-rename saves keep
> firing, one ref-counted `fs.watch` per directory, 150 ms coalescing) behind a `file_watch_*`
> per-session subscription family that follows `checkout_status_subscribe`'s 4-hop precedent
> exactly — including validating through `messages.ts`'s passthrough fallback, so **no protocol
> package change**. It powers two consumers: an **edit-gated reload** of open molecule tabs
> (`sourceMode="update"` preserves camera/selection; skipped entirely while `onModifiedChange`
> reports unsaved in-viewer edits, with a stale indicator instead of a silent clobber) and a **live
> file tree** (each expanded directory subscribes and invalidates only its own listing query — a
> 1:1 fit with the existing one-query-per-expanded-directory model). Task 005 first fixes a
> confirmed pre-existing leak: per-session subscriptions are never disposed on disconnect because
> `ws-server` exposes no close hook, so a dropped connection leaks a listener forever — worse for
> file watching, which would also pin an OS handle.
> **Large-file ceiling (task-009, independent of both halves):** `file_read_request` rejects anything
> over 512 KiB, so a 2 MB log is unopenable. Raised to a shared 5 MiB `MAX_INLINE_FILE_READ_BYTES`
> constant — *and* made **async**, because `readFileSync` on the inline path blocks the daemon's
> whole event loop (agent streams, terminals, heartbeats) for the duration of the read, which is the
> real reason the old cap was low. Above 5 MiB `TextViewer` transparently falls back to the existing
> **uncapped** chunked download path, so files of any size open; 30 MiB is a *display* ceiling
> (CodeMirror + `lineWrapping`) above which the viewer offers a download instead of rendering. Net
> effect: no multi-MB string ever crosses a JSON text frame, and file size stops being a wall.

| Task | Title | Depends on | Covers |
|------|-------|------------|--------|
| task-001 | Move `@molviewer/core` into web-client + lazy `vendor-molviewer` chunk | none | packages/web-client (package.json, vite.config); docs/molviewer-integration-scope §2.9 |
| task-002 | `isMoleculeFile`/`MOLECULE_EXTENSIONS` format detection in the viewer registry | none | packages/web-client (features/files/viewer-registry); features/file-explorer-transfer |
| task-003 | `MoleculeViewer` component: download → `<MolViewer>` mount, replace-then-update source modes, empty state | task-001 | packages/web-client (features/files/MoleculeViewer); features/file-explorer-transfer; architecture/design-system |
| task-004 | `molecule` tab kind + `MoleculeViewerPanel` + explorer routing + "+"-menu item | task-002, task-003 | packages/web-client (stores/tab-store, features/workspace/{panel-registry,TabStrip}, features/files); features/workspace-ui |
| task-005 | `SessionSubscriptions` + `onSessionClose` hook; migrate git-checkout subs (fixes disconnect leak) | none | packages/server (ws/session-subscriptions, ws/ws-server, projects/git-checkout-rpc, daemon/bootstrap); architecture/websocket-protocol; features/git-checkout |
| task-006 | `FileWatchService` (file + directory, ref-counted, 150 ms coalescing) + `file_watch_*` RPCs | task-005 | packages/server (files/file-watch-service, files/file-watch-rpc, daemon/bootstrap); architecture/websocket-protocol; features/file-explorer-transfer |
| task-007 | `use-file-watch` hook + edit-gated live reload of molecule tabs | task-003, task-006 | packages/web-client (hooks/use-file-watch, features/files/MoleculeViewer); architecture/websocket-protocol |
| task-008 | Live file tree: `use-explorer-watch` subscribes expanded dirs, invalidates per-directory | task-006 | packages/web-client (hooks/use-explorer-watch, features/files/FileExplorer); features/file-explorer-transfer, workspace-ui |
| task-009 | Raise file-read ceiling: 5 MiB inline (async read, shared constant), streamed above that, 30 MiB display cap | none | packages/server (files/limits, daemon/{bootstrap,dev-bootstrap}); packages/web-client (hooks/{use-file-read,use-file-text}, features/files/TextViewer); features/file-explorer-transfer; architecture/websocket-protocol |
| task-010 | E2E browser verification + docs sync (server/web-client/root AGENTS.md, scope docs) | task-001..009 | AGENTS.md (root, server, web-client); features/file-explorer-transfer, workspace-ui; architecture/websocket-protocol |

### sprint-045-inline-image-rendering
> Two independent halves, ordered so the render half ships and smoke-tests on its own.
> **Render half (tasks 001-004):** `![alt](path)` in a **finalized** assistant markdown block renders
> the real image inline. The seam already exists — `timeline/markdown.tsx` passes react-markdown a
> per-tag override map currently holding only `code` — so this is one added `img` entry plus a decision
> layer and a fetch layer. The decision layer (`classifyImageSrc`) is pure and exhaustively tested
> before any component touches it: remote/`data:`/`blob:` URLs pass straight through, `file:` and
> unknown schemes fall back, `/`+`~`+relative paths resolve, and the **existing** viewer-registry
> extension detection is the "is this an image" gate, so `![](notes.pdf)` never issues a download and
> registering a new image extension extends inline rendering with no second list. Bytes come from the
> already-shipping chunked binary download path (token → `Begin/Chunk/End` → blob → object URL) that
> `ImageViewer` uses — but **not** through `useFileDownload`, whose `gcTime: 0` + revoke-on-unmount
> ownership is single-exclusive-consumer by design and would re-download on every virtualized
> scroll-back; inline images get a sibling hook over a ref-counted LRU object-URL cache instead.
> Timeline virtualization supplies laziness for free (only near-viewport rows mount), and the
> already-existing "render raw text while streaming" behavior keeps a half-typed `![](scr` from
> firing requests. A missing or hallucinated path degrades to **readable text**, never a broken-image
> glyph — the non-negotiable UX rule, since agents do emit paths that don't exist.
> **Instruction half (tasks 005-006):** the agent has to be told to use the syntax, but only when the
> connected surface can render it. Every piece of plumbing exists except one link: `CLIENT_CAPS` is the
> client→daemon flag registry, `Session.supports(flag)` is the gate, `RpcHandlerContext` carries the
> session on every dispatch — and `AgentService.registerHandlers` throws it away, passing only
> `ctx.message`. So: a new `inline_image_markdown` capability, advertised by the web-client (which
> currently advertises **none**), threaded into `handleCreate`, which appends a short instruction to
> `config.systemPrompt` — already on the wire, already persisted, already reaching
> `--append-system-prompt`. Gated on the capability rather than `clientType` because "renders inline
> images" is a property of the rendering surface, not a client identity (and a future mobile client
> then flips one flag). The instruction is bound at **spawn time**; a CLI-created session later opened
> in the browser won't have it. That limitation is accepted — the degradation is benign both ways, and
> per-turn injection doesn't exist today because a turn's `prompt` string is dual-purpose (provider
> message text *and* the timeline's visible `user_message.text`).
> **Two pre-existing defects the feature trips over, both fixed here:** `file_download_token_request`
> calls `realpath()` with **no** `~` expansion while `file_read_request` expands it — so `~/shot.png`
> works in one and 404s in the other; the expansion itself is copy-pasted inline in six places, with
> `file-watch-service.ts` carrying a comment that explicitly declines to factor it out and a correct
> helper already sitting in the wrong package (`providers/pi/rpc-transport.ts`). And `resumeSession`
> builds its spawn args from the daemon-wide default only, silently dropping the record's per-session
> `systemPrompt` — so *any* per-session prompt vanishes on daemon restart or on a deferred draft's
> first spawn, which would have made the instruction half quietly non-persistent.
> No new RPC, no new binary opcode, no HTTP route, no protocol message schema — one capability string.

| Task | Title | Depends on | Covers |
|------|-------|------------|--------|
| task-001 | Shared daemon `~` expansion (`files/resolve-path.ts`, replaces 6 inline copies + fixes download-token) + `mimeType` in transfer `Begin` | none | packages/server (files/{resolve-path,file-transfer,file-explorer,file-watch-service,file-watch-rpc}, daemon/{bootstrap,dev-bootstrap}); features/inline-image-rendering, file-explorer-transfer |
| task-002 | `lib/paths.ts` `resolveWorkspacePath` (lifted from `watchTargetPath`) + pure `classifyImageSrc` | none | packages/web-client (lib/paths, timeline/image-src, hooks/use-file-live-refresh); features/inline-image-rendering |
| task-003 | Ref-counted LRU inline-image object-URL cache + `useInlineImage` hook | none | packages/web-client (lib/inline-image-cache, hooks/use-inline-image, lib/connection/connection-store); features/inline-image-rendering, file-explorer-transfer |
| task-004 | `InlineImage` component, `img` markdown override, `assetBase` threading, click-to-open | task-002, task-003 | packages/web-client (timeline/{InlineImage,markdown,markdown.module.css}, features/chat/{Timeline,rows/AssistantRow}); features/inline-image-rendering, timeline-rendering |
| task-005 | `resumeSession` honors the persisted per-session `systemPrompt` (pre-existing defect) | none | packages/server (agent/providers/pi/agent); features/agent-providers; architecture/agent-lifecycle |
| task-006 | `CLIENT_CAPS.inline_image_markdown` + web-client advertisement + daemon-composed instruction at create time | task-005 | packages/protocol (client-capabilities); packages/web-client (lib/connection/connection-store); packages/server (agent/{agent-service,inline-image-instructions}); features/inline-image-rendering, agent-sessions; architecture/websocket-protocol |
| task-007 | E2E browser verification (12 steps) + docs sync (protocol/server/web-client/root AGENTS.md + scope doc) | task-001..006 | AGENTS.md (root, protocol, server, web-client); features/inline-image-rendering |

### sprint-046-file-explorer-move
> Drag-and-drop **move/rename** for the file explorer — the one mutation the file surface never had.
> The daemon has no move, rename, or copy operation at all today (`FileExplorerService` exposes only
> `listOrPreview`, `deleteFile`, `createEntry`, `writeFile`, `directorySuggestions`), so task-001 adds
> a single `fs.rename`-shaped primitive that also serves a future Rename affordance for free: a
> same-parent destination *is* a rename. Its one deliberate divergence from its four siblings is
> **parent-only symlink resolution** — they `realpath()` the full path, which for a move would relocate
> a symlink's target instead of the link, so the parent is resolved and the basename re-joined
> (`mv` semantics), keeping ancestors normalized server-side. Collision is a hard `exists` error: no
> overwrite, no merge, no auto-dedup, matching `createEntry`'s fail-loudly posture, and cross-filesystem
> moves are rejected rather than emulated with copy+delete (drags are confined to one workspace subtree,
> so `EXDEV` is effectively unreachable from the UI).
> On the client this reuses the **native HTML5** drop zone `FileExplorer.tsx` already runs for OS-file
> uploads, discriminated by a new `application/x-pi-studio-path` MIME type — *not* dnd-kit, which is
> right for `TabStrip`'s flat-list reordering but wrong for re-parenting into a virtualized tree, and
> which would not interoperate with the OS-file drag living on the same handlers. Because
> `dataTransfer.getData()` returns `""` during `dragover` (protected mode), the dragged path is held in
> a ref for hover validation. Every legality rule lives in one pure `resolveMoveTarget` (task-003) since
> the web-client has no jsdom environment — dropping onto a *file* row means "into its parent folder",
> which also fixes the pre-existing upload behavior where a file row fell through to the tree root.
> Post-move state: exactly the two affected listings are invalidated (not the broad `["explorer"]` key
> delete uses), `repathAfterMove` carries expanded paths and the selection to the new prefix, and an open
> tab is **reopened** at the new path rather than repathed, because tab ids embed the path. No optimistic
> tree update — `useExplorerWatch` already refetches both sides from the daemon's `file_changed` pushes,
> and TanStack Query dedupes the overlap.
> No protocol schema: the four existing file RPCs have none either.
> Scope doc `features/file-explorer-move.md` was written ahead of this sprint and needs no task.

| Task | Title | Depends on | Covers |
|------|-------|------------|--------|
| task-001 | Daemon `FileExplorerService.moveEntry` (parent-only symlink resolution, 8 ordered rejections) + `file_move_request` handler + tests + bootstrap RPC probe | none | packages/server (files/file-explorer, files/file-explorer.test, daemon/bootstrap.test); features/file-explorer-move, file-explorer-transfer |
| task-002 | Client `move-entry.ts` wire helper + user-facing error-string map | task-001 | packages/web-client (features/files/move-entry); features/file-explorer-move |
| task-003 | Pure `resolveMoveTarget` drop-legality decision + unit tests | none | packages/web-client (features/files/{move-target,move-target.test}); features/file-explorer-move |
| task-004 | `explorer-store.repathAfterMove` (expanded/selected follow the moved subtree) + tests | none | packages/web-client (stores/{explorer-store,explorer-store.test}); features/file-explorer-move, file-explorer-transfer |
| task-005 | Draggable rows: `MOVE_MIME` drag source, `dragSourceRef`, `.item.dropTarget` style | none | packages/web-client (features/files/{TreeNode,FileExplorer,FileExplorer.module.css}); features/file-explorer-move |
| task-006 | Accept the drop: hover targeting, 700 ms auto-expand, move + two-directory invalidation + tab reopen + status line, E2E browser verification | task-002, task-003, task-004, task-005 | packages/web-client (features/files/FileExplorer, stores/tab-store consumers); features/file-explorer-move, file-explorer-transfer |

### sprint-047-file-explorer-rename
> Explicit **rename** for the file explorer — item 9 of `features/file-explorer-improvements.md`, and
> the affordance `features/file-explorer-move.md` § Purpose already anticipated ("by drag-and-drop
> today and by an explicit rename affordance later"). No new daemon RPC: a same-parent destination on
> the existing `file_move_request` *is* a rename, so sprint 046's server work already covers it.
>
> Two product decisions were settled before planning and are recorded in that report's § 9.
> **(a)** A diff tab on the moved/renamed path closes and does **not** reopen: verified git behaviour
> is that renaming a *modified* tracked file leaves ` D old` + `?? new`, so the diff handler's
> per-path `git diff` on the new name returns empty and its `--no-index` fallback renders the entire
> file as added lines — reopening would replace the user's real "what did I change" view with an
> all-green whole-file diff. The defect was the *silence*, so the closed count now appears in the
> status line. **(b)** The trigger is the row context menu only — **no F2** — which removes all
> row-level keyboard and focus work from the sprint.
>
> Two latent implementation choices were also picked here rather than left to the implementer: the
> inline editor is **row substitution in `file-tree.ts`** (not a `TreeNode` edit mode, which would
> push `useState` into a component whose docblock pins it as hook-free and presentational), and
> destination trimming happens on **both** sides — the client trims as create already does, and
> task-001 fixes the daemon's own validate-trimmed/join-untrimmed split at the source.
>
> Tasks 003-005 are deliberately inert until task-006 adds the single `startRename` call site, so
> every task before it leaves the explorer fully working and none of them ships a stub.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Daemon `moveEntry`: join the **trimmed** destination basename so the validated name is the created name (the `file-explorer.ts:190` join vs `:195` guard split) | bugfix | none | packages/server (files/file-explorer, files/file-explorer.test); features/file-explorer-move |
| task-002 | Extract `moveDropped`'s post-move sequence into a shared `applyMove`; honour the daemon-echoed destination; count + report closed diff tabs (new pure `move-status.ts`) | refactor + bugfix | task-001 | packages/web-client (features/files/{FileExplorer,move-status,move-status.test}); features/file-explorer-improvements, file-explorer-move |
| task-003 | `explorer-store.renaming` + `startRename`/`cancelRename`, mutually exclusive with `draft`, cleared by `setRoot` and `repathAfterMove` | feature | none | packages/web-client (stores/{explorer-store,explorer-store.test}); features/file-explorer-improvements |
| task-004 | `file-tree.ts` `RenameRow`: **substitute** the edited row in place, never insert; children of a renamed expanded directory stay put | feature | none | packages/web-client (features/files/{file-tree,file-tree.test}); features/file-explorer-improvements |
| task-005 | `TreeRenameRow` (pre-filled, extension excluded from initial selection, Enter/Escape/blur) + `TreeNode` branch + `flattenTree` wiring + `submitRename` through `applyMove` | feature | task-002, task-003, task-004 | packages/web-client (features/files/{TreeRenameRow,TreeNode,FileExplorer}); features/file-explorer-move, file-explorer-improvements |
| task-006 | Context-menu `Rename` (row variant only, directly above Delete) + eight-check E2E browser verification + docs sync | feature | task-005 | packages/web-client (features/files/FileContextMenu, AGENTS.md); features/file-explorer-improvements, file-explorer-move |

### sprint-050-connection-resilience
> web-client + client SDK, derived from `features/connection-resilience.md`. Two failure modes that
> share one trigger surface, so they ship together.
>
> **Grounding facts that shaped the task split.** `ReconnectionManager` already accepts injected
> `setTimer`/`clearTimer` (added for tests), so the throttling half is a *construction-site* change
> in `connection-store.ts` with no SDK modification — task-002 depends on nothing. The stale-socket
> half does need an SDK addition (`reconnectNow()`, task-001), because the manager can only move
> from `closed` toward `open` through its private backoff timer today. Those two are independent
> and may run concurrently; task-003 consumes both.
>
> **The repo's test reality is designed into the plan, not worked around.** Vitest runs in the Node
> environment with no DOM and no jsdom (a deliberate repo-wide convention — see the
> `text-viewer-state.ts` / `molecule-reload.ts` pure-core extractions). So the Worker path and the
> `visibilitychange`/`online` wiring are **not** unit-testable here: tasks 002 and 003 cover their
> pure cores and fallback branches, and task-004 supplies the live proof. No task may claim
> coverage it cannot have.
>
> Two contract decisions were settled during planning rather than left to the implementer: the
> resume *signal* is **not** a parameter of `resolveResumeAction` (no decision-table row branches on
> it — it stays at the wiring layer), and `attachResumeTriggers()` installs at **module scope in
> `main.tsx`, outside React**, because that file renders under `<StrictMode>` whose dev-mode
> double-invoked effects would attach two listener sets. Both are reflected back into the scope doc.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `ReconnectionManager.reconnectNow()`: cancel the pending rung, reset the ladder, attempt immediately; guarded on active/in-flight/`closed`, with `attempt: 0` as the forced-reconnect signal | feature | none | packages/client (reconnect, terminal-router.test — the manager's tests live there, there is no `reconnect.test.ts`); features/connection-resilience |
| task-002 | Worker-backed timers (inline Blob worker, latched `setTimeout` fallback, lazy singleton) injected into `ReconnectionManager` at the `connection-store` construction site | feature | none | packages/web-client (lib/connection/{worker-timers,worker-timers.test,connection-store}); features/connection-resilience |
| task-003 | Resume triggers: pure `resolveResumeAction` decision core + `visibilitychange`/`online` wiring; immediate reconnect when down, 5 s `ping` probe → close 4000 → reconnect when the socket only looks up | feature | task-001 | packages/web-client (lib/connection/{resume-action,resume-action.test,resume-triggers}, main.tsx); features/connection-resilience |
| task-004 | Live E2E proof of both failure modes (6 min hidden-tab reconnect, real laptop sleep, disconnect-flap, regression sweep) + docs sync + close the scope's acceptance/TODO items | test + docs | task-001, task-002, task-003 | packages/web-client (AGENTS.md), packages/client (AGENTS.md); features/connection-resilience |

### sprint-051-file-link-rendering
> Sibling to sprint-045: `[label](path)` in a **finalized** assistant markdown block becomes an
> actionable open-file element, using the identical capability→instruction→markdown-override shape
> — instead of fetching bytes, a resolved link dispatches the existing "open a path as a tab"
> primitive. `workspace-split-panes.md` § Drag sources already carries a fourth row for this (a file
> link or resolved inline image dropped onto a pane), so drag-to-split needs zero drop-side changes
> — only a source that writes the existing `EXTERNAL_DRAG_MIME.path` payload the Files tree already
> defines.
>
> **Two shared defects this feature's review surfaced, both fixed here, both benefiting the
> pre-existing inline-image feature too.** (1) Nothing between `TabPanelHost` and a markdown
> node-override carries a pane id — `TabPanelHost.tsx` computes the tab's owning pane
> (`layout.placement[tab.id]`) for its focus handler but never passes it downstream, so every
> open-file dispatch (including today's inline-image click) falls back to whichever pane merely
> happens to be globally focused. task-002 threads `owningPaneId` through the whole render chain;
> task-003 is where both this feature's link click and `InlineImage`'s click (converged onto the
> same `openFileTab` dispatch it should have been calling all along) start reading it. (2)
> `classifyImageSrc`'s `local` results were never normalized or percent-decoded
> (`./shot.png` against `/repo` returns `/repo/./shot.png`, unchanged since sprint-045) — harmless
> for images, but fatal for this feature's tab-reuse acceptance criteria, since tab identity is
> `file:<absolute path>` matched by exact string. task-001 fixes it in the one shared resolver both
> classifiers now call.
>
> **Capability composition generalizes from one flag to N.** `agent-service.ts` hardcodes a single
> `?:` for `inline_image_markdown` today; task-005 replaces it with an ordered
> `CAPABILITY_INSTRUCTIONS` list (`composeSystemPrompt`) so which instruction blocks land, and in
> what order, is deterministic regardless of which capability subset a connection advertised — the
> existing image instruction moves onto the new mechanism rather than being left beside a second
> ad hoc branch.
>
> No new RPC, no new binary opcode, no HTTP route, no protocol message schema — one capability
> string, reusing every existing dispatch/payload primitive.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------|--------|
| task-001 | Shared candidate-resolution step (extracted from `classifyImageSrc`, joins via existing `lib/paths.ts` `resolveWorkspacePath`) + normalization/percent-decoding fix + pure `classifyFileLinkSrc` | feature + bugfix | none | packages/web-client (lib/paths, timeline/{href-resolution,file-link-src,file-link-src.test,image-src,image-src.test,markdown.test}); features/file-link-rendering, inline-image-rendering |
| task-002 | `owningPaneId` + `workspaceCwd` propagation: `TabPanelHost` → `ChatPanel` → `Timeline` → `AssistantRow`/`ReasoningRow` → `Markdown` (pre-existing pane-targeting defect fix) | bugfix | none | packages/web-client (features/workspace/{TabPanelHost,panel-registry,pane-layout-view}, features/chat/{ChatPanel,Timeline,rows/AssistantRow,rows/ReasoningRow}, timeline/markdown); features/file-link-rendering, inline-image-rendering, workspace-split-panes |
| task-003 | `FileLink` component + `a` markdown override + converged click-to-open dispatch (`InlineImage` moves onto shared `openFileTab`, both now pane-targeted) | feature | task-001, task-002 | packages/web-client (timeline/{FileLink,markdown,InlineImage}); features/file-link-rendering, inline-image-rendering |
| task-004 | Drag-to-split source wiring: `FileLink`/`InlineImage` write the existing `EXTERNAL_DRAG_MIME.path` payload on `dragstart`, zero drop-side changes | feature | task-003 | packages/web-client (timeline/{FileLink,InlineImage}); features/file-link-rendering, workspace-split-panes |
| task-005 | `CLIENT_CAPS.file_link_markdown` + web-client advertisement + `composeSystemPrompt` (ordered N-capability composition, replacing the single-flag ternary) + `file-link-instructions.ts` | feature | none | packages/protocol (client-capabilities); packages/web-client (lib/connection/connection-store); packages/server (agent/{agent-service,compose-system-prompt,file-link-instructions,create-run.test}, daemon/bootstrap.test); features/file-link-rendering, inline-image-rendering, agent-sessions; architecture/websocket-protocol |
| task-006 | E2E browser verification against the spec's full acceptance-criteria list + docs sync (protocol/server/web-client AGENTS.md) | test + docs | task-001, task-002, task-003, task-004, task-005 | AGENTS.md (protocol, server, web-client); features/file-link-rendering |

### sprint-052-terminal-sizing
> **Root cause, verified.** `TerminalPanel.tsx:207` calls `fitAddon.fit()` — which *does* resize the
> frontend grid 80×24 → the real size — but `terminal.onResize` is not attached until `:229`, and
> `node_modules/@xterm/addon-fit/src/FitAddon.ts:43-46` only calls `terminal.resize()` when the
> proposed dimensions **differ**. So that one resize fires into nothing and every later `fit()` (the
> `ResizeObserver`'s initial callback, the `isVisible` refit) recomputes the same numbers and is a
> silent no-op. `create_terminal_request` doesn't pass `cols`/`rows` either. Net: the PTY stays 80×24
> forever while xterm renders ~140×35, so every wrap decision and cursor-positioning sequence the
> shell's line editor emits is calibrated to a width the display does not have — which is exactly the
> reported ghosting, scrambling, and misalignment. The defect survived smoke testing because a panel
> that mounts **hidden** works correctly: `proposeDimensions()` returns `undefined` under
> `display:none`, so the first fit no-ops and the later visibility fit *does* fire with the handler
> attached. Only the ordinary path — open a terminal and look at it — is broken.
>
> **The fix is scope conformance, not new design.** `terminals.md` § PTY size ownership already named
> the triggers ("genuinely changes size **or** the user focuses/taps") and
> `feature-panels-ui.md` § Terminal pane already required the dedupe ("only the claiming, focused,
> visible pane sends resize (deduping identical sizes)") and the post-subscribe size resend. Neither
> half was ever implemented. Planning sharpened § PTY size ownership into an explicit trigger table
> (adding the create-time claim, which is *not* a Resize frame — the terminal does not exist yet, so
> nothing is taken from another client) plus an explicit non-trigger list, and added a Pi-Studio
> implementation contract to § Terminal pane recording the three ways split panes legitimately diverge
> from the reference app's single-terminal model (N simultaneous subscriptions, no empty filler / no
> unsubscribe-on-switch, size claim scoped to the focused visible pane).
>
> **No protocol or daemon-RPC change.** `terminal-rpc.ts:53-54` already forwards `cols`/`rows` and
> `terminal-manager.ts:114-115,171` already applies them to both the PTY spawn and the `ScreenBuffer`
> grid. The only daemon change in the sprint is the escape-safe ring trim (task-005).
>
> **No component test is possible** — the root vitest runner discovers `.test.ts` under a plain Node
> environment with no jsdom — so the decidable logic is extracted into a pure `terminal-size.ts` and
> the panel behaviour is proven by a live browser sequence in task-006, with `stty size`,
> `pi-studio terminal ls`, and devtools binary-frame counts as the oracles.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------|--------|
| task-001 | Decouple the xterm mount from the slot; attach `onData`/`onResize` before the first `fit()`; split subscription from emulator so a reconnect stops destroying scrollback | bugfix | none | packages/web-client (features/terminal/{TerminalPanel,TerminalPanel.module.css}); features/terminals, feature-panels-ui |
| task-002 | Create-time size claim: measured `cols`/`rows` on `create_terminal_request`, reconciled against the daemon's echo; pure `terminal-size.ts` (`isMeasurable`/`sameGrid`/`shouldClaimOnChange`/`shouldClaimOnFocus`) + tests | bugfix | task-001 | packages/web-client (features/terminal/{TerminalPanel,terminal-size,terminal-size.test}); packages/server (terminal/terminal-rpc — verify only); features/terminals |
| task-003 | Focus/tap claim + ownership-gated genuine-change claim through one `claimSize` seam, deduped against the last claimed size; non-triggers (attach, mount/visibility fits of a never-claimed panel, reconnect, background pane) provably silent | bugfix | task-002 | packages/web-client (features/terminal/{TerminalPanel,terminal-size}, stores/layout-store — read only); features/terminals, feature-panels-ui |
| task-004 | Coalesce refits/claims to one frame at rest (rAF + trailing settle), guard the `ResizeObserver` feedback loop, skip hidden panels | bugfix | task-003 | packages/web-client (features/terminal/TerminalPanel); features/terminals |
| task-005 | Snapshot replay hygiene: client `reset()` before replay (not `clear()`); daemon `safeReplayStart` so the 64 KiB ring never begins mid-escape-sequence | bugfix | none | packages/server (terminal/{terminal-manager,terminal-manager.test}); packages/web-client (features/terminal/TerminalPanel); features/terminals |
| task-006 | Live E2E proof of the whole size contract (fresh open, long-command editing, drag, splits, reattach, reconnect, two clients, large-output replay) + docs sync incl. three wrong statements in `packages/server/AGENTS.md` and a stale renderer comment — **closed 2026-08-21 with the live sequence waived by the user**; docs + gates delivered, the browser acceptance boxes in `terminals.md` stay unticked as unproven, not pending | test + docs | task-001, task-002, task-003, task-004, task-005 | AGENTS.md (server, web-client); packages/web-client (features/terminal/TerminalPanel); features/terminals, feature-panels-ui |

### sprint-053-terminal-fidelity
> Three independent terminal gaps, each a divergence from scope that is already written, sequenced
> after sprint-052 because two of them sit directly on the size path it fixes.
>
> **Appearance.** `feature-panels-ui.md` § Terminal pane requires "theme from the terminal color
> tokens, user mono font, code font size" and `design-system.md` § Colors already defines
> `colors.terminal` as the full xterm ANSI map, built per variant (with a light-mode override).
> `TerminalPanel.tsx:51-73` ships a hardcoded 19-colour dark literal plus `baseFontSize.sm` — the
> **unscaled** token — and a literal mono stack, so the light theme leaves the terminal dark and the
> 10–24 px font-size setting does nothing there. The blocker is structural, not cosmetic: no component
> can read the resolved theme, because `ThemeBoundary.tsx:24-30` keeps the controller in a private ref
> and its only output is CSS variables (`css-bridge.ts:113-118` emits just two of the nineteen colours,
> commented "consumed by xterm config directly" — by nothing, because nothing can). Hence task-001's
> context seam. Reading the palette back out of CSS with `getComputedStyle` was rejected: it
> string-round-trips data already held, and cannot deliver the numeric font size. A font change alters
> cell metrics, so it is a genuine viewport change → refit then claim.
>
> **Exit.** `feature-panels-ui.md` § Terminal pane says "exit sets 'Terminal exited'". Today `exit`
> leaves a tab with a blinking cursor that swallows keystrokes. There is no close opcode
> (`terminal-manager.ts:291-293` says so explicitly), the sole signal is a `terminals_update` broadcast
> with **zero** web-client consumers, and that broadcast isn't sent at all on self-exit — only from RPC
> handlers. So the sprint adds an exit notification seam on `TerminalManager` (not a new opcode: the
> protocol is append-only and the JSON inventory broadcast already exists) and a client-side
> reconciliation.
>
> **Reflowable restore (tier 2).** `Restore = 0x05`, `SERVER_FEATURES["terminal-restore-modes"]`
> (advertised, `restoreModesEnabled: true`), and `CLIENT_CAPS.terminal_reflowable_snapshot` have all
> existed since sprint-002 and are **wholly dead**: no server path ever emits the frame, the negotiated
> `restoreMode` is echoed then ignored, and no client advertises the capability. The basic tier replays
> the raw byte ring, which reproduces the wrapping of whatever width the PTY had when those bytes were
> written — approximate by construction at any other width, which is why a reattach after a resize
> renders wrong even with sprint-052's escape-safe trim. Tier 2 serves a serialized redraw of the
> daemon's `@xterm/headless` grid instead, correct at any client width, and resolves both scopes'
> `TODO(verify)` on the snapshot serialization format.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------|--------|
| task-001 | Appearance context: publish the resolved `Theme` (incl. `colors.terminal`, scaled `fontSize`, `fontFamily.mono`) from `ThemeBoundary` with change notification, preserving the synchronous pre-first-paint apply | refactor | none | packages/web-client (theme/{ThemeBoundary,appearance-store,index}); architecture/design-system, features/feature-panels-ui |
| task-002 | Terminal follows the theme, mono font, and font-size setting; hardcoded palette + unscaled token deleted; font change refits then claims, colour-only change claims nothing | bugfix | task-001 | packages/web-client (features/terminal/TerminalPanel, theme/colors — read only); architecture/design-system, features/feature-panels-ui, terminals |
| task-003 | Exited-terminal state: `TerminalManager` exit notification seam (covers self-exit, not just RPC kill) → `terminals_update`; client reconciliation, "Terminal exited", input disabled, final screen preserved | bugfix | none | packages/server (terminal/{terminal-manager,terminal-rpc,terminal-manager.test,terminal-rpcs.test}); packages/web-client (features/terminal/TerminalPanel, features/workspace/TabStrip, stores/tab-store); features/feature-panels-ui, terminals |
| task-004 | Daemon tier 2: bounded grid serialization on `ScreenBuffer`, emitted as `Restore` (`0x05`) instead of `Snapshot` when the negotiated mode is reflowable; negotiation result finally honoured | feature | none | packages/server (terminal/{screen-buffer,screen-buffer.test,terminal-manager,terminal-rpc,+tests}, package.json); features/terminals, feature-panels-ui; architecture/websocket-protocol |
| task-005 | Client tier 2: advertise `terminal_reflowable_snapshot`, request + honour the echoed `restoreMode`, apply `Restore` through the shared reset-then-replay helper | feature | task-004 | packages/web-client (lib/connection/connection-store, features/terminal/TerminalPanel); packages/client (terminal-router.test); features/terminals; architecture/websocket-protocol |
| task-006 | Live E2E proof of the three strands **and their combinations** (font change → new width → restore laid out for it; exited terminal not restored on reconnect; disabled-daemon fallback) + sprint-052 regression sweep + docs sync — **closed 2026-08-21 with the live sequence waived by the user** (same treatment as sprint-052/task-006); docs sync + full gate delivered, five stale doc claims fixed, the live-only acceptance boxes stay unticked as unproven, not pending | test + docs | task-001, task-002, task-003, task-004, task-005 | AGENTS.md (protocol, client, server, web-client); features/terminals, feature-panels-ui; architecture/design-system |
| task-007 | Broadcast PTY size on resize (ends multi-client belief drift, the limitation sprint-052 documented rather than fixed) + degrade the snapshot ring to the naive cut instead of dropping everything on an unterminated escape sequence — **done 2026-08-21**; unit-tested at the RPC layer and via a pure client-side helper, the two-browser live sequence waived by the user alongside task-006's | bugfix | none (coordinated with task-003 — `TerminalsUpdateMessage` extended, not duplicated; the two effects stay separate since exit-watch is tab-store state and this is a component-local ref) | packages/server (terminal/{terminal-manager,terminal-rpc,+tests}); packages/web-client (features/terminal/{TerminalPanel,terminal-size,+tests}, hooks/use-terminal-exit-watch); features/terminals |

### sprint-054-provider-auth-cli
> **The gap, verified.** After `npm i -g @av-pi-studio/cli` there is no first-class way to
> authenticate a model provider: the user hand-edits Pi's `auth.json` or discovers `/login` inside
> the `pi-studio pi` pass-through TUI. Pi's own CLI cannot close it either — `dist/cli/auth-command`
> exposes only `check`/`api_key`/`bearer_token`, all read-side; login exists solely as the TUI
> dialog. So this is a hole Pi has not filled, not a duplication of one it has.
>
> **Why it is small.** Pi's auth engine is exported from the package main entry (`dist/index.d.ts`):
> `ModelRuntime.create({authPath, modelsPath, refreshOnCreate})`, `getProviders()`, `checkAuth()`,
> `login(providerId, type, interaction)`, `logout()`. All provider-specific flow logic — API-key
> entry, Anthropic/Codex OAuth, device codes, token exchange and refresh — is Pi's. The only thing
> a host must supply is `AuthInteraction`: `prompt(AuthPrompt): Promise<string>` over
> `text|secret|select|manual_code`, and `notify(AuthEvent): void` over
> `info|auth_url|device_code|progress`. Pi's TUI dialog is one implementation of that interface;
> this sprint writes a readline one.
>
> **The load-bearing detail** is path parity, not prompting. Credentials are only useful if the
> daemon's spawned `pi --mode rpc` children read the same file, so `<piHome>/agent/auth.json` must
> be derived by exactly the rule `provider-registry.ts`'s `piHomeEnv()` and `pi-commands.ts`'s
> `piProxyEnv()` already use (task-001 asserts the parity, task-006 proves it with a real agent
> turn). Pi's `FileAuthStorageBackend` locks the file, so a CLI login concurrent with agents
> refreshing tokens is safe by construction — no coordination needed on our side.
>
> **Loading Pi is not free.** Its main entry pulls the whole interactive/TUI module graph, so the
> import is dynamic and inside the command actions; `pi-studio --help` and every other command must
> not pay for it (asserted in task-001, observed in task-006). `packages/cli` gains a direct
> `@earendil-works/pi-coding-agent` dep pinned to the same range as `packages/server` — one copy,
> no `auth.json` shape skew.
>
> Entirely local: no protocol change, no daemon, no WebSocket. The remote/browser answer is the two
> sibling scopes (`provider-auth-rpc.md`, `provider-auth-ui.md`), deliberately independent of this
> one — neither depends on it, and it does not depend on them.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------|--------|
| task-001 | `AuthRuntime` seam + `resolvePiAuthPaths` (daemon-parity `<piHome>/agent/auth.json`), lazy `ModelRuntime` construction, direct pi dep pinned to server's range | feature | none | packages/cli (auth-runtime, auth-runtime.test, cli-core, package.json); packages/server (provider-registry — parity reference); features/provider-auth-cli |
| task-002 | Terminal `AuthInteraction`: masked secret / text / numbered select / manual-code prompts, `info`/`auth_url`/`device_code`/`progress` rendering with QR, flow-wide **and** per-prompt abort, stderr-only output | feature | task-001 | packages/cli (auth-interaction, auth-interaction.test, qr, output); features/provider-auth-cli |
| task-003 | `auth status` (four states incl. env-var `AuthCheck.source`, bounded per-provider probe, `--json`) + `auth logout` (idempotent, ambient-credential note); group registered in `program.ts` | feature | task-001 | packages/cli (auth-commands, auth-commands.test, program); features/provider-auth-cli, cli |
| task-004 | `auth login [provider]`: picker, method selection (`--type` / single-method / `loginLabel` select), flow execution, SIGINT cancel with handler+readline cleanup, error vs cancel exit paths | feature | task-002, task-003 | packages/cli (auth-commands, auth-commands.test); features/provider-auth-cli |
| task-005 | Headless `--api-key` (prefilled secret-only interaction, rejects any other prompt) + non-TTY fail-fast guard that never hangs a provisioning job | feature | task-004 | packages/cli (auth-commands, auth-interaction, auth-commands.test); features/provider-auth-cli |
| task-006 | Live proof that a CLI-written credential runs a **daemon-spawned agent** (10-step run incl. 0600 mode, ambient env-var case, headless, observed lazy-load) + docs sync incl. the `packages/cli/AGENTS.md` invariant that now must state the in-process Pi auth runtime | test + docs | task-001, task-002, task-003, task-004, task-005 | AGENTS.md (root, cli); features/provider-auth-cli, cli |

### sprint-055-provider-auth-rpc
> **What sprint-054 cannot reach.** CLI login only helps someone with a shell on the daemon's
> machine. A web-client user — especially over the relay to a headless box — has no way in, yet the
> credential *must* land on the daemon host: that is where `pi --mode rpc` children spawn and read
> `auth.json`. This sprint is the daemon-side half, and nothing else: protocol + server, no SDK, no
> UI, no CLI (the browser half is `features/provider-auth-ui.md`, a later sprint that consumes this
> contract verbatim).
>
> **The work is an inversion, not a feature.** Pi drives login by calling back — `notify(event)`
> synchronous, `prompt(p): Promise<string>`. The daemon has to turn that inside out: push an event,
> park the promise, resolve it from a later correlated RPC. Everything else is the discipline around
> that: one flow per session, 10-minute TTL, exactly one terminal `done`, opaque `not_found` for a
> flow you do not own, and no secret in any log line or frame.
>
> **Three source findings reshaped the scope doc before a single task was written**, which is why
> the tasks read the way they do:
> 1. A handler **cannot choose an `rpc_error` code** — `ws/router.ts` emits only
>    `unknown_message_type` and `handler_error`, from a module-private `sendRpcError`. So domain
>    failures travel as `{ ok, error }` response payloads, following `file_watch_subscribe_response`.
>    The original scope's `rpc_error(provider_auth_unavailable)` design was simply not buildable.
> 2. `checkAuth()` **can hang** — not hypothetically: sprint-054 hit it and shipped a 3 s bound
>    degrading to `"unknown"`. `list` inherits that, and `ProviderAuthInfo.configured` is therefore
>    `boolean | "unknown"` on the wire.
> 3. Pi's `login()` **races `interaction.signal` itself** and throws its own generic `AbortError`
>    (found the hard way in sprint-054/task-004). Cancellation is judged by `signal.aborted`, never
>    by error type — an acceptance criterion in task-003, not a footnote.
>
> **Two things that look like design choices but are constraints.** Disconnect-cancels-flow needs no
> new lifecycle code: `SessionSubscriptions` already holds per-session disposers and is already
> drained on socket close, so a flow registers its own cancel under `provider_auth_flow:<id>` and
> gets it free. And the lazy `import()` of `ModelRuntime` is **not** a startup optimization — the
> daemon already statically imports the package (`session-hydration.ts`); it is lazy so a daemon
> whose runtime fails to construct still boots and serves everything else, retrying next call.
>
> Registered in the production bootstrap only. `dev-bootstrap.ts` stays mock-only and answers
> `unknown_message_type`, exactly as it already does for file-watch and checkout — no `if (dev)`
> branch anywhere in the service.
>
> Runs independently of sprint-054 in both directions (protocol+server vs cli — no shared files
> except root `AGENTS.md`, different sections). Tasks 001 and 002 have no dependency on each other
> and may run concurrently.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------|--------|
| task-001 | Protocol: five `provider_auth_*` request/response pairs (`ok`-bearing payloads, union entries) + `providerAuth` in `SERVER_FEATURES`/`COMPAT`; flow-event push deliberately left to the passthrough fallback | feature | none | packages/protocol (messages, client-capabilities, session-messages.test, client-capabilities.test); features/provider-auth-rpc; architecture/websocket-protocol |
| task-002 | Export `resolvePiAgentDir`/`resolvePiAuthPaths` from `provider-registry` (real precedence: `agents.providers.pi.env` > `daemon.piHome` > Pi default) + daemon `PiAuthRuntime` seam: retry-on-failure lazy `ModelRuntime`, login-capable filter, bounded `checkAuth`, logout re-check | feature | none | packages/server (agent/provider-auth/pi-auth-runtime + test, agent/provider-registry + test); features/provider-auth-rpc; architecture/config |
| task-003 | `ProviderAuthService`: flow registry (one per session, TTL, exactly one terminal `done`) + `AuthInteraction` bridge (`notify`→push, `prompt`→parked promise), per-prompt vs flow-wide abort, `signal.aborted`-authoritative cancel, opaque cross-session `not_found`, no secret in logs or frames | feature | task-002 | packages/server (agent/provider-auth/provider-auth-service + test); features/provider-auth-rpc |
| task-004 | `registerProviderAuthHandlers` mirroring `registerFileWatchHandlers` + production `bootstrap.ts` wiring + disconnect-cancels-flow via `SessionSubscriptions` keys; dev bootstrap deliberately untouched | feature | task-001, task-003 | packages/server (agent/provider-auth/provider-auth-rpc + test, daemon/bootstrap, daemon/bootstrap.test, ws/session-subscriptions — read only); features/provider-auth-rpc |
| task-005 | Live E2E on a real daemon + real socket + real Pi: 10-step run (api_key login over the wire, 0600 `auth.json`, **path parity with a spawned agent**, logout, cancel, socket-drop, secret-absence scan) + docs sync (root/protocol/server `AGENTS.md`) | test + docs | task-001, task-002, task-003, task-004 | AGENTS.md (root, protocol, server); features/provider-auth-rpc |

### sprint-056-extensions-sync-engine
> **The gap.** A fresh Pi-Studio install runs a bare `pi`. Pi has a rich package ecosystem, but
> finding and installing the good ones is manual work every user repeats. This sprint makes the
> daemon ensure a curated set is present in the bundled Pi's global settings — `core`, 7 unpinned
> npm sources — after install/update, with no user action.
>
> **Server only.** No protocol, no client SDK, no CLI (that is `sprint-057-extensions-cli-rpc`). It
> still ships a complete, controllable feature: `autoSync` defaults on, and pack selection plus the
> kill switch are reachable through `config.json` or `PI_STUDIO_EXTENSIONS_AUTOSYNC` /
> `PI_STUDIO_EXTENSION_PACKS` before any CLI exists. Sprint 057 is ergonomics on top, not the
> feature.
>
> **Unpinned is forced, not lazy.** `pi update` skips pinned npm specs
> (`updateConfiguredSources`: `if (!parsed.pinned)`, pi 0.84.1 `package-manager.js:840`), so a pin
> written by Pi-Studio would permanently exclude that extension from the user's own updater and make
> us the bottleneck for every upstream bug fix. A guard test rejects any pinned source so a future
> "let's freeze this one" edit fails CI instead of shipping.
>
> **One rule carries the design:** sync installs an identity **exactly once, ever**. `offered`
> records intent, not presence; statuses are derived by byte-comparing the current `settings.json`
> entry against what sync last wrote. So a `pi remove` sticks forever, any hand-edit (version pin,
> object-filter form) transfers ownership permanently, and someone who also uses `pi` standalone
> never fights the daemon over `settings.json`. There is deliberately **no** in-place rewrite path —
> a package that genuinely moves is a new identity (deprecate + add). An earlier draft's
> `source_changed` status was cut during review as unreachable: changing a source string always
> changes the identity.
>
> **Failure isolation is a hard requirement.** One package that 404s, needs credentials, times out,
> or crashes its own postinstall must never abort the run, never block the others, and never fail the
> sync — `partial` is a normal end state and nothing is ever rolled back. State is written after
> *every* action, so a mid-sync kill loses neither successes nor diagnostics. Task 005 is where most
> of the sprint's test weight sits.
>
> **Task 001 front-loads the unknowns.** Five `TODO(verify)` items are probed against the live pi CLI
> first — above all whether `pi install` honours `PI_CODING_AGENT_DIR` on the **write** path, since
> the entire path-parity guarantee (install location == the dir daemon-spawned agents load from)
> rests on it. One small task beats discovering it in task 006 with four modules already built on the
> assumption.
>
> **Cross-sprint note:** task 003 needs the same pi-home derivation that sprint-055/task-002 exports
> as `resolvePiAgentDir`. Sprint 055 runs first, so task 003 imports it if present and creates it
> with that exact contract otherwise — there must be exactly one derivation in the tree either way.
>
> Tasks 001, 002, and 003 have no dependency on each other and may run concurrently.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------|--------|
| task-001 | Probe the live `pi install`: global-settings write path under `PI_CODING_AGENT_DIR`, reinstall idempotency, TTY requirement, stderr fidelity for `classify()`, partial-write risk — findings recorded in the spec's § TODO(verify) + one offline read-side test | test + docs | none | packages/server (extensions/pi-install-behavior.test); features/preinstalled-extensions |
| task-002 | `curated-packs.ts`: 7-entry unpinned `core` manifest + `CuratedPackCatalog` types + `parseSource`/`identityOf`/`selectEntries` + `SERVER_VERSION`; guard test enforcing the manifest invariants (no pins, disjoint identities, stable slugs, semver `addedIn <= current`, no placeholders); records the release-blocking per-entry security read in `swe/notes/core-pack-security-read.md` | feature + docs | none | packages/server (extensions/curated-packs + test); swe/notes; features/preinstalled-extensions |
| task-003 | `daemon.extensions.autoSync`/`.packs` schema + `PI_STUDIO_EXTENSIONS_AUTOSYNC`/`PI_STUDIO_EXTENSION_PACKS` overlay rows; `extensions-state.json` store (atomic, `.passthrough()`, `"unreadable"` fail-safe distinct from empty); single `effectivePiHomeKey` derivation with asserted spawn-path parity | feature | none | packages/server (extensions/extensions-state + test, config/daemon-config + test, agent/provider-registry); features/preinstalled-extensions; architecture/config, architecture/persistence |
| task-004 | Pure `planSync`: six statuses, deprecated-first tombstone check, `offered`-as-intent, byte-compare ownership transfer, string-vs-object settings forms, `failed`-still-retries, `"unreadable"` ⇒ zero actions; zero I/O, table-driven tests | feature | task-002, task-003 | packages/server (extensions/sync-planner + test); features/preinstalled-extensions |
| task-005 | Executor: sequential `pi install` per action via injectable spawn seam, **no fail-fast** (spawn error/non-zero/timeout/throw all captured per action), state written after every action, `attempts` accounting, `classify()` taxonomy, `noop`/`skipped` outcomes, install env's `PI_CODING_AGENT_DIR` from the shared `effectivePiHomeKey` derivation (path-parity regression case incl. the provider-env override) + git/npm non-interactive guards | feature | task-001, task-003, task-004 | packages/server (extensions/sync-executor + test); features/preinstalled-extensions |
| task-006 | `ExtensionsService` (settings.json read-only, promise-chain mutex + re-plan, `autoSync` gating, `describe()` dry-run reusing the planner) + fire-and-forget bootstrap sync after `httpServer.listen` mirroring agent recovery; live E2E incl. `pi remove`/hand-pin non-interference and spawned-agent path parity; docs sync | feature + test + docs | task-002, task-003, task-004, task-005 | packages/server (extensions/extensions-service + test, daemon/bootstrap + test); AGENTS.md (root, server); docker/README; features/preinstalled-extensions; architecture/daemon-bootstrap |

### sprint-057-extensions-cli-rpc
> **The gap.** Sprint-056's engine works, but it is invisible: selection and the kill switch live in
> `config.json` and two env vars, so nobody discovers the feature and nobody can see *why* an
> extension is missing. This sprint gives it a wire contract and a command group.
>
> **Three findings from reading the real code shaped the task split:**
>
> **(a) The daemon has no config writer at all.** Only `packages/cli/src/daemon-control.ts` writes
> `config.json` (`setDaemonPassword`, `persistRelayEnvOverrides`). So persisting a selection is a new
> server capability — with a trap that makes it worth its own task: `loadConfig` returns
> `overlayEnv(parsedFile, env)`, and `daemon-control.ts` calls out that this overlay is deliberately
> in-memory only. Persisting the *loaded* config would therefore bake every `PI_STUDIO_*` override
> permanently onto disk, silently converting a one-shot `PI_STUDIO_EXTENSIONS_AUTOSYNC=false` shell
> experiment into a permanent kill switch, and `PI_STUDIO_LISTEN=…` into a permanent bind change.
> Task 002 is a narrow raw-file read-merge-write whose headline test asserts env vars never reach the
> file. It also refuses to round-trip through `persistedConfigSchema` first, which would materialise
> every default and freeze future default changes.
>
> **(b) `bootstrap.ts` loads config once** and hands it to long-lived services, so a handler that
> persists to disk and stops there leaves the *running* daemon syncing the old selection until
> restart — and the file on disk looks correct, so the bug is invisible. `ExtensionsService` owns both
> halves (in-memory view first, then persist), and task 003 has an explicit regression test for it.
>
> **(c) `set` returns only after its sync finishes.** A first-run install of five packages can exceed
> the SDK's default 30 s `rpcTimeoutMs` (`daemon-client.ts:109`), which would make the flagship
> first-run command print "request timed out" while the installs are actually succeeding in the
> background. The CLI passes an explicit 600 s to `client.request(…, timeoutMs)` rather than widening
> the shared `runRpc` helper (whose signature has no timeout slot) for one caller. Root invariant 6
> already guarantees an RPC timeout never kills the socket.
>
> **A documented boundary has to move.** `extensions list --local` runs the pure planner in-process
> with no daemon (mirroring how the `auth` group works entirely CLI-locally), which means cli imports
> three pure server modules — contradicting root `AGENTS.md`'s statement that cli depends on server
> *not* for runtime code. Task 005 must amend that sentence or drop `--local`, and record which; the
> invariant must not be left contradicted.
>
> **Simplifications that survived review:** exit codes are dumb (`0` on `ok`/`noop`, error otherwise —
> the earlier draft's "expected failure" carve-out died with the private package that motivated it);
> `autoSync` is deliberately **not** settable over the wire, staying a file/env kill switch; there is
> no push/broadcast type, since the response carries the result.
>
> Tasks 001 and 002 are independent (protocol vs. server config) and may run concurrently; so may 003
> and 004 once 001 lands.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------|--------|
| task-001 | Protocol: `extension_packs_list`/`_set` pairs (`PackInfo`/`EntryInfo`/`SyncReport`, `lastSync` as summary not report, **optional `packs`** so an absent field is the ungated manual-sync trigger, `reason` as open string for append-only safety, `ok`/`error`/optional `report` for domain failures) + `extensionPacks` in `SERVER_FEATURES`/`COMPAT` | feature | none | packages/protocol (messages, client-capabilities + tests); features/preinstalled-extensions; architecture/websocket-protocol |
| task-002 | Server-side `persistExtensionPacks`: raw-file read-merge-write, `0600`, preserves unknown keys, **never** persists env overlay, never materialises schema defaults | feature | none | packages/server (config/daemon-config + test); features/preinstalled-extensions; architecture/config |
| task-003 | `registerExtensionsHandlers`: list via `describe()`'s planner dry run (asserted identical to `planSync`), set branches on `packs` — present ⇒ validate → `setSelectedPacks` (in-memory **and** disk) → gated `sync("selection")`; absent ⇒ ungated `sync("manual")` with no config write; bootstrap-only registration | feature | task-001, task-002 | packages/server (extensions/extensions-rpc + test, extensions-service, daemon/bootstrap + test); features/preinstalled-extensions |
| task-004 | `PiStudioClient.listExtensionPacks`/`setExtensionPacks(packs, { timeoutMs })`/`syncExtensionPacks({ timeoutMs })` — thin typed wrappers, `ok: false` returned as data not thrown | feature | task-001 | packages/client (pistudio-client + test); features/preinstalled-extensions |
| task-005 | `pi-studio extensions list/select/sync`: status table (incl. `attempts` when > 1) + `--json`, per-failure lines + retry footer, 600 s per-call timeout, `sync` sends the packs-less manual request so it works under `autoSync: false`, exit `0` on `ok`/`noop` only, feature-flag guard, `--local` in-process planner reusing the shared pi-home derivation + the root `AGENTS.md` boundary amendment | feature | task-001, task-003 | packages/cli (extensions-commands + test, program); AGENTS.md (root); features/preinstalled-extensions; features/cli |
| task-006 | Offline in-process list→set(with packs)→set(without packs)→list integration test using `bootstrap.test.ts`'s raw-socket idiom (incl. seeded failure ⇒ `partial`), eight-step live run proving `pi remove`/hand-pin non-interference and the ungated manual sync through the real CLI, plus the four-file docs sweep | test + docs | task-001, task-002, task-003, task-004, task-005 | packages/server, packages/cli (integration); AGENTS.md (root, protocol, server, cli); features/preinstalled-extensions |

### sprint-058-tool-output-streaming
> **The gap.** Pi emits `tool_execution_update` while a tool runs, carrying the accumulated partial
> result — and the mapper drops it (`event-mapper.ts`'s deliberate ignore list). So a `ToolCard` for a
> long `npm test`/build shows a bare `running` badge with nothing under it until the tool ends. This
> is the one place the current UX actively misleads: a working turn and a hung one look identical.
>
> **The design is one optional field, and that is the whole point.** A new event `kind` was rejected:
> the client's `mergeTool()` already replaces `output` with the latest non-empty value per `callId`, so
> partials riding the existing `tool_call` event render on an **unmodified** client, while an old
> daemon simply never sends them. A new kind would need a new case in every consumer before anything
> appeared at all. `partial: true` marks delivery, not the tool call — it is never stored on the row.
>
> **Ephemeral is a storage decision, not a shortcut.** Partials are broadcast with no `seq` (already
> optional on the wire), never appended to the timeline, never in fetched history, never in the
> provider's replay buffer. `projectRows` collapses a whole tool-call lifecycle into one projected item
> regardless, so persisting superseded snapshots would pay storage + frame cost for rows discarded at
> projection time. Accumulated-not-delta is what licenses this: dropping an intermediate snapshot
> loses nothing, which is also what makes the 200 ms per-`callId` throttle lossless rather than lossy.
>
> **Two traps found by reading the real code, each with its own task and its own test:**
>
> **(a) `outputOf` reads `result.content`; update events carry `partialResult.content`.** Left
> unchanged the mapper produces a perfectly well-formed event stream with *empty* output — the exact
> class of silent-empty-detail bug this codebase has hit before. Task 002 asserts both readers.
>
> **(b) A trailing-edge timer can outrun the terminal event.** `onToolCall` derives row status from the
> latest event received, so a partial flushing after `tool_execution_end` regresses the badge
> `completed` → `running` and leaves it wrong for the session. A naive throttle wrapper has exactly
> this bug, so task 003 makes terminal-cancels-pending an acceptance criterion with a dedicated race
> test, and turn-terminal/session-close cancel everything.
>
> **A spec-vs-code contradiction closed in passing.** `timeline-streaming.md` specifies `queue_update`
> as ephemeral and never in fetched history; the subscriber appends it like everything else. It joins
> the same branch this sprint introduces. Verified safe rather than assumed: a row's `queued` flag is
> set only by the client-local optimistic echo (`addOptimisticUserMessage`), so a replayed history
> never contains a queued row needing a `queue_update` to clear it.
>
> **Scope discipline.** Coalescing lives with the Pi adapter (chattiness is a provider trait, and the
> history buffer is there too); `agent-service` gets only the persistence branch. Deliberately *not*
> in scope: the other four candidate events from the same audit (auto-retry visibility, compaction
> indicator, usage/cost, `toolcall_start` placeholder) — each is its own scope doc if wanted.
>
> **A post-planning adversarial review** (spec cross-checked claim-by-claim against the live source)
> added three fixes, all in the two categories the first pass under-sampled — consumer-set edges and
> terminal states: (1) the CLI's `agent attach` renders one line per stream event and would
> print the same `[shell running] …` line ~5×/s for a long tool, in both text and `--json` modes →
> new task 006 suppresses partials at the subscription site (the guard cannot live in
> `formatStreamEvent`: `--json` bypasses it); (2) `onTurnCanceled`/`onTurnFailed` only finalize
> assistant/reasoning rows, so an aborted tool keeps `status: "running"` forever — today a stale
> badge, with the tail rule a permanently pinned block → task 005 closes open tool rows on turn
> terminal (new client-local `"canceled"` status); (3) `mergeTool` keeps prior non-empty fields, so a
> terminal event with empty output would leave the last partial rendered as final while a reload
> shows nothing → task 005 makes terminal `output` authoritative (taken verbatim, other fields still
> merge). Verified sound in the same pass, no action: no zod parse boundary strips `partial` at
> runtime (`daemon-client.ts` only `JSON.parse`s); the web client reads `seq` only from fetch pages,
> never live frames; the only other `session.subscribe` consumers are the providers' terminal-kind
> watchers.
>
> Tasks 002+003 (pi adapter), 004 (agent-service + mock), 005 (web-client), and 006 (cli) touch
> disjoint files and may all run concurrently once task 001 lands; 007 gates the sprint.
>
> **Re-baselined 2026-11-03** (still unstarted; sprints 059–080 landed in between). Design and task
> split unchanged; the task files now describe the current tree. What moved: (1) the mock provider
> has **no** tool-call scenario — task 004 creates a `#tool` prompt recipe (mirroring `#ui`/`#todo`)
> rather than extending one, and must keep mock partials out of the mock's own `history`; (2) the
> subscriber's append+broadcast now lives in the shared `appendStreamEvent` helper (second caller:
> out-of-turn `compaction`), so the ephemeral branch goes inside it; (3) sprint-059 ran first, as
> agreed below — `ToolCard` has no `BADGE_VARIANT`, status is the `statusTrailing` if-chain, the
> `output · N lines` strip already exists and `ToolRow.statusText` already ships (so a trailing
> partial would regress `statusText` too); `onTurnCanceled`/`onTurnFailed` route through
> `onTurnCompleted`, and `cancelStartedCompactions` (074) is the shape task 005's tool-row closer
> mirrors; (4) Pi 1.4.0 documents `tool_execution_update` in `docs/json.md`, not `docs/rpc.md`, and
> states snapshot-vs-delta `partialResult` is **per tool** — only `bash` is verified accumulated
> (and self-throttled at 100 ms / self-capped at ~50 KB), so tenet 3's "lossless" claim is scoped to
> snapshot-style tools and a fourth `TODO(verify)` tracks the rest; (5) a third non-partial
> `tool_call` producer exists (`message_update`/`toolcall_end` → `"started"`) and nested
> `<parent>/<n>` ids flow through; (6) the "persisted agent record on disk" criterion was vacuous
> (`AgentRecord.timeline` is never written from the store) and is replaced by a `streamHistory()`
> assertion; (7) `docs/agent-stream-events.md` is also stale on `compaction` (listed as ignored,
> "10 kinds"), so task 007's sweep fixes that too.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol: optional `partial` on the `tool_call` branch (+ confirm `agent_stream.seq` is already optional, so the ephemeral shape needs no schema change); schema comment records the producer/consumer contract — no `seq`, never persisted, supersede-not-accumulate | feature | none | packages/protocol (messages + test); features/tool-output-streaming; architecture/websocket-protocol |
| task-002 | Pi mapper: `tool_execution_update` → `tool_call` `{status:"running", partial:true}`; `outputOf` reads `result.content ?? partialResult.content` (both directions tested); mapper stays pure/stateless — no throttling | feature | task-001 | packages/server (agent/providers/pi/event-mapper + test); features/tool-output-streaming; features/agent-providers |
| task-003 | Per-`callId` coalescer module (injected clock/timers): 200 ms leading+trailing latest-wins throttle, 64 KiB **tail** cap on a character boundary, terminal-event **and** turn-terminal/session-close cancellation, partials excluded from `history`/`streamHistory()` | feature | task-002 | packages/server (agent/providers/pi/tool-output-coalescer + test, agent + test); features/tool-output-streaming |
| task-004 | `agent-service` ephemeral branch: partial `tool_call` **and** `queue_update` broadcast with daemon-owned `timestamp` but no `seq` and no `timeline.append`; mock provider emits accumulated partials so the path is testable offline | feature | task-001 | packages/server (agent/agent-service + tests, agent/providers/mock); features/tool-output-streaming; features/timeline-streaming |
| task-005 | web-client: pure tail helper (last 12 lines) + `ToolCard` live tail while `running` (bounded height, survives manual expand across status change); reducer **regression locks** — replace-not-accumulate, detail preserved, no `partial` on the row, no query invalidation for partials; **turn-terminal closes open tool rows** (`turn_canceled`→`"canceled"` (new client-local status), `turn_failed`→`"error"` — also fixes the pre-existing stale-badge defect); **terminal `output` is authoritative** (taken verbatim incl. absent/empty, so live view equals post-reload hydration; other fields still merge) | feature | task-001 | packages/web-client (ToolCard, rows.module.css, row-model, reducer, timeline tail helper + tests); features/tool-output-streaming; features/timeline-rendering |
| task-006 | CLI: `agent attach` suppresses `partial: true` events at the subscription site — before the render-mode branch, since `--json` bypasses `formatStreamEvent`; fetch-based `agent logs` structurally unaffected (partials never in pages); no richer CLI streaming rendering | feature | task-001 | packages/cli (agent-commands + test); features/tool-output-streaming; features/cli |
| task-007 | Cross-layer offline integration test (partial frames carry no `seq`; persisted rows are start+end only; fetched page has one `tool_call` item; live and authoritative paths converge through the reducer, enforced by task 005's terminal-output authority) + live Pi run recording observed partial rate, cap triggering, a mid-tool interrupt closing the card, and a parallel `agent attach` printing no duplicates + six-file docs sweep incl. removing `tool_execution_update` from `docs/agent-stream-events.md`'s ignored list | test + docs | task-001, task-002, task-003, task-004, task-005, task-006 | packages/server (integration); docs/agent-stream-events; AGENTS.md (root, protocol, server, web-client, cli); features/tool-output-streaming |

### sprint-059-chat-timeline-redesign
> **Where this comes from.** `swe/UI design/redesign 0.1.0/Redesign Handoff Spec.dc.html` is a handoff
> spec for a six-part web-client redesign. Its own § 07 sequence is: sidebar → **timeline/ToolCard**
> → composer+ModelMenu → queue chips+TurnProgressBar → FileExplorer chrome → pane headers. This
> sprint takes the timeline slice first by explicit user decision; the others are separate sprints.
> The handoff HTML stays the single visual source of truth — deliberately **not** forked into a
> markdown copy under `swe/features/`, which would drift on contact.
>
> **The redesign is a re-skin, not a re-model.** Every visual row maps 1:1 onto a `TimelineRow` the
> reducer already produces. § 04 explicitly forbids a plan/checklist row and a merged "agent actions"
> log because neither exists in `AgentStreamEvent` — and neither was ever built here, so there is
> nothing to delete. No protocol change, no new event, no new token: every color, rung, radius and
> spacing key the mock uses was checked against `theme/tokens.ts`/`colors.ts` during planning and
> already exists (the one candidate addition, a `26` spacing key, belongs to the Files-panel sprint
> and is optional even there).
>
> **Three findings shape the tasks, each grounded in the live source:**
>
> **(a) `success` is not green on dark variants.** `theme/colors.ts:246` aliases `success` to the
> theme accent, so a `success`-tinted WRITE badge is indistinguishable from an accent-tinted READ
> badge — invisible on the default theme, obvious on none. Every green signal uses `statusSuccess`.
> Its sibling: the `zinc` variant's accent is near-white, so content on an accent fill must use
> `accentForeground` (`colors.ts:226,289`), never a hardcoded white. Both rules outlive this sprint —
> the sidebar's selected-session row hits the identical trap — so task 005 writes them into
> `packages/web-client/AGENTS.md` rather than leaving them as sprint folklore.
>
> **(b) Tool status is free-form on the wire, an enum in the client.** `messages.ts:289` types it
> `z.string().optional()`; `reducer.ts:130-131` collapses everything that is not `completed`/`error`
> into `"running"`. § 04 requires unknown values to render as plain muted text — impossible from the
> normalized enum alone, and actively wrong today (an `awaiting_approval` tool reads as `running`).
> Task 001 keeps the enum (it drives border/wash treatment) and carries the raw string alongside it
> as `statusText`. Additive and optional, so no existing consumer changes.
>
> **(c) The connector cannot be a CSS `:last-child`.** Rows are virtualized
> (`Timeline.tsx:148-162`), so the last *mounted* element is routinely not the last row — a CSS-only
> termination would drop the thread mid-conversation. Position is passed explicitly from the map,
> where the index and length are already in hand. Same reason the rail lives inside each row rather
> than as a viewport overlay: `measureElement` then needs no change at all.
>
> **Task split follows the project's test convention, not cosmetics.** Vitest runs node-only with no
> jsdom, so anything worth asserting — badge/tint mapping, diff `+N −N`, output line counts, the
> status passthrough — is a pure module in task 001 with real tests, and the components that consume
> it stay thin enough to verify in a browser. Tasks 002→003→004 are strictly sequential (each builds
> on the shared `RowShell`); 005 gates the sprint.
>
> **Cross-sprint note — and the agreed running order.** `sprint-058/task-005` (planned, unstarted)
> edits four of the same files: it adds a live output tail, a client-local `"canceled"` status, and
> terminal-output authority. The changes are complementary (a field vs. a union member; chrome vs.
> behavior), and **059 runs first** — decided deliberately, not by arrival order:
> - Merge cost is one-directional. 058/task-005 would build its tail into chrome that 059/task-004
>   then demolishes; reversed, the tail lands in a card already built to receive it. Only 058-first
>   pays twice, and only for placement — the tail helper, reducer locks and terminal-state fixes are
>   untouched by the redesign either way.
> - 059 unblocks the five remaining redesign sprints (`RowShell`, the `--kindToken` badge recipe, the
>   `statusSuccess`/`accentForeground` rules); 058 unblocks nothing downstream.
> - 059 is web-client-only and browser-verifiable; 058 spans protocol + server + CLI with a coalescer
>   race to get right. Low blast radius first.
>
> The one argument the other way — that the redesign spec never covers in-flight output, so 059-first
> pushes an uncovered visual decision into a behavior task — is closed rather than accepted: task-004
> now ships the output *region* as a distinct element with its running-state treatment specified, so
> 058's tail inherits a designed slot. `"canceled"` likewise lands as one entry in a status-keyed
> lookup.
>
> **058's value need not wait.** Its tasks 001-004 + 006 (protocol, mapper, coalescer, agent-service,
> CLI suppression) touch no redesign file, and by 058's own core tenet an unmodified client already
> renders streamed output — verified: partials merge into `tool.output` via `mergeTool`, and
> `toolBody` already emits it as a section, so the server half alone makes *expanded* cards
> live-update with zero client work. Running that half early (in parallel, even) and deferring only
> 058/task-005 + 007 until after this sprint is a supported option; it fragments one sprint's
> execution, which deviates from one-sprint-at-a-time, so annotate 058 if it is taken.
>
> **Shipped as a follow-up, not deferred:** the mock's `09:41:12` meta-line timestamps — revised
> during implementation to `"Mon D, HH:MM"` (date included, no seconds; a chat session commonly
> spans multiple days, and the mock's bare time is ambiguous once that happens) rendered in a
> dimmed span that reaches full opacity on hover, not always-on (user correction after the mock was
> implemented literally). Landed after
> sprint-059 closed — `AgentTimelineStore`'s per-row `timestamp` now survives `projectRows()`'s
> `ProjectedItem` collapse, `PiStudioAgentStreamHandler` forwards it as a second `meta` argument on
> `timeline.subscribe`, and `flattenTimelineItems()` pairs each hydrated event with the timestamp of
> the row that introduced it (only the first chunk of a merged assistant/reasoning/tool-call group —
> later deltas never move it). `UserRow`/`AssistantRow`/`ReasoningRow` render it via
> `timeline/format-meta-time.ts` inside `RowShell.module.css`'s `.metaTime` (`opacity: 0.55`,
> `.shellRow:hover` → `1`); `ToolCard` and the sidebar still show none, per the design spec.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pure presentation logic: per-kind badge label + single tint token (`statusSuccess` for `write`, `task` treatment as the unknown-kind fallback), unified-diff `+N −N` counts, output line-count summary, full-primary-field accessor; plus `statusText` on `ToolRow` carrying the wire's free-form status so unknown values render as text instead of collapsing to `running` | feature | none | packages/web-client (tool-mapping, row-model, reducer + tests); design spec § 02,§ 04; features/timeline-rendering |
| task-002 | `RowShell`: 20px rail with an 18px disc and a `surface3` connector, full-width content column (`min-width:0`), meta line replacing the uppercase `.who` label; connector termination passed from the virtualized map, never `:last-child`; `SystemRow` (centered, rail-less) and `ErrorRow` (destructive-tinted card, explicitly non-terminal) converted as the first consumers | feature | none | packages/web-client (RowShell, Timeline, rows.module.css, SystemRow, ErrorRow); design spec § 04,§ 07; features/timeline-rendering |
| task-003 | Prose rows on the shell: user `inline-block` accent bubble that hugs short prompts (pending/failed/queued preserved, `failed` retinted off its solid destructive fill), assistant frameless with no bubble and no left border, reasoning frameless italic with a `final` chip; one shared block caret element replacing the `▍` glyph and its `blink` keyframes, reduced-motion aware; `accentForeground` on every accent fill | feature | task-002 | packages/web-client (UserRow, AssistantRow, ReasoningRow, rows.module.css); design spec § 04,§ 07; features/timeline-rendering |
| task-004 | `ToolCard` rebuild: kind badge via a one-token `--kindToken` recipe (text/bg/border from one token, three `color-mix` ratios), full primary field with ellipsis, per-status treatment (running accent border+wash with the `Spinner` primitive, `✓ completed` in `statusSuccess`, destructive error, unknown → muted `statusText`), `surface0` `output · N lines` strip, `edit` diff preview with `+N −N` expanding to the existing `DiffView`, and an `Open` affordance dispatching `openFileTab` through `resolveFileOpenTarget` (requires threading pane/cwd props into the row) | feature | task-001, task-002 | packages/web-client (ToolCard, rows.module.css, Timeline); design spec § 04,§ 07; features/timeline-rendering |
| task-005 | Dead-style sweep (bubble fills, `align-self`, `max-width:85%`, `.who`, `blink`/`▍`) verified by usage search not by eye; reduced-motion audit across every timeline animation; the two token rules written into `packages/web-client/AGENTS.md`; `features/timeline-rendering.md` resynced so it stops describing right-aligned bubbles the client no longer renders; then § 07's pre-ship list — theme tests, all six variants with `light`/`zinc` checked deliberately, compact width, long-string ellipsis, and a live streaming turn | chore + docs + test | task-001, task-002, task-003, task-004 | packages/web-client (CSS modules, AGENTS.md); features/timeline-rendering; design spec § 07 |

### sprint-060-turn-progress-bar
> **Where this comes from.** § 05 of the same 0.1.0 handoff spec
> (`swe/UI design/redesign 0.1.0/Redesign Handoff Spec.dc.html`) covers three things: the composer +
> `ModelMenu` move, queue chips, and the turn-progress bar. Only the bar is here. The other two are
> composer work (§ 07 sequences the composer move as step 3 and pairs the chips with it), while the
> bar touches nothing the composer owns — so it ships on its own, immediately after the timeline
> sprint whose placeholder it retires.
>
> **It closes a loop sprint-059 deliberately left open.** `sprint-059/task-002` and `task-005` both
> kept the "Agent is working…" bouncing dots alive and named "the TurnProgressBar sprint" as their
> owner, precisely so no commit would land a timeline with no running affordance. Task 001 here adds
> the bar; task 002 deletes the dots — in that order, for the same reason.
>
> **Three decisions the mock could not make, each grounded in this app's layout:**
>
> **(a) The bar mounts at the top of `ChatPanel`, not in pane chrome.** § 05 says "directly under the
> tab strip", which in this app is already where a chat panel's own top edge sits:
> `TabPanelHost.tsx:118-127` renders one `TabStrip` per pane and `:162-184` lays each panel out in a
> rect below it. `ChatPanel` also already holds the session, so no plumbing is needed — whereas a
> chrome mount would need the pane's active-tab session resolved in `TabPanelHost` and would collide
> with § 06's pane-header sprint, which rewrites exactly that chrome.
>
> **(b) It is absolutely positioned.** A 2px flex child would shift the virtualized timeline down on
> every `turn_started` and back up on every terminal event — a `measureElement` re-measure and a
> fight with the timeline's bottom-anchor controller (`timeline/bottom-anchor.ts`;
> `Timeline.tsx`'s `anchorTo: "end"`/`ResizeObserver` re-stick) for a decorative element.
> Absolute over the viewport's own `--pi-spacing-16` top padding covers no content and reflows
> nothing, while keeping § 05's mount/unmount semantics exactly.
>
> **(c) The trigger is `session.status === "running"`, not a `turn_started` listener.**
> `hooks/agent-stream-events.ts:32-43` already maps the four turn events onto store status, so status
> *is* § 05's rule — and it additionally covers what a local listener cannot:
> `use-session-restore.ts:151` hydrates the daemon's own `agent.status`, so a reload during a live
> turn shows the bar at once instead of waiting for the next event.
>
> **No new tokens, no protocol work, no test infrastructure.** `--pi-border-width-2` and
> `--pi-opacity-50` already exist (`theme/tokens.ts:100-111`) — the spec's own CSS writes
> `var(--pi-opacity-50)` for its "40%" prose, and adding a `40` key would be the scale churn § 07
> forbids. Durations stay CSS literals: there is no motion/duration token family and existing CSS
> already carries raw `1.2s`/`0.7s`. The component is a status-keyed render with no pure logic worth a
> unit test, so it is verified in a real browser per project convention.
>
> **The a11y parity trap.** The dots are a `role="status"`/`aria-live` region whose **text** is what a
> screen reader speaks. An indeterminate progressbar has no value to announce, so swapping that text
> for an `aria-label` would silently delete the announcement while looking like a faithful port — the
> bar keeps a visually-hidden live region alongside `role="progressbar"` (reusing `Dialog.module.css`'s
> existing `.visuallyHidden` recipe), and the acceptance criterion is that a reader still *announces*
> the turn, not merely that the element has a name.
>
> **Not a reduced-motion first, despite appearances.** `packages/web-client/src` has zero
> `prefers-reduced-motion` blocks today, but sprint-059/task-003 adds one for the streaming caret and
> task-005 audits every timeline animation — both land before this sprint runs. So this task follows
> 059's established shape rather than inventing a second idiom, which is also why task 002's deletion
> of `workingBounce` has to expect an override 059 may have added around it.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `TurnProgressBar` + styles + `ChatPanel` mount: indeterminate 2px bar (22% accent track, 38%-wide accent→`accentBright` gradient, 1.5s linear sweep) absolutely positioned across the top of the chat pane body, rendered only while `session.status === "running"`; `prefers-reduced-motion` holds it static full-width at `--pi-opacity-50` (that token's first CSS consumer — `token-integrity` only checks the reverse direction), following whatever media-query shape sprint-059 established rather than a second idiom; `role="progressbar"` (no `aria-valuenow`) **plus** a visually-hidden live region, because an `aria-label` alone would drop the announcement the dots' text region made | feature | none | packages/web-client (TurnProgressBar + module CSS, ChatPanel + module CSS); design spec § 05,§ 02,§ 07; features/timeline-rendering |
| task-002 | Retire the working-dots indicator: delete both `Timeline.tsx` render sites (empty-state branch + sticky footer) and all of `Timeline.module.css:34-75` (`.working`, `.workingDots`, the `nth-child` delays, `workingBounce`), verified by usage search; a running session with an empty timeline renders an empty viewport rather than the "No messages yet" invitation, which is wrong mid-turn | chore | task-001 | packages/web-client (Timeline, Timeline.module.css); design spec § 05,§ 07 |
| task-003 | Docs sync + § 07 pre-ship sweep: `TurnProgressBar` into `packages/web-client/AGENTS.md`'s `chat/` layout line plus invariants for the mount/trigger/reduced-motion rules; `features/timeline-rendering.md`'s "Running footer" (amber spinner + live elapsed timer) resynced to the shipped top-mounted bar with the reference-app behavior marked deliberately unimplemented; then theme tests, `dark`/`light`/`zinc`, compact width, reduced motion, accessibility tree, and a live streaming turn recorded as observed results | docs + test | task-001, task-002 | packages/web-client (AGENTS.md); features/timeline-rendering; design spec § 05,§ 07 |

### sprint-061-workspace-tab-strip-redesign
> **Where this comes from.** § 07 of the 0.1.0 handoff spec
> (`swe/UI design/redesign 0.1.0/Redesign Handoff Spec.dc.html` — the folder was renamed from
> `swe/design/` after sprints 059/060 ran, which is why their `done/` files cite the old path).
> § 07's own sequence is sidebar → timeline/ToolCard → composer+ModelMenu → queue chips+progress bar →
> FileExplorer chrome → pane headers/tab strip. The strip is taken here, out of order, because it is
> the only remaining § with no dependency on the sidebar, the composer or the Files panel, and because
> it is the one that fixes behavior rather than only appearance.
>
> **The defect is the point.** `.tab` is `flex-shrink: 0` with `.label { max-width: 160px }`
> (`TabStrip.module.css:41,56-60`), giving every pill a ~210px floor it never yields; § 07 calls this
> "the single worst defect of the current strip". The fix is the truncation contract: `flex: 0 1 auto`
> + `min-width: 0` + ellipsis on the **label span only**, with icon/dot/× at `flex: none`.
>
> **Four decisions the mock could not make, each grounded in this app:**
>
> **(a) 36px is a correction, not a change.** `platform/breakpoints.ts:41` already declares
> `WORKSPACE_SECONDARY_HEADER_HEIGHT = 36` and `features/workspace-ui.md:176` already specifies
> "Height 36"; only the CSS says 33, twice (`TabStrip.module.css:5`, `TabPanelHost.module.css:8`).
> Because `pane-layout-view.ts:30` already holds the height *symbolically*
> (`STRIP_HEIGHT = "var(--pane-strip-height)"`) and `pane-layout-view.test.ts:53-82` asserts those
> `calc()` strings verbatim, the whole geometry moves by editing one declaration and no test.
>
> **(b) The pill is `spacing-24`, not 26px.** The ladder has no `26` rung (`theme/tokens.ts:8-28`),
> § 02 offers only "`spacing-24` + 1px×2" (a border this design deletes) or a new key, § 07's DO NOT
> forbids scale churn — and § 07's own CSS block writes `height: var(--pi-spacing-24)`. If § 06's
> FileExplorer sprint needs a real 26px row rung it can add it then, with two consumers.
>
> **(c) Shrink *and* scroll, not shrink instead of scroll.** § 07's mock has four tabs; a real pane can
> hold eight in 300px. `min-width: 0` alone squashes a pill until its `flex: none` icon and × overflow,
> so pills get a floor and a 200px cap (`workspace-ui.md:176`'s long-standing numbers) and `.tabs` keeps
> `overflow-x: auto` as the last resort. `.tabs` drops to `flex: 0 1 auto` — as `1 1 auto` it eats the
> free space and shoves ＋ into the split cluster — and the trailing chrome stays outside the scroll
> container, preserving sprint-049's fix for unreachable split buttons in a narrow pane.
>
> **(d) The attention dot projects session status; it is not new state.** `Tab` has no unread/dirty
> flag (`tab-store.ts:68-80`) and read-receipt semantics are unspecified, so the dot reads
> `SessionEntry.status` through `status-map.ts`'s single translation point — and only for a chat tab
> that is **not** its pane's active tab, because `TurnProgressBar` already states the active tab's
> case 3px below the strip. `closed → finished` and `initializing → queued` are suppressed (a
> permanent green dot on every finished session is decoration, not attention), and this app has no
> session-level `waiting`, so § 07's needs-input dot is documented as unsourced rather than faked.
>
> **`TurnProgressBar` does not move.** § 07 says the bar hangs off the strip's bottom edge, full pane
> width — which is exactly where sprint-060 put it: `pane-layout-view.ts:70-77` starts every panel at
> `calc(<pane top> + var(--pane-strip-height))`, so `ChatPanel`'s absolutely-positioned track already
> sits flush under the border. Re-hosting it in chrome would add the pane→active-tab→session plumbing
> sprint-060 deliberately avoided (PLAN.md:1195-1201) and collide with § 06's pane-header work.
>
> **No new tokens, no store fields, no protocol work, no test infrastructure.** The one piece of real
> logic — which status, on which tab, in which pane state — lands as a pure `tab-attention.ts` beside
> `pane-tree`/`pane-dnd`/`pane-layout-view`, unit-tested; the rest is CSS and markup, verified in a
> real browser per project convention.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | The 36px band: `--pane-strip-height` 33→36 as the single declaration site (`.strip` reads it via `min-height` instead of restating a literal; `pane-layout-view.ts`'s doc comment corrected), `spacing-8` side padding replacing the old top-only padding, tokenized 1px bottom border, no surface of its own — the page background shows through, which is this app's token-guide reading of § 07's "the pane's `surface0` shows through" | feature | none | packages/web-client (TabStrip.module.css, TabPanelHost.module.css, pane-layout-view comment); design spec § 07,§ 02,§ 01; features/workspace-ui |
| task-002 | Soft-pill tabs + the truncation contract: `flex: 0 1 auto` with a floor and a 200px cap, `spacing-24` height, `radius-md` on all four corners, `spacing-10`/`spacing-7`, `2xs` rung with `font-mono` labels for path kinds, `surface2`+`foreground` when active and hover-lift when not, no border/underline in any state; the 160px label clamp deleted in favour of ellipsis on the label span only; icons through the `Icon` primitive at `icon-size-xs` with `accentBright` on the active chat tab (`file`→`File`, `terminal`→`SquareTerminal`, `molecule` keeps `Atom` — § 07's generic "viewer (`Box`)" would be strictly less informative); × box reserved and `opacity`-gated, always visible under 576px or a coarse pointer as the CSS mirror of `hoverVisible` (nothing feeds a live width into it) | feature | task-001 | packages/web-client (TabStrip.tsx, TabStrip.module.css, DropPreview chip parity); design spec § 07,§ 02; features/workspace-ui |
| task-003 | Strip row model + trailing chrome: `.tabs` to `flex: 0 1 auto` so ＋ sits beside the last pill, a `.stripActions` cluster claiming the right edge with `margin-left: auto`, all three controls explicit `IconButton size="xs"` with `hoverBase` on the pane's ambient background, the three inline `borderRadius` style props folded into the module, control/menu glyphs through `Icon`; ＋ stays outside `SortableContext` (issue #8) and every behavior — pane-targeted opens, `canSplit` refusal tooltips, strip-click focus — is frozen | feature | task-001, task-002 | packages/web-client (TabStrip.tsx, TabStrip.module.css); design spec § 07; features/workspace-ui |
| task-004 | Attention `StatusDot` on background chat tabs: a pure `tab-attention.ts` (+ test) deciding running/error/nothing from kind × pane-active × session status via `toDotStatus`, rendered between label and × with a primitive-valued store selector so a stream event cannot re-render every tab; no per-tab unread state, no `waiting` invention, no dot on the active tab, and `TurnProgressBar` left where sprint-060 mounted it | feature | task-002 | packages/web-client (tab-attention + test, TabStrip.tsx, TabStrip.module.css); design spec § 07; features/workspace-ui |
| task-005 | Docs sync + stale-path sweep + § 07 pre-ship verification: `features/workspace-ui.md`'s § Desktop tab strip rewritten to the shipped strip with skeleton bars, per-tab context menu and the unsourced needs-input dot marked unimplemented rather than deleted; six invariants into `packages/web-client/AGENTS.md` (single height declaration and why it is `--pane-*`, shrink-then-scroll, reserved × box, ＋ outside `SortableContext`, `Icon`-only glyphs, dot-as-projection); `swe/design/…` → `swe/UI design/…` fixed in living docs only, with PLAN.md explaining why `done/` files keep the old path; then theme guards, full gates from clean, six variants with `light`/`zinc` deliberate, compact <576px, eight tabs in 300px, split-pane drag + independent body scroll, and a live turn — all recorded as observations | docs + test | task-001, task-002, task-003, task-004 | packages/web-client (AGENTS.md); features/workspace-ui; swe/sprints/PLAN.md; design spec § 07 |

### sprint-062-workspace-sidebar-redesign
> **Where this comes from.** § 03 of the 0.1.0 handoff spec
> (`swe/UI design/redesign 0.1.0/Redesign Handoff Spec.dc.html`). § 07's suggested sequence puts the
> sidebar **first** ("largest visual win, no protocol work"); sprints 059–061 took the sections that
> did not depend on it (timeline, progress bar, tab strip), so this is the sequence catching up, not
> a reordering. What remains after it: the rest of § 05 (composer + `ModelMenu` move, queue chips,
> `StatusBar`'s model chip) and § 06's FileExplorer chrome.
>
> **What actually changes.** The sidebar already is a collapsible workspace tree
> (`SessionList`/`WorkspaceGroupHeader`/`SessionItem` + one 129-line CSS module), so § 03's
> "one combined tree" is structurally already true — this is a treatment change plus one deletion of
> invented information. Bands: `surface2`, 1px `border` top and bottom, edge-to-edge, identical
> expanded or collapsed (only the chevron rotates, replacing the current two-glyph swap), holding a
> 16px `surface3` chevron tile, a 20px `Avatar` (replacing `FolderClosed`), a bold ellipsised name, a
> collapsed-only attention `StatusDot`, and a `radius-full` `surface3` count pill. Rows: frameless,
> `radius-sm`, 60%-`surface0` fill hovering to solid, even `spacing-7`/`spacing-10` padding, and no
> left indent (`padding-left: spacing-12` goes — the band already expresses hierarchy and the indent
> only costs label width).
>
> **The deletion is the point.** The meta line reads `cwd · agentId · N msgs` today
> (`SessionItem.tsx:44-48`), and § 03 states plainly: "No timestamps, no cost in the sidebar. The
> meta line carries status only (plus a short failure reason)." Three of those four fields are
> redundant with the band, the status bar and the tab strip.
>
> **Selection and activity become orthogonal.** Today's active row is a `surface0` fill plus a 2px
> inset accent shadow, and every row carries an always-on `showInactive` dot — so "selected" and
> "working" render at nearly the same strength. § 03: fill means selected (34% accent + 32%
> `accentBright` inset ring + `accentForeground` bold title + a 2px `accentBright` bar), ring means
> working (a running, unselected row keeps the idle fill and gets a half-opacity bar). `accentForeground`,
> not white — § 07 names the `zinc` variant's near-white accent explicitly.
>
> **Three decisions the mock could not make, each grounded in this app:**
>
> **(a) `needs input` has no source and is not faked.** Nothing under `packages/web-client/src`
> references the daemon's `agent.permission.*` RPCs, and the status this client stores
> (`SessionEntry.status: AgentStatus | "idle"` = `initializing|idle|running|error|closed`) has no
> `waiting` member — `status-map.ts` is the single translation point and never emits one. Documented
> as unsourced, exactly as sprint-061/task-004 handled the same § 07 dot on tabs. The collapsed
> band's attention dot therefore keys off `error` only; running is activity, not attention.
>
> **(b) `turn failed · <short reason>` is free.** `hooks/agent-stream-events.ts:41-42` already sets
> `status: "error"` on `turn_failed`, and `timeline/reducer.ts:202-205` already appends
> `{ kind: "error", text: event.error || "turn failed" }` to the very timeline the sidebar entry
> carries (`SessionEntry.timeline`). So the reason is the **last** error row's first line — no
> protocol field, no store field, and the backwards scan runs only in the failed branch because
> `SessionList` re-renders every row on every stream event (it selects the whole `sessions` record).
>
> **(c) One open-workspace affordance, and no gear.** § 03's mock has both a header `＋` and a footer
> `＋ Add workspace`; in this app both would call the same `openCwdPicker()`, and since "Open
> Workspace" left the `Toolbar` it is the sidebar's only entry point to `OpenWorkspaceDialog`. It
> ships once, as the labeled footer row, pinned outside the scroll container; the header becomes pure
> information (`WORKSPACES · N`). The mock's `⚙` is the reference app's sidebar Settings route
> (`features/app-navigation-screens.md` § Sidebar content: "footer icon buttons (Add project, Home,
> Settings, host switcher)") — this client has **no** settings surface at all, so the gear is omitted
> and recorded as unimplemented rather than rendered dead.
>
> **Token consequences, both small and deliberate.** § 02 maps the band to `surface2`, which retires
> `surfaceWorkspace` — its only two consumers in the package are the two rules being rewritten
> (`SessionList.module.css:83,93`); the theme key stays emitted (theme contract, and
> `token-integrity.test.ts` only checks reference → emitted, never the reverse), and
> `IconButton.tsx`'s doc comment citing it gets corrected in task 005. The header band stays 36px —
> `WORKSPACE_SECONDARY_HEADER_HEIGHT` (`platform/breakpoints.ts:41`), i.e. flush with sprint-061's
> tab strip, an existing product decision that § 03's own padding numbers land within 2px of anyway.
>
> **No new token, no new scale key, no store field, no protocol work, no test infrastructure.** The
> one piece of real logic — status → row state, meta text, failure reason, dot — lands as a pure
> `session-presentation.ts` beside `workspace-grouping.ts`/`status-map.ts`, unit-tested in the node
> environment; components stay thin and are verified in a real browser, per project convention. Both
> `⋮` menus keep every action they have (§ 03's mock shows no menu affordance; deleting shipped
> functionality is not a restyle), following `TabStrip`'s reserved-box/compact-visible pattern so a
> hover never shifts a label's truncation point.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pure `session-presentation.ts` (+ test): `SessionEntry` → row state (`running`/`failed`/`empty`/`idle` with `initializing`/`closed` folded into idle), meta label, italic-title flag, `StatusDot` input built through `toDotStatus` (running → the primitive's own `accentBright` ring, failed → `statusDanger`, idle/empty → no dot at all), and the short failure reason read backwards out of the session's own timeline error rows — capped, single-line, computed only in the failed branch; plus `workspaceAttentionDot` for the collapsed band. No `needs input`, no `waiting`, no React/store import | feature | none | packages/web-client (session-presentation + test); design spec § 03,§ 02,§ 07; features/app-navigation-screens |
| task-002 | Workspace header as a full-bleed band: `surface2` with 1px `border` top and bottom, no radius/margin/card frame, hover lift in both states (recorded deviation from § 03's collapsed-only comment — the band is clickable either way); a single `ChevronRight` rotated 90° instantly (no transition, no reduced-motion block) in a `surface3` tile on the `IconButton`'s native 20px box (mock: 16px — recorded deviation) replacing the two-glyph swap, a 20px `Avatar` replacing `FolderClosed`, bold ellipsised label, collapsed-only attention `StatusDot`, `radius-full` `surface3` count pill at the `4xs` rung, and the `⋮` moved onto `TabStrip`'s reserved-box/compact-visible pattern; `.workspaceGroup`'s border and every `surfaceWorkspace` reference retired | feature | task-001 | packages/web-client (WorkspaceGroupHeader, SessionList.module.css, SessionList); design spec § 03,§ 02,§ 07 |
| task-003 | Frameless session rows: two lines, `radius-sm`, 60%-`surface0` fill hovering to solid, even padding, no indent; meta reduced to status (+ failure reason) with `cwd`/`agentId`/message-count deleted; selection = 34% accent fill + 32% `accentBright` inset ring + `accentForeground` bold title + 2px left bar; running-unselected = idle fill + ring, no bar (recorded deviation — the spinner is the sole activity signal); failed = destructive 10% tint; empty = italic title + `no messages` at `opacity-50`; `⋮` in flow with a reserved box; drag payload, click-to-open and both context menus frozen | feature | task-001, task-002 | packages/web-client (SessionItem, SessionList.module.css); design spec § 03,§ 02,§ 07; features/workspace-split-panes (drag sources) |
| task-004 | Sidebar chrome: `WORKSPACES · N` header at the `3xs` rung with the 36px band height kept flush with the pane tab strip (via `WORKSPACE_SECONDARY_HEADER_HEIGHT`, never an invented `--pi-*` name), a trailing `＋ New session` row per expanded workspace dispatching the same `openNewChat(cwd)` the band menu already uses, and one pinned `＋ Add workspace` footer row replacing the header's icon button — connection-gated with today's copy, `⚙` deliberately absent, every glyph through `Icon` + lucide | feature | task-002, task-003 | packages/web-client (SessionList, SessionList.module.css); design spec § 03,§ 07; features/app-navigation-screens |
| task-005 | Docs sync + § 03/§ 07 pre-ship verification: `features/app-navigation-screens.md` § Sidebar content rewritten to the shipped sidebar with the unimplemented pieces named (footer Home/Settings/host-switcher, grouping selector, shortcut indices, skeletons, `needs input`) rather than deleted; seven invariants into `packages/web-client/AGENTS.md`; `IconButton.tsx`'s stale `surfaceWorkspace`/absolutely-positioned-`⋮` comment corrected with a usage search proving the token has no consumer; then theme guards, full gates from clean, six variants with `light`/`zinc` deliberate, compact <576px, 60-char names and long failure reasons, a live turn on a non-selected row, and reduced motion — all recorded as observations | docs + test | task-001, task-002, task-003, task-004 | packages/web-client (AGENTS.md, IconButton comment); features/app-navigation-screens, features/file-explorer-quick-wins; swe/sprints/PLAN.md; design spec § 03,§ 07 |

### sprint-063-html-file-preview
> **Where this comes from.** `features/html-file-preview.md`, written for this sprint pair. An
> `.html` file opens as source today; agents produce HTML constantly (coverage reports, benchmark
> dashboards, plots, exported diagrams) and reading one means leaving the app — impossible when the
> daemon is a remote box reached over the relay, since the file is not on the browser's machine.
>
> **The design is grounded in measurement, not assumption.** Probed in headless Chromium on
> 2026-08-19 (parent on a real `https` origin, child `<iframe sandbox="allow-scripts">`, no
> `allow-same-origin`): child `location.origin` is `"null"`; `parent.document` and `localStorage`
> both throw `SecurityError`; a parent-created `blob:` URL **cannot** be fetched or `<img>`-loaded
> from inside the sandbox (`Failed to fetch`); `data:` subresources (img/script/stylesheet) all load;
> `srcdoc`'s `document.baseURI` is **the parent document's URL**; and an injected
> `<meta http-equiv="Content-Security-Policy">` blocks remote img/script/fetch while leaving inline
> and `data:` content working. Those five facts decide everything: `srcdoc` + `allow-scripts` for the
> document, `data:` (never object URLs) for assets in sprint-064, an injected `.invalid` `<base>` so
> an un-inlined relative ref fails cleanly instead of being answered by the SPA's history fallback,
> and a meta CSP as the network lever.
>
> **Isolation is not a nicety here.** The app's origin holds the daemon password and connection state
> in `localStorage` (`providers/kv-store.ts`) plus a live authenticated WebSocket, so a previewed
> document running in the app's origin would be a credential compromise. `allow-same-origin` is
> therefore banned outright — with `allow-scripts` it re-grants exactly that — and the token list
> lives in one frozen module constant with a guard test, because "just add `allow-same-origin` so the
> stylesheet loads" is precisely how this regresses later.
>
> **Remote loading is allowed by default — recorded product decision.** The common case is an
> agent-produced report pulling Plotly/Chart.js/Tailwind from a CDN, and friction there is worse than
> the residual risk, which the sandbox already bounds to "the document can reach the network", never
> to app state. Blocking is a per-tab toggle, not the default.
>
> **Two structural fixes ride along, because HTML is the first new viewer since molecule support and
> it hit both.** (a) The registry promises "one entry" and costs four edits across two directories;
> the fourth, `LIVE_REFRESH_KINDS` (`hooks/use-file-live-refresh.ts:23`), is defaulted silently when
> forgotten despite its own comment claiming an explicit choice is required — so registration
> collapses into one descriptor table with derived lookups and a required `liveRefresh` field.
> (b) `ViewerProps` is `{ path }` only, so no viewer can resolve a sibling file; that is already a
> live defect (`MarkdownFileViewer.tsx:61` renders `<Markdown>` with no `assetBase`, so relative
> images in a previewed `.md` never resolve) and would equally block HTML, so the contract gains
> `workspaceCwd` once, for both.
>
> **What is deliberately NOT done.** Molecule's separate tab-kind dispatch (`open-file-tab.ts` →
> `PANEL_BY_KIND.molecule`) stays as-is: folding it into the registry touches persisted tab
> identities (`reopen-client-tabs.ts`) and is unrelated risk. HTML goes through the registry, so it
> inherits `FilePanel`'s header, File/Diff toggle and live refresh for free — a third dispatch
> mechanism is exactly what this sprint exists to avoid. `svg` stays `image` (an `<img>`-rendered SVG
> executes no scripts; routing it here would be a security regression dressed as a feature). No
> protocol, server, persistence or test-infrastructure work; pure logic is unit-tested in the node
> environment and the component is verified in a real browser, per project convention.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Descriptor-driven viewer registry (`VIEWER_REGISTRY` with lazy component + extensions/mimePrefixes + **required** `liveRefresh`; `VIEWER_BY_KIND`, extension/MIME lookup and the live-refresh set all derived at module load) with `detectViewerKind`/`isMoleculeFile` outputs and precedence frozen (no new matching steps — basename matching stays molecule-only in `isMoleculeFile`) — `timeline/image-src.ts` uses `detectViewerKind` as its "is this an image?" gate, so the existing test expectations must pass unmodified; plus `ViewerProps.workspaceCwd` threaded from `FilePanel` and forwarded by `MarkdownFileViewer` to `<Markdown>`, fixing relative images in previewed markdown; new tests: no extension claimed twice, live-refresh set asserted by inclusion+exclusion (not exact equality, so task-003's `html` extends it without edits) | refactor | none | packages/web-client (viewer-registry + test, use-file-live-refresh, FilePanel, all five viewers); features/html-file-preview § Viewer descriptor registry, § Viewer props |
| task-002 | Shared file-source size ladder: `hooks/use-file-source.ts` composing `useFileRead` → `FileTooLargeError` → `useFileText` → terminal download-only state, keeping the existing pure tier selector as its decision core; `TextViewer` re-expressed on it with zero behavior change, `MarkdownFileViewer` switched onto it so a >5 MiB markdown file streams instead of rendering the string `file_too_large`. Needed by HTML specifically: coverage/benchmark reports routinely exceed the daemon's 5 MiB inline-read cap | refactor | none | packages/web-client (use-file-source, TextViewer, text-viewer-state + test, MarkdownFileViewer); features/html-file-preview § Source loading |
| task-003 | `html-sandbox.ts` (frozen `HTML_SANDBOX_TOKENS` = `["allow-scripts"]`, `HTML_PREVIEW_BLOCKING_CSP`, `PREVIEW_BASE_HREF`, `assembleHtmlPreview(source, { assets, blockRemote })` doing meta-CSP injection, `<base>` injection only when the source declares none, and an asset-substitution seam left inert for sprint-064) + guard test asserting `allow-same-origin`/`allow-top-navigation*`/`allow-popups` never appear; a measured fragment-anchor decision (in-page `#` links must scroll, not navigate the frame to the `.invalid` host); `HtmlViewer` rendering `<iframe sandbox srcDoc referrerPolicy="no-referrer" allow="">` with Preview/Source (`CodeView`), "Block remote resources" and Reload, `srcdoc` memoized so unrelated re-renders never reload the document; one registry descriptor (`html`/`htm`/`xhtml`, `liveRefresh: true`) | feature | task-001, task-002 | packages/web-client (html-sandbox + test, HtmlViewer + CSS, viewer-registry); features/html-file-preview § Preview document assembly, § Network policy, § Base-URL neutralization |
| task-004 | Docs sync + pre-ship verification: `packages/web-client/AGENTS.md` gains source-layout entries and two invariants — "HTML preview sandbox" (never `allow-same-origin` and why, no object URLs inside the sandbox, `srcdoc`'s base URL is the app's, CSP-as-network-policy with remote allowed by default) and "Adding a file viewer" (one descriptor entry, explicit `liveRefresh`, a new tab kind needs justification); `features/feature-panels-ui.md`'s file-preview section resynced to the real viewer set; then full gates from clean plus a browser matrix (three theme variants, split pane, markdown-with-relative-image, image/video/binary sanity, sandbox probe) recorded as observations | docs + test | task-001, task-002, task-003 | packages/web-client/AGENTS.md; features/feature-panels-ui, features/html-file-preview |

### sprint-064-html-preview-local-assets
> **What sprint-063 cannot reach.** The document renders; its neighbours do not. `./style.css`,
> `./app.js` and `./img/logo.png` resolve against sprint-063's injected `.invalid` base and fail, so
> a multi-file report previews unstyled — correct and safe, but not useful for the exact artifacts
> this feature exists to read.
>
> **`data:` is forced, not chosen.** The obvious fix — download each asset, `URL.createObjectURL`,
> rewrite the refs — cannot work: a sandboxed opaque-origin document cannot fetch a parent-created
> `blob:` URL (measured 2026-08-19, `Failed to fetch` / `<img>` error). `data:` subresources do load,
> including scripts and stylesheets, so inlining is the only mechanism available. MIME must be derived
> **client-side** from the extension: the daemon's `mimeHintForFile` (`files/file-explorer.ts:467-478`)
> has no `.html`/`.css`/`.js` entries and answers `application/octet-stream`, which browsers reject
> for stylesheets and classic scripts — and a newer client must work against an older daemon anyway.
>
> **Confinement is the security-relevant half.** With remote loading on by default, a document that
> names `../../../.ssh/id_rsa` and is fetched on its behalf could read the bytes back out of its own
> inlined `data:` URI and post them anywhere. So a candidate is **percent-decoded first** (once,
> non-throwing — encoded separators become real ones *before* any normalization), resolved against
> the document's directory, normalized with `collapseDotSegments`, rejected if any `.`/`..` segment
> survives, and then required under the confinement root by a segment-aware check (never a bare
> string prefix, which would accept a `/ws-evil` sibling of `/ws`). The root is the tab's workspace
> root — narrowed to the document's own directory when that root is the home directory itself
> (workspace-less tabs fall back to `cwd = "~"`, which would otherwise put `~/.ssh` *inside* the
> root). The decode-first order is load-bearing: normalize-then-decode lets
> `foo%2F..%2F..%2F..%2Fetc%2Fpasswd` pass as one opaque segment and decode back into a traversal.
> This gate is pure and exhaustively tested, including the percent-encoded spellings of both `..`
> and the separator.
>
> **Rewriting is best-effort presentation; the sandbox is the boundary.** That is what makes
> string-level attribute rewriting (rather than a DOM parse, unavailable in this package's node-only
> test environment) a legitimate choice: a missed ref degrades to exactly sprint-063's outcome. Caps
> (64 refs, 2 MiB each, 16 MiB total) plus a muted "N references not inlined" note keep a skip
> visible rather than silent.
>
> **Known limitations, recorded rather than papered over:** `@import` chains beyond one nested level,
> refs inside the document's own inline `<style>` blocks, and nested `<iframe src>` are not resolved;
> only the document is watched, so an edited stylesheet updates on Reload (per-asset watches would
> need N ref-counted subscriptions per preview). No daemon, protocol or persistence work.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pure `html-assets.ts`: `extractLocalAssetRefs` over the scanned attribute contexts (`link[rel=stylesheet][href]`, `script[src]`, `img[src]`/`img[srcset]`, `source[src]`/`source[srcset]`, `video[src]`/`video[poster]`, `audio[src]`), `confinementRoot` (home-narrowing rule) + `confineAssetRef` (percent-decode first → resolve against the doc dir → `collapseDotSegments` → reject surviving dot segments → segment-aware root check; reuses `href-resolution.ts`'s scheme detection and non-throwing decode but **not** its normalize-before-decode order, which is exploitable as a gate), `ASSET_LIMITS`, `mimeForAssetPath`, `dataUri`, `rewriteCssUrls`; plus `assembleHtmlPreview`'s substitution made real (attribute values only, never document text). Exhaustive node tests: quoting/case/attribute-order variants, `srcset` descriptors + a `data:`-URI substitution round-trip, dedupe, every skip reason, `..`/`%2e%2e`/`%2F`-separator traversal rejected, sibling-prefix root rejected, home-narrowing, entities matched as authored, cap arithmetic | feature | s063/task-003 | packages/web-client (html-assets + test, html-sandbox); features/html-file-preview § Local asset inlining |
| task-002 | Asset fetch orchestration + inlining: a framework-free loader over an injected byte-fetch (bounded parallelism, per-asset and total caps enforced as bytes arrive, one fetch per de-duplicated path, one nested `url()` pass per inlined stylesheet, per-ref failure isolation) driven from `HtmlViewer` by a query keyed on (path, memoized source hash) so assets refetch with the document and not on a toggle; transport is `transferFor(daemon).download` directly — `useFileDownload`'s per-path revoke-on-unmount object-URL ownership is the wrong shape, the same reason `use-inline-image` reached past it; single-load rule: with zero confined refs render immediately, otherwise hold until the bundle settles (an assetless intermediate `srcdoc` would reload the document and run its scripts twice) — individual failed/over-cap refs settle as skipped, never blocking the preview; skipped refs surface as a muted aggregated note | feature | task-001 | packages/web-client (html-asset-loader + test, HtmlViewer, rpc-keys); features/html-file-preview § Local asset inlining, § Error handling |
| task-003 | Fixture verification + docs sync: a multi-file fixture (`report.html` + `style.css` with a `url()` background + `app.js` + `img/logo.png`), a CDN variant, and a hostile variant naming `../../../.ssh/id_rsa`, `/etc/passwd` and the `%2F`-encoded spelling — recorded evidence that assets are `data:` (no `blob:` anywhere), that out-of-workspace refs produce **zero** download RPCs (daemon debug log as an independent witness beside the loader's counting fake), that inlined `data:` assets (stylesheet **and** script) still work under the blocking CSP (resolving the spec's per-directive `data:` TODO(verify)), that a home-rooted tab inlines same-directory assets only, and that the sandbox probe still fails to reach `parent.document`/`localStorage`; then AGENTS.md/spec/feature-panels-ui updates and full gates from clean | docs + test | task-001, task-002 | packages/web-client/AGENTS.md; features/html-file-preview, features/feature-panels-ui |

### sprint-065-provider-auth-ui
> **Prerequisite, stated plainly.** Sprint-055 is now **done** (protocol schemas, `PiAuthRuntime`
> seam, `ProviderAuthService`, RPC handlers + bootstrap wiring, and a live E2E run against a real
> daemon + real Pi all shipped and verified — see its `done/` task summaries). Every task here
> consumes that wire contract, so 055 had to run first; the numbering already encodes it. This
> sprint (the browser half) is now startable.
>
> **What it closes.** Sprint-054 gave `pi-studio auth login` to anyone with a shell on the daemon
> host. Sprint-055 exposes the same Pi engine over five RPC pairs. Neither helps the web-client user
> — especially over the relay to a headless box — who still has no way to configure a model provider,
> and whose first signal that nothing is configured is a failed turn. This sprint is the surface that
> makes the previous two reachable from a browser.
>
> **The SDK is an adapter, and it needs no new plumbing.** `DaemonClient` already exposes exactly the
> three seams required — `request(type, params, timeoutMs?)`, `onSessionMessage(handler)`,
> `hasFeature(flag)` — so the four facade methods (`listProviderAuth`, `loginProvider`,
> `logoutProvider`, `hasProviderAuthCapability`) are pure correlation logic on top of what exists,
> following the flat `listExtensionPacks`/`setExtensionPacks` precedent rather than a new handle class.
>
> **One ordering bug is designed out up front.** The daemon starts Pi's flow the moment it handles
> `provider_auth_login_request`, so an `auth_url` or `prompt` event can arrive *before* the login
> response carrying `flowId` is processed. The SDK therefore subscribes **first** and buffers until
> the flowId is known. Written the natural way — await the response, then subscribe — the first prompt
> is silently dropped and the dialog waits forever. It gets an explicit regression test.
>
> **Three questions the scope left open, settled by reading the code.** (a) There is **no settings
> screen and no router** in web-client: `routes/WorkspacePage.tsx` is one shell, and the only
> settings-like state (`theme/appearance-store.ts`) has no panel of its own, while
> `app-navigation-screens.md`'s `/settings/hosts/[serverId]/providers` is spec-only. So this sprint
> ships the **settings dialog shell itself** (user direction, 2026-08-20): a gear at the
> ConnectionBar's top-right opens a large `Dialog`-primitive modal with a category sidebar, Model
> Providers as the sole category — barely more work than a bare modal (no router, one lazy chunk),
> and it *is* the settings IA rather than something that migrates into one later; the gear is
> hidden without the `providerAuth` capability while every registered category is capability-gated,
> becoming unconditional once a capability-independent category (Appearance) ships. Building any
> further category here would be a second sprint wearing this one's name.
> (b) There is **no QR component** to reuse: `qrcode` appears only daemon/CLI-side for
> terminal rendering, so a small browser component wrapping `toDataURL` is new, with `qrcode` added as
> a **devDependency** because web-client ships no runtime deps — only its prebuilt `dist` — and Vite
> bundles it into the lazy chunk. (c) The nudge goes in `Timeline.tsx`'s existing empty-state branch
> using the `EmptyState` primitive; there is no app-wide banner pattern, and inventing one for this
> would be the largest visual change in a sprint that otherwise adds no chrome.
>
> **Why the dialog is two tasks.** Task-004 ships prompt inputs, the status region and terminal
> states — which is a complete, useful API-key login on its own. Task-005 then adds the OAuth
> presentation surface, whose defining constraint is concurrency: over the relay any localhost
> callback server binds on the *daemon* host and never sees the remote user's redirect, so Pi races
> `auth_url` against a `manual_code` prompt and cancels the prompt via `prompt_cancelled` if the
> callback wins. Both must be on screen together, which is exactly why task-002's reducer keeps the
> url and the prompt in state simultaneously.
>
> **Nothing is persisted client-side** — no secret, no flow state, nothing in `localStorage`; the only
> durable artifact is the daemon host's `auth.json`, owned by Pi. Flows die with the socket and are
> never resumed (a retry is cheap). Out of scope by decision: the settings IA itself, CLI `--host`
> remote login, and any credential display or editing.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | SDK: four `PiStudioClient` methods + local flow-event types and type guard (passthrough push family, no protocol schema) + flow correlation — **subscribe-before-request buffering**, prompt→`respond` bridging, `prompt_cancelled` rejecting the pending prompt, `opts.signal`→cancel, one active flow per client, disconnect settling `connection_lost`, stale-flow events dropped | feature | s055/t001-005 | packages/client (pistudio-client, index, pistudio-client.test — existing `makeScriptedDaemon()` harness); features/provider-auth-ui § Public Contract |
| task-002 | Pure `login-flow.ts` reducer: exhaustive over every event kind, `auth_url`-after-`prompt` keeping both live, `info` appends vs `progress` replaces, `prompt_cancelled` id-matched, `done` terminal; no callbacks or timers in state (the prompt resolver stays at the component boundary, which is what keeps this testable) | feature | task-001 | packages/web-client (features/provider-auth/login-flow + test, node-env, no jsdom); features/provider-auth-ui § Behavior & Algorithms |
| task-003 | **Settings dialog shell** (gear at ConnectionBar top-right → `Dialog`-primitive modal, category sidebar + content pane, local category registry) + **Model Providers** as the sole category: capability-gated (gear absent ⇒ zero RPCs), badges for stored key / oauth / `env: VAR` / unconfigured plus a distinct `"unknown"` state (a bounded-out `checkAuth` must never invite a re-login over a working credential), subscription tag + `oauthLoginLabel`, logout behind a confirm with the running-agent caution and `stillConfigured` reporting, shared query key, lazy-mounted | feature | task-001 | packages/web-client (features/settings/SettingsDialog + module.css, features/provider-auth/ModelProvidersPanel + module.css, features/connection/ConnectionBar, lib/connection/rpc-keys); features/provider-auth-ui § Web UI surface |
| task-004 | Login dialog core — masked `secret`, `text`/`manual_code`, `select` with descriptions, status region off reducer state, `done ok` → list invalidation + auto-close, `done !ok` → error + `Try again` starting a **fresh** flow, Cancel/Esc → abort → server-side cancel, disconnect rendered as error not hang. **API-key login works end-to-end after this task** | feature | task-001, task-002, task-003 | packages/web-client (features/provider-auth/LoginDialog + module.css); features/provider-auth-ui § Web UI surface |
| task-005 | OAuth presentation: new `QrCode` component over `qrcode`'s browser `toDataURL` (+ devDependency, lazy-chunk only), `auth_url` link + copy + QR + instructions, `device_code` with verification link and view-local countdown, all rendered **concurrently** with a live `manual_code` prompt; `prompt_cancelled` removes only the input | feature | task-004 | packages/web-client (features/provider-auth/QrCode + module.css, LoginDialog, package.json); features/provider-auth-ui § Web UI surface |
| task-006 | Onboarding nudge in `Timeline.tsx`'s empty state via `EmptyState`: shown only when connected + capability + zero `configured === true` providers (`"unknown"` suppresses it), sharing the panel's query key so one invalidation updates both surfaces with no reload; unchanged copy in every other case | feature | task-003 | packages/web-client (features/chat/Timeline, lib/connection/rpc-keys); features/provider-auth-ui § Web UI surface |
| task-007 | Live browser E2E (10 recorded steps: nudge → api-key login → `pi-studio auth status` on the host → **daemon-spawned agent turn on that credential** → OAuth manual path → Esc/button cancel observed server-side → mid-flow socket drop → logout incl. ambient env var → capability-less daemon emitting **zero** provider-auth frames → secret sweep across logs, frames, `localStorage` and DOM) **plus the relay-remote login** that CLI auth cannot serve; then docs sync | test + docs | task-001, task-002, task-003, task-004, task-005, task-006 | AGENTS.md (root, packages/client, packages/web-client); features/provider-auth-ui |

### sprint-066-extension-ui-rpc
> **What it closes.** The daemon has answered every Pi extension dialog with `{cancelled:true}` since
> the POC (`providers/pi/agent.ts:127-142`, a stub whose own comment says so) and silently dropped the
> five fire-and-forget methods through the same `return`. So `rpiv-todo` — installed by the daemon
> itself as a `core`-pack member — renders no panel, `rpiv-ask-user-question` asks nothing, and a
> permission-style `select` self-denies. This sprint is the server side only; a sibling scope owns the
> SDK and the browser surface.
>
> **Why not the permission family.** `tool-permissions.md` § Question-permission bridge anticipated
> routing dialogs through `agent_permission_request`, and that section is now marked SUPERSEDED.
> Verified: `PermissionService.requestPermission`/`cancelPending` have **zero** production callers
> (test-only) and Pi's `getPendingPermissions()` returns `[]` with `respondToPermission()` tracking
> nothing — so there was no pipeline to extend, only a choice between two greenfield shapes. The
> permission shape loses on four counts: half of Pi's surface is fire-and-forget (an unanswerable
> "permission" gates nothing), `setStatus`/`setWidget`/`setTitle` are *retained, clearable state*
> rather than events, permission vocabulary is decision-shaped where `input`/`editor` return free
> text, and mapping into it would put per-method knowledge in the daemon — the one thing this design
> forbids outside the Pi adapter.
>
> **Five findings from the source, each carried by a task rather than a footnote.** (a) Surface keys
> **must** be namespaced by method — Pi's docs use the *same* key for both kinds (`statusKey:"my-ext"`
> `rpc.md:1273`, `widgetKey:"my-ext"` `:1289`), so un-namespaced an extension's status tick silently
> deletes its own widget, which is precisely `rpiv-todo`'s panel (t002). (b) Clearing is protocol:
> `statusText`/`widgetLines` absent *clears* the entry (`:1278`,`:1295`), so without a `removed` flag
> every cleared surface is retained as a husk forever and served to reconnecting clients (t002+t003).
> (c) Wire ids are **daemon-minted** — `ProviderUiRequest.requestId` is provider-scoped by contract
> (Pi UUIDs, mock counters), so a daemon-global map keyed by it lets one agent's dialog shadow
> another's and routes an answer into the wrong process (t003). (d) The response body is deliberately
> passthrough, so `extension_ui_response` must stamp `id` **after** spreading it: `{id, ...response}`
> lets a client include `id` and answer dialog A while resolving dialog B (t002). (e) Attach rides a
> new `AgentManager.onSessionAttached` hook (`agent-manager.ts:145`) instead of the two
> `agent-service.ts` construction sites, because `spawnOrResumeSession` is a free function called from
> three separate deps objects and any future import path would silently skip attach (t004).
>
> **Two lifecycle rules are deliberately inverted from their nearest neighbours.** A client
> **disconnect must not cancel** a pending dialog — the opposite of `provider_auth`, because a question
> belongs to the *agent*, so a tab reload must not silently kill the turn; this family registers no
> `SessionSubscriptions` entry at all. And **interrupt touches nothing**: dialogs are not turn-scoped
> (`pi-background-tasks`, also `core`, raises them outside any turn and Pi's `interrupt` does not kill
> extensions) and surfaces are agent-lifetime state, so wiping them on Stop would destroy the very
> panel this sprint restores. Sweeps run only on archive/delete/re-attach.
>
> **Forward compatibility, stated honestly.** An unknown future *fire-and-forget* method passes
> through with zero changes. A future *dialog* method is the ceiling — Pi's wire carries no blocking
> marker — so it costs one adapter constant, and the unknown-method path logs at info so the situation
> is diagnosable instead of a silent hang. Registered in **both** bootstraps (unlike
> `provider-auth`/`file-watch`) because the mock provider is this family's designated producer and the
> dev daemon is mock-only. Nothing is persisted: pending dialogs and surfaces die with the daemon,
> correctly, since the Pi processes holding them die with it too.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol: two broadcast pushes + two RPC pairs + the three carried shapes, all `.passthrough()` with `payload: z.record(z.unknown())` for daemon-side opacity; `reason`/`error` as **open strings** (s057/t001's lesson, and the same trap that keeps `agentStatusEnum` closed to `awaiting_input`); `extensionUi` server feature + optional `supportsExtensionUi` capability | feature | none | packages/protocol (messages, client-capabilities, provider-manifest + tests); features/extension-ui-rpc § Public contract, § Registration style, § Capability flags |
| task-002 | Provider UI channel: optional `onUiRequest`/`respondToUi` on `AgentSession`, **replace** the auto-cancel stub with translation onto it, and the four Pi-only responsibilities — dialog-method constant, method-namespaced surface keys, clear-form→`removed`, envelope stamping after the body spread — plus a mock scripted emitter/recorder so the family is testable with no `pi` process | feature | task-001 | packages/server/src/agent (provider-contract, providers/pi/agent, providers/mock/mock-provider); features/extension-ui-rpc § Provider contract extension |
| task-003 | `AgentUiService`: daemon-minted wire ids over `(agentId, providerRequestId, session)`, pending map, surface retention **and deletion**, broadcast to all clients, first-answer-wins `respond` with an unconditional `finally` broadcast (a dead-stdin throw must not leave ghost dialogs), timeout expiry that never answers (Pi self-resolves, `rpc.md:1164`), and terminal-only sweeps incl. the leading sweep in `attach` that kills a forced respawn's undead entries | feature | task-001, task-002 | packages/server/src/agent/agent-ui/agent-ui-service + test (fake session, no Pi); features/extension-ui-rpc § Behavior & algorithms |
| task-004 | Make it live: optional `AgentManager.onSessionAttached` hook at the single `attachSession` choke point (throw-isolated), `agent-ui-rpc.ts` handlers with domain failures in `payload` (the router owns the only two `rpc_error` codes), and wiring in **both** bootstraps reusing each one's existing `manager.subscribe` fan-out for archive/delete sweeps | feature | task-003 | packages/server/src (agent-manager, agent-ui/agent-ui-rpc, daemon/bootstrap, daemon/dev-bootstrap); features/extension-ui-rpc § New/changed files, § Dev daemon |
| task-005 | MCP mirror (`list_pending_ui_requests`/`respond_to_ui_request`) so a parent agent can unblock a child's questionnaire — otherwise a deadlock in an orchestrated run; `unknown_ui_request` deliberately keeps MCP's own vocabulary (`unknown_permission`'s neighbour) rather than the WS side's `not_found` | feature | task-004 | packages/server/src/agent/mcp-server + daemon/bootstrap backend; features/extension-ui-rpc § MCP mirror |
| task-006 | Live E2E against a **real** `pi --mode rpc` (10 recorded steps: feature flag → `rpiv-ask-user-question` questionnaire answered over WS and completing → `rpiv-todo` surface rebuilt by a late-joining client from `agent_ui_list_request` alone → clear → interrupt-preserves → archive-sweeps → MCP parity → secret sweep across logs and frames → no daemon-authored response for any fire-and-forget method), closing the pre-attach-race open question either way; then docs sync | test + docs | task-001, task-002, task-003, task-004, task-005 | AGENTS.md (root, packages/protocol, packages/server); features/extension-ui-rpc § Acceptance criteria, § Open questions |

### sprint-067-extension-ui-sdk
> **What it closes.** Sprint-066's family has no consumer. `packages/client` carries no `agent_ui`
> surface at all, so the daemon retains and broadcasts a real extension dialog to zero listeners and
> the agent's turn blocks until Pi's own timeout — verified live in 066/t006, where every dialog
> across five real Pi turns sat `status: "running"` until a hand-driven `ws` client answered it. This
> sprint is the **non-rendering** half of the consumer: SDK surface, pure reducer, controller. The
> renderer (dialog components, status strip, widget blocks, attention badging, Esc-stack) is a
> sibling scope.
>
> **Why ship state with no UI.** Every genuinely difficult thing in this feature is state logic:
> rehydration ordering across a reconnect, first-answer-wins across multiple clients, a countdown
> displayed under cross-host clock skew, and safe handling of methods Pi has not invented yet. Tested
> here under Node — this repo's runner has no jsdom, so UI logic is split into pure `.ts` modules by
> convention anyway — the UI scope has no state decisions left to improvise. The honest cost is
> stated in the scope itself: **zero user-visible change**, infrastructure held for exactly one
> sprint, only worth doing if the UI scope follows promptly rather than parking.
>
> **Four findings from the source, each carried by a task rather than a footnote.** (a) The
> **error convention must split**: both responses carry `ok`/`error` inside `payload`, the hazard
> `ProviderAuthError` exists for — but `not_found` is the *expected* outcome of a broadcast model
> when another client answers first, so `respondToUi` **returns** it while `listAgentUi` **throws**
> (t001). And it is forwarded **verbatim**: the daemon returns `not_found` for answered-elsewhere, a
> bogus id and an already-swept agent alike, so relabeling it `already_resolved` would assert
> knowledge the client does not have. (b) Rehydration is **replace/discard/apply**, not
> "snapshot then drain": ordered delivery means the snapshot postdates every queued broadcast, and
> surfaces are last-write-wins on `(agentId, surfaceKey)` and **not** deduped by `requestId` (each
> upsert carries a fresh id), so draining an older queued upsert would silently roll a widget back
> until the extension's next update — while queued *transients* appear in no snapshot and must apply
> exactly once (t002+t003). No tombstones: a `resolved` for an unknown id is a plain no-op, and the
> race that would need bookkeeping is unconstructible from an ordered socket. (c) `answerable` is a
> **one-way door** unless the snapshot resets it — `disconnected` sets it `false` and nothing else
> sets it back, so the first network blip would permanently disable every dialog; and because only a
> snapshot re-enables them, **reconnect detection belongs to the controller** rather than being
> consumer-optional, which the existing public `get connection()` seam already allows with no new
> facade method (t002+t003). (d) **Surface pruning must be client-side**: on archive/delete the
> daemon broadcasts `agent_ui_resolved` per dialog but sweeps surfaces with a bare
> `surfaces.delete(agentId)` and **no broadcast**, so a connected client that never re-snapshots
> would keep an archived agent's status strip and widgets forever (t002+t003). The feed for that
> pruning is the **`agent_archived`/`agent_deleted`** session messages, **not** `onAgentUpdate`:
> `archiveAgent`/`deleteAgent` call `broadcastArchived`/`broadcastDeleted` exclusively and never the
> `agent_update`-emitting path, so a pruner on `onAgentUpdate` would never fire — and would fail
> *partially*, since dialogs still clear via `agent_ui_resolved` and only surfaces would leak. Hence
> two new exported guards (`isAgentArchived`/`isAgentDeleted`) consumed through
> `connection.onSessionMessage`, the established convention for message types with no facade method,
> and a regression-lock test asserting an `agent_update` prunes nothing.
>
> **No method table, anywhere in the routing path.** Classification is by wire predicate alone
> (`expectsResponse` → dialog, `surfaceKey` (+`removed`) → surface, otherwise → transient), because a
> flat `method → handler` map cannot express `set_editor_text` (mutates a composer, renders nothing)
> and offers no safe default for unknown methods. That is precisely what makes an unknown **future
> dialog** still enter `pending` and stay answerable instead of wedging a turn — and it is why the
> entry carries **no** `unknown`/`fallback` flag: such a flag would require the very table the rule
> forbids, so "unknown" is a render-time fact (a registry miss) and, for logging, the signal is a
> transient that produced zero effects. Timeouts are **displayed, never acted on**: Pi auto-resolves
> and its docs say the client need not track them, so two clients running independent expiry logic
> would diverge from each other and from the agent.
>
> **Where the E2E can legally live, verified rather than assumed.** `client` and `server` have **no**
> dependency edge in either direction, so neither can host a test needing both; `cli` is the only
> package that already depends on both and already declares tsconfig references to both, so the test
> goes there at the cost of **zero** new edges (the alternative, a `server → client` devDependency,
> would invert the documented build layering for one file). It needs exactly one prerequisite: the
> daemon barrel re-exports only `bootstrap.js` while server's `exports` map allows the root subpath
> only, so `startDevDaemon` is currently unreachable from outside the package — one line (t004).
> Real Pi covers the **dialog path only**, deliberately: 066/t006 established that `rpiv-todo`'s
> widget and `pi-powerline-footer`'s footer use Pi's TUI-only `ctx.ui.custom(...)`/factory forms and
> never reach RPC mode at all, so surface rehydration is proven against the mock provider rather than
> chasing a live observation that cannot exist in this Pi version.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | SDK surface on `PiStudioClient`: two broadcast subscriptions (`meta.receivedAt` a **local** clock reading, deliberately unlike `AgentStreamEventMeta`'s daemon `timestamp`/`seq`, because skew is the whole point), two RPCs with the split error convention, `AgentUiError`, **four** guards (the two `agent_ui_*` pushes plus `isAgentArchived`/`isAgentDeleted` for t003's pruning feed), and `extensionUiAvailable()` — **not** named `supportsExtensionUi()`, which is already a *provider* capability flag with different meaning | feature | none | packages/client (pistudio-client + test); features/extension-ui-client-sdk § Public contract, § Capability gating, § Error convention |
| task-002 | `agent-ui-state.ts`: pure reducer + selectors — predicate routing, composite `(agentId, surfaceKey)` keying (a key is only unique *within* an agent), wholesale snapshot replacement resetting `answerable`, `disconnected`, `agent_removed`, effects returned never performed, `remainingMs` accepting `wireTimestampSchema`'s number-or-ISO `createdAt` and **nothing** expiring on timeout | feature | task-001 | packages/client (agent-ui-state + test, Node/no jsdom); features/extension-ui-client-sdk § Pure state module, § Routing taxonomy, § Timeout display, § Unknown methods |
| task-003 | `agent-ui-controller.ts`: subscribe-then-list with a generation guard, queue drained as **discard dialogs/surfaces, apply transients**, automatic reconnect resync over the existing `get connection()` seam, `agent_removed` fed from the `agent_archived`/`agent_deleted` messages via `connection.onSessionMessage` (**never** `onAgentUpdate`, which cannot fire for an archive), inert under a missing capability flag (re-checked per reconnect), no optimistic respond, once-per-method unknown reporting off the zero-effects signal | feature | task-001, task-002 | packages/client (agent-ui-controller + test, scripted transport incl. `drop`); features/extension-ui-client-sdk § Controller, § Rehydration, § Disconnect, § Agent lifecycle |
| task-004 | E2E against a **real** dev daemon over a real socket, hosted in `cli` (the only package depending on both client and server) after one barrel line makes `startDevDaemon` reachable: answer round-trip asserted at the *provider*, first-answer-wins across two clients, late-joiner rebuilt from the snapshot alone, consumer-free reconnect resync, clear-by-omission, archive pruning; then a real-`pi` dialog smoke (surfaces impossible per 066/t006) and docs sync | test + docs | task-001, task-002, task-003 | packages/cli (new e2e), packages/server (daemon barrel), AGENTS.md (client, root), PLAN.md; features/extension-ui-client-sdk § Acceptance criteria |

### sprint-068-extension-ui-dialogs
> **What it closes.** Two sprints of infrastructure with zero user-visible output. s066 made the
> daemon forward Pi's extension UI, s067 made a client able to hold and answer it, and an interactive
> extension *still* blocks a turn with a blank transcript. This sprint renders the dialog half: four
> kinds plus the unrecognised-method card, their lifecycle, concurrency, and the keyboard. The visual
> authority is `swe/UI design/redesign 0.1.0/Extension Dialogs Visual Spec.html` (§ 00–§ 07, § 12,
> § 13) — a mock-accurate spec whose own § 00 records the wire payloads, so a divergence from it is a
> bug rather than an interpretation.
>
> **Verification is inverted from the usual sprint, deliberately.** Visual sign-off belongs to the
> **user** (direction, 2026-08-21): implementers own the automated gates and must produce a named
> trigger recipe plus an expected result, and t009 collects the whole matrix into one ordered pass.
> That makes t001 a prerequisite rather than a convenience — nothing in a running daemon can raise a
> dialog today (`emitUiRequest` is reachable only by casting a session in-process), and the one real
> extension that works emits `select`/`input` alone, so most of § 03–§ 07 and § 12 is otherwise
> unobservable. The same split explains why so much lands in pure modules: this repo's runner has no
> jsdom, so every *decision* the card makes — outcome copy, option layout, prompt normalization,
> whether a deadline may be drawn — is tested under Node (t004) and the components stay thin.
>
> **Three findings that would each have surfaced as a bug rather than a question.** (a) `createAgent`
> blocks on the entire first turn, dialogs included: s067/t004 deadlocked on exactly this and escaped
> by firing without awaiting and correlating on the `initializing` broadcast. If the create path gates
> rendering on that promise, a dialog raised during a new session's first turn is unanswerable and the
> turn cannot complete — an unrecoverable state for the user, hit in the case a *new* user meets first
> (t002). (b) **No extension name is on the wire at all.** `extension_ui_request` carries
> `type`/`id`/`method` plus method fields, `extensionPath` exists only on `extension_error`, and RPC
> mode builds **one** UI context shared by every extension (`rpc-mode.js`'s zero-argument factory,
> bound once per session), so identity is gone before emission and cannot be inferred downstream —
> dialogs carry no key, and only `statusKey`/`widgetKey` exist for surfaces. § 00 therefore fixes the
> presentation as method-only and the spec was revised across five sections rather than designing
> around a field that may never arrive. (c) Cards are **not** timeline rows and must never become
> them: the server keeps UI requests out of the append-only timeline on purpose, so they are composed
> into the virtualizer after the last persisted row, ordered by the SDK's comparator (shared between
> pending and resolved so a card cannot jump when it collapses), with snapshot-recovered entries
> identified by an absent `receivedAt` — no new state, and no local re-sort.
>
> **What it deliberately does not do.** No attention badging, so a dialog in a background session is
> invisible until that session is opened — accepted for one sprint, closed by s069. No `notify` or
> `set_editor_text` handling: the controller emits those effects and this sprint ignores them with a
> comment, which is the status quo (nothing renders them today) but must read as a decision, not an
> oversight. No retained surfaces (a later sprint — 070 was taken by the thinking-level selector).
> And no destructive `confirm` variant, because nothing on the
> wire flags an action destructive — § 03 withdrew it rather than inventing a heuristic.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Browser-reachable scripted dialog trigger in the **mock provider** — a pure `parseUiScript` plus prompt recipes (`#ui select:9`, `select:empty`, `input:multiline`, `<method> timeout=N`, `multi n`, `help`) covering every state the real extension cannot produce, echoing the answer the provider received so a visual check proves the round trip and not just the card vanishing; payload keys match § 00 exactly, and `timeout=` is rejected on `editor` (Pi's one dialog with no timeout support) | test | none | packages/server (mock provider + ui-script & test); visual spec § 00, § 03, § 12 |
| task-002 | First-turn reachability, re-grounded during review: the web-client **never** creates with an `initialPrompt` (deferred-draft `ensureMaterialized`, synchronous tab render, first prompt via `agent().send()` with a swallowed rejection), so the s067 createAgent deadlock cannot occur here — the unverified hazard is one seam over: what `send()`'s promise gates when a dialog-blocked turn outlives `rpcTimeoutMs` (spurious error, composer lockup, duplicate send). Investigate-then-act, regression lock either way, genuine send failures still surfaced | bugfix | task-001 | packages/web-client (stores/materialize, stores/tab-store, features/chat Composer); s067/t004 summary; visual spec § 06 |
| task-003 | Controller lifetime + React distribution: one `AgentUiController` per client (created only when `extensionUiAvailable()`), disposed on disconnect/client change, per-agent selectors with stable identity, `respondToUi`'s `{ ok:false, reason }` passed through intact; capability-absent ⇒ zero `agent_ui_*` frames; effects and surfaces explicitly **not** consumed | feature | none | packages/web-client (features/agent-ui store + test); features/extension-ui-client-sdk § Controller, § Capability gating |
| task-004 | The card's decisions as four pure, Node-tested modules: `outcome-line` (verbatim unknown reasons, and **never** a typed value for `input`/`editor`), `option-layout` (stack-by-default, no ordinals — real extensions self-number and the wire answer is the option string), `prompt-text` (`\n` hard breaks, collapsed blank runs, `[Color]` verbatim), `deadline` (approximate for snapshot-recovered, expires nothing) | feature | none | packages/web-client (features/agent-ui pure modules + tests); visual spec § 02–§ 05, § 12 |
| task-005 | Pending cards: `select`/`confirm`/`input`/`editor`, the unrecognised-method card (raw payload verbatim, Cancel-only — dropping it wedges the turn) and empty options, in the existing `RowShell` gutter/disc/connector language, composed into the virtualizer without breaking `anchorTo:"end"`/bottom-anchor; tokens only, reduced-motion honoured, no optimistic update | feature | task-003, task-004 | packages/web-client (features/agent-ui components, features/chat Timeline); visual spec § 01–§ 03, § 05, § 12, § 13 |
| task-006 | Lifecycle: in-flight spinner on the pressed control from `submitting`/`submittedAnswer`, resolution collapsing **in place** with the § 04 outcome (identical whether answered here, elsewhere, cancelled or timed out), and the greyed non-answerable card that survives a disconnect and re-enables on reconnect; resolved cards live-session-only, bounded at 50/agent, evicted silently | feature | task-005 | packages/web-client (features/agent-ui); visual spec § 04, § 05, § 13 |
| task-007 | Several at once: pending+resolved merged on the SDK's shared comparator so a card never moves when it resolves, the recovered marker driven by an absent `receivedAt`, and the § 06 bounded stack with an accurate counter — plus the explicit ban on any question-history/timestamp/filter affordance | feature | task-006 | packages/web-client (features/agent-ui + pure list builder & test); visual spec § 06; features/extension-ui-rpc § Concurrency |
| task-008 | Keyboard ownership between card and composer: a card claims Enter/Esc **only** while focused, two-step Esc (arming is required because dismissal sends a real answer to a blocked extension), per-kind hint line, the editor's newline/chord exception, tab order ahead of the composer, and composer stand-down — with regression checks that no-card-pending behavior is byte-for-byte today's | feature | task-006 | packages/web-client (features/agent-ui, features/chat Composer, use-shortcuts); visual spec § 02, § 07 |
| task-009 | Sprint close: the consolidated user sign-off matrix (every kind, threshold, state, outcome and key, each naming a t001 recipe), one real-`pi` pass with `@juicesharp/rpiv-ask-user-question` for payload fidelity, four filed spec corrections (§ 08's row-tint self-contradiction — blocking for s069; § 01's now-incomplete palette table; two wrong cross-references; § 00's phantom `editor` timeout), and docs | docs | task-001…task-008 | packages/web-client/AGENTS.md, root AGENTS.md, PLAN.md; features/extension-ui-client-sdk § Acceptance criteria |

### sprint-069-extension-ui-attention
> **What it closes.** s068 puts a question card in the transcript, but only the transcript you are
> looking at: a dialog raised in any other session or background tab is invisible while its agent
> stays blocked. s068 accepted that for exactly one sprint; this is the sprint. § 08 renders the same
> pending-question state on four surfaces (session row, collapsed workspace header, pane tab strip,
> and an `aria-live` region), and § 11 adds the two fire-and-forget methods that touch the user
> directly — `notify` and `set_editor_text` — by consuming the `AgentUiEffect`s s068 deliberately
> ignored with a comment.
>
> **The sidebar half is largely pre-seamed, and the spec knows it.** § 08 is written as a
> reconciliation rather than a new design: where rev 1 diverged from the 0.1.0 handoff spec, the
> shared component wins — the shipped 8px `StatusDot` (rev 1's 7px is called a mismatch and
> corrected), the "needs input" text label survives, the workspace dot appears only while collapsed
> with no inset glow, and the pulse is demoted to a **local modifier** so no other status gains
> motion. `ui/status-dot.ts` already maps `waiting → statusWarning` and exports
> `STATUS_DOT_SIZE = 8`; `features/workspace/tab-attention.ts` already exists; and
> `session-presentation.ts`'s `workspaceAttentionDot` carries a comment naming this exact gap
> ("needs-input unsourceable in this client"). s068's store is the missing feed, so most of t001–t004
> is wiring a documented hole shut rather than inventing chrome.
>
> **The finding that resized the sprint: this app has no toast UI.** `ui/toast.ts` is a complete
> *logic* module — `ToastVariant`, `ToastOptions`, `ToastEntry`, `buildToastEntry`, `copiedToast`,
> `errorToast`, and a `remainingMs` that already accounts for hover-pause — with **zero importers**,
> and there is no host, store, viewport or any component named `Toast*`/`Snackbar*`/`Notification*`
> anywhere in `features/`, `routes/` or `components/`. `features/ui-components.md` § Feedback
> specifies the viewport (top-anchored, portalled into the overlay root, opacity + slide, hover-pause,
> variants) and it was never built. So § 11's `notify` means shipping the toast **surface**, and t005
> builds it to the catalog contract — `copied()`/`error()` must work even though nothing calls them
> yet — rather than shaping a one-caller widget around this feature. It lands ahead of its only
> consumer for that reason, and it makes toasts app-wide from the moment it merges, which t009's pass
> explicitly covers.
>
> **Two smaller decisions carried by tasks rather than footnotes.** (a) `attentionReason` gains a real
> `"question"` member instead of reusing `"permission"`: `features/extension-ui-rpc.md` spends its
> opening argument on why an extension question is *not* a tool permission, and reusing the enum here
> would make a future permission surface unable to distinguish them. (b) `set_editor_text` always
> replaces the composer draft — that is the SDK's settled behavior, not negotiable here — so § 11's
> border flash, note and caret placement exist to make an otherwise silent clobber legible, and the
> background-pane case defers the flash until that pane is next visible so the feedback is actually
> seen, once. The likeliest defect is routing by *focus* instead of by session, which looks correct
> until two panes are open; t007 verifies it side by side.
>
> **Inherited open question, resolved rather than blocked.** s068/t009 filed § 08's self-contradiction
> with the designer: the section banner says "no row tint for needs-input (tints stay reserved for the
> failed state)" and § 01 disclaims a session-row tint, while § 08's own `Row fill` entry specifies a
> `statusWarning` 10% wash. t001 ships the 2px accent bar (both documents agree on it) and, absent an
> answer, omits the wash — matching the banner and § 01 — recording the decision so a later answer can
> be applied deliberately instead of the sprint stalling on one line.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Session row carries needs-input: the row's status line swaps to the 8px `statusWarning` dot + `needs input` label (**beating** a running spinner), a 2px accent bar that survives selection tint, clearing on resolution but **not** on merely opening the session, and a real `attentionReason: "question"` distinct from `"permission"` | feature | none | packages/web-client (features/sessions, ui/status-dot); visual spec § 08; handoff spec § 03 |
| task-002 | `StatusDot` `.pulse` as an opt-in modifier — box-shadow ring only (4px, `statusWarning` 55% → transparent, 1.8s), nothing moves or resizes, default rendering untouched so no other status gains motion, static under reduced motion | feature | task-001 | packages/web-client (components/primitives StatusDot); visual spec § 08 Pulse, § 13 |
| task-003 | Collapsed workspace header dot: `workspaceAttentionDot` gains needs-input as a source (closing its own "unsourceable" comment), rendered after the name and before the neutral count pill **only** while collapsed, with a counted accessible name — and a documented precedence when a group holds both a failed session and a pending question | feature | task-001 | packages/web-client (features/sessions); visual spec § 08; handoff spec § 03 |
| task-004 | Pane tab strip dot before the `×` on **inactive** tabs only, fed through the existing `tab-attention.ts`, with the tight-strip concession order fixed: label ellipsises first, then the dot replaces the `×` — close stays available via a **minimal per-tab context menu this task builds** (right-click, Close, `SessionContextMenu` pattern; § 08 assumes one but s061's docs mark it unimplemented) — verified against the flex-shrink regression s061 fixed | feature | task-001 | packages/web-client (features/workspace); visual spec § 08; handoff spec § 07 |
| task-005 | **Build the toast host** — the primitive `ui-components.md` § Feedback specified and nobody implemented: store + single top-anchored portalled viewport over `toast.ts`'s existing logic, hover-pause, sticky, Esc joining the existing precedence, plus the new `warning` variant and its rail; `copied()`/`error()` work despite having no callers yet | feature | none | packages/web-client (ui/toast, components/primitives, app shell); features/ui-components § Feedback; visual spec § 01, § 11, § 13 |
| task-006 | Effect-routing seam (one place, exactly-once, unknown kinds ignored) + `notify` toasts: the SDK effect's `level` maps onto the host's variants with unrecognised ⇒ `info` (absence already normalized to `info` by `agent-ui-state.ts`, confirming s067/t002's open judgment call), message-only in the active session vs a session-name locator for a background one — no extension name exists (§ 00) — with § 11's explicit dwells: info 4s, warning 6s, error sticky until dismissed | feature | task-005 | packages/web-client (features/agent-ui, mock `#ui` grammar); visual spec § 00, § 01, § 11 |
| task-007 | `set_editor_text`: replace the **target session's** draft (not the focused one) — building the per-session draft seam first, since the draft is component-local `useState` in `Composer.tsx` today — § 11 border flash + note + end-caret so the clobber is legible (*Your draft was replaced* / *Your message was filled in* over an empty draft), background pane gets **no flash**, only the note deferred to next reveal and fired once, reduced-motion hold, and no focus stolen from an armed s068 card | feature | task-006 | packages/web-client (features/chat Composer, features/agent-ui); visual spec § 11, § 13 |
| task-008 | Announcements: one `aria-live="polite"` region, a pure module producing all seven § 08 strings (active-session prompt, other-session locator, count form, answered/dismissed/expired/no-longer-pending), **never** announcing absence, never a typed value, never an extension name — plus `role="group"` naming on the card, the ASK badge hidden from the a11y tree, and the § 11 announcements (`notify` per level politeness with background locator; background `set_editor_text` as *Draft replaced in \<session\>*) | feature | task-001, task-006 | packages/web-client (features/agent-ui, features/sessions); visual spec § 04, § 08, § 11 |
| task-009 | Sprint close: the user sign-off matrix, an explicit **cross-surface** consistency pass (same dot, same clearing trigger, pulse and accessible name on all three surfaces — the one requirement no single task owns), docs across web-client/root AGENTS.md and `ui-components.md` § Feedback (the toast entry stops being aspirational), and confirmation of how the § 08 wash question was resolved | docs | task-001…task-008 | packages/web-client/AGENTS.md, root AGENTS.md, features/ui-components.md, PLAN.md |

### sprint-070-thinking-level-selector
> **What it ships.** A thinking-level selector in the composer (the "Thinking | brain-icon badge →
> levels combobox" row `features/composer-ui.md`'s controls table has specified since sprint-015),
> with the level persisted per session — surviving page reloads, daemon restarts, and session
> resumes — and converging across every connected client. Scope: the new
> `features/thinking-level-selector.md`, written from **verified** Pi RPC behavior (dist source +
> live checks), not docs alone.
>
> **The bug it fixes on the way in.** `AgentSession.setThinkingOption?` is declared
> (`provider-contract.ts:227`) and called via `?.` (`session-operations.ts:163`) but implemented by
> **nobody** — `update_agent_request` with `thinkingOptionId`, and therefore
> `pi-studio agent update --thinking`, persists config and silently applies nothing. Task-001 makes
> it real; task-003 routes the update path through the same helper as the new dedicated RPC so the
> two write paths cannot diverge.
>
> **Three verified findings drive the design.** (a) `set_model`'s response is the bare Model
> object — NO `thinkingLevel` (only `cycle_model`'s response carries one) — yet a model switch is
> exactly when Pi clamps the level; the Pi adapter therefore re-reads `get_state` after every
> switch, and the daemon persists + broadcasts the **effective** level (clamp write-back), never
> the requested one. Without it: pin `max`, switch to a non-reasoning model → record says `max`,
> truth is `off`, dead-session `list_agents` lies. (b) `get_available_models` returns raw full
> Model objects (`modelRuntime.getAvailableSnapshot()`) including `reasoning` +
> `thinkingLevelMap`, which the daemon's `listModels` mapping currently discards — so draft-time
> level discovery is a lookup in the model list the web client **already fetches and caches**
> (zero new spawns; the earlier transient-spawn+cache design was reviewed out as unnecessary). The
> 11-line derivation mirrors pi-ai's `getSupportedThinkingLevels` (not importable: nested
> transitive dep) and any drift self-corrects at set time because Pi clamps authoritatively.
> (c) Replay order is model THEN thinking — Pi clamps thinking against the model, so
> thinking-first is overwritten; `spawnOrResumeSession` encodes the order, and skips the replay
> entirely when `config.thinkingOptionId` is unset rather than clobbering Pi's own
> JSONL-restored level.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pi provider: `set_thinking_level`/`get_available_thinking_levels`/`get_state.thinkingLevel` wired into `setThinkingOption`/`listThinkingLevels`/`discoverState`/`getRuntimeInfo`; **`get_state` re-read after `setProviderModel`** (set_model's response lacks the level); `listModels` carries per-model `reasoning` + derived `thinkingLevels`; mock provider static equivalents | feature | none | packages/server (agent/providers/pi, mock, provider-contract); features/thinking-level-selector § Ground truth |
| task-002 | Protocol schemas + `agent_set_thinking_request/response` (draft-pin branch mirroring `handleSetModel`'s, effective-level response) + `agent_thinking_levels_request/response` (live sessions) + `thinkingLevels` feature flag + `persistThinking`; registered in bootstrap AND dev-bootstrap | feature | task-001 | packages/protocol; packages/server (slash-command-operations, daemon bootstraps); features/thinking-level-selector § Public contract |
| task-003 | Persistence chain: replay in `spawnOrResumeSession` (after model, skipped when unset), clamp write-back + broadcast on `handleSetModel`/`handleCycleModel`, `handleUpdate`'s thinking branch routed through the same helper, `list_agents` projects `thinkingLevel` (live wins over pinned), `resolve_default_model` returns the default level its `--no-session get_state` already receives | feature | task-002 | packages/server (agent-service, session-operations, slash-command-operations, bootstraps); features/thinking-level-selector § Persistence chain |
| task-004 | Client SDK: `agent(id).setThinking(level)` / `.listThinkingLevels()` typed facades; `ProviderModel.reasoning/thinkingLevels` + `ResolveDefaultModelResponse.thinkingLevel` typing; scripted-daemon fixtures | feature | task-002, task-003 | packages/client (pistudio-client, test-support); features/thinking-level-selector § Public contract |
| task-005 | Web-client: `ThinkingMenu` (brain icon, ≤7 rows, checkmark, no search, `MenuContent`/`MenuItem`) mounted immediately after `ModelMenu` (user-pinned placement); `session-store.thinkingLevel` + restore/broadcast seeding; live levels keyed `[agentId, model]` so a model change refetches; draft levels from the cached model catalogue; optimistic pick writing the effective response back | feature | task-003, task-004 | packages/web-client (features/chat, stores, hooks); features/thinking-level-selector § Web-client; features/composer-ui § toolbar controls |
| task-006 | Sprint close: live E2E matrix (real daemon + real `pi` + browser — reload, daemon restart + resume, clamp-on-model-switch converging in a second window, draft pick surviving to first send, the CLI `--thinking` bug demonstrably fixed), full root gates, spec TODO(verify) resolved, docs across root/server/client/web-client/protocol/cli AGENTS.md + PLAN.md | docs | task-001…task-005 | AGENTS.md (all touched packages); features/thinking-level-selector § Acceptance criteria |

### sprint-071-conversation-fork-daemon
> **What it ships.** The **daemon half** of `features/conversation-fork.md`: a successful fork now
> resyncs the daemon's in-memory timeline to the new branched session file and tells every connected
> client to refetch, so a fork stops leaving every transcript on the abandoned branch. No web-client
> work — that is sprint-072.
>
> **Why nothing was broken until now.** Sprint-037 shipped the fork RPCs end to end
> (`agent_fork_request`/`agent_fork_messages_request` registered in **both** bootstraps,
> `PiAgentSession.fork()`'s `refreshSessionFile()` re-read, `AgentManager.persistSessionHandle` so
> `persistence.nativeHandle` follows the branch, protocol schemas, and tested SDK facades) — and
> **nothing consumes them**. The resync gap is real but unhit; a fork UI makes fixing it mandatory.
>
> **No truncation math anywhere.** `AgentClient.hydrateTimeline(handle)` already rebuilds a complete
> `TimelineRow[]` from whatever JSONL the handle points at, which post-fork *is* the forked branch —
> the same path `timeline-rpc.ts` uses for restarted daemons. The new surface is therefore one
> unconditional-replace entry point rather than a truncation algorithm, and the **guard is "the
> native handle changed", not "rows are non-empty"**: that is what makes a fork to before the first
> user message still reset (a legitimately near-empty branch) while the mock provider's inert stub
> fork — which rebinds nothing — leaves the dev daemon's timeline untouched, with no
> `provider === "pi"` check anywhere.
>
> **It also clears the surface it supersedes.** `registerRewindHandler` (`rewind-rpc.ts`,
> sprint-015) is never called from either bootstrap, yet every `SERVER_FEATURES` key is advertised
> `true` — so `features.rewind` has always been a lie, and its conversation mode truncated only the
> daemon timeline while the `pi` process kept remembering the "rewound" turns. Task-001 deletes it
> plus `truncateBeforeMessage` (its only caller), and keeps the `agent.rewind.*` schemas and
> `supportsRewind*` manifest flags — both append-only.
>
> **Status:** COMPLETE — all 4 tasks done. Full workspace `build`/`typecheck`/`lint`/`vitest run`
> green. See `done/*-summary.md` for what each task actually shipped.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Remove the dead rewind surface: delete `rewind-rpc.ts` + its test and `AgentTimelineStore.truncateBeforeMessage`; drop `rewind` from `SERVER_FEATURES` + COMPAT + `client-capabilities.test.ts`; **keep** `agent.rewind.*` schemas and `supportsRewind*` manifest flags (append-only) | refactor | none | packages/server (agent), packages/protocol (client-capabilities); features/conversation-fork § Relationship to the rewind RPC |
| task-002 | `agent-service.resetTimeline(agentId, rows)` — unconditional replace (vs `seedTimeline`'s no-op-if-exists), empty `rows` legitimate, `startTurn` continuing from the hydrated max epoch; `forkTimelineSync` added to `SERVER_FEATURES` + COMPAT | feature | task-001 | packages/server (agent-service, timeline-store), packages/protocol; features/conversation-fork § New daemon-internal surface, § New server feature flag |
| task-003 | `handleFork` post-fork resync: handle-change guard → `hydrateTimeline` → `resetTimeline` → `agent_timeline_reset` broadcast to every active session (incl. relay; `terminals_update` convention, local type guard, **not** a `messages.ts` union member); RPC response sent after reset+broadcast | feature | task-002 | packages/server (slash-command-operations); features/conversation-fork § Daemon: post-fork resync, § New broadcast |
| task-004 | Sprint close: full root gates; docs across server/protocol/root AGENTS.md (`resetTimeline`, `handleFork` resync, `agent_timeline_reset` push family, flag added + `rewind` removed) + PLAN.md; resolve the `persistSessionHandle` pre/post-handle TODO(verify) | docs | task-001…task-003 | AGENTS.md (server, protocol, root); features/conversation-fork § Acceptance criteria |

### sprint-072-conversation-fork-ui
> **What it ships.** The **web-client half**: a hover fork affordance on user rows, one dialog with
> two steps (confirm + "Fork from…" picker), composer prefill, and multi-client convergence — the
> part users actually touch. Consumes sprint-071's `forkTimelineSync` flag and `agent_timeline_reset`
> broadcast; adds no protocol messages of its own.
>
> **Correlation is ordinal, never id-based — and verified before it acts.** Live `user_message` rows
> carry `messageId` = the client-minted `clientMessageId` echo (`row-model.ts`) while Pi's `entryId`
> is its own JSONL entry id: **disjoint id spaces that nothing correlates today**. So the clicked
> row's index among *confirmed* user rows indexes `get_fork_messages`' chronological list — and
> because that is positional, the confirm dialog **displays the matched entry's own text** and the
> code compares it (whitespace-normalized) against the clicked row before forking. Out of range or
> mismatched ⇒ open the picker instead. Nothing unverified is ever forked.
>
> **Convergence has exactly one path.** The RPC response only closes the dialog and prefills the
> composer; the transcript refresh rides the broadcast for **every** client including the requester,
> so a second browser window, a relay-connected phone and the initiating tab converge through the
> same handler, with no bespoke requester path to drift. Post-fork rows carry fresh epoch/seq
> numbering, so a reset means "drop rows **and** cursors, refetch from scratch, page to completion",
> never a tail-sync.
>
> **The visual authority is split by concern.** `swe/UI design/fork-rewind-ui-specs/Fork Conversation
> Visual Spec - <Part>.dc.html` (index + 6 parts, § 00–§ 14 stable) — each task names the part it
> builds against. One correction rides along: § 08's "this message is kept" premise is **wrong** in
> three places (the label, the AFTER frame, the RULES line) — `position: "before"` sets
> `targetLeafId = selectedEntry.parentId`, so the forked message leaves the transcript and survives
> only as composer prefill. A correction callout is pinned in that part file; § 12's copy deck is
> unaffected.
>
> **Status:** COMPLETE — all 6 tasks done. Nine live E2E scenarios and both spec `TODO(verify)`
> items verified against a real daemon, real `pi` process, and a real relay server; full workspace
> `build`/`typecheck`/`lint`/`vitest run` green. See `done/*-summary.md` for what each task actually
> shipped.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `agent_timeline_reset` receipt: local type guard (`use-terminal-exit-watch.ts` precedent, no protocol schema), drop cached rows **and** cursors, refetch `fetch_agent_timeline` from scratch paging to completion, clear pending optimistic rows; `reason` treated as opaque | feature | none (consumes s071/t003) | packages/web-client (stores, lib/protocol); features/conversation-fork § web-client: on fork completion; visual spec `- After Fork` § 08-09 |
| task-002 | Fork affordance on **confirmed** user rows (hover `IconButton`, lucide `GitFork`, reserved-box row-action pattern), hidden when `forkTimelineSync` absent / turn running / process-less draft; fresh `forkMessages()` per click; pure ordinal-correlation helper with whitespace-normalized text verification and picker fallback | feature | task-001 | packages/web-client (features/chat, timeline); features/conversation-fork § web-client: fork affordance; visual spec `- Affordance` § 02-03, `- Tokens` § 01 |
| task-003 | One dialog, two steps: confirm (displays the matched entry's text, ~3-line clamp, § 12 copy verbatim) + "Fork from…" picker (⋮ menu, `#N` ordinals, "Nothing to fork yet" empty state), single in-flight guard; picker reachable both directly and as task-002's fallback via one path | feature | task-002 | packages/web-client (features/chat, components/primitives); visual spec `- Dialog` § 05-07, `- Copy and Edge Cases` § 12 |
| task-004 | Fork completion: cancelled → toast + close, nothing else; success → close + prefill the **forked session's** draft only when empty; `rpc_error` → toast + dialog returns to idle for retry; contains **no** timeline logic (task-001 owns convergence) | feature | task-003 | packages/web-client (stores/draft-store, toast-store, features/chat); visual spec `- Dialog` § 06, `- Copy and Edge Cases` § 12-13 |
| task-005 | Compact/touch under 500px (the no-hover replacement) + full keyboard/assistive-tech model: focus into the dialog and back to the invoking control (deterministic fallback when that row was forked away), Esc precedence over toasts, keyboard-navigable picker, announced pending state | feature | task-003 | packages/web-client (features/chat, styles, hooks); visual spec `- Compact and Keyboard` § 04, § 11 |
| task-006 | Sprint close: nine-scenario live E2E (two-window convergence, real-`pi` forgetting after re-send, confirm-text fidelity + forced correlation mismatch, picker, extension cancel, daemon-restart regression, mock provider not wiped, flag-absent ⇒ no UI, **relay transport**), full root gates, web-client docs + PLAN.md, both remaining TODO(verify) resolved | docs | task-001…task-005 | AGENTS.md (web-client); features/conversation-fork § Acceptance criteria, § TODO(verify); visual spec index § 14 |

### sprint-073-viewer-settings
> **What it ships.** Chunk A of `docs/MOLVIEWER_DECOUPLING.md`: a **runtime kill switch for the
> molecule viewer**, and with it the daemon-backed settings family that every future viewer plugin
> reads. Molviewer is unconditional today — a `.cif` always opens in a 3D viewer and nothing can
> turn that off. Five real `sessionMessageSchema` members, a `viewerSettings` flag, a new
> `packages/server/src/viewers/` subsystem over `$PI_STUDIO_HOME/viewer-settings.json`, four
> `PiStudioClient` methods, one Zustand store, five gated dispatch points, one settings category.
>
> **The setting lives on the daemon, not in `localStorage`.** A phone over the relay and a desktop
> browser talking to the same daemon must not disagree about which viewers exist, and the
> preference outlives any one browser profile. That makes the push (`viewer_settings_update`) a
> real union member rather than a `sessionMessageBaseSchema` passthrough like
> `provider_auth_flow_event`: it carries the same durable document the RPCs do, on a hot parse
> path.
>
> **The daemon knows nothing about plugins.** Rows are keyed by whatever id a client sends, an
> unknown id is a valid row, and `config` is an opaque blob (the `agent_ui_request` `payload`
> posture). That is § 3's dependency rule — core never knows a specific plugin — applied across the
> wire, and it is why the schema uses an open `z.record` with no id enum, ever.
>
> **Every degrade direction offers the viewer.** Absent row, unhydrated store, capability-free
> daemon, failed fetch, corrupt state file: all mean *enabled*. Defaults are never written, so a
> fresh daemon and a daemon without the feature look identical to a client, and no file is ever
> unreachable because of a daemon version. "Disabled" means *don't offer this viewer* — never
> "destroy state": an already-open molecule tab keeps rendering after the toggle flips.
>
> **Two pieces are load-bearing beyond the obvious.** `tabFromIdentity` takes the enabled-predicate
> as an **injected parameter** rather than reading the store — it stays the pure synchronous
> inverse of `tabIdentity`, unit-tested with no stores, and phase 3's registry supplies the same
> parameter unchanged. And the layout replay gains a `loaded` condition alongside
> `status === "open"`, because otherwise a persisted `molecule:<path>` races the settings fetch and
> reopens as a viewer tab the user turned off. One extra condition on an existing gate, not a new
> mechanism.
>
> **One live bug fixed on the way.** `ConnectionBar.tsx:82` gates the settings gear on
> `providerAuthCapable` — correct when Model Providers was the only category (s065), wrong the
> moment a capability-free one exists: against a daemon without `providerAuth` the new category
> would be unreachable. The gate becomes "any category is available", derived from the registry
> rather than duplicated in the bar.
>
> **Prerequisite, not a nice-to-have.** `swe/architecture/viewer-plugin-system.md` (phase 1) reads
> this store for its enabled-filter and says so explicitly; running phase 1 first would mean
> inventing a second settings source and deleting it a sprint later.
>
> **Status:** **complete** (2026-10-05) — 7/7 tasks done. Chunk A merged to `main` as `fc667b2`
> (PR #43, 2026-09-11). Full workspace `build`/`typecheck`/`lint`/`vitest run` green (2751/2751
> tests). task-007 ran the seven-step live E2E against a **production** daemon and two real
> Chromium windows: state file written verbatim on toggle, disabled-viewer reopen as text with all
> dispatch points gated, two-window convergence **without reload**, persistence across UI reload
> *and* daemon restart, open tab survives the kill switch then replays as text on reload, and the
> corrupt-file soft-fallback degrades to all-enabled with the file left byte-identical; the
> relay-transport variant was not run (spec-excluded). Root `AGENTS.md`, this plan, the decoupling
> plan's § 11 close entry, and the phase-1 spec's selector TODO are updated in the close commit.
> See `done/task-007-sprint-close-summary.md` and `done/task-00{1,2,3,4,5,6}-*-summary.md`.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Five `viewer_settings_*` schemas as real `sessionMessageSchema` members (push included) + `viewerSettings` flag with its `COMPAT` tag; open `z.record` viewers map, both patch fields optional, `config` opaque | feature | none | packages/protocol (messages.ts, client-capabilities.ts, AGENTS.md); MOLVIEWER_DECOUPLING § 4.4 |
| task-002 | New `packages/server/src/viewers/` subsystem: `viewer-settings-state.ts` (soft-fallback loader — deliberately **not** `extensions-state.ts`'s `"unreadable"` sentinel — plus a pure `applyViewerSettingsPatch`) and `viewer-settings-rpc.ts` (serialized read-modify-write, broadcast-before-answer to every session incl. the caller), registered in **both** bootstraps | feature | task-001 | packages/server (viewers/, daemon bootstraps, AGENTS.md); MOLVIEWER_DECOUPLING § 4.4 rules, § 8 |
| task-003 | `PiStudioClient.getViewerSettings`/`setViewerSettings`/`onViewerSettingsUpdate`/`hasViewerSettingsCapability` — stateless pass-throughs; no `DaemonClient` change needed | feature | task-001 | packages/client (pistudio-client.ts, AGENTS.md); MOLVIEWER_DECOUPLING § 4.4 contribution table |
| task-004 | `viewer-plugins/viewer-settings-store.ts` + `useViewerSettingsBoot`: hydrate on open (incl. the capability-free and failed-fetch paths, which still set `loaded`), wholesale replace on push, reset on disconnect, optimistic `setEnabled` rolling back to the **exact** prior value including "no row at all" | feature | task-003 | packages/web-client (viewer-plugins/, hooks/, app.tsx); MOLVIEWER_DECOUPLING § 5 phase 0 step 1, § 8 |
| task-005 | Gate the five dispatch points (`openFileTab`, `tabFromIdentity` via an injected predicate, both `FileContextMenu` items, TabStrip "+" entry) + the replay's `loaded` condition; `use-external-pane-drop` verified unchanged; open tabs keep rendering | feature | task-004 | packages/web-client (features/files, features/workspace, hooks); MOLVIEWER_DECOUPLING § 5 phase 0 step 2, § 7, § 9 |
| task-006 | "Viewers" settings category with the Molecule Viewer toggle (read-only + "requires a newer daemon" when the capability is absent) and the gear gate rewritten to "any category available" | feature | task-004, task-005 | packages/web-client (features/settings, features/connection, AGENTS.md); MOLVIEWER_DECOUPLING § 5 phase 0 steps 3-4, § 7 |
| task-007 | Sprint close: seven-step live E2E against a **production** daemon (state file written, two-window convergence without reload, reload + daemon-restart persistence, disabled-viewer reopen as text, open tab survives, corrupt-file degrade), root `AGENTS.md` protocol + persistence entries, decoupling-plan review log, phase-1 spec's "store doesn't exist yet" note corrected, full root gates | docs | task-001…task-006 | AGENTS.md (root); MOLVIEWER_DECOUPLING § 5 phase 0, § 7, § 10 chunk A |

### sprint-074-context-compaction
> **What it ships.** Manual context compaction from the web UI and live visibility of every
> compaction, per `features/context-compaction.md` (scoped through a grilling session on
> 2026-10-09; its § Decisions table is the user's call on each fork). Two trigger surfaces sharing
> one action: a click on the status-bar context meter (a popover with **Compact now / Cancel** and
> optional instructions) and `/compact [instructions]` intercepted client-side. The context
> segment's text becomes a loading-bar meter with threshold colors (accent < 70 %, warning, danger ≥
> 90 %). Tokens and cost segments are unchanged.
>
> **Everything below the UI already existed for the manual trigger, and none of it was visible.**
> `agent_compact_request`, `handleCompact`, the Pi adapter's `compact()` and the SDK facade shipped
> in sprint-037. The web-client never called them, and `event-mapper.ts` mapped Pi's
> `compaction_start`/`compaction_end` to `null`. More importantly, the daemon records stream events
> **only** inside `runTurn`'s `session.subscribe` window, so even mapped manual-compaction events
> would be dropped: `handleCompact` runs outside any turn. Automatic compactions happen inside a
> turn (verified in Pi 1.1.0's `agent-session.js`: before the next request, after `agent_end`, at
> prompt start), so mapping alone covers them. Task-003 gives `handleCompact` its own subscription
> window, forwarding only `compaction` events, through one `appendStreamEvent` helper extracted
> from `runTurn`.
>
> **Three Pi facts shape the guards.** `compact()` starts with `abort()`, so compacting mid-turn
> kills the run and a second concurrent compact cancels the first. The daemon therefore rejects with
> `busy` on a running agent or an in-flight compaction (a deliberate CLI-visible change:
> `agent compact` on a running agent now errors). Pi reports context usage as `null` after a
> compaction until the next reply, so the meter shows a `~` estimate from `estimatedTokensAfter`
> instead of the stale pre-compaction value. And `abort` cancels compaction too, so Cancel reuses
> the existing interrupt RPC.
>
> **One event kind, upserted.** `{kind:"compaction", compactionId, phase:
> started|completed|failed|canceled, …}` renders as one divider row updated in place. Live,
> reload, late-join and post-restart hydration all flow through the same reducer, because fetched
> timelines replay through `applyStreamEvent`. Hydrated rows come from Pi's `compaction` session
> entries, which store neither `reason` nor `estimatedTokensAfter`. A `compactionEvents` flag lets
> the hosted UI degrade against older self-hosted daemons: local pending state and the response's
> estimate, with no divider.
>
> **Two latent bugs fixed on the way.** The SDK and CLI used the default 30 s RPC timeout for a
> call that routinely runs longer (task-004). And Pi's `percent` is 0–100 while `stats-store`
> documents a 0–1 fraction and `formatPercent` guesses the scale (`p <= 1 ? p * 100 : p`), so any
> session under 1% renders as up to `100%`. Task-006 pins the scale and rewrites the tests that
> encoded the guess.
>
> **Status:** COMPLETE — 9/9 tasks done. Live-verified against a real production daemon and real
> `pi --mode rpc` (Haiku via LiteLLM) in two browser windows; the old-daemon fallback was not run live.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `compaction` `AgentStreamEvent` variant (phase enum, `compactionId`, optional reason/numbers/summary/error/willRetry), `estimatedTokensAfter` on the compact response, `compactionEvents` flag + COMPAT | feature | none | packages/protocol; features/context-compaction § Public contract › Protocol |
| task-002 | Pi mapper `compaction_start/_end` → started/terminal with one minted id (aborted→canceled, result→completed, else failed); hydration replays Pi `compaction` entries as completed rows; mock `compact()` emits started → (delay) → completed | feature | task-001 | packages/server (providers/pi, providers/mock); § Public contract › Server |
| task-003 | `handleCompact`: `busy` guards (running, in-flight set released on every path), resume via `spawnOrResumeSession`, `ensureTimelineSeeded` before the first append (extracted from `timeline-rpc.ts`), subscription window forwarding only `compaction` events through `appendStreamEvent` (extracted from `runTurn`), synthetic `failed` terminal; in-turn regression (agent still ends `idle`) | feature | task-002 | packages/server (agent-service, slash-command-operations, timeline-rpc); § Behavior & algorithms |
| task-004 | `COMPACT_TIMEOUT_MS` (10 min) in the SDK's `compact()` and the CLI's `compactAgent`; typed `estimatedTokensAfter` | bugfix | task-001 | packages/client, packages/cli; § Public contract › Client SDK |
| task-005 | `CompactionRow` + reducer upsert by `compactionId` + turn-end close of orphaned `started` rows; pure `isCompactionPending`/`compactionLabel`; divider renderer with collapsible markdown summary | feature | task-001 | packages/web-client (timeline, features/chat/rows); § UI specification › Timeline divider row |
| task-006 | `ContextMeter` (80×6 bar, tone thresholds, unknown/estimated/compacting, reduced-motion, `role="meter"`) in place of the context text; live estimate from `completed` events; **percent-scale fix** (0–100 pinned, `<1%`, tests rewritten) | feature | task-005 | packages/web-client (features/workspace, stores, hooks); § UI specification › Context meter |
| task-007 | `Popover` primitive (Radix); `compaction-store` with `compactSession`/`cancelCompaction` (preconditions, local pending, capability-absent estimate); meter popover with priority-ordered button states and inline errors | feature | task-004, task-006 | packages/web-client (components/primitives, stores, features/workspace); § UI specification › Compaction popover |
| task-008 | Composer: Send blocked + Stop-cancels while compacting; `/compact` client built-in (picker entry shadowing a same-named Pi command, exact case-sensitive grammar, intercepted in `submit`, never sent or steered, gated while running/agent-less) | feature | task-007 | packages/web-client (features/chat); features/composer-ui § slash commands |
| task-009 | Sprint close: nine-step live E2E against a real daemon + real `pi` + two browsers (manual, `/compact`, running guard incl. CLI `busy`, cancel, forced threshold auto-compaction, Pi error path, restart hydration + resume-on-compact, old-daemon fallback, `<1%`), root `AGENTS.md`, spec TODO(verify) resolved, full gates | docs | task-001…task-008 | AGENTS.md (root + touched packages); § Acceptance criteria |

### sprint-075-skills-list-toggle
> **What it ships.** Slice 1 of `features/skills-manager.md` on `architecture/pi-resource-management.md`
> (grilled 2026-10-25, then simplified R1–R8 in the brief's post-scope review). Pi is the source of
> truth: the list comes from `DefaultPackageManager.resolve()` on every request, toggles write Pi's
> own `±pattern` filters through `SettingsManager`. The toggle derivation is private in Pi, so
> `toggle-patterns.ts` mirrors it and is built and differential-tested first. No release between
> 075 and 077: the `skills` flag shows the category from this sprint on.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol: `skills_list`/`skills_set_enabled`, `skills_changed`, `skills` flag | feature | none | packages/protocol; arch § Wire family |
| task-002 | `toggle-patterns.ts` Pi mirror, fixtures from Pi's own `ResourceList` | feature | none | packages/server; arch § Toggle |
| task-003 | `pi-sdk.ts` + `skill-catalog.ts` (origins, shadowing, symlinks, provenance, corrupt settings) | feature | task-001 | packages/server; arch § List |
| task-004 | `ResourceService` list/toggle, watcher + broadcast, handlers, prod bootstrap | feature | task-002, task-003 | packages/server; arch § Toggle, § Queue/watcher |
| task-005 | SDK list/toggle/onSkillsChanged/capability | feature | task-001 | packages/client |
| task-006 | Settings → Skills panel | feature | task-005 | packages/web-client; feature § Panel, § Toggle |
| task-007 | Sprint close: live E2E, root docs, gates | docs | task-001…task-006 | AGENTS.md; feature § Acceptance (list, toggle, shadow, refresh) |

### sprint-076-skills-remove-update
> **What it ships.** Slice 2: Remove for every origin (never through symlinks; lock-tracked skills via
> `skills remove -g -y`, never `-a`), Remove package (`pi remove`), Update all (`skills update -g -y`
> + `pi update --extensions`). Builds the FIFO queue, spawn runner and redaction on the simplest
> consumers before install depends on them. Raises the Node floor to ≥22.20 with the pinned `skills`
> dependency (Pi 1.4.0 already needs 22.19).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol: `skills_remove`, `skills_update_all`, `ItemResult` | feature | none | packages/protocol |
| task-002 | Node ≥22.20, pinned `skills` dep, `skills-cli.ts` | chore | none | repo root, packages/server; arch § Spawn environment |
| task-003 | FIFO queue, spawn runner, redaction, mutation logs | feature | task-002 | packages/server; arch § Queue, § Redaction |
| task-004 | Remove: every origin + whole package | feature | task-001, task-003 | packages/server; arch § Remove |
| task-005 | Update all | feature | task-001, task-003 | packages/server; arch § Update all |
| task-006 | SDK `removeSkill`, `updateAllSkills` | feature | task-001 | packages/client |
| task-007 | Web: Remove, Remove package, Update all | feature | task-006 | packages/web-client; feature § Remove, § Update all |
| task-008 | Sprint close: live E2E, docs, gates | docs | task-001…task-007 | AGENTS.md; feature § Acceptance (remove, update, FIFO, redaction) |

### sprint-077-skills-install
> **What it ships.** Slice 3: install from `npm:`/`git:` Pi packages (spawned `pi install`, then one
> write of the skills-only entry — extensions/prompts/themes always disabled), Agent Skills repos
> (stateless shallow-clone preview & pick, then `skills add -s`), and daemon-host paths
> (`settings.skills` entry, no copy). Task-001 settles the spec's last TODO(verify) before the package
> path is built.
>
> **Status: done** (all 8 tasks; see the sprint's `done/` summaries). The `skills` flag ships with the
> full feature from here on — the release hold on 075–077 is lifted.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Spike: `pi install` and existing entry filters | test | none | arch § TODO(verify) |
| task-002 | Protocol: `detectSkillSource`, preview/install schemas | feature | none | packages/protocol; arch § Source kinds |
| task-003 | Stateless preview | feature | task-002 | packages/server; arch § Preview |
| task-004 | Install Pi packages skills-only | feature | task-001, task-002 | packages/server; arch § Install |
| task-005 | Install repo picks + host paths | feature | task-002, task-003 | packages/server; arch § Install |
| task-006 | SDK `previewSkillSource`, `installSkills` | feature | task-002 | packages/client |
| task-007 | Web: Install skill dialog | feature | task-006 | packages/web-client; feature § Install dialog |
| task-008 | Sprint close: live E2E direct + relay, docs, gates | docs | task-001…task-007 | AGENTS.md; feature § Acceptance (all) |

### sprint-078-pdf-viewer
> **What it ships.** `features/pdf-file-preview.md`. A `pdf` `ViewerKind` inside the ordinary `file`
> tab, rendered with pdf.js's core API (not its `pdf_viewer` bundle) in its own `vendor-pdfjs` chunk.
> The registry gains an optional descriptor `toggle` (viewer-settings id + fallback kind), resolved
> once per `FilePanel` mount so flipping the switch never changes an open tab. The switch is a new
> `pdfviewer` row in the existing daemon-backed document, so "on by default" needs no daemon change.
> pdf.js's cmaps/fonts/wasm/ICC data are served under `<base>/pdfjs/` by a Vite plugin.
>
> **Status: done** (all 5 tasks; see the sprint's `done/` summaries). Open: module Worker under
> `file://` (Electron target, shell not built).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `pdfjs-dist` devDep, `vendor-pdfjs` chunk, bundled module worker, `/pdfjs/` data-asset plugin (dev + build), `pdfjs-runtime.ts` | chore | none | packages/web-client (build); § pdf.js static data assets, § Bundle placement |
| task-002 | `PdfViewer` + pure `pdf-layout.ts` (lazy pages, text layer, fit/zoom, indicator, Download, errors, live refresh keeps scroll) | feature | task-001 | packages/web-client (features/files); § PdfViewer component, § Error handling |
| task-003 | Registry `pdf` kind + descriptor `toggle` + `resolveViewerKind`; FilePanel resolves once per mount | feature | task-002 | packages/web-client (features/files, hooks); § Viewer registry, § FilePanel dispatch |
| task-004 | Settings → Viewers "PDF Viewer" row (constant row table) | feature | task-003 | packages/web-client (features/settings); § Settings → Viewers |
| task-005 | Sprint close: live E2E (dev + built bundle via `pi-studio ui`), AGENTS.md, TODO(verify), gates | docs | task-001…task-004 | AGENTS.md (root + web-client); § Acceptance criteria (all) |

### sprint-079-agent-todos-daemon
> **What it ships.** `features/agent-todos.md`. rpiv-todo's overlay is a factory `setWidget` that Pi
> never forwards, so the daemon derives the list itself. The Pi adapter recognises `todo` tool ends
> live and replays the session file's branch (state entries win over tool results), through a
> **mirrored-internals** module (`providers/pi/todos.ts`, re-checked on an rpiv-todo or Pi bump).
> A provider-neutral `AgentTodosService` retains, dedupes and sequences snapshots, and broadcasts
> to every session.
>
> **Planning-time refinements to the spec**, applied by t009:
> - Reconcile triggers are **service-owned**: it subscribes to the session stream and reconciles on
>   `turn_*` terminals (which Pi's `agent_settled` already maps to) and on `compaction` completed.
>   Fork goes through a new `onTimelineReset` hook. This replaces the adapter-side settle hook and
>   resolves the "which event marks run settled" TODO.
> - The channel carries `AgentTodoList {tasks, truncated}`, because capping happens in the provider.
> - `supportsTodos` lives on `AgentCapabilityFlags` in `protocol/provider-manifest.ts`.
> - `sweep` keeps the seq counter, so a re-attached agent never restarts at 1.
>
> rpiv-todo is not installed in this checkout, so t001's spike captures its validator and replay
> source and the live frame shapes before t003 mirrors them.
>
> **Status: done** (all 9 tasks; see the sprint's `done/` summaries). Spike findings changed t003/t004
> (two live signals, no `parentToolCallId` filter); the TODO(verify) entries are resolved.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Spike: real Pi + rpiv-todo frames, `getBranch()` entries, fork replay, sub-agent marker, settle order; capture `isTaskDetails`/`replayFromBranch` | test | none | § TODO(verify), § Pi adapter |
| task-002 | Protocol: `agent_todos_*` schemas, limit constants, `agentTodos` flag, `supportsTodos` | feature | none | packages/protocol; § Wire family, § Limits |
| task-003 | Provider contract `onTodos`/`readTodos` + neutral `capAgentTodos` + pure `providers/pi/todos.ts` mirror | feature | task-001, task-002 | packages/server (agent, providers/pi); § Provider contract, § Pi adapter: recognition |
| task-004 | Pi adapter wiring: raw `todo` intake → `onTodos`; `readTodos()` from the current session file; client process-less read | feature | task-003 | packages/server (providers/pi); § Pi adapter: live updates |
| task-005 | Mock `emitTodos`/`readTodos` + `#todo` dev recipes | feature | task-003 | packages/server (providers/mock); § A11 |
| task-006 | `AgentTodosService`: dedupe, seq, broadcast, stream-driven reconcile, process-less list, sweep | feature | task-003 | packages/server (agent/agent-todos); § Daemon service, § Edge cases |
| task-007 | List handler, both bootstraps, fork `onTimelineReset` hook, dev-daemon WS E2E | feature | task-002, task-005, task-006 | packages/server (daemon, slash-command-operations); § Wire family |
| task-008 | SDK: `listAgentTodos`/`onAgentTodosUpdate`/`hasAgentTodosCapability` + `agent-todos-state.ts` reducer | feature | task-002 | packages/client; § SDK |
| task-009 | Sprint close: SDK E2E (incl. restart seq reset), real-Pi live E2E, AGENTS.md (mirror list → four), spec amendments, gates | docs | task-001…task-008 | AGENTS.md (root + 3 packages); § Acceptance A1–A13 |

### sprint-080-agent-todos-ui
> **What it ships.** `features/agent-todos-ui.md`. `TodoPanel` per chat pane, fed by an app-scoped
> `agent-todos-store.ts` with one push subscription per connection and a refetch-on-reconnect. All
> branching lives in pure, Node-tested modules (no jsdom).
>
> **Planning-time refinements to the spec**, applied by t004:
> - The collapse flag lives in a sibling localStorage record (`pi-studio-agent-todos-ui`) keyed by
>   `agentId`, not in the pane layout. This resolves the persistence-slot TODO.
> - Strings are English literals: web-client has no i18n, so the spec's i18next keys are dropped.
> - The visual design has no extractable § 09 chrome, so t003 reuses the extension-dialog card tokens
>   and gets explicit user sign-off on screenshots.
>
> **Status: done** (all 4 tasks; relay transport and a manual two-agent check not run — see t004's summary).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pure `todo-panel-model.ts` (counts, summary, rows, grouping, blocked label) + collapse codec | feature | s079/t002, s079/t008 | packages/web-client (features/chat/todos); § Pure helpers, § Behavior |
| task-002 | `agent-todos-store.ts` (refcounted track, reducer, debounced collapse write) + `useAgentTodosBoot` | feature | task-001 | packages/web-client; § Multi-pane, reconnect |
| task-003 | `TodoPanel` component mounted in `ChatPanel`; dev-daemon browser verification + screenshots for sign-off | feature | task-001, task-002 | packages/web-client (features/chat); § Behavior, § Accessibility, U1–U8, U10 |
| task-004 | Sprint close: old-daemon, real-Pi and relay live checks; AGENTS.md; spec amendments; gates | docs | task-001…task-003 | AGENTS.md (root + web-client); U9, U11 |

### sprint-081-composer-path-drop
> **What it ships.** `features/composer-path-drop.md`, from the grilled brief
> `grills/drag-file-into-composer.md` (D1–D18). Dropping a Files-tree row anywhere on the composer
> card inserts its workspace-relative path at the textarea's caret. All text rules are pure,
> Node-tested helpers (no jsdom). A spike runs first, because native undo (D11) rests on
> `execCommand('insertText')` behaviour inside a native `drop` on a controlled textarea, which only a
> real browser can confirm.
>
> **Planning-time refinements to the spec**, applied by t006:
> - The path-ref payload gets its **own** MIME and helpers (`PATH_REF_MIME`, `hasPathRef`,
>   `readPathRef`, `encodePathRef`) and is **not** an `ExternalDragKind`. Adding it to `KINDS` would
>   make `externalDragKind` return a kind for folder drags, and the pane host would start previewing
>   splits for folders.
> - The host yield is decided host-side, from the event target's composer-zone marker plus
>   `hasPathRef`, not from the composer's `preventDefault`, so it also holds while compacting (D9).
> - Pane focus on drop (spec TODO #3) is on by default, threading `owningPaneId` into `Composer`. The
>   engineer may veto it in review.
>
> **Not in this sprint:** the `lib/paths.ts` `relativeToRoot` sibling-prefix bug (it also affects
> *Copy Relative Path*), spec TODO #4, which is a follow-up; and the deferred drag sources (Changes
> tab, timeline links).
>
> **Status: done** (all 6 tasks; verified live in Chromium only. Firefox and Safari were not run, the
> OS-file-upload drop, a drop during a running turn, and the timeline-link regression could not be
> exercised by the harness. See t001/t005/t006 summaries and `notes/composer-path-drop-spike.md`.)

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Spike: `execCommand('insertText')` in a native drop on the controlled composer (Chrome/Firefox/Safari), fallback rule, never-focused caret rule | test | none | § TODO(verify) #2, #5; D11 |
| task-002 | Pure helpers `refRoot`/`relativeRefPath`/`formatRefToken`/`planInsertion` + tests | feature | none | § Public contract 5, § Behavior; D6–D8, D13 |
| task-003 | Path-ref drag payload on every Files-tree row (own MIME, not an `ExternalDragKind`); folders `copyMove` | feature | none | § Public contract 1–2; D5, D6 |
| task-004 | Pane drop host yields to a composer drop zone for path-ref drags (marker + `yieldsToComposer`) | feature | task-003 | § Public contract 3–4; D4, D9, D18 |
| task-005 | Composer drop zone: `decideComposerDrop`, affordance, insertion with native undo/fallback, refusal notice, pane focus | feature | task-001…task-004 | § Behavior, § Edge cases; D3, D8–D12, D16–D18 |
| task-006 | Sprint close: Firefox/Safari checks, AGENTS.md (web-client + root), fern line, spec amendments, gates | docs | task-001…task-005 | § Acceptance criteria; AGENTS.md; spec TODOs |

### sprint-082-agent-deep-link
> **What it ships.** `features/web-ui-agent-deep-link.md` (dashboard brief D13/D24). It is the
> contract the dashboard's "Open in web UI" builds against:
> `<webUiUrl>/?host=<ws url>&connect=1#agent=<urlencoded id>`. All grammar and cleanup rules are pure,
> Node-tested helpers. The apply step runs after `runSessionRestore` settles, so it overrides
> restore's default focus instead of racing it.
>
> **Planning-time refinements to the spec**, applied by t003:
> - The notice is an English literal: web-client has no i18n (as in sprint-080). This resolves
>   TODO #3.
> - Archived agents get the same "not found" toast. This resolves TODO #4: there is no second RPC.
> - The bare-link question (TODO #1) follows the spec's recommendation. The dashboard appends
>   `host` + `connect=1`, and the web UI never auto-connects.
>
> **Status: done** (all 3 tasks, 2026-11-13; verified live in a browser against a mock dev daemon).
> The browser checks covered selecting an older agent, a `hashchange` select, the not-found toast,
> URL cleanup, and a bare link not connecting on its own. Still TODO(verify): relay pairing combined
> with `agent=` (`#offer=…&agent=…`), and a manual Connect followed by the select.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pure `parseAgentDeepLink`/`stripAgentParam` + `deep-link-store`; `parsePairingUrl` coexistence test | feature | none | § URL grammar, § Fragment cleanup policy |
| task-002 | `applyAgentDeepLink` after restore settles, `useAgentDeepLinkBoot` (`hashchange`), one-shot, layout-restore guard test | feature | task-001 | § Behavior contract 1–4, § Timing, § Edge cases; TODO #2 |
| task-003 | Sprint close: live browser checks, AGENTS.md (web-client + root), fern `web-ui.mdx`, spec amendments, gates | docs | task-001, task-002 | § Acceptance criteria; TODO #1–#4 |

### sprint-083-external-client-fixtures
> **What it ships.** `architecture/external-client-fixtures.md` (brief D22/D34): the stage 1
> fixture set, plus both test layers. A spike runs first. Planning found that the mock provider
> has no visible producer for `reasoning`, `turn_failed`, `error` or a `user_message` stream event,
> and that `agent_timeline_reset` only comes from a real fork. t001 records a producer decision per
> row, and t002 builds only the missing ones.
>
> **Planning-time refinements to the spec**, applied by t007:
> - The spike's capture script **is** the optional recorder
>   (`packages/server/scripts/record-external-fixtures.ts`), so no throwaway code is written.
> - The shared raw-`ws` helper (`test-support/daemon-test-client.ts`) is built here. s084/s085's
>   E2E tests reuse it.
> - A fixture that can only be produced by hand carries an explicit manifest `exception` marker,
>   which the coverage guard accepts. A schema-less type may never be an exception.
> - **No permission fixtures.** The `agent_permission_*` / `agent.permission.respond.*` rows are
>   dropped, along with the dev-handle `permissionService` hook. The family is retired in s086
>   (decided before s083 so no external client ever pins it).
>
> **Status: done** (all 7 tasks, 2026-11-13): 48 fixtures, Layer A at 62 tests, Layer B at 55
> tests. Findings:
> - The daemon has no producer for `agent_status` or for `agent_ui_resolved.cancelled`, so both
>   are manifest `exception` fixtures.
> - An additive field change needs `fixtures:update` to refresh `.signatures.json`.
> - `.signatures.json` ships in the npm package.
>
> See the t001 note `notes/external-client-fixtures-spike.md`.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Spike: capture every stage 1 frame from the dev daemon, producer decision per row; capture script becomes the recorder | test | none | § Required fixture set; § TODO(verify) #1–#5 |
| task-002 | Shared `daemon-test-client.ts`, missing mock stream producers / reset hook | feature | task-001 | § Files (test-support, dev-bootstrap) |
| task-003 | Fixture dir, manifest, README rule, CHANGELOG; handshake/liveness/agents/timeline/stats/interrupt/error/health fixtures | feature | task-001 | § Location and layout, § File format, § Compatibility rule |
| task-004 | `agent_stream.*` (11), `agent_ui_*`, `agent_timeline_reset` fixtures | feature | task-002, task-003 | § Required fixture set (stage 1), minus the retired permission rows |
| task-005 | Layer A: manifest equality, schema validation, secret scan, signature guard, `fixtures:update` | test | task-003, task-004 | § Layer A, § Shape signature |
| task-006 | Layer B: live dev-daemon scenario, `shapeMatches`, client-input acceptance, coverage guard | test | task-002, task-004, task-005 | § Layer B |
| task-007 | Sprint close: `fixtures` in protocol npm `files`, AGENTS.md (root, protocol, server), spec amendments, gates | docs | task-001…task-006 | § Acceptance criteria |

### sprint-084-daemon-status-rpc
> **What it ships.** `features/daemon-status-rpc.md` (brief D23/D30/D33), except advertisement. The
> service samples only while there is at least one subscriber (one shared `unref()`ed timer, one
> snapshot per tick). `Session` gains `connectedAt`/`appVersion`/`remoteAddress`/`transport`.
> t001 also fulfils `features/self-update.md`'s `server_info.version` row.
>
> **Planning-time refinements to the spec**, applied by t006:
> - `daemonObservability` is **not** added here. Every `SERVER_FEATURES` key is advertised on both
>   handshakes, and the flag covers log streaming too (D30). It lands in s085/t005, so the family
>   is registered but dark at sprint end.
> - No `curated-packs` re-export of `SERVER_VERSION`. Importers migrate (clean-cutover rule).
> - `AgentManager.list()` already excludes archived agents (`agent-manager.ts:221`), which resolves
>   that TODO at planning time.
> - The relay-replacement disposal gap (`resetRelaySession` only deletes from `relaySessions`) is
>   verified and fixed in t003, because it affects every per-session subscription, not just this
>   one.
>
> **Status: done** (all 6 tasks, 2026-11-13). Every spec TODO(verify) item is resolved. The status
> cost test measured 0.84 ms per 60 s with 10 subscribers and 500 agents. The relay replacement now
> disposes subscriptions.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `version.ts` `SERVER_VERSION`; real `server_info.version` at direct/relay/dev handshakes | refactor | none | § `server_info.version`; self-update.md version row |
| task-002 | Protocol: `daemon_status_*` schemas, `DaemonStatus`/`DaemonClientInfo` (no flag) | feature | none | § Wire messages |
| task-003 | `Session` connection metadata; relay replacement runs session-close disposal | feature | none | § Session metadata; TODO relay close |
| task-004 | `DaemonStatusService` (injected sampler, CPU/lag, shared timer, subscribers, cost budget test) | feature | task-001…task-003 | § Behavior & algorithms; D33 |
| task-005 | `registerDaemonStatusHandlers`, both bootstraps, `onSessionClose`, dev-daemon E2E, auth check | feature | task-004, s083/task-002 | § Acceptance criteria |
| task-006 | Sprint close: AGENTS.md (server, protocol), spec TODO resolutions, gates | docs | task-001…task-005 | § TODO(verify) |

### sprint-085-daemon-log-streaming
> **What it ships.** `features/daemon-log-streaming.md` (brief D29–D31/D33), then the shared
> `daemonObservability` flag for both families, then the stage 2 fixtures from
> `architecture/external-client-fixtures.md`. The ring and sanitiser act on the tap's copy only.
> stdout and file output are proven byte-identical.
>
> **Planning-time refinements to the spec**, applied by t006:
> - Sanitizer keys match **whole key names** (case-insensitive), so `tokens`/`inputTokens` usage
>   counters are not redacted. This resolves the `token` TODO.
> - Both bootstraps accept an optional `logTap`, so tests can share one tap between an injected
>   `createLogger({tap, …})` logger and the service. Without it, an injected logger yields an
>   empty stream (`effectiveLevel:"silent"`), as specified.
> - A sentinel that leaks in the redaction scenario is fixed at the logging call site, never by
>   widening the sanitizer.
> - `minLevel`/`tail` stay loose in the request schema, so invalid values reach the handler and get
>   the specified domain errors rather than `rpc_error`.
>
> **Status: done** (all 6 tasks, 2026-11-13). `daemonObservability` is advertised on both
> handshakes, and 13 stage-2 fixtures pass Layers A and B. Combined cost run: 0.83 % of one core
> (500 agents, status and logs subscribed, 200 lines/s for 60 s; whole-process upper bound) against
> the < 1 % budget, with a 0.38 % idle baseline. Note: the pre-existing `daemonStatusRpc` *client*
> capability key in `client-capabilities.ts` is unrelated to this family and is left untouched.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol: `daemon_logs_*`, `daemon_log_lines`, `LogLine` schemas | feature | s084/task-002 | § Wire messages |
| task-002 | `LogTap` (ring 1000, truncation, sanitizer, non-JSON/multi-line) + `createLogger({tap})`, byte-identity test | feature | none | § Tapping pino, § Backlog, § Line cap, § Redaction |
| task-003 | `DaemonLogsService`: validation, replace-on-resubscribe, 200/s bucket, 100 ms batcher, `dropped` | feature | task-002 | § Subscribe / deliver / cap, § Lifecycle |
| task-004 | Handlers, tap in both bootstraps (`logTap` option), dev-daemon E2E, sentinel redaction scenario, auth | feature | task-001, task-003, s083/task-002 | § Acceptance criteria |
| task-005 | `SERVER_FEATURES.daemonObservability` + COMPAT; stage 2 fixtures (status + logs) with Layer B scenarios | feature | task-004, s084/task-005, s083/task-006 | status/log § Capability flag; fixtures § Stage 2 |
| task-006 | Sprint close: combined cost run, AGENTS.md (root, server, protocol), fern, spec amendments, gates | docs | task-001…task-005 | both specs § Acceptance; D33 |

### sprint-086-retire-permission-channel
> **What it ships.** The decision on MAIN-SCOPE § 10's permission question: retire. The evidence:
> - `PermissionService.requestPermission`/`cancelPending` have no non-test caller;
> - the Pi adapter's `getPendingPermissions()` returns `[]`, and its `respondToPermission` sends a
>   command Pi does not implement;
> - Pi's approval model is an extension hooking `tool_call` and asking through `ctx.ui`, which
>   already reaches clients as `agent_ui_request` (s066–069; dashboard brief D36).
>
> This follows s071/t001's rewind retirement: the daemon surface is removed, and the protocol
> schemas stay, unread. A client sending a permission RPC now gets `unknown_message_type`.
>
> **Not in this sprint:** the Pi manifest's `plan`/`default`/`full-access` modes, which are stored
> locally and enforce nothing (open question below).
>
> **Status: done** (all 3 tasks, 2026-11-13). Permission RPCs now answer `rpc_error
> unknown_message_type` (asserted in `daemon/bootstrap.test.ts`), and `permit` is gone from
> `pi-studio --help`. See the t001–t003 summaries.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Remove `PermissionService`, bootstrap registrations, `AgentSession` permission members (Pi/mock); schemas kept | refactor | none | features/tool-permissions.md (retirement) |
| task-002 | Remove MCP `list_pending_permissions`/`respond_to_permission` and the CLI `permit` group | refactor | task-001 | mcp-server.md, cli.md |
| task-003 | Sprint close: AGENTS/README/fern sweep, `tool-permissions.md` → retired, MAIN-SCOPE § 10 resolved, gates | docs | task-001, task-002 | MAIN-SCOPE § 10 |

### sprint-087-daemon-loopback-default
> **What it ships.** The D35 fix. Production (`pi-studio-daemon` bin, `npm start`) and the dev
> daemon bind `127.0.0.1:6767` unless the operator opts in, matching `DEFAULT_DAEMON_LISTEN`, the
> config schema, `protocol/endpoint.ts`, MAIN-SCOPE § 2 and the CLI spawn path. The CLI and Docker
> already pass an explicit `PI_STUDIO_LISTEN` and are unaffected.
>
> **Decisions (2026-11-13):**
> - Precedence is `PI_STUDIO_LISTEN` → `config.json` `daemon.listen` → `127.0.0.1:6767`. This
>   revives a config key that was parsed but never read.
> - An unprotected non-loopback bind **warns** (log + banner), it does not refuse, because the
>   Docker quickstart binds `0.0.0.0` with an optional password.
> - The dev daemon gets the same default: it has no auth and still serves file reads.
>
> Users who relied on LAN access opt back in with `PI_STUDIO_LISTEN=0.0.0.0:6767` (plus
> `PI_STUDIO_PASSWORD`). This is recorded as a release note.
>
> **Status: done** (all 3 tasks, 2026-11-13). `daemon/listen.test.ts` covers the default,
> precedence, an invalid `daemon.listen`, and the single warning. A live `npm run dev:daemon` with no
> `PI_STUDIO_LISTEN` logged `listening on http://127.0.0.1:6767` (orchestrator, 2026-11-13). Still
> TODO(verify): the Docker compose smoke. The upgrade note lives in `packages/server/README.md`
> because the repo has no CHANGELOG.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Loopback default; `startDaemon` resolves listen from config when host/port omitted; `handle.listen`; regression test | bugfix | none | MAIN-SCOPE § 10 (D35), § 2 |
| task-002 | `isLoopbackHost` + one-time unprotected-bind warning; dev daemon default loopback | feature | task-001 | D35 hardening |
| task-003 | Sprint close: README/AGENTS/fern/docker docs, release note, MAIN-SCOPE § 10 resolved, gates | docs | task-001, task-002 | docs |

### sprint-088-ui-library-extract
> **What it ships.** The extraction half of `grills/ui-library.md` (grilled, D1–D35). The engineer
> skipped `scope`: the grilled brief is the spec for sprints 088–090, and task files cite its
> decision ids directly. All three sprints land on **one feature branch** and merge to `main` once
> (D31) — every push to `main` publishes.
>
> **Planning-time resolutions of the brief's scope-owned open questions:** ui-library joins the
> root `tsc -b` graph (web-client stays out); gallery is `packages/ui-gallery` (private); scoped
> class prefix is `piui-`. The two token-guard tests move into web-client unchanged in t003 so
> coverage never drops; s089/t005 replaces them with the exported checker.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Feature branch + web-client build baseline (size, chunk names) | chore | none | D29, D31; AC8 baseline |
| task-002 | Scaffold `packages/ui-library` (deps/peers, sideEffects, root wiring, trivial test) | chore | task-001 | D1, D3, D17, D18, D28 |
| task-003 | Move theme, `ui/`, brand runtime, breakpoints, kv-store; web-client source alias | refactor | task-002 | D3, D6, D13, D19 |
| task-004 | Move primitives, toast/announcer stores, generic reset CSS | refactor | task-003 | D6, D7, D11, D14 |
| task-005 | Rename `@pi-studio-ui/*` → `@web-client/*` | refactor | task-004 | D20; AC2 |

### sprint-089-ui-library-build-api
> **What it ships.** The published artifact and the API refinements from `grills/ui-library.md`.
> TODO(verify) owned by t001: Vite lib-mode ES output must leave `process.env.NODE_ENV` unreplaced
> so t004's dev-only warnings are decided by the consumer's bundler.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Vite library build: entries, `styles.css` (`piui-`), `reset.css`, `.d.ts`, `exports` | feature | sprint-088 | D10–D12, D19, D26, D29, D30; AC1 |
| task-002 | `ThemeBoundary`: optional store + `storageKey` | feature | task-001 | D13, D15; AC5 |
| task-003 | Brand trim to accent-only; validate, warn once, unbranded fallback | feature | task-001 | D16, D24; AC6 |
| task-004 | Dev-only warnings: stylesheet sentinel, second `ThemeBoundary` | feature | task-001 | D25, D27; AC6 |
| task-005 | Exported token-guard checker; per-package guard tests | feature | task-001 | D21; AC7 |

### sprint-090-ui-library-consumers-release
> **What it ships.** Proof of standalone consumption and release readiness. **Before merging the
> branch** (engineer, not a task): placeholder `npm publish` + Trusted Publisher registration (D22)
> and a manual web-client visual check (D34).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `packages/ui-gallery` against built `dist`, all primitives × 6 themes | feature | sprint-089 | D2, D9, D19, D21; AC4 |
| task-002 | `npm pack` smoke in a scratch app + README bootstrap | test | task-001 | D1, D5, D12, D13, D30; AC3, AC10 |
| task-003 | Release wiring: `publish.sh`, Dockerfile, CHANGELOG, first-publish/rollback runbook | chore | task-001 | D18, D22, D23, D30, D33; AC9 |
| task-004 | Size budget + acceptance sweep | test | task-001…task-003 | D29; AC1, AC2, AC8 |
| task-005 | Docs: DESIGN_SYSTEM.md move, package AGENTS/README, root docs, close | docs | task-001…task-004 | D23; AC10 |

### sprint-091-workbench-spike-scaffold
> **What it ships.** The start of `architecture/workbench-package.md` and
> `architecture/workbench-host-adapter.md` (scoped 2026-11-14). Sprints 091–095 land on **one
> feature branch** (`feat/workbench`) and merge to `main` once: every push to `main` publishes.
>
> **Standing rule for sprints 091–096 (engineer instruction, 2026-11-14):**
> `docs/desktop-client-handoff.md` is kept current as work proceeds. Every task file carries the
> rule as a build step and an acceptance criterion: update what the task makes stale there, and
> say in the summary what changed in it or that nothing did.
>
> **Planning-time resolutions:** the workbench joins the root `tsc -b` graph like `ui-library`
> (web-client stays out); the scoped class prefix is `piwb-`; `web-client` consumes the workbench
> through a source alias, so the published `dist` is proven by a packed-tarball smoke (s094/t003),
> not by `web-client`.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Feature branch + pre-move baselines (size, chunks, test count, lazy imports) | chore | none | workbench-package § Acceptance criteria (baseline) |
| task-002 | Packaging spike: katex stylesheet, fonts, lazy chunks, pre-bundling, lazy export, smoke form | test | task-001 | workbench-package § Build, § TODO(verify) |
| task-003 | Scaffold `packages/workbench`; root build, tsconfig, vitest and `web-client` source alias | chore | task-002 | workbench-package § Package, § Development workflow |

### sprint-092-workbench-move
> **What it ships.** The extraction, with no behaviour change. `web-client` keeps compiling the
> workbench from source, so the Vite-only constructs in the moved code keep working until s093
> removes them. t005 is a measured checkpoint before behaviour-adjacent code changes.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Replace `@web-client/*` with relative imports; delete the alias | refactor | sprint-091 | workbench-package § Imports inside the package |
| task-002 | Move application code, tests and dependencies into the workbench (`git mv`) | refactor | task-001 | workbench-package § What moves, § Package |
| task-003 | Shell components, stylesheet rules and fonts; `web-client` reduced to a shell | refactor | task-002 | workbench-package § Root entry: components, § Boot sequence, § What stays |
| task-004 | Remove the `electron` build target | chore | task-003 | workbench-package § `electron` target removal |
| task-005 | Parity gate: gates, baseline comparison, browser check | test | task-001…task-004 | workbench-package § Acceptance criteria (parity) |

### sprint-093-workbench-host
> **What it ships.** `architecture/workbench-host-adapter.md`. The host type grows one task at a
> time: each task adds the member, its browser implementation and the call-site migration
> together. Tests are logic-level (the suite has no DOM-rendering tests): where a hook's decision
> logic needs testing, it is extracted into a pure function.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Host core: install mechanism, `createBrowserHost`, `app`, `storage` | feature | sprint-092 | host-adapter § Installation, `app`, `storage` |
| task-002 | `clipboard`, `dialogs` (21 call sites), `links` | feature | task-001 | host-adapter `clipboard`, `dialogs`, `links` |
| task-003 | `launch`: initial connect intent + agent deep link | feature | task-001 | host-adapter `launch.*` |
| task-004 | `connection`: transport factory, timers, resume signal | feature | task-001 | host-adapter `connection.*` |
| task-005 | `files`: upload, save to disk, view URL, picker | feature | task-001 | host-adapter `files.*`, § View URLs |
| task-006 | `pdf` runtime; pdf.js Vite plugin as the `./vite` export | feature | task-001 | host-adapter `pdf`; workbench-package `./vite` |
| task-007 | Browser-global guard test, recording test host, host acceptance | test | task-002…task-006 | host-adapter § Acceptance criteria, § TODO(verify) |

### sprint-094-workbench-build-api
> **What it ships.** The published artefact and its public API. The spike (s091/t002) decides the
> katex stylesheet handling and the smoke form applied here.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Library build (`piwb-`, fonts, `./vite`, strict `exports`) + `dist` assertions | feature | sprint-093 | workbench-package § Entry points, § Build |
| task-002 | Public API: regions, `useConnection`/`useShellLayout`/`useSettingsDialog`, guards | feature | task-001 | workbench-package § Root entry, § Stability, § Error handling |
| task-003 | Packed-tarball smoke consumer: whole app + custom shell | test | task-002 | workbench-package § Acceptance criteria (tarball, custom shell) |
| task-004 | Workbench README/AGENTS/CHANGELOG; slim `web-client`'s docs | docs | task-002 | workbench-package § Acceptance criteria (docs) |

### sprint-095-workbench-release
> **What it ships.** Release readiness. **Before merging the branch** (engineer, told in t003):
> placeholder `npm publish` of `@av-pi-studio/workbench` and Trusted Publisher registration for
> `release.yml`.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Release wiring (`publish.sh`, Dockerfile, runbook) + rehearsed `--dry-run` publish | chore | sprint-094/task-003, sprint-094/task-004 | workbench-package § Release wiring |
| task-002 | Repository-level docs, MAIN-SCOPE statuses, desktop handoff doc rewritten to the real API | docs | task-001 | workbench-package § Acceptance criteria (docs) |
| task-003 | Acceptance sweep + pre-merge gate (engineer's npm step) | test | task-001, task-002 | both workbench specs § Acceptance criteria |

Waves (av-swe `implement`, parallel by default): t001 → t002 → t003 — a strict chain, no parallelism.

### sprint-096-desktop-protocol-followups
> **What it ships.** `features/desktop-client-protocol-followups.md`: additive wire changes the
> desktop client's Rust side needs. Own branch, cut after sprint 095 merges — encoded as t001/t002
> depending on `sprint-095/task-003`, so a multi-sprint run cannot start them early. Only t005
> depends on the workbench (the browser host); the rest touches `protocol`, `server` and `client`.
>
> **Found at planning time:** the dev daemon registers neither the file-transfer nor the terminal
> handlers, so the live fixture test cannot cover those families until t006 registers them there.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `hello.platform` through protocol, session, `daemon_status`, SDK + fixture | feature | sprint-095/task-003 | followups § 1 |
| task-002 | Daemon transfer hardening: paced download, `Error` without `End`, session-owned upload streams | bugfix | sprint-095/task-003 | followups § 2 (daemon), § Paced download |
| task-003 | `fileTransferAck`: `file_upload_request.ack` + `file_upload_complete` push | feature | task-002 | followups § 2 (ack) |
| task-004 | SDK: `Transport.bufferedAmount`, paced streaming `upload`, progress, cancel, ack | feature | task-003 | followups § 2 (SDK), § Paced upload |
| task-005 | Browser host: upload without reading the file into memory, progress | feature | task-004, sprint-093/task-005 | followups § Web client; host-adapter `files.upload` |
| task-006 | Dev-daemon file-transfer + terminal handlers; JSON fixtures for both families | feature | task-001, task-003 | followups § 3 (JSON) |
| task-007 | Binary frame fixtures + `binary/manifest.json` (a subdirectory, because the dashboard's re-vendor test rejects unlisted top-level JSON) | feature | task-006 | followups § 3 (binary) |
| task-008 | Docs close (handoff doc to the real wire), spec ticks, live checks | docs | task-001…task-007 | followups § Acceptance criteria |

Waves (av-swe `implement`, parallel by default):

| Wave | Tasks | Why not wider |
|---|---|---|
| 1 | t001 | t002 is also ready, but both write `packages/server/src/ws/session.ts`; lower number goes first |
| 2 | t002 | — |
| 3 | t003 | depends on t002 |
| 4 | t004 ∥ t006 | t004 = `packages/client`, t006 = server bootstrap + fixtures: disjoint |
| 5 | t005 ∥ t007 | t005 = workbench browser host, t007 = binary fixtures: disjoint |
| 6 | t008 | depends on everything |

`docs/desktop-client-handoff.md` and the follow-ups spec are written by every task; in a parallel
wave the orchestrator applies those edits from the subagents' summaries (each task file says so).

### sprint-097-download-ranges
> **What it ships.** `features/desktop-client-protocol-followups-2.md` § 1 and the download part of
> § 4: a download is requested by path, may be a byte range, is answered before it streams, says
> how large the file is, can be validated against a changed file and can be cancelled. The download
> token is removed. Branch `feat/desktop-protocol-followups-2`, cut from `main` at 0.0.118.
>
> **Found at planning time.**
> - The live fixture test pins the daemon to the fixtures, and the signature guard accepts a
>   breaking fixture change only with a `formatVersion` bump. So the handler cut, the token removal
>   and every breaking fixture change sit in one task (t002, size M) and the version is bumped once.
> - The router sends a handler's return value after the handler settles
>   (`ws/router.ts` `dispatchSessionMessage`), so "response before the stream" means the stream
>   must start after that send. t002 asserts the order on the wire.
> - No automated test runs the SDK's `download` against a real daemon. Between t002 and t004 the
>   web client's downloads are broken on this branch and no gate shows it. t004 adds the missing
>   end-to-end cases to `packages/cli/src/file-transfer-sdk-e2e.test.ts`.
> - Download stream ids come from the daemon-wide allocator uploads use; t003 makes them
>   session-scoped.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `Begin` metadata: `mtimeMs`, `offset`, `length` | feature | none | followups-2 § 1.3 |
| task-002 | Daemon: download by path, ranged and sized, answered before the stream; token removed; fixtures `formatVersion` 2 | feature | task-001 | followups-2 § 1.1, § 1.2, § 1.3, § 1.5, § 4 (removed, changed) |
| task-003 | Daemon: `ifUnchanged`, per-session download tracking (`stream_in_use`), cancel, release on session close | feature | task-002 | followups-2 § 1.1, § 1.2, § 1.4 |
| task-004 | SDK: `download` by path with range, `downloadTo`, progress, abort, feature gate; SDK-against-daemon download tests | feature | task-003 | followups-2 § 1.6, § 1.8 |
| task-005 | Fixtures: range, rejection, cancel (JSON) and a download `Begin` (binary) | feature | task-003 | followups-2 § 4 (new) |
| task-006 | Browser host: build download Blobs from chunks | refactor | task-004 | followups-2 § 1.7 |
| task-007 | Download documents to the real wire, live checks | docs | task-001…task-006 | followups-2 § Acceptance criteria (Download) |

Waves (av-swe `implement`, parallel by default):

| Wave | Tasks | Why not wider |
|---|---|---|
| 1 | t001 | everything else depends on it |
| 2 | t002 | depends on t001 |
| 3 | t003 | depends on t002; same file (`files/file-transfer.ts`) |
| 4 | t004 ∥ t005 | t004 = `packages/client` + one `packages/cli` test, t005 = fixtures + server test support: disjoint |
| 5 | t006 | depends on t004 |
| 6 | t007 | depends on everything |

`docs/desktop-client-handoff.md` and the follow-ups II spec are written by most tasks; in a parallel
wave the orchestrator applies those edits from the subagents' summaries (each task file says so).

### sprint-098-agent-stream-mode-cli-json
> **What it ships.** `features/desktop-client-protocol-followups-2.md` § 2, § 3 and the rest of
> § 4: a session can opt out of agent streams, and the CLI's daemon commands have machine-readable
> output. Same branch as sprint 097. Its last task closes the whole scope.
>
> **Found at planning time.** `agent_stream` is sent from five places in two files
> (`agent/agent-service.ts`: both branches of `appendStreamEvent` and two sites in the turn loop;
> `agent/session-operations.ts`: one). t001 covers all five and re-checks for new ones.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `hello.agentStreams`: protocol, session, both `hello` paths, every `agent_stream` site, `daemon_status`, `agentStreamsMode` | feature | sprint-097/task-002 | followups-2 § 2 |
| task-002 | SDK `agentStreams` option + `hello.agentStreams.json` fixture | feature | task-001, sprint-097/task-004, sprint-097/task-005 | followups-2 § 2 (SDK), § 4 |
| task-003 | `--json` for `daemon start`, `restart`, `pair`, `stop` | feature | none | followups-2 § 3 |
| task-004 | Stream mode + CLI documents, spec close, live checks | docs | task-001, task-002, task-003, sprint-097/task-007 | followups-2 § Acceptance criteria (all) |

Waves:

| Wave | Tasks | Why not wider |
|---|---|---|
| 1 | t001 ∥ t003 | t001 = `packages/protocol` + `packages/server`, t003 = `packages/cli`: disjoint |
| 2 | t002 | depends on t001 |
| 3 | t004 | depends on everything |

The cross-sprint dependencies exist because of shared files, not behaviour: t001 and
`sprint-097/task-002` both edit `client-capabilities.ts` and `daemon/bootstrap.ts`; t002 shares the
client documents with `sprint-097/task-004` and the fixture manifest, changelog, signatures and live
scenario with `sprint-097/task-005`. t003 depends on nothing and may run in any earlier wave of a
multi-sprint run.

### sprint-099-relay-protocol-primitives
> **What it ships.** `features/relay-multi-client.md` + `architecture/relay-protocol.md`, the relay
> package half: protocol-2 control vocabulary, the v2 encrypted channel, the relay server's pairing,
> refusals, parking, flow control and pings, and the fixed-key fixtures for the Rust client. Branch
> `feat/relay-multi-pair`, cut from `main` at 0.0.120. One release with sprints 100–101, no flag
> (D21).
>
> **Found at planning time.**
> - The new channel keeps the public names `createClientChannel`/`createDaemonChannel` but takes a
>   byte transport and a different wire, so rewriting `channel.ts` in place would break `server` and
>   `client` until both move. t002 parks the shipped channel under `Legacy` names (five import sites)
>   so every task gate stays green; s100/t005 deletes it before the release. Nothing ships with a
>   `Legacy` name.
> - No in-repo test pairs the daemon or the SDK with the real relay server: both use their own fake
>   relay. Rewriting the server (t004) therefore breaks no test outside the relay package, and
>   sprint-100 moves those tests onto the real server.
> - S9 (old daemon vs stale tab by silence) is unconfirmed by the owner; t004 keeps it in one place
>   so dropping it is a one-rule change.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Control protocol module: frames, close codes, limits | feature | none | relay-protocol § 1, § 2, § 3 |
| task-002 | Shipped channel moved to `legacy-channel.ts` under `Legacy` names | refactor | task-001 | relay-multi-client § Public contract 1 (name reuse) |
| task-003 | Channel v2: binary frames, counter nonces, daemon salt, encrypted `ready` | feature | task-002 | relay-protocol § 4, § Behavior — Channel; S1–S3; D23 |
| task-004 | Relay server: control sockets, pairing, refusals, parking, close forwarding; bridge + Cloudflare adapter deleted | feature | task-001, task-002 | relay-protocol § 1–3, § Behavior — Relay; D3, D4, D6, D7, D10, D15, D16, D20, S4, S7–S10 |
| task-005 | Relay server: flow control, pings, shutdown | feature | task-004 | relay-protocol § 2 (ping, flow control), § 3 (4108, 1001); D17 |
| task-006 | Fixed-key `external-clients/relay/` fixtures + byte-for-byte tests | test | task-003, task-005 | relay-multi-client § Public contract 5; D11 |

Waves (av-swe `implement`, parallel by default):

| Wave | Tasks | Why not wider |
|---|---|---|
| 1 | t001 | everything else needs it, and t002/t004 share `index.ts` with it |
| 2 | t002 | `index.ts` again; frees `channel.ts` for t003 |
| 3 | t003 ∥ t004 | t003 = `channel.ts`, t004 = `relay-server.ts` + deletions + `index.ts`: disjoint |
| 4 | t005 | same file as t004 |
| 5 | t006 | needs the channel seams (t003) and the final server (t005) |

`packages/relay/AGENTS.md` and `README.md` are written by most tasks; in a parallel wave the
orchestrator applies those edits from the subagents' summaries (each task file says so).

### sprint-100-relay-daemon-sdk
> **What it ships.** `features/relay-multi-client.md` § Public contract 2–3: the daemon serves each
> relay client on its own data socket and session, and the SDK connects through protocol 2 with a
> time limit and named refusals. After this sprint nothing speaks protocol 1.
>
> **Found at planning time.**
> - `bootstrap.ts`'s relay block (~145 lines) holds a single `relaySession` with a stand-in socket
>   that has no `bufferedAmount` and a no-op `close()`. t002 moves the `hello` handshake into
>   `relay-sessions.ts` so it is testable with a fake connection; t003 then shrinks the block to a
>   `connectRelay` call.
> - `onSessionClose` disposes subscriptions, status, logs and transfers. The spec also names
>   terminal attachments; t002 checks that the relay path goes through the same disposal and adds no
>   second list.
> - Server and client tests can import `@av-pi-studio/relay/server` (both depend on relay), so
>   every relay test from here on runs against the real relay server.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Daemon `RelayConnection`: data socket, attach, channel, key-exchange and silence timers | feature | sprint-099/task-001, sprint-099/task-003, sprint-099/task-005 | relay-protocol § Behavior — Daemon (data socket); relay-multi-client § Public contract 2 |
| task-002 | Daemon `relay-sessions.ts`: one `Session` per connection, real socket facade, 1008 on a bad `hello` | feature | task-001 | relay-protocol § 5; relay-multi-client § Public contract 2; D8, S8 |
| task-003 | Daemon control socket (register, backoff, replaced, silence, 32 cap) + bootstrap cutover | feature | task-002 | relay-protocol § Behavior — Daemon (control loop); D15, D17, S5, S6 |
| task-004 | SDK `createRelayTransport` on protocol 2, 15 s limit, `RelayConnectError` | feature | sprint-099/task-001, sprint-099/task-003, sprint-099/task-005 | relay-protocol § Behavior — Client; relay-multi-client § Public contract 3; D7, D17 |
| task-005 | Delete the protocol-1 channel | chore | task-003, task-004 | relay-multi-client § 6; D3 |
| task-006 | End to end: SDK ↔ real relay ↔ real daemon (two clients, cap, 64 MiB transfer, binary-only wire, offline, old pairing link) | test | task-005 | relay-multi-client § Acceptance criteria (suite-runnable ones); D14 |

Waves:

| Wave | Tasks | Why not wider |
|---|---|---|
| 1 | t001 ∥ t004 | t001 = `packages/server/src/daemon/relay-connection.ts`, t004 = `packages/client`: disjoint |
| 2 | t002 | depends on t001 |
| 3 | t003 | depends on t002 |
| 4 | t005 | needs both cutovers (t003, t004) |
| 5 | t006 | needs the final relay package |

t004 depends only on sprint-099, so in a multi-sprint run it may start in any wave after
sprint-099/t005.

### sprint-101-relay-multi-client-close
> **What it ships.** The feature's evidence and documents: the 600 MiB transfer and memory proof
> (D18), every relay document rewritten, the compose-stack live check and the rollout checks against
> 0.0.120, and the scope closed. The merge to `main` is the release (D21): relay, web client, daemon
> and SDK switch together, and the owner decides when.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Transfer proof: 600 MiB each way, paused-receiver memory, second client, throughput recorded | test | sprint-100/task-006 | relay-multi-client § Acceptance criteria (transfer); D18 |
| task-002 | Relay documents rewritten to protocol 2 (specs, root/package docs, fern, docker, handoff) | docs | task-001 | relay-multi-client § Acceptance criteria (documents) |
| task-003 | Compose live check, 0.0.120 daemon and tab rollout checks, spec close | test | task-002 | relay-multi-client § Acceptance criteria (live check, old daemon, pairing link), § TODO(verify); relay-protocol § TODO(verify) |

Strictly sequential: t002 cites t001's figures and t003 ticks boxes against the final documents.

### sprint-102-desktop-rust-model
> **What it ships.** The start of `features/desktop-native-host.md` (specified 2026-11-15 from the
> grill `grills/desktop-native-shell.md`): § Public contract 5 and § Removing the sample. The Rust
> side stops modelling a checklist and holds the app's settings and the workbench's stored keys.
>
> **Scope of sprints 102–106.** They plan `features/desktop-native-host.md` only. The other half of
> desktop milestone 1, `features/desktop-daemon-registry.md`, is planned separately as sprints 107–111. What these sprints
> leave for it: `daemons` and `minDaemonVersion` in the boot snapshot, the `daemons` host member,
> the outdated-daemon notice, `daemon.*` commands, the native menu, the confirm on a daemon switch,
> and the page command that runs an engine command. Until then the current daemon entry is the
> constant `local` (the id the registry spec gives the entry that always exists), read through one
> function.
>
> **Gate.** Desktop tasks run `cargo xtask ci` inside `desktop/` (the root gates skip `desktop/`);
> tasks that change `packages/workbench` also run the root gates. Live checks use the real Linux
> webview under WebDriver in the `pi-desktop-xvfb` container (`desktop/docs/development.md`) and run
> in the orchestrator. Nothing here runs on macOS or Windows before sprint-106/task-002.
>
> **Found at planning time.**
> - The spec's "Services" row puts reading and writing the app's files behind service hooks. The
>   plan uses a small native-only layer-3 crate (`store`) that the engine calls directly, as the
>   sample's file commands do today: the app binary and the app's CLI then share one code path,
>   and wasm32 still builds because the crate is empty there. The plain types are a layer-1 crate
>   (`model`). Both are new rows in `xtask/src/layers.rs`, which is why t002 follows t001. Process
>   and clock hooks stay service hooks (they arrive with the registry). s106/t003 records this.
> - The engine has to build at every step: t003 adds the new model beside the sample and t004
>   deletes the sample from every consumer in one commit.
> - The spec gives one cap (4 MiB per stored value). Every other size needs one too; t001 chooses
>   key ≤ 256 bytes, ≤ 256 keys and ≤ 16 MiB per scope, `cliPath` ≤ 4,096 characters.
> - No native menu exists yet, so after t004 the menu model generated from the registry is empty.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `model` crate: settings, per-entry state, storage scope rule, caps, codecs | feature | — | desktop-native-host § Storage, § Settings, § Public contract 5 (Model); D1, D20 |
| task-002 | `store` crate: read with set-aside of a bad file, atomic write, remove | feature | task-001 | desktop-native-host § Files that cannot be read, § Settings (atomic writes); D20 |
| task-003 | Engine: settings and workbench storage in `Session`, `settings.get` / `settings.set`, notices | feature | task-001, task-002 | desktop-native-host § Storage, § Settings, § Public contract 5 (Engine commands) |
| task-004 | Remove the checklist sample (engine, shell, three crates, app, CLI) | chore | task-003 | desktop-native-host § Removing the sample, § Public contract 5; D2 |
| task-005 | Rust-side documents after the sample + `cargo xtask ci` | docs | task-004 | desktop-native-host § Acceptance criteria (documents) |

Strictly sequential: each task builds on the previous one's crates, and t001/t002 share
`xtask/src/layers.rs` and `desktop/Cargo.toml`.

### sprint-103-desktop-host-boot-storage
> **What it ships.** `features/desktop-native-host.md` § Public contract 1, § Storage and § Public
> contract 6: the window boots through Rust, the workbench's stored keys live in Rust-owned files,
> and the window is locked to the app (one instance, no navigation away, HTML5 drops kept).
>
> **Found at planning time.**
> - `npm run snapshot` and a browser on the dev server have no Tauri. The spec only says a failed
>   boot shows an error; t003 separates "no Tauri at all" (browser host, as today) from "boot
>   failed inside the app" (error and Retry). Recorded in the spec by s106/t003.
> - The page's two existing Tauri commands (`control`, `invoke_command`) and the `view` event served
>   the sample only. t001 removes them; the control socket is unaffected.
> - How Tauri 2 restricts app commands to a list was read in its documentation, not tried: t001
>   confirms it and t004 checks that an unlisted command is refused.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | App: configuration directory, `boot` and `storage_set`, coalesced flush, the page's command list | feature | sprint-102/task-004 | desktop-native-host § Public contract 1, § Storage, § Public contract 5 (Tauri commands, Events), § Public contract 6 (capabilities) |
| task-002 | Window and security: dropped-file handling off, single instance, navigation rule | feature | task-001 | desktop-native-host § Public contract 6; D6, D21 |
| task-003 | Frontend: desktop host (`app`, `storage`, `launch`), host selection, boot error, notices | feature | task-001 | desktop-native-host § Public contract 1–2, § Files that cannot be read (notices), § Error handling (boot) |
| task-004 | Live checks in the Linux webview + documents | test | task-002, task-003 | desktop-native-host § Acceptance criteria (storage, corrupt file, second launch, capabilities), § TODO(verify) (`pagehide`, configuration directory, drops) |

Waves:

| Wave | Tasks | Why not wider |
|---|---|---|
| 1 | t001 | everything else needs the two commands |
| 2 | t002 ∥ t003 | t002 = `src-tauri/` + `crates/shell`, t003 = the frontend's `src/`: disjoint |
| 3 | t004 | needs both; runs in the orchestrator |

### sprint-104-desktop-dialogs-links-save
> **What it ships.** `features/desktop-native-host.md` § Dialogs, § External links, § Save to disk,
> § Transfers in flight, and the workbench changes of § Public contract 3–4 except the preview.
> Two changes are visible in the web client: session rename becomes an in-app dialog, and a web
> link in a message opens a new tab instead of replacing the app.
>
> **Found at planning time.**
> - The SDK's `downloadTo` sink is synchronous by contract, so "send a chunk to Rust and wait"
>   cannot happen inside it. t003 downloads in 8 MiB ranges with `ifUnchanged` and awaits the writes
>   between ranges. 8 MiB is chosen, not measured; t008 records the throughput of a 1 GiB save.
> - The workbench's public API exposes no file-transfer client, so the desktop frontend cannot run
>   the download itself. t003 adds `saveTarget` to `createBrowserHost`'s options: the loop stays in
>   the workbench and the shell supplies only `write` / `finish` / `discard`.
> - `classifyFileLinkSrc` calls empty and fragment-only hrefs "external". t002 keeps those as plain
>   in-page anchors; only a URL with a scheme goes to the host.
> - A native dialog is drawn outside the page, so WebDriver cannot see or answer it: t008 uses
>   X-display screenshots and keyboard input.
> - "The folder used last" has nowhere to be stored in the spec's settings file: t005 remembers it
>   for one run of the app.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Workbench: in-app session rename; `dialogs.prompt` removed from the host contract | feature | — | desktop-native-host § Public contract 3–4 (rename); workbench-host-adapter § Amendment; D9 |
| task-002 | Workbench: external links in messages and Markdown go through the host | bugfix | — | desktop-native-host § Public contract 4 (external links); workbench-host-adapter § Amendment |
| task-003 | Workbench: `saveTarget` option, ranged save with awaited writes | feature | task-001 | desktop-native-host § Save to disk, § Error handling (save) |
| task-004 | Rust: native confirm and alert, scheme-checked `open_external` | feature | sprint-103/task-002 | desktop-native-host § Dialogs, § External links, § Public contract 5 (Services); D9, D26 |
| task-005 | Rust: save-to-disk backend (save dialog, temporary file, handles, journal) | feature | task-004 | desktop-native-host § Save to disk, § Error handling (save, quit during a save) |
| task-006 | Frontend: `dialogs` and `links.openExternal` in the desktop host | feature | task-001, task-004, sprint-103/task-003 | desktop-native-host § Public contract 2 (dialogs, links) |
| task-007 | Save through Rust in the desktop host; transfer count; confirm before closing | feature | task-003, task-005, task-006 | desktop-native-host § Save to disk, § Transfers in flight, § Public contract 2 (files); D25 (close half) |
| task-008 | Live checks (Linux webview + web client) + documents | test | task-002, task-007 | desktop-native-host § Acceptance criteria (dialogs, rename, links, download, transfers), § TODO(verify) (dialogs, throughput, file input) |

Waves:

| Wave | Tasks | Why not wider |
|---|---|---|
| 1 | t001 ∥ t002 ∥ t004 | t001 = sessions + host types, t002 = `timeline/FileLink`, t004 = `desktop/` Rust: disjoint. Workbench docs are shared: edits go in the summaries |
| 2 | t003 ∥ t005 ∥ t006 | t003 = workbench `host/`, t005 = `desktop/` Rust, t006 = the frontend's `src/host/`: disjoint |
| 3 | t007 | joins the three |
| 4 | t008 | orchestrator |

t001–t003 touch only `packages/workbench` and depend on nothing in sprints 102–103, so in a
multi-sprint run they may start in the first wave.

### sprint-105-desktop-html-preview-origin
> **What it ships.** `features/desktop-native-host.md` § HTML preview origin: a previewed HTML page
> runs its scripts in the desktop app, served from an origin of its own, without weakening the
> sandbox (D7).
>
> **Found at planning time.**
> - Whether a sandboxed frame on a custom scheme runs scripts is the spec's first open check, and
>   the Rust design depends on it. t001 measures it on Linux before anything is built and writes the
>   procedure for the other two platforms. If no origin works, t003 and t004 are blocked.
> - The spec's boot snapshot has no field for it. t003 adds `preview: "origin" | "inert"`: Rust
>   knows the platform, and a platform that was not measured is `inert`. macOS and Windows therefore
>   ship `inert` until s106/t002 measures them.
> - The workbench seam (t002) does not depend on the spike: the viewer receives a URL whatever the
>   origin is.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Spike: sandboxed frame on a custom scheme in the Linux webview; notes + probe procedure | test | — | desktop-native-host § HTML preview origin, § TODO(verify) (preview); D7 |
| task-002 | Workbench: `HostPreview` seam in the HTML viewer | feature | sprint-104/task-003 | desktop-native-host § Public contract 3–4 (preview); workbench-host-adapter § Amendment |
| task-003 | Rust: document store, scheme handler, `preview_mount` / `preview_release`, `frame-src`, boot `preview` | feature | task-001, sprint-104/task-007 | desktop-native-host § HTML preview origin, § Public contract 6 (policy), § Error handling (preview) |
| task-004 | Frontend: the `preview` member of the desktop host | feature | task-002, task-003 | desktop-native-host § Public contract 2 (preview) |
| task-005 | Live checks: scripts run, isolation holds (Linux webview) + documents | test | task-004, sprint-104/task-008 | desktop-native-host § Acceptance criteria (preview), § TODO(verify) (preview) |

Waves:

| Wave | Tasks | Why not wider |
|---|---|---|
| 1 | t001 ∥ t002 | a throwaway experiment and `packages/workbench`: disjoint |
| 2 | t003 | needs the spike's answer |
| 3 | t004 | needs both sides |
| 4 | t005 | orchestrator |

t001 depends on nothing, so it may run as early as the first wave of sprint 102.

### sprint-106-desktop-native-host-close
> **What it ships.** The evidence and the documents for `features/desktop-native-host.md`: one
> pass over every acceptance criterion on Linux, a checklist a person can run on macOS and Windows,
> that run, and the spec closed for what was observed.
>
> **Found at planning time.** t002 cannot be done from the development machine (Linux, no display):
> it needs a person with a Mac and a Windows machine, and installers from a manual run of the
> Desktop release workflow. It is expected to wait in `blocked/`. t003 does not depend on it, so the
> spec closes for Linux with the macOS and Windows criteria left open. t004 (added 2026-11-20) is a
> manually started CI workflow on GitHub's macOS and Windows runners that checks what a machine
> can (the Windows webview through WebDriver, macOS through the control socket), so t002's person
> checks only the rest. Running it needs the branch pushed: the engineer's decision.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Linux acceptance run + `desktop/docs/platform-checks.md` | test | sprint-104/task-008, sprint-105/task-005 | desktop-native-host § Acceptance criteria (all), § TODO(verify) (clipboard) |
| task-002 | macOS and Windows: run the platform checklist, set each platform's preview kind | test | task-001 | desktop-native-host § TODO(verify) (macOS and Windows, the three webviews) |
| task-003 | Documents and spec close (spec, host adapter spec, indexes, desktop and workbench documents) | docs | task-001 | desktop-native-host § Acceptance criteria (documents); workbench-host-adapter § Amendment |
| task-004 | Automated platform checks on macOS and Windows runners (new `desktop-platform-checks.yml`) | test | task-001 | desktop-native-host § TODO(verify) (macOS and Windows; preview probe on WebView2) |

t001 first, then t004 (both edit `desktop/docs/platform-checks.md`), then t002 and t003 one after
the other (both may edit the checklist and the spec).

### sprint-107-desktop-registry-model
> **What it ships.** The start of `features/desktop-daemon-registry.md` (specified 2026-11-15, the
> second half of desktop milestone 1): § Public contract 1 and the registry half of § 2. The app
> has a registry file, a real current entry, and stored layout per entry.
>
> **Scope of sprints 107–111.** They plan `features/desktop-daemon-registry.md` and close the
> three criteria of `features/desktop-native-host.md` that needed a registry. They build on sprints
> 102–106 and cannot start before the tasks named in their `Depends on`. Not in these sprints:
> sockets in Rust and the OS keychain (milestone 2), and the IPC benchmark that milestone 2 starts
> with, which no spec holds yet.
>
> **Gate.** As for sprints 102–106: `cargo xtask ci` inside `desktop/`; the root gates when
> `packages/workbench` or `packages/cli` change; live checks in the real Linux webview, run in the
> orchestrator, always with a scratch `PI_STUDIO_HOME` and a free port, never the developer's own.
>
> **Found at planning time.**
> - The spec's `LocalState` has no value for "the first probe has not finished", but the window,
>   the menu and `daemon.list` need a state before it has. t001 adds `checking`.
> - Engine errors are plain text and a control answer carries one string, while the spec's errors
>   are codes the page branches on. The error text of a `daemon.*` command is the code itself
>   (t003).
> - Removing the current entry leaves no current entry (`currentId: null`) until a switch; launch
>   never opens on "none" (t004).
> - Files set aside as corrupt may hold old secrets and are kept on purpose; the documents say so
>   (s111/t003).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `model` crate: registry document, rules, `EntryView`, `LocalState` (with `checking`) | feature | sprint-102/task-004 | desktop-daemon-registry § Public contract 1–2; D8, D12, D22, D24 |
| task-002 | `store` crate: files readable by the user only (0600 on Unix) | feature | sprint-102/task-004 | desktop-daemon-registry § Public contract 1 (file mode); D13, D27 |
| task-003 | Engine: registry in `Session`, current entry, `daemon.list`, `daemon.switch` | feature | task-001, task-002, sprint-103/task-001 | desktop-daemon-registry § Public contract 1–2, § Launch (Rust part); desktop-native-host § Storage (per entry) |
| task-004 | Engine: `daemon.add`, `daemon.update`, `daemon.remove` | feature | task-003 | desktop-daemon-registry § Public contract 2, § Adding, editing, removing; D22, D23 |
| task-005 | `ui.inspect` + app CLI over the registry; guard test against leaked secrets | feature | task-004 | desktop-daemon-registry § Public contract 1 (secrets), § Acceptance criteria (control socket, no secret) |

Waves:

| Wave | Tasks | Why not wider |
|---|---|---|
| 1 | t001 ∥ t002 | two crates, no shared file |
| 2 | t003 | needs both |
| 3 | t004 | same engine files |
| 4 | t005 | needs every registry command |

### sprint-108-desktop-local-daemon
> **What it ships.** `features/desktop-daemon-registry.md` § Public contract 7, § Finding and
> running the CLI, § Local daemon state and the local half of § 2: the app finds an installed
> `pi-studio`, starts, stops and restarts its daemon through it, and knows what to dial. Still no
> Tauri: everything is tested with fake hooks and a fake CLI script.
>
> **Found at planning time.**
> - The engine is pure (it builds for wasm32, and its command test runs every command with hostile
>   input), so a command cannot run the CLI. `daemon.local.*` queue a request; the host carries it
>   out through the shell crate and hands the outcome back (t003, t004).
> - For the same reason `daemon.local.refresh` answers `{ accepted: true }`, not the `LocalState`
>   the spec promises: a probe takes up to 15 s. The state arrives as a change.
> - The CLI exits non-zero while printing a valid answer (`daemon status --json` when the daemon is
>   down; `daemon start --json` with `no_keypair` while the daemon is healthy). The app reads the
>   answer line and ignores the exit code (t001).
> - `daemon status --json` has no test in `packages/cli`, and nothing pins what `--version` prints
>   (t005).
> - Both binaries (the app and the app's CLI) need the process hooks, so their standard-library
>   implementation lives in the shell crate, native only (t002).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Reading the CLI's answers: answer line, meaning, version, dial address (pure) | feature | sprint-107/task-005 | desktop-daemon-registry § Public contract 7, § Local daemon state |
| task-002 | Process hooks: shell environment, finding the CLI, running it with a time limit | feature | task-001, sprint-105/task-003 | desktop-daemon-registry § Finding and running the CLI; D10 |
| task-003 | Engine: local daemon state, `daemon.local.*` as queued requests, the dial answer | feature | sprint-107/task-005 | desktop-daemon-registry § Public contract 2 (local), § Launch (`resolveCurrent`); D3, D11 |
| task-004 | Supervisor: carry out requests through the CLI; resolve what to dial; app CLI drains them | feature | task-001, task-002, task-003 | desktop-daemon-registry § Local daemon state, § Launch, § Error handling (adoption, failures); D3, D18 |
| task-005 | `packages/cli`: contract tests for the output the desktop app reads | test | — | desktop-daemon-registry § Public contract 7 |

Waves:

| Wave | Tasks | Why not wider |
|---|---|---|
| 1 | t001 ∥ t003 ∥ t005 | shell crate, engine crate, `packages/cli`: disjoint |
| 2 | t002 | shares the shell crate with t001 |
| 3 | t004 | joins the three |

t005 depends on nothing and may run at any time.

### sprint-109-desktop-registry-wiring
> **What it ships.** `features/desktop-daemon-registry.md` § Public contract 3 and 5, § Launch and
> § Switching, on the desktop side: the registry reaches the page, a switch reloads the window on
> another entry, and the native "Daemons" menu works. The workbench does not read the registry
> yet, so the window still shows the old connection bar after this sprint.
>
> **Found at planning time.**
> - The Daemons screen and the switcher cannot be opened in a browser: the web client has no
>   registry. So the wiring comes before the workbench surfaces (sprint 110), which are then
>   exercised in the desktop webview. t001 (the contract and an in-memory registry) is the only
>   workbench task here.
> - The spec's `HostDaemons` gives the workbench no way to read or change the two settings its
>   Daemons screen holds. t001 adds `snapshot().settings` and `setSettings`.
> - The page may call only listed commands, so the reach is three commands: one that runs an
>   allow-listed engine command, one that answers what to dial (the only one returning secrets,
>   and only for the current entry), one that switches. Two events go to the page (t002–t003).
> - Rust cannot see the page's connection state, so from the native menu the current entry does
>   nothing; the spec's "unless the connection is down" applies to the workbench switcher (t004).
> - A custom menu replaces Tauri's default one. macOS relies on the default for the Edit
>   shortcuts, so the standard menus are kept explicitly (t004; checked in s111).
> - A menu switch reloads the page without waiting for writes the page had not sent yet: the same
>   open check as a layout change just before closing (s103/t004). The page's own switch waits.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Workbench: `HostDaemons` contract, `app.minDaemonVersion`, in-memory registry for tests | feature | sprint-105/task-002 | desktop-daemon-registry § Public contract 3; workbench-host-adapter § Amendment |
| task-002 | App: registry and first probe at launch, boot snapshot, page commands, `daemons_changed` | feature | sprint-108/task-004, sprint-105/task-003 | desktop-daemon-registry § Launch, § Public contract 1 (secrets), § 3; desktop-native-host § Public contract 1, 5 |
| task-003 | App: the switch (transfer confirm, flush, last used, reload) | feature | task-002 | desktop-daemon-registry § Switching; D16, D25 |
| task-004 | The native "Daemons" menu (model in the shell crate, built and rebuilt by the app) | feature | task-003 | desktop-daemon-registry § Public contract 5; D14 |
| task-005 | Frontend: the `daemons` member of the desktop host | feature | task-001, task-003 | desktop-daemon-registry § Public contract 3; desktop-native-host § Public contract 2 (`daemons`) |
| task-006 | Live checks of the wiring with the real CLI (Linux webview) + documents | test | task-004, task-005 | desktop-daemon-registry § Acceptance criteria (0600, no secret, control socket), § TODO(verify) (90 s) |

Waves:

| Wave | Tasks | Why not wider |
|---|---|---|
| 1 | t001 ∥ t002 | `packages/workbench` and `desktop/` Rust: disjoint |
| 2 | t003 | same app files as t002 |
| 3 | t004 ∥ t005 | Rust and the frontend's `src/`: disjoint |
| 4 | t006 | orchestrator |

### sprint-110-workbench-daemons-ui
> **What it ships.** `features/desktop-daemon-registry.md` § Public contract 4 and the workbench
> half of § Launch and § Adding, editing, removing: in the desktop app the connection bar is a
> switcher, a Daemons screen manages entries and the local daemon, and nothing is typed at launch.
> The web client is unchanged.
>
> **Found at planning time.**
> - The connection store keeps only an error message; D23 needs the SDK's reason code
>   (`wrong_key`). t001 adds it.
> - A stop can come from the screen, the native menu or the control socket, and the engine command
>   cannot ask. The confirm is the caller's, and the window reacts to the `stopping` state, so all
>   three paths end the same way (t005).
> - The registry file has no field for "pairing link no longer valid": the marker lasts until the
>   link is replaced or the app restarts (t005).
> - Whether a rotated key shows up as `wrong_key` or `daemon_offline` was not tried; t007 records
>   it.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Connection boot through `resolveCurrent`; daemons store, hook and labels; failure reason kept | feature | sprint-109/task-001 | desktop-daemon-registry § Launch (workbench part), § Error handling; D17, D18, D19 |
| task-002 | The connection bar becomes a switcher | feature | task-001 | desktop-daemon-registry § Public contract 4 (connection bar); D15 |
| task-003 | The Daemons screen: entries, local daemon, settings, remove | feature | task-001 | desktop-daemon-registry § Public contract 4 (Daemons screen), § 6; D11, D14, D22 |
| task-004 | Add and edit forms; a stored secret is never shown | feature | task-003 | desktop-daemon-registry § Public contract 4 (edit form), § Adding, editing, removing; D13, D23, D24 |
| task-005 | Reactions: stop, removal, a dead pairing link, a dropped local connection, the menu | feature | task-002, task-004 | desktop-daemon-registry § Local daemon state (stop), § Adding, editing, removing; D18, D22, D23 |
| task-006 | The outdated-daemon notice | feature | task-003 | desktop-daemon-registry § Public contract 4 (outdated notice); D5 |
| task-007 | Live checks in the desktop webview and the web client + documents | test | task-005, task-006, sprint-109/task-006 | desktop-daemon-registry § Acceptance criteria, § Error handling, § TODO(verify) |

Waves:

| Wave | Tasks | Why not wider |
|---|---|---|
| 1 | t001 | everything else uses its store and labels |
| 2 | t002 ∥ t003 | `features/connection/` and new files under `features/daemons/` + the shell mount: disjoint |
| 3 | t004 ∥ t006 | forms under `features/daemons/` and a notice hook: disjoint; workbench docs go in the summaries |
| 4 | t005 | needs the switcher and the forms |
| 5 | t007 | orchestrator |

t001–t006 touch only `packages/workbench` and depend on sprint-109/task-001 alone, so they may run
while sprints 107–109 are still in progress; only t007 needs the app.

### sprint-111-desktop-daemon-registry-close
> **What it ships.** The evidence and the documents for `features/desktop-daemon-registry.md`, and
> with them desktop milestone 1 (native host + registry) closed for Linux.
>
> **Found at planning time.** As in sprint 106, t002 needs a person with a Mac and a Windows
> machine and is expected to wait in `blocked/`; it can be run in the same sitting as s106/t002.
> t004 (added 2026-11-20) extends s106/t004's CI workflow so that person checks only what a
> runner cannot.
> "The CLI is found when the app is started without a terminal" can only be approximated on the
> development machine (a launch with an emptied environment, t001); the real case is a launch from
> the macOS dock (t002).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Linux acceptance run for the registry + the checklist's registry section | test | sprint-110/task-007, sprint-106/task-001 | desktop-daemon-registry § Acceptance criteria (all), § TODO(verify) (shell environment); desktop-native-host § Acceptance criteria (the three that need a registry) |
| task-002 | macOS and Windows: run the registry section of the platform checklist | test | task-001 | desktop-daemon-registry § Acceptance criteria (Windows, version manager), § TODO(verify) (macOS and Windows, WSL2) |
| task-003 | Documents and spec close for the registry; milestone 1 closed | docs | task-001, sprint-106/task-003 | desktop-daemon-registry § Acceptance criteria (documents); workbench-host-adapter § Amendment (`daemons`, `minDaemonVersion`) |
| task-004 | Automated platform checks on macOS and Windows runners (registry) | test | task-001, sprint-106/task-004 | desktop-daemon-registry § Acceptance criteria (macOS CLI lookup, 0600, Windows `unsupported`), § TODO(verify) (shell environment) |

t001 first, then t004 (both edit `desktop/docs/platform-checks.md`), then t002 and t003 one after
the other (both may edit the checklist and the spec).

### sprint-112-desktop-ipc-benchmark
> **What it ships.** The measurement that milestone 2 starts with, and its verdict. Nothing of the
> shipped app changes: the benchmark is its own application (`desktop/apps/ipc-bench`), and the
> `net` crate's pure parts are used by it and, later, by the bridge.
>
> **The gate (owner's decision T3).** t007 states whether Tauri's IPC is fast enough against the
> accepted pass marks (P1). If it is not, sprints 115 and 116 are blocked and a design task for
> another bridge is added; a socket left in the webview is not the fallback. Sprints 113 and 114
> do not wait for the gate.
>
> **Result (2026-11-22): the gate failed.** t007 ran the benchmark on Linux and five times on the
> macOS and Windows runners (draft pull request 60). On Windows the batched channel carried about
> 30 MiB/s and missed B1, B2 at 4 and 64 KiB, B4 and B5 in three full runs; on macOS it missed B4
> in two of three; the per-frame channel missed more and lost a message once. The nine tasks of
> sprints 115 and 116 are in `blocked/`. A loopback WebSocket proxy owned by Rust was added to the
> benchmark and met the marks on all three platforms except B4 memory growth, which the baseline
> misses too. Numbers: `swe/notes/desktop-ipc-benchmark.md`. **On 2026-11-22 the owner chose the
> loopback proxy on all three platforms (spec decision T5).** t008 rewrote the spec's §§ 2–3 and
> the nine tasks, which are back in `backlog/`; the owner accepted proposals P11–P16 the same day.
> Building sprints 115–116 waits for the owner's word.
>
> **Found at planning time.** Read in Tauri 2.12.5: a channel message under 1,024 raw bytes is
> delivered by evaluating a script and a larger one through an extra fetch, so per-frame and
> batched delivery are both measured. Row B2's frame sizes are guesses until t001 measures a real
> flood. The macOS and Windows runs (t007) need the branch pushed and a pull request, which need
> the owner's word.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Measure what a daemon sends: frame sizes of a terminal flood, the largest frames | test | none | desktop-transport-bridge § 1 (B2–B4), § TODO(verify) (the numbers of P1; largest frame) |
| task-002 | Benchmark application: scaffold, local WebSocket server, baseline workloads | feature | none | desktop-transport-bridge § 1 (application, B1–B6), § 8 |
| task-003 | `net` crate, pure parts: frame batch codec, inbound window, outbound order buffer | feature | none | desktop-transport-bridge § 3, § 8 |
| task-004 | Benchmark: the bridge candidates (per-frame and batched channel, raw invokes with `seq`, acknowledgements) | feature | task-002, task-003 | desktop-transport-bridge § 1 (candidates), § 2, § 3, § TODO(verify) (IPC path per webview) |
| task-005 | Benchmark: echo under load, a hidden window, worker timers (B7, B8) and memory | feature | task-004 | desktop-transport-bridge § 1 (B4, B7, B8), decision P7 |
| task-006 | Workflow: run the benchmark on a macOS and a Windows runner | chore | task-005 | desktop-transport-bridge § 1 (where it runs) |
| task-007 | Run the benchmark on three platforms, write the note, state the gate | test | task-001, task-006 | desktop-transport-bridge § 1 (pass marks, outcome), § Acceptance criteria (Benchmark), decisions T3, P1, P2 |
| task-008 | Choose the bridge design, respecify § 2–3, replan sprints 115 and 116 | design | task-007 | desktop-transport-bridge § 1 (If it fails), § 2, § 3, decisions T3, T5, P11–P16 |

t001, t002 and t003 are independent (a script and a note; a new application; a new crate) and run
in parallel. t004, t005 and t006 follow in order. t002 and t003 both edit `desktop/Cargo.toml`
and `desktop/xtask/src/layers.rs` (one line each): the second to land re-reads them.

### sprint-113-desktop-secret-store
> **What it ships.** Passwords and pairing links leave `daemons.json` for the operating system's
> keychain, or for a user-only `secrets.json` where no keychain exists (P3, P4). The registry
> file becomes version 2 (P5). The page still receives a direct entry's password at connect until
> sprint 116: only where the secret is kept changes here.
>
> **Found at planning time.** A keychain call can block on a system prompt, and the owner thread
> must keep answering meanwhile: t004 decides how (the spec leaves it open). The released 0.1.0
> app refuses a version 2 file, sets it aside and shows only the local entry (accepted, P5). On an
> unsigned macOS build the keychain is expected to ask again after each update (accepted by the
> owner for now). t007 changes `packages/workbench`, so merging it publishes an npm release.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `secrets` crate: the store's contract, the memory and file backends | feature | none | desktop-transport-bridge § 5, § Data & persistence touchpoints, § 8 |
| task-002 | Keychain backend: macOS Keychain, Windows Credential Manager, the Secret Service on Linux | feature | task-001 | desktop-transport-bridge § 5 (`keychain`), § TODO(verify) (the keychain crate) |
| task-003 | `model` crate: registry file version 2, without secrets | feature | none | desktop-transport-bridge § Launch and migration, decisions P3, P5; desktop-daemon-registry § 1 (amended) |
| task-004 | Engine: the secret store in `Session`, migration at launch, the dial answer from the store | feature | task-001, task-003 | desktop-transport-bridge § 5 (blocking), § Launch and migration, § TODO(verify) (store off the owner thread) |
| task-005 | Engine commands: add, update and remove entries with their secrets in the store | feature | task-004 | desktop-transport-bridge § 5 (engine commands) |
| task-006 | App and CLI binaries: backend choice at launch, `--secret-store`, `secretStore` in the views | feature | task-002, task-005 | desktop-transport-bridge § 5 (backend choice), § 7 (`secretStore`) |
| task-007 | Workbench: `secretStore` in the registry view and the Daemons screen's line | feature | none | desktop-transport-bridge § 5 (the line), § 8; workbench-host-adapter (`daemons`, amended) |
| task-008 | Linux live checks and documents for the secret store | test | task-006, task-007 | desktop-transport-bridge § Acceptance criteria (Secrets) |

t001, t003 and t007 are independent and run in parallel. t002 can run beside t004 and t005 (it
touches only the `secrets` crate, which they use through its contract).

### sprint-114-desktop-resume-signals
> **What it ships.** The app tells the page when the machine woke or its network changed, and the
> workbench probes and reconnects as it already does for a tab that became visible (P7, P8). The
> socket is still the webview's in this sprint; the signals work with either.
>
> **Found at planning time.** A sleep cannot be produced in the container: t004 stops and
> continues the app's processes while the daemon restarts, which gives the same situation. A
> real sleep is sprint 117's manual task.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Wake detection and the `connection_resume` event | feature | sprint-113/task-006 | desktop-transport-bridge § 6 (`wake`), § 4 (the event), § 7 (`resumeSignals`), decision P8 |
| task-002 | Network change detection | feature | task-001 | desktop-transport-bridge § 6 (`network`), § TODO(verify) (the interface-address crate) |
| task-003 | Desktop host: a `connection` member whose `onResume` also hears the app | feature | none | desktop-transport-bridge § 4 (`onResume`, `timers`), decision P7 |
| task-004 | Linux live check: stop and continue, and an address change | test | task-001, task-002, task-003 | desktop-transport-bridge § Acceptance criteria (Resume), § After a wake |

t001 depends on s113/t006 only because both add to `ui.inspect`'s `connection` object. t003 is
TypeScript only and runs beside t001 and t002.

### sprint-115-desktop-bridge-core
> **What it ships.** The parts of the proxy, each tested alone: the `net` crate can dial a daemon
> and can put a loopback WebSocket in front of that socket that only the app's page can use; Rust
> and the workbench agree on what URL a stored address means; the page has a `Transport` that asks
> Rust where to connect. Nothing is wired into the app yet.
>
> **Rewritten on 2026-11-22.** The gate failed for the channel design (sprint 112) and the owner
> chose a loopback WebSocket proxy owned by Rust (spec decision T5). t001 and t003 carry over;
> t002 became the proxy (and moves the channel-only modules of `net` into the benchmark, P16);
> t004 shrank to a wrapper around the SDK's WebSocket transport.
>
> **Found at planning time.** The benchmark's `proxy.rs` is the measured sketch for t002; it has no
> TLS, no password, no `Host` check and no size cap. t003's vectors file sits under
> `packages/workbench` unless the implementer chooses `desktop/` to avoid an npm release.
>
> **Built 2026-11-22 (4/4 tasks, in two waves: t001, t003, t004, then t002).** `net` has `dial` and
> the loopback proxy (83 tests); the address rule has 59 shared vectors; the benchmark kept the
> channel modules and its B4 memory rule changed (P14); the layer check no longer lets a layer-7
> crate depend on `tauri` (found in t002). The Windows and macOS builds of the TLS crates were first
> exercised in sprint 117's runner run and passed.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `net` crate: dialling (TCP, TLS, the WebSocket upgrade, error classes) | feature | sprint-112/task-003, sprint-112/task-008 | desktop-transport-bridge § 2, § 3 (the daemon's leg), § 6 (socket options), § 8 (TLS trust), § Error handling, § TODO(verify) (TLS licences), decision P12 |
| task-002 | `net` crate: the loopback proxy (the page's leg, the pump, limits, the set of connections) | feature | task-001 | desktop-transport-bridge § 2 (limits), § 3, § 7 (states, counters), decisions T5, P11, P13, P15, P16 |
| task-003 | The address rule in Rust, with test vectors shared with the workbench | feature | sprint-112/task-008 | desktop-transport-bridge § 2 (the `url` rule), decision P9 |
| task-004 | Desktop host: the proxied `Transport` in TypeScript | feature | sprint-112/task-008 | desktop-transport-bridge § 2, § 4 (the proxied `Transport`), § Error handling (`local_connection`) |

t001, t003 and t004 are independent (three different places) and run in parallel.

### sprint-116-desktop-bridge-wiring
> **What it ships.** The window connects to a local or direct entry through Rust, and a daemon's
> password no longer reaches the page. Relay entries are unchanged (T1).
>
> **Rewritten on 2026-11-22** for the loopback proxy (spec decision T5): one page command instead
> of five and a channel. t002, t003 and t004 carry over almost unchanged; t005 gained a run for
> the local port.
>
> **Found at planning time.** The choice between the proxy and the webview's own socket to the
> outside follows the kind of the current entry, not the shape of the connect target: a relay
> entry whose pairing link carries a direct host hint stays on the webview's socket. A download
> still passes through the page until milestone 3; t005 reports the rate against sprint 104's (P2
> accepts half; the benchmark measured the proxy near the direct rate).
>
> **Built 2026-11-22 (5/5 tasks: t001; t002 beside t003; t004; t005).** The live run (t005) found two
> defects, both fixed: a refused `transport_open` left the connection bar on "connecting…" (the host
> now reports a close, t003's code), and a 401 or a certificate error read "connection refused"
> (`shortConnectionReason` in `packages/workbench`, shared with the web client). t003's last criterion
> (a live check that needs t002's `ui.inspect`) was an undeclared dependency on t002: it was run in
> t005 instead. The 1 GiB criterion stays open for the `bufferedAmount` pause, which WebKitGTK does
> not show.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | App binary: `transport_open`, the proxied connections, closing on boot and switch | feature | sprint-115/task-002, sprint-115/task-003, sprint-113/task-006 | desktop-transport-bridge § 2, § 3, § Opening a connection, § Error handling, decisions T1, T5, P9, P11–P13 |
| task-002 | `ui.inspect`: the proxied connections and the last error | feature | task-001 | desktop-transport-bridge § 7, decision P10 |
| task-003 | Desktop host: `createTransport` picks the proxy for local and direct entries | feature | task-001, sprint-115/task-004, sprint-114/task-003 | desktop-transport-bridge § 4 (`createTransport`), decisions T1, T5 |
| task-004 | `daemon_resolve_current` no longer returns a password | feature | task-003 | desktop-transport-bridge § 4 (last paragraph), § Acceptance criteria (Bridge, first item) |
| task-005 | Linux live checks for the proxy | test | task-002, task-004 | desktop-transport-bridge § Acceptance criteria (Bridge), § Error handling, decisions P14, P15 |

t002 and t003 can run in parallel after t001 (Rust and TypeScript, different files).

### sprint-117-desktop-transport-bridge-close
> **What it ships.** The evidence and the documents for `features/desktop-transport-bridge.md`,
> and with them desktop milestone 2.
>
> **Found at planning time.** t003 needs a person with real machines (a runner cannot sleep) and
> is expected to wait in `blocked/`; it does not hold the other tasks. No daemon runs on Windows,
> so t002's Windows check connects the page to a small stand-in server that answers `hello` with
> the fixture's `status` frame.
>
> **Run 2026-11-22: 3 of 4 tasks done, t003 blocked for a person.** t001 (Linux acceptance:
> resume through the proxy, a frozen daemon, the `network` reason, the secrets) and t002 (the
> runner checks: green on macOS, 17 checks, and Windows, 15 checks, in run 44979817186, with the
> keychain usable unattended on both) are done; t004 closed the documents and the spec. t003 (a real
> sleep, an unsigned macOS build, a firewall prompt, and the `bufferedAmount` pause on Windows) is in
> `blocked/` until the owner runs the milestone 2 section of `desktop/docs/platform-checks.md`.
>
> **Closed 2026-11-22: 4 of 4.** t003 done in part and waived: the owner's MacBook (macOS arm64)
> failed the first sleep (terminal and chat dead after the wake; workbench fix `e1ebf23`) and passed
> with the fixed build (run 45008686113). The owner accepts the other machines, the relay entry and
> M2–M6 as working without a run; they stay open rows in `desktop/docs/platform-checks.md`.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Linux acceptance run for milestone 2, and the checklist's new items | test | sprint-116/task-005, sprint-114/task-004, sprint-113/task-008 | desktop-transport-bridge § Acceptance criteria (all), § TODO(verify) |
| task-002 | Automated platform checks on macOS and Windows runners for milestone 2 | test | task-001 | desktop-transport-bridge § 7, § Acceptance criteria (Bridge, Secrets), § TODO(verify) (keychain on macOS, control socket on Windows) |
| task-003 | A person: sleep and wake on real machines, and the keychain on macOS and Windows | test | task-001 | desktop-transport-bridge § Purpose (the check), § Acceptance criteria (Resume, last item) |
| task-004 | Documents and spec close for milestone 2 | docs | task-001, task-002 | desktop-transport-bridge § Acceptance criteria (Gates and documents) |

t001 first; then t002 and t003 (both add results to `desktop/docs/platform-checks.md`), then t004.

### sprint-118-upload-atomic-paced
> **What it ships.** The daemon half of `features/desktop-transfer-engine.md` (§ 10): an upload
> never leaves half a file and never grows the daemon's memory. Both clients get it; no client
> changes.
>
> **Found at planning time.** The owner ruled on 2026-11-22 that compatibility does not matter, so
> the spec was revised before planning (R1–R4): D14 ("the partial file stays") became R3, and the
> daemon change D4 had excluded became R4. Merging a change under `packages/` publishes an npm
> release, so the work stays on `feat/desktop-transfer-engine` until the owner merges. No disk here
> is slow enough to force the pacing: t002's unit test with a slowed writer is the evidence for the
> bound, t003 reports what a real run showed.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Daemon: an upload is written to a temporary file and renamed when complete (R3) | feature | — | desktop-transfer-engine § 10, R3, § Error handling |
| task-002 | Daemon: an upload is paced by not reading the session's socket (R4) | feature | task-001 | desktop-transfer-engine § 10 (Pacing), R4 |
| task-003 | Live check of the daemon's upload changes with the browser client and the SDK | test | task-001, task-002 | desktop-transfer-engine § Acceptance criteria (R3, R4 rows), § TODO(verify) |

In order: t001 and t002 edit `file-transfer.ts`. The sprint is independent of 119 and 120 and can
run beside them.

### sprint-119-workbench-transfer-activities
> **What it ships.** The host contract and the status lines of `features/desktop-transfer-engine.md`
> (§ 6, § 7), working in the web client with the page's own transfers. The desktop app shows the
> same lines with its page path until sprint 122.
>
> **Found at planning time.** There is no DOM test setup: the texts, the cap of four lines and the
> cancel logic live in pure modules with unit tests, and the drawing is checked live (t004). The
> owner looks at the web client before a merge. `UploadOptions` is renamed without an alias (R2),
> so the desktop frontend's type check is part of t001's gate.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Host contract: `TransferOptions`, and cancel and progress in the browser host (R2, S7) | feature | — | desktop-transfer-engine § 6; workbench-host-adapter § The 2026-11-22 amendment |
| task-002 | Activities: the store, and uploads and saves that register in it (D8, D11, S8) | feature | task-001 | desktop-transfer-engine § 7 |
| task-003 | Explorer: the activity lines with Cancel; the other save triggers stay silent on a cancel | feature | task-002 | desktop-transfer-engine § 7 |
| task-004 | Live check of the activity lines in the web client, and the documents | test | task-003 | desktop-transfer-engine § Acceptance criteria (browser-client row) |

In order. The sprint is independent of 118 and 120.

### sprint-120-desktop-transfer-wire
> **What it ships.** A Rust crate that can open a second connection to a daemon, say `hello`, ask
> and be answered, and notice a dead daemon; with a stand-in daemon to test against. No transfer
> yet, and nothing the user can see.
>
> **Found at planning time.** This is the first Rust code that reads the daemon's protocol (the
> proxy of milestone 2 passes frames unread), so its tests read the published fixtures from
> `packages/protocol/fixtures/external-clients/`. `net` gets one new parameter (the message
> limit); the layer rule changes from "only an app binary may use `net`" to "only `transfer` and
> an app binary".

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | New crate `pistudiodesktop-transfer` at layer 8; `net::dial` takes a message limit (S2, S3) | chore | — | desktop-transfer-engine § 9, § 3 (Dial) |
| task-002 | Wire: the envelopes and the file-transfer frames, tested against the published fixtures (D20) | feature | task-001 | desktop-transfer-engine § 3, § 4, § 5 |
| task-003 | A stand-in daemon for the engine's tests | test | task-002 | desktop-transfer-engine § Acceptance criteria (Tests and machines) |
| task-004 | The bulk connection: handshake, requests, liveness (D6, S3) | feature | task-003 | desktop-transfer-engine § 3 |

In order. The sprint is independent of 118 and 119.

### sprint-121-desktop-transfer-engine
> **What it ships.** The engine, complete and tested in its own crate against the stand-in: both
> directions, the queue, the connection's life, recovery. Still nothing the user can see.
>
> **Found at planning time.** The engine gets its sockets from a supplier the caller gives it, so
> the crate knows nothing of the registry or the secret store; that supplier is also where a relay
> or an SSH stream plugs in at milestone 4.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | An upload over the bulk connection (§ 4, S11) | feature | sprint-120/task-004 | desktop-transfer-engine § 4 |
| task-002 | A save over the bulk connection (§ 5, S12) | feature | sprint-120/task-004 | desktop-transfer-engine § 5 |
| task-003 | The engine: the queue, three at once, the connection on demand, progress and the snapshot (D6, D7) | feature | task-001, task-002 | desktop-transfer-engine § The queue, § 2 (the event), § 3 (Close), § 8 |
| task-004 | Recovery: reconnect, wake, what is final and what is retried, resume and restart (D5, D12, S9) | feature | task-003 | desktop-transfer-engine § The connection and its recovery |
| task-005 | Hardening: a drop and a cancel at every stage, a hostile daemon, nothing leaks | test | task-004 | desktop-transfer-engine § Acceptance criteria (Tests and machines), § Error handling |

t001 and t002 can run in parallel (different files; both add a module line to `lib.rs`), then
t003, t004, t005 in order.

### sprint-122-desktop-transfer-wiring
> **What it ships.** The engine in the app: the Upload button opens the native picker, uploads and
> saves run in Rust for local and direct entries, and every behaviour criterion is seen in the real
> webview on Linux.
>
> **Found at planning time.** `shell` cannot depend on `transfer` (layer 8), so the source and the
> sink are implemented in the app binary over `shell`'s picked-files table and `Saves`. The page
> command list goes from 16 to 20. t006 is built against a fake `ipc` and needs only the contract
> of sprint 119, so it runs beside t005.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `--transfers <engine\|page>` and `boot.transfers` (D18, S4) | feature | — | desktop-transfer-engine § 1 |
| task-002 | The native open dialog and `upload_pick` (D3, D20) | feature | task-001 | desktop-transfer-engine § 2 (`upload_pick`) |
| task-003 | `Saves`: the engine's sink, and one save per destination (S1, D15) | feature | — | desktop-transfer-engine § 2 (`transfer_save`), § 9 |
| task-004 | The transfers view and `ui.inspect` (D19, S10) | feature | task-001 | desktop-transfer-engine § 8 |
| task-005 | App binary: `transfer_upload`, `transfer_save`, `transfer_cancel`, the event, and the wiring | feature | task-002, task-003, task-004, sprint-121/task-005 | desktop-transfer-engine § 2, § 3 (Who, Dial), § 8 (the log), § Leaving |
| task-006 | Desktop host: `files` through the engine (§ 6) | feature | task-001, sprint-119/task-001 | desktop-transfer-engine § 6, § The desktop host's choice |
| task-007 | Linux live checks of the engine in the real webview, and the documents | test | task-005, task-006, sprint-118/task-002, sprint-119/task-003 | desktop-transfer-engine § Acceptance criteria (Behaviour) |

t001 and t003 first, in parallel; then t002 and t004 (both add a hook to `shell`'s `services.rs`:
one after the other), with t006 beside them; then t005; then t007. t001–t004 and t006 do not need
sprint 121 and can start while it runs.

### sprint-123-desktop-transfer-engine-close
> **What it ships.** The evidence and the documents for `features/desktop-transfer-engine.md`, and
> with them desktop milestone 3.
>
> **Found at planning time.** t001 needs about 20 GiB of free disk. t004 sets the app's
> `minDaemonVersion` to the release that carries sprint 118, a number that exists only after the
> branch is merged: the daemon changes are released before, or with, the app.
>
> **Changed 2026-11-22 by the owner:** t002 (runner checks on macOS and Windows) and t003 (a person
> on real machines) were removed: the owner will not test manually. Milestone 3 is checked on Linux
> only; the macOS and Windows behaviour stays unverified.
>
> **Closed 2026-11-22: sprints 118–123 built, 26 of 26 tasks done.** Checked on Linux only. Open
> for the owner: the daemon grew 94 MiB on a fresh daemon's first 5 GiB upload (mark 64 MiB; the
> page path grew it 74 MiB too). `minDaemonVersion` is 0.0.127: `main` published 0.0.126 from
> older code while the branch was open. t005 was added after the close, on the owner's choice to
> clean up `.pistudio-upload-*.part` files a killed daemon leaves.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | The 5 GiB check, the Linux acceptance run, and the checklist's milestone 3 section (D16) | test | sprint-122/task-007 | desktop-transfer-engine § Acceptance criteria (The check; all) |
| task-004 | Documents and spec close for milestone 3; `minDaemonVersion` (R1) | docs | task-001 | desktop-transfer-engine (status, criteria), R1 |
| task-005 | Daemon: remove upload temporary files a killed daemon left (owner's decision) | feature | task-004 | desktop-transfer-engine § TODO(verify) (R3's temporary file) |

t001, then t004, then t005. Numbers 002 and 003 are not used (removed).

> **Closed 2026-11-22: sprints 124–130 built, 27 of 27 tasks done** (`features/desktop-relay-ssh.md`). Checked on Linux; the macOS and Windows builds passed in `desktop-release.yml` (manual runs, nothing published) and were not run (owner). Changed during the run: the plan assumed Desktop CI builds on macOS and Windows (it is Linux only; 124/t002 used the manual release run); 130/t002 (documents) was made to depend on 129/t004 instead of 130/t001. Found live and fixed: a page whose first connect failed never started its reconnection manager, so `connection_resume` after Trust or remote Start did nothing (129/t005; the browser client is unchanged, seen on 2026-11-23: its host has no registry, so the new row does nothing there). Open: `"$SHELL" -lic` on bash only; a 45 s SSH connect through a slow hop not seen live (the page has no connect timer of its own); the Windows agent branch built, not run.

### sprint-124-desktop-relay-ssh-foundation
> **What it ships.** The ground milestone 4 (`features/desktop-relay-ssh.md`) builds on: two empty
> crates with every dependency, proof that they build on all three runners, the pairing-link
> parser, and a daemon socket the proxy and the engine take whatever carries it.
>
> **Found at planning time.** Desktop CI runs on pull requests only, so t002 needs the branch
> pushed and a draft pull request. A failure of `russh` there stops the SSH sprints (127 onward)
> and goes to the owner; the relay sprints do not depend on it. The address rule's vectors
> (`normalize-url.vectors.json`) are the pattern for the link vectors.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Crates `relay` and `ssh` with their dependencies, the layer table and the licences | chore | — | desktop-relay-ssh S1, § 12, TODO (build, licences) |
| task-002 | The new dependencies build on the macOS and Windows runners | test | task-001 | desktop-relay-ssh § Acceptance criteria (Build), TODO (build) |
| task-003 | The pairing-link parser in `model`, with vectors shared with the SDK | feature | task-001 | desktop-relay-ssh § 4 |
| task-004 | `net`: `DaemonSocket`, `dial_over`, and the proxy and the engine over it | refactor | task-001 | desktop-relay-ssh § 6, D2, S2 |

t001 first; then t002, t003 and t004 in parallel (t003 edits `model` and the engine's add/update,
t004 `net`, `transfer` and the app's two callers).

### sprint-125-desktop-relay-client
> **What it ships.** Relay protocol 2's client side in Rust, tested against the published fixtures
> and a relay stand-in, ready for the proxy and the engine.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Relay crate: session id and the encrypted channel, against the fixtures | feature | sprint-124/task-001 | desktop-relay-ssh § 5, D3 |
| task-002 | Relay crate: connect, pairing and the reasons, against a relay stand-in | feature | task-001, sprint-124/task-003, sprint-124/task-004 | desktop-relay-ssh § 5, S5, § Error handling (relay) |
| task-003 | Relay crate: the open channel as a `DaemonSocket` | feature | task-002 | desktop-relay-ssh § 5, § 6, S4 |

In order.

### sprint-126-desktop-relay-wiring
> **What it ships.** A relay entry runs in Rust: the page gets the relay's address, never the link;
> transfers use the engine; the relay half of milestone 4 is seen in the real webview on Linux.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Engine: the relay plan without the link, and `secret_guard` | feature | sprint-124/task-003 | desktop-relay-ssh § 3, D5, S3 |
| task-002 | App binary: `transport_open` and the engine's connector dial a relay entry | feature | task-001, sprint-125/task-003 | desktop-relay-ssh § Opening a connection, § What the engine retries |
| task-003 | Desktop host: every kind proxied, the relay reason rethrown, the engine for relay, the CSP | feature | task-001 | desktop-relay-ssh § 9, D4, D6, S14 |
| task-004 | Linux live checks of a relay entry in the real webview | test | task-002, task-003 | desktop-relay-ssh § Acceptance criteria (Relay; recovery) |

t001; then t002 and t003 in parallel; then t004. Sprint 126 may run beside sprint 127.

### sprint-127-desktop-ssh-client
> **What it ships.** The SSH client as a crate: config, known hosts, login through hops, the daemon
> channel and remote commands, all tested against an in-process SSH server (S16).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | SSH crate: resolving a host through `~/.ssh/config`, and the host list | feature | sprint-124/task-002 | desktop-relay-ssh § 7 (Resolve, Hops), D9, D10, S12 |
| task-002 | SSH crate: known hosts in `~/.ssh/known_hosts` and the app's file | feature | sprint-124/task-002 | desktop-relay-ssh § 7 (Host key), D13, S15 |
| task-003 | SSH crate: connect, hops, login and keepalive, against an in-process server | feature | task-001, task-002 | desktop-relay-ssh § 7 (Login, Agent, Keepalive), D11, D15, D18, S9, S13 |
| task-004 | SSH crate: the daemon channel, `dial_over`, and remote commands | feature | task-003, sprint-124/task-004 | desktop-relay-ssh § 7, § 8, D21, S7 |

t001 and t002 in parallel; then t003, then t004.

### sprint-128-desktop-ssh-entry
> **What it ships.** SSH entries in the registry, the engine, the shell and the app binary: an SSH
> entry connects for the page and for transfers, a host key is trusted through a dialog, and
> Start runs on the host.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Model and secrets: kind `ssh`, registry version 3, `RemoteState`, two secret kinds | feature | sprint-124/task-004 | desktop-relay-ssh § 1, D8, D17, S10 |
| task-002 | Engine: SSH add/update/remove, the SSH plan, and `daemon.remote.*` | feature | task-001 | desktop-relay-ssh § 2, § 3, S3, S8 |
| task-003 | Shell: the remote daemon's supervisor over a command-runner hook | feature | task-002 | desktop-relay-ssh § 8, D14, D21 |
| task-004 | App binary: the shared SSH session, and `transport_open` and the connector for SSH | feature | task-002, sprint-127/task-004 | desktop-relay-ssh § 7 (the session), § Opening a connection, D15, S11 |
| task-005 | App binary: the host-key dialog, `ssh_config_hosts`, and `ui.inspect` | feature | task-004 | desktop-relay-ssh § An unknown host key, § 3, § 11, S6, S12 |

t001, t002; then t003 and t004 in parallel (t004 fills t003's hook last: if both are ready, t004
wires it); then t005. t001 does not depend on sprint 127 and can start beside it.

### sprint-129-desktop-ssh-ui
> **What it ships.** The screens for SSH entries in the workbench and the desktop host, and the SSH
> half of milestone 4 seen in the real webview on Linux against OpenSSH.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Workbench contract: SSH entries, `RemoteDaemonState`, `remote`, `sshHosts` | feature | sprint-128/task-002 | desktop-relay-ssh § 9 |
| task-002 | Daemons form: the SSH kind and the hosts of `~/.ssh/config` | feature | task-001 | desktop-relay-ssh § 10, D23, S12 |
| task-003 | Daemons row and switcher: the SSH entry's state, Start, not installed, and opening by itself | feature | task-001 | desktop-relay-ssh § 10, D22, S8 |
| task-004 | Desktop host: the SSH members and the engine for SSH | feature | task-001, sprint-128/task-005, sprint-126/task-003 | desktop-relay-ssh § 9 |
| task-005 | Linux live checks of SSH entries in the real webview | test | task-002, task-003, task-004 | desktop-relay-ssh § Acceptance criteria (SSH; recovery) |

t001; then t002, t003 and t004 in parallel (t002 and t003 both touch the Daemons screen
component: one after the other); then t005.

### sprint-130-desktop-relay-ssh-close
> **What it ships.** The measurements and the documents for `features/desktop-relay-ssh.md`, and
> with them desktop milestone 4.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Memory and rates for relay and SSH transfers, and the checklist | test | sprint-126/task-004, sprint-129/task-005 | desktop-relay-ssh § Acceptance criteria (Transfers), D19 |
| task-002 | Documents and spec close for milestone 4 | docs | sprint-129/task-004 | desktop-relay-ssh § Dependencies on other specs |

t001 and t002 are independent (changed 2026-11-22, during the run: the documents describe what the code does and need none of t001's measurements; t002 leaves the acceptance ticks to the end, after t001 and the live checks).

> **Desktop app self-update** (`features/desktop-self-update.md`, grill `grills/desktop-self-update.md`).
> Planned 2026-11-23. Milestone 5 of `docs/desktop-client-handoff.md`. The real key exists from
> sprint-131/task-002; sprint 134's workflow is checked on a pull request with test builds, and its
> real releases (134/t004) happen only after the owner merges.

### sprint-131-desktop-update-foundation
> **What it ships.** The plug-in in the app binary with its configuration, the real key in a `main`-only
> GitHub environment, and the manifest script whose output the plug-in's own type reads.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | The updater plug-in, its configuration, the test overlay and version 0.3.0 | chore | none | desktop-self-update § 1, U2, U5, P5, P15, TODO (licences) |
| task-002 | The updater key: generated, kept in a GitHub environment, public half in the config | chore | task-001 | D9, U1 |
| task-003 | The manifest script and its contract test against the plug-in's types | feature | task-001 | § 2, U3, U6, P3, P4, P7 |

t001; then t002 and t003 in parallel (t002 edits `tauri.conf.json`'s `pubkey` only).

### sprint-132-desktop-update-app
> **What it ships.** The whole update inside the app, behind commands: checked, shown in `ui.inspect`,
> installed and restarted, testable without the page.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | The setting, the update state machine, the schedule and the `Services` hook | feature | none | § 4, § Behavior (The app), P9, P14, P16 |
| task-002 | `update.*` commands, the menu item, and the `boot` and `ui.inspect` parts | feature | task-001 | § 3, § 4, U10, P1, P18 |
| task-003 | App binary: the check through the plug-in, the install kind, `--update-manifest`, the event and the menu dialog | feature | task-002, sprint-131/task-001 | § 6, U4, U9, U11–U13, P12 |
| task-004 | App binary: download, install (incl. `pkexec`), and restart | feature | task-003 | § Behavior (install, restart), D7, U7, U8, P10, P13 |

In order. t001 may start beside sprint 131.

### sprint-133-desktop-update-ui
> **What it ships.** The indicator in the window, and the Linux half of the feature seen in the real
> webview with test builds.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Workbench: the optional `updates` host member and the connection bar's indicator | feature | none | § 5, D5, U14, P8 |
| task-002 | Desktop host: `updates` over `boot`, `update_changed` and `engine_command` | feature | task-001, sprint-132/task-002 | § 5, P1 |
| task-003 | Linux live checks of the update in the real webview (test builds) | test | task-002, sprint-132/task-004, sprint-131/task-003 | § Acceptance criteria (Live, Linux) |

t001 may start at once (beside sprints 131 and 132); then t002; then t003.

### sprint-134-desktop-update-release
> **What it ships.** Releases that sign their update files, prove on three systems that the build
> updates and is updated, and only then offer it; the documents; after the merge, the first two real
> releases.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | The release check script: install, update, prove, per system | feature | sprint-132/task-004 | § Behavior (The release workflow), D8, U4, U6 |
| task-002 | `desktop-release.yml`: signed update files, per-release manifests, the update check and promotion | feature | task-001, sprint-131/task-002, sprint-131/task-003 | § 1, § 2, D6, D8, U1–U3, U5, P2 |
| task-003 | Documents and spec close for the app's self-update | docs | task-002, sprint-133/task-003 | § Dependencies on other specs |
| task-004 | After the merge: the first two publishing runs | test | task-003 | § Acceptance criteria (Release) |

t001 may run beside sprint 133; then t002, t003. t004 waits for the owner's merge.

> **Close note (2026-11-23).** Sprints 131–134 t001–t003 are done on `feat/desktop-self-update` (PR #65,
> draft). Found by running it: the self check needs its own signature (`--app-version
> <next>-selfcheck`, kept as `<file>.selfcheck.sig`), and a restarted macOS app must wait for its
> predecessor's `--control` port (`control_server::bind` retries 10 s); the plug-in's error line named the
> manifest address, so that log target is silenced. Not seen: a FUSE AppImage, `.rpm`, `.msi`, a graphical
> polkit Cancel. PR #65 merged 2026-11-23 (`98ae7e7`). t004 (the first two publishing runs) is closed as
> **waived by the owner**: the releases are assumed to work and were not observed. Milestone 5 is closed.

> **Daemon self-update** (`features/self-update.md`, rewritten 2026-11-23; grill `grills/daemon-self-update.md`).
> Roadmap step 5b. Branch `feat/daemon-self-update`. Live runs use a local npm registry in a container:
> nothing here publishes to the real registry, and no test restarts the developer's own daemon.

### sprint-135-daemon-update-foundation
> **What it ships.** A clean shutdown, a restart without a race, and the update engine where the
> daemon can use it. Useful without the rest.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Shutdown closes agent sessions and removes the PID file | bugfix | none | § Shutdown, D5, P9 |
| task-002 | `/api/health` carries the version; the CLI's stop and restart wait for the exit | bugfix | none | § CLI, § Other surfaces, D15, P13 |
| task-003 | The update engine moves to the server; install kind | refactor | none | § Install kind, § Where the code lives, P3, P4, P6 |
| task-004 | `pi-studio update` restarts a running local daemon | feature | task-002, task-003 | § CLI, P13 |

t001, t002 and t003 run in parallel (different files); then t004.

### sprint-136-daemon-update-service
> **What it ships.** The daemon checks, offers, installs, restarts and rolls back; proven with a real
> global npm install in a container.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol: the `daemon_update_*` family and the `daemonUpdate` flag | feature | none | § Public contract, P1, P2 |
| task-002 | Client SDK: daemon update methods and subscription | feature | task-001 | § Other surfaces |
| task-003 | Daemon: the update service (state, check, timer, setting, result file) and its handlers | feature | task-001, sprint-135/task-001, sprint-135/task-003 | § Check, D3, D16, P4, P5, P8 |
| task-004 | Daemon: apply, the helper, restart and rollback | feature | task-003, sprint-135/task-002 | § Apply, § The helper, D8, D11, D12, D14, P7, P8, P10, P14 |
| task-005 | Live check: a real global npm install updates itself, and rolls back | test | task-004, sprint-135/task-004 | § Acceptance criteria, § TODO(verify) |
| task-006 | Dev daemon: a scripted update for UI work | feature | task-003 | (enables sprint 137's browser check) |

t001 may run beside sprint 135. t002 beside t003; t004 and t006 after t003 (t006 writes
`dev-bootstrap.ts`, t004 `bootstrap.ts`); t005 last.

### sprint-137-daemon-update-ui
> **What it ships.** The pill, the dialog and Settings → Daemon in the workbench, seen in a browser
> against the dev daemon's scripts.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Workbench: the daemon update store and the second pill | feature | sprint-136/task-002 | § Workbench (Pill), D6, P11 |
| task-002 | Workbench: the update dialog (confirm with counts, progress, result) | feature | task-001 | § Workbench (Dialog, Reload note), D4, D7, D10, D14 |
| task-003 | Workbench: Settings → Daemon | feature | task-002 | § Workbench (Settings), D7, D16 |
| task-004 | Browser check of the update UI against the dev daemon's scripts | test | task-003, sprint-136/task-006 | § Acceptance criteria (UI) |

In sequence. The sprint may run beside sprint 136's t004 and t005.

### sprint-138-daemon-update-desktop
> **What it ships.** The app's Update button for a local or SSH daemon that is stopped or too old;
> the live desktop run; the documents.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Desktop: `daemon.local.update` | feature | sprint-135/task-004 | § Desktop, D9, P12 |
| task-002 | Desktop: `daemon.remote.update` over SSH | feature | task-001 | § Desktop, D9, P12 |
| task-003 | Workbench and desktop host: Update on the Daemons screen; the outdated toast opens it | feature | task-002, sprint-137/task-003 | § Desktop, § Workbench |
| task-004 | Live check: the app updates an outdated local daemon and an SSH one | test | task-003, sprint-136/task-005 | § Acceptance criteria (Desktop) |
| task-005 | Documents and spec close for the daemon self-update | docs | task-004, sprint-137/task-004 | § Dependencies on other specs, § TODO(verify) |

t001 and t002 may run beside sprints 136 and 137 (Rust only).

> **Close note (2026-11-24).** Sprints 135–138 are done on `feat/daemon-self-update`. Found by running it
> (all fixed with tests): the CLI started the daemon through `startDaemon`, so a CLI-started daemon could
> not update itself or close on SIGTERM (now `runDaemon`); the new daemon never reported the result (the
> helper wrote the file after it had been read: polled 30 s); a rollback with the registry unreachable
> stalled 120 s (`--prefer-offline`); the page did not connect after a local Update, the SSH update used the
> wrong port (`-H`), a manual disconnect ended `closed`, a long restart left the page on "Stopped", Update was
> refused after a failed update; the dialog undercounted running agents. Not seen: macOS and Windows, a
> hoisted npm layout, the 6 h timer live, a truly old CLI. Open (owner): after a rollback the broken version
> is offered again at the next check. Milestone 5b is closed; the next roadmap step is 6 (single-binary
> daemon and install over SSH).

> **Single-binary daemon and install over SSH** (`features/single-binary-daemon.md`,
> `features/desktop-ssh-daemon-install.md`, `architecture/single-binary-daemon.md`, amendments to
> `features/self-update.md`; grill `grills/single-binary-daemon.md`). Roadmap step 6. Branch
> `feat/single-binary-daemon`. **Two merges, both the owner's:** the first after sprint 142 publishes
> the first binaries (sprint-142/task-006), which the desktop part pins; the second after sprint 145.
> **Sprint-139/task-001 is a gate:** if Pi's settings cannot be replaced inside the compiled binary,
> the work stops and goes back to the owner. Proof is on Linux live; on macOS only that the binary
> starts on a runner (D16). No Windows (D3).

### sprint-139-binary-foundation
> **What it ships.** Proof that the binary can leave the user's Pi settings alone, and the code seams
> the binary needs, with Node behaviour unchanged.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pi's settings replaced in-process, proven inside a compiled binary (gate) | feature | none | arch § Pi's settings, A1, A6; feature § Pi in the binary, P8, D2 |
| task-002 | One runtime seam for every spawn site | refactor | task-001 | arch § The runtime seam, A3 |
| task-003 | No `createRequire` in code the binary bundles | refactor | task-001 | A5 |
| task-004 | A terminal backend for Bun; `node-pty` loaded lazily | feature | task-001 | A4 |

t001 first (gate); then t002, t003, t004 in parallel (different files).

### sprint-140-binary-build
> **What it ships.** A working `pi-studio` binary for Linux, built from the repository, with its own
> smoke test, seen running a real Pi.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | The binary's entry, its sub-commands and `npm run build:binary` | feature | sprint-139/task-001..004 | arch § The build, § The sub-commands, A2, A7, A8; feature S2, S4, P4 |
| task-002 | The baseline sync leaves out packages the binary cannot load | feature | sprint-139/task-001, sprint-139/task-002 | D2; preinstalled-extensions note |
| task-003 | The binary's smoke test (`npm run test:binary`) | test | task-001 | A9, P1 |
| task-004 | Live check of the binary on Linux with a real Pi | test | task-001, task-002, task-003 | feature § Acceptance (Pi rows), § TODO(verify), P16 |

t001 and t002 in parallel; then t003; t004 last.

### sprint-141-binary-release
> **What it ships.** Every release builds, tests and publishes the four binaries; the desktop release
> can pin them.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | The daemon release files: `SHA256SUMS` and `latest.json` | feature | sprint-140/task-001 | § Public contract 1, S1, S2, P13 |
| task-002 | Binaries built, smoke-tested and published by every release | feature | task-001, sprint-140/task-003 | § Release, P1, P13, S3, A10 |
| task-003 | The desktop release pins the newest daemon binary | feature | task-001 | § The pin, P2, P14, S5, S6 |
| task-004 | The binaries workflow passes on all four systems in a pull request | test | task-002, task-003 | § Acceptance (release rows), D16 |

t002 and t003 in parallel after t001; t004 last.

### sprint-142-binary-self-update
> **What it ships.** A binary daemon updates itself and rolls back; a rolled-back version is skipped
> for every install kind; then, after the owner's merge, the first published binaries.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol: the `binary` install kind, `unmanaged_binary`, `skippedVersion` | feature | none | self-update § RPCs (milestone 6) |
| task-002 | A rolled-back version is not offered again by automatic checks | feature | task-001 | D14 |
| task-003 | Workbench: the skipped version and the `binary` kind in Settings → Daemon | feature | task-001 | self-update § Workbench (milestone 6) |
| task-004 | A binary daemon checks, installs, restarts and rolls back | feature | task-001, task-002, sprint-140/task-001 | D7, D13, P15, A8 |
| task-005 | Live check: a binary daemon updates itself and rolls back | test | task-002, task-004, sprint-140/task-003 | self-update § Acceptance (milestone 6) |
| task-006 | After the owner's merge: the first published binaries | chore | task-003, task-005, sprint-141/task-004 | feature § Acceptance (release rows) |

t001 may run beside sprints 139–141; t002 and t003 after it; t004 after t002; t005; t006 waits for the owner.

### sprint-143-desktop-local-binary
> **What it ships.** The desktop app runs its local daemon from the pinned binary on a machine with
> nothing installed; the command-line tool.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Desktop model: the pin, the new local states, no `cliPath` | feature | sprint-142/task-006, sprint-141/task-003 | § Public contract 4, S5, S10, S12 |
| task-002 | Desktop crate `install`: download, verify, unpack, version layout | feature | sprint-140/task-001 | S8, S9, P3, P9, P10 |
| task-003 | The local supervisor runs the app's binary | feature | task-001, task-002 | § The local entry, D4, D8, D9, P11, S7 |
| task-004 | Daemons screen: the local entry's new states; the CLI views removed | feature | task-001 | § Public contract 4, S10, S12 |
| task-005 | "Install the command-line tool" | feature | task-003, task-004 | § The command-line tool, D11, P5, S11 |

t002 may run beside sprints 141–142 (Rust only); t003 and t004 after t001; t005 last.

### sprint-144-desktop-ssh-install
> **What it ships.** Install on an SSH host, with the file sent over the connection.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | SSH crate: send a file over the connection | feature | none | ssh-install § Public contract (SSH crate), R3 |
| task-002 | The remote supervisor installs and runs the binary on an SSH host | feature | task-001, sprint-143/task-003 | ssh-install § Behavior, R1–R9, D6, D15, P6, P12 |
| task-003 | Daemons screen: Install on an SSH row | feature | task-002, sprint-143/task-004 | ssh-install § Daemons screen, D10 |

t001 may run beside sprint 143; then t002, t003.

### sprint-145-single-binary-close
> **What it ships.** The live desktop run, the documents, and the first desktop release that pins a
> daemon.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Live desktop run on Linux: first launch, takeover, SSH installs | test | sprint-143/task-005, sprint-144/task-003, sprint-142/task-003 | both features' § Acceptance |
| task-002 | Documents and spec close for milestone 6 | docs | task-001 | § Dependencies on other specs, § TODO(verify) |
| task-003 | After the owner's merge: the first desktop release with a pinned daemon | chore | task-002 | § The pin, S6 |

> **Daemon audit: milestones M1–M3** (`docs/daemon-audit-handoff.md`, the audit of 2026-11-24 and the
> owner's decisions recorded there; no separate scope document). M1 to M9 were approved on 2026-11-24;
> only M1–M3 are planned. The web client stays as a second-class "Lite" (relay only); the desktop app
> is the first-class client. Live checks never touch the owner's own daemon: temporary homes and
> a spare port. Order: 146 alone; then 147; then 148 and 149 side by side (one link: 149/t003 waits
> for 148/t001, both edit `session-operations.ts`); then 150.

### sprint-146-close-the-door
> **What it ships.** No website can reach the daemon; the web client pairs through the relay only.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | The daemon refuses every WebSocket upgrade that carries an `Origin` | feature | none | S1; Lite row 1 |
| task-002 | A daemon open to the network refuses to start without a password | feature | task-001 | S2 |
| task-003 | The web client connects by pairing link through the relay only | feature | none | Lite row 1, relay-only decision |
| task-004 | Remove `pi-studio ui` | chore | none | Lite row 1 |
| task-005 | Docker: a required password, and the web image pairs through the relay | chore | task-002, task-003 | M1 set-up changes |
| task-006 | Live check of the closed door, and close of M1 | test | task-001..005 | M1 |

t001, t003 and t004 in parallel; t002 after t001; t005; t006 last.

**Done 2026-11-24** (all six tasks, branch `feat/daemon-audit-m1-m3`). Live-checked on throwaway processes: evil `Origin` → 403, none → 101; a browser page's own WebSocket to the daemon port refused; `0.0.0.0` without a password refused, with one it starts; the production web build refuses a direct address and connects by pairing link through a local relay; the dev web client connects through `/daemon-ws`; the desktop Rust dial connects to loopback and to a password-protected daemon. Not run: the desktop app window itself. The task's `agent list` is `pi-studio ls` in the CLI. One test failure on the combined tree (`packages/server/src/daemon/bootstrap.test.ts`, extension packs) also fails on a pristine HEAD.

### sprint-147-drop-dead-subsystems
> **What it ships.** The approved drops: less code, nothing visible.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Drop chat rooms, loops and schedules | refactor | sprint-146/task-006 | F8; drop decision |
| task-002 | Drop the service proxy, CORS and the HTTP password check | refactor | task-001, task-003 | drop decisions |
| task-003 | Drop the unreachable MCP server | refactor | sprint-146/task-006 | drop decision |
| task-004 | Drop agent modes | refactor | task-003 | A11; drop decision |
| task-005 | Drop `extends: "pi"` provider profiles | refactor | task-002, task-004 | drop decision |
| task-006 | Drop four uncalled pieces of code and the dead config keys | refactor | task-005 | drop decisions |

t001 and t003 in parallel; then t002 and t004; t005; t006. Mostly sequential because they share
`daemon-config.ts`, `bootstrap.ts` and `pi/agent.ts`.

**Done 2026-11-25** (all six tasks). Ran as waves (001 ∥ 003, 002 ∥ 004, 005, 006) with a full gate per wave; the last gate: build, typecheck, lint, 323 test files / 4657 tests, `cargo xtask ci` all green; live smoke on a temporary home. The earlier-seen failing `bootstrap.test.ts` extension-packs test passed in every full run since (it looks network-dependent, not fixed by any change here). Left for an owner decision: `"mcp"` (and `"mobile"`) in the `clientType` wire enum, which the external fixtures' signature covers.

### sprint-148-shims-and-packaging
> **What it ships.** No compatibility shims; five npm packages instead of eight; M2 closed.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Drop the daemon's compatibility shims | refactor | sprint-147/task-001, sprint-147/task-006 | shim decisions |
| task-002 | Drop `legacyRespondToPermissionSchema` | refactor | sprint-147/task-001 | shim decision |
| task-003 | The CLI package and the single binary stop carrying the web app | chore | sprint-146/task-004 | Lite row 1 |
| task-004 | Stop publishing `workbench`, `ui-library` and `web-client` | chore | task-003 | Lite row 1 |
| task-005 | Close of M2: gates, docs sweep, handoff | docs | task-001..004, sprint-147/task-002 | M2 |

t001, t002 and t003 in parallel; t004; t005 last.

**Done 2026-11-25** (all five tasks). The binary was built and smoke-tested on linux-x64 (no `web/`; 125.8 MiB unpacked, 56.0 MiB archive); `npm run publish -- --dry-run` rehearsed in a throwaway worktree publishes five packages. Owner actions: `npm deprecate` the old `workbench`, `ui-library` and `web-client` versions on npm; decide on `clientType` `"mcp"`/`"mobile"` (see sprint-147 note).

### sprint-149-agent-recovery
> **What it ships.** No stuck conversations, no doubled replies, no leftover Pi processes.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | A Pi process that ends, for any reason, ends its turn and is replaced | bugfix | sprint-147/task-006 | A1 (rest of the partial fix in `601a91e6`) |
| task-002 | Requests to Pi time out, and a closed Pi is really stopped | bugfix | task-001 | A8 (folded in) |
| task-003 | One turn at a time per agent | bugfix | task-001, sprint-148/task-001 | A2, A9 |
| task-004 | One Pi process per agent, and no RPC left hanging by a close | bugfix | task-002, task-003 | A3, A4 |
| task-005 | Live check with a real Pi, and docs | test | task-004 | improvement 2 |

t002 and t003 in parallel after t001; t004; t005.

**Done 2026-11-25** (all five tasks). Live-checked on a throwaway daemon with a real bundled Pi 1.4.0: SIGKILL of Pi mid-turn gives a failed turn and the next message answers in the same conversation; two simultaneous sends give one `busy`; resume, archive and daemon stop leave no Pi behind; a SIGKILLed daemon's Pi children exit on stdin EOF (an orphaned tool subprocess does not). One Pi 1.4.0 quirk (haiku-4-5 never answers) recorded in the handoff.

### sprint-150-lean-timeline
> **What it ships.** History intact after a restart, sent-first or not; a smaller in-memory timeline.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | After a restart, history is loaded before the first turn | bugfix | sprint-149/task-004 | A6 (first half) |
| task-002 | Design: the agent timeline file (owner review) — **not adopted** | docs | task-001 | A5, A6 |
| task-003 | One timeline row per message instead of one per chunk | refactor | task-001 | A5 |
| task-004 | Evict history on archive and delete; drop the dead `record.timeline` | bugfix | task-003 | A5 |
| task-005 | Live check of the lean timeline, and close of M3 | test | task-004 | improvement 3 |

Sequential. Task-002's design (a daemon-owned timeline file) was written and, on 2026-11-25, **not adopted** by the owner: Pi's own file already restores the conversation. Idle eviction was left out on purpose (a rebuild renumbers rows, and an open tab would drop live events).

**Done 2026-11-25** (all five tasks; 002 not adopted by the owner). Live-checked on a throwaway daemon with a real bundled Pi 1.4.0 through the `litellm.anthropic` gateway (only the `litellm` API key copied): a send as the first action after a restart returns the full history plus the new turn; memory flat over three turns; archived history still fetches; delete leaves nothing. One-row-per-message and registry size are proven by tests, not from outside the daemon. Intermittent: `update-e2e.test.ts` "apply handoff" (a test-side race, about one run in three).

> **Daemon audit: milestones M4 and M5** (`docs/daemon-audit-handoff.md` § "M4 and M5: what was fixed
> while planning" is the scope: the M4 contract, the M5 choices, and what changed in the findings since
> the audit). Planned together on 2026-11-25. M4 is sprints 151–152, M5 is sprints 153–156. The two
> run side by side: **151 with 153, then 152 with 154, then 155, then 156.** M5's sprints are in
> sequence because they all edit `daemon/bootstrap.ts`; the links are in each task's `Depends on`.
> Sprints 151 and 153 meet in `ws/router.ts` (151 uses `afterReply`, 153 refuses requests during
> shutdown) and in `packages/server/AGENTS.md`. Choices the owner has not reviewed are marked
> **Choice** in the handoff. Live checks never touch the owner's daemon, and copy only the `litellm`
> API key, never an OAuth entry.

### sprint-151-instant-replies-daemon
> **What it ships.** The daemon answers create and send at once; the outcome arrives as events.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol: schemas for send and the two "accepted" answers | feature | none | A7, M4 contract 1 |
| task-002 | Every accepted prompt leaves its outcome in the timeline and the status | bugfix | none | A7, M4 contract 3 |
| task-003 | Create and send answer as soon as the request is accepted | feature | task-001, task-002 | A7, M4 contract 1, 2, 4 |
| task-004 | External fixtures and changelog for create and send | test | task-003 | M4 contract 6 |

t001 and t002 in parallel; t003; t004.

### sprint-152-instant-replies-clients
> **What it ships.** A new conversation appears at once; long turns show no false error; the CLI waits on events.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | SDK: `send` resolves on acceptance, and `waitForIdle` | feature | sprint-151/task-003 | M4 contract 5 |
| task-002 | CLI: `run`, `send` and `wait` follow events | feature | task-001 | M4 contract 5 |
| task-003 | Workbench: status from `agent_update`, and a composer that is busy from acceptance | feature | sprint-151/task-003, task-001 | A7, M4 contract 5 |
| task-004 | Workbench: the 30-minute request timeout goes | refactor | task-003 | A7 |
| task-005 | Live check of instant replies, and close of M4 | test | task-002, task-004, sprint-151/task-004 | improvement 4 |

t001; then t002 beside t003 and t004; t005.

**Done 2026-11-25** (all five tasks). Live-checked on a real Pi through the `litellm.anthropic` gateway, in the CLI and in headless Chromium (two tabs, a TCP proxy to kill and hold sockets): see the task-005 summary. The live check found and fixed a hang (a refused plain prompt left the agent `running`). Not checked: relay or remote direct connections, the Stop button, other browsers, a plain prompt an extension handles with `input`.

### sprint-153-bounded-shutdown
> **What it ships.** Stop, restart and update always finish in a bounded time and leave nothing behind.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Make the `update-e2e` "apply handoff" test deterministic | test | none | the intermittent test |
| task-002 | An ordered, bounded shutdown that always removes the PID file | bugfix | none | T1 |
| task-003 | Signals, fatal errors, and a second daemon that loses the port | bugfix | task-002 | T1, T5 (PID file) |
| task-004 | Nothing the daemon started outlives it | bugfix | task-003 | T1, F4 (kill), § 7 (installs) |
| task-005 | The CLI and the desktop app wait as long as a stop can take | bugfix | task-002 | T1 |
| task-006 | Live check of shutdown, and the update recipes | test | task-001, task-004, task-005 | improvement 5 |

t001 beside t002; then t003 and t004 in sequence, with t005 beside them; t006.

**Done 2026-11-25** (all six tasks). Live-checked on throwaway daemons: stop with a running agent, a terminal, a login flow and an upload ends in time and removes the PID file; both update recipes in `scripts/daemon-update-check/` passed; a SIGHUP-ignoring terminal process no longer survives (the kill now signals the shell after finding its children). See the task-006 summary.

### sprint-154-socket-limits
> **What it ships.** An accurate connected-clients list, steady memory, and no connection that can slow the others.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | A time limit for `hello`, a frame size limit, and a cap on requests in flight | bugfix | sprint-153/task-004 | T3 |
| task-002 | The daemon notices a dead connection | bugfix | task-001 | T2 |
| task-003 | One slow client cannot grow the daemon's memory | bugfix | task-002 | T2, F4 (output) |
| task-004 | Terminal subscriptions end with their session | bugfix | task-003 | F4 (folded) |
| task-005 | Live check of connections | test | task-004 | improvement 6 |

Sequential (one set of files).

**Done 2026-11-25** (all five tasks). Live-checked on a real Pi, in headless Chromium and with throwaway Rust examples over the desktop crates and a local relay: a frozen client is gone after 51–56 s, one that stops reading is cut at 16 MiB queued in about 1 s while a second client receives every event; frames over 32 MiB close 1009; a WebSocket with no `hello` closes after 10 s. The check found that a bare TCP connection lived 66 s, so the HTTP server's header timeout is now 10 s. See the task-005 summary.

### sprint-155-damaged-files
> **What it ships.** A damaged file is set aside and reported; a damaged configuration stops the daemon instead of running unprotected.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Set a damaged file aside, and write one path at a time | bugfix | none | F2 |
| task-002 | Stores keep what is valid: registries, agent records, viewer settings, the skip file | bugfix | task-001 | F2, § 7 (viewer settings) |
| task-003 | A damaged `config.json` stops the daemon and is never overwritten | bugfix | task-001, sprint-154/task-004, sprint-153/task-005 | S5 |
| task-004 | Identity files: the key pair and the server id | bugfix | task-003 | T5 |
| task-005 | The desktop app says why a daemon did not start | feature | task-003 | improvement 8 (reporting) |

t001; then t002 beside t003; then t004 beside t005.

**Done 2026-11-25** (all five tasks). A damaged registry, agent record, viewer-settings, key-pair or `server-id` file is set aside as `<name>.corrupt-<UTC>` and reported (the update skip file is now written atomically); a damaged `config.json` stops the daemon (`config_unreadable`, also in `--json`) and no command overwrites it; the desktop Daemons screen says why a daemon did not start. Live results are in the sprint-156 task-005 summary.

### sprint-156-small-fixes-and-close-m5
> **What it ships.** The three folded fixes, and M5 closed.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Deleting a symlink removes the link, not what it points to | bugfix | none | F1 (folded) |
| task-002 | `file_read_request` reads regular files only, and never more than its limit | bugfix | sprint-155/task-004 | F3 (folded) |
| task-003 | No credentials in extension error text | bugfix | sprint-153/task-004 | § 7 (folded) |
| task-004 | Check for a daemon update when a client connects | feature | task-002 | owner request 2026-11-25 |
| task-005 | Live check of damaged files and the small fixes, and close of M5 | test | task-001, task-003, task-004, sprint-155/task-002, sprint-155/task-005 | improvements 5, 6, 8 |

t001, t002 and t003 in parallel; t004 after t002 (both edit `daemon/bootstrap.ts`); t005.

**Done 2026-11-25** (all five tasks). Live-checked on throwaway daemons and a worktree of the committed code: a truncated `config.json` refuses start, restart and set-password (`--json`: one `config_unreadable` line); a registry with one bad record keeps the rest; a damaged key pair is replaced at 0600; symlink delete, `/` and `~` refusal, FIFO and `/dev/zero` reads, and token redaction behave as designed; the update check on connect made a request 90 ms after a connect that came more than 10 minutes after the last attempt, through a TCP relay standing in for SSH; the compiled binary's terminal kill and stop leave nothing behind. See the task-005 summary.

### sprint-157-desktop-usage-data
> **Desktop usage data** (`features/desktop-usage-data.md`, grill `grills/desktop-usage-telemetry.md`, D1–D17,
> P1–P11, U1–U12). **What it ships.** A published desktop build sends `app_started`, a daily event and
> `app_closed` to PostHog Cloud EU with an anonymous ID; Settings → Privacy turns it off; every other build sends nothing.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Settings: `shareUsageData` and `usageId` | feature | none | § 3, U4, U5 |
| task-002 | Shell: the usage state, the event, the view, `boot` and `ui.inspect` | feature | task-001 | § 2, § 4, § 5, § Behavior, U5–U10, P4, P7–P11 |
| task-003 | Workbench: the `usageData` host member and Settings → Privacy | feature | none | § 6, § 7, U12, D11, P5 |
| task-004 | App binary: the PostHog sender and its moments | feature | task-002 | § 1, § 2, U1–U3, U10, U11, D14, D15, P1, P9, P10 |
| task-005 | Desktop host: `usageData` over `boot` and `settings.set` | feature | task-002, task-003 | § 5, § 6 |
| task-006 | Release workflow: the token in published builds only | chore | none | § 1, U1, U2, D12 |

t001, t003 and t006 in parallel; t002 after t001; then t004 beside t005 (t005 also waits for t003).

### sprint-158-usage-data-close
> **What it ships.** The feature proven on a real window, documented publicly (D17), and checked in PostHog after its first release.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Live check of usage data against a local endpoint | test | sprint-157/task-004, sprint-157/task-005 | § Acceptance (Live), U2, U3 |
| task-002 | Documents: the public "Usage data" page and the corrected statements | docs | sprint-157/task-004, sprint-157/task-005, sprint-157/task-006 | D17 |
| task-003 | After the first release: the PostHog project, country only, no CI users | test | task-001, task-002 | § 1, D3, D13, § Acceptance (Once) |

t001 beside t002; t003 after the owner's merge and the first publishing run. The repository variable
`POSTHOG_PROJECT_TOKEN` was set by the owner on 2026-11-25; the PostHog project's IP and location filter are the owner's step 1 of t003.

### sprint-159-extension-packs-daemon
> **Desktop onboarding, the daemon half of its packs** (`features/extension-packs-settings.md`, grill
> `grills/desktop-onboarding.md` D8, D9, D11, D14, D22, P11–P15; E1–E8). **What it ships.** The daemon offers
> `science` instead of `molagent`, lists every pack, uninstalls what it installed when a pack is dropped, and
> tells every client when packs change.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol and SDK: pack list fields, report fields, `extension_packs_changed` | feature | none | § Public contract 2, E7, E8 |
| task-002 | Catalog: `molagent` becomes `science` | feature | none | E1, § Public contract 1 |
| task-003 | Describe: every pack, off statuses, `syncInProgress` | feature | task-001, task-002 | E2, E3, E8 |
| task-004 | Removal: an explicit deselection uninstalls what Pi Studio installed | feature | task-003 | E4–E7, D22, P14 |
| task-005 | Daemon: broadcast `extension_packs_changed` | feature | task-004 | E8, P15 |
| task-006 | CLI: off packs, removed and kept lines | feature | task-001, task-003, task-004 | § Public contract 5 |

t001 beside t002; then t003 → t004 → t005 (one service file); t006 beside t005.

### sprint-160-extensions-panel-viewer-default
> **What it ships.** The molecule viewer is off unless turned on (`features/molecule-viewer-default.md`), and
> Settings → Extensions shows and switches packs in both clients (`features/extension-packs-settings.md` E9–E11).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | The molecule viewer is off by default | feature | none | molecule-viewer-default V1–V5, D10, P1, P2 |
| task-002 | Extensions presentation: statuses and report lines | feature | sprint-159/task-001 | § Public contract 3–4; desktop-onboarding "pack state" |
| task-003 | Settings → Extensions panel | feature | task-002, sprint-159/task-001 | E9–E11, D14, P13 |
| task-004 | Live check of packs and viewer default; documents | test | task-001, task-003, sprint-159/task-005, sprint-159/task-006 | both specs' § Acceptance |

t001 beside t002 (t001 may start with sprint 159); t003 after t002; t004 last.

### sprint-161-onboarding-foundations
> **Desktop onboarding** (`features/desktop-onboarding.md`, grill `grills/desktop-onboarding.md` D1–D27,
> P1–P18; O1–O16, C1). **What it ships.** Everything the screens stand on: the app-written `onboarding`
> setting, the stage of a run, no download before a choice, the page commands, the Help item, both hosts' types.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Workbench: the `onboarding` host member and `DaemonForm` props | feature | none | § Public contract 3, O9, P10 |
| task-002 | Model and engine: the `onboarding` setting, classification, attempt cleanup, select | feature | none | O1, O2, O4, O5, § Public contract 1 |
| task-003 | Shell: effective stage, `boot` and `ui.inspect` parts, requests, menu model | feature | task-002 | O3, O4, O6, O7, O13–O15, § Public contract 2 |
| task-004 | App binary: `--onboarding`, launch probe gate, commands, Help menu item | feature | task-003 | O3, O7, O8, O13, O14 |
| task-005 | Desktop host: the `onboarding` member | feature | task-001, task-004 | § Public contract 2–3, O4 |

t001 beside t002; t003 → t004 → t005.

### sprint-162-onboarding-ui
> **What it ships.** The onboarding itself: welcome screens, persona, the daemon step with its failures, the
> provider step and the summary; "Scientist" applied in the background; the Help-menu tour.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | The onboarding's flow, as pure TypeScript | feature | sprint-161/task-001 | § Behavior, O10–O12, D16, D20, D21, D26, D27, P4, P5 |
| task-002 | Welcome screens, placeholder images, the tour replay | feature | sprint-161/task-001, sprint-161/task-005 | § 4, § 5, O16, D2, D4, D18, D23, D24, P16, P17 |
| task-003 | The onboarding in place of the shell; persona screen; idle connection boot | feature | task-001, task-002 | O9, O10, D7, D17, P16 |
| task-004 | The daemon step: four choices, progress, failures | feature | task-001, task-003, sprint-161/task-001, sprint-161/task-005 | D3, D21, D27, P3, P4, P8, P10, O4, O5, O11 |
| task-005 | Finish at connection, the persona applied, provider step, summary, the pack toast | feature | task-001, task-003, task-004, sprint-160/task-001, sprint-160/task-002, sprint-159/task-002 | O6, O12, C1, D5, D11, D13, D16, D26, P5–P7 |

t001 beside t002; t003 → t004 → t005.

### sprint-163-onboarding-close
> **What it ships.** The release pins a daemon with `science`; the onboarding proven on Linux and on the
> macOS and Windows runners; the documents.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Version floor and the app's minimum daemon version | chore | sprint-159/task-005, sprint-159/task-006 | E12, P11, P12 |
| task-002 | Live check of the onboarding on Linux | test | task-001, sprint-162/task-002, sprint-162/task-004, sprint-162/task-005, sprint-160/task-004 | § Acceptance (Live) |
| task-003 | macOS and Windows runners: unchanged checks, onboarding shown when forced | test | sprint-161/task-004, sprint-162/task-003 | O8, O13, O14, P8 |
| task-004 | Documents and spec close | docs | task-002, task-003 | § Acceptance (docs) |

t001 and t003 in parallel; t002 after t001; t004 last. Owner gates recorded in t002: C1 and pi-molagent public (D9).

### sprint-164-science-work-step
> **What it ships.** A Scientist's onboarding asks molagent's own "kind of work" questions once the science
> tools are installed, and the app is named "MolAgent" from then on. Spec: `features/desktop-onboarding.md`
> § Addition 2026-12-06 (S1–S9, N1–N5); grill round 6 (D28–D34).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | The science step in the flow model, and the summary's rows | feature | — | S1–S4, S6, S8, D32 |
| task-002 | The science runner: temporary agent, command, outcome, cleanup | feature | — | S5–S7, S9, D28, D29 |
| task-003 | The app name: "MolAgent" after "Scientist" | feature | — | N1–N5, D34 |
| task-004 | The science step's screen and the summary's rows | feature | task-001, task-002 | S1, S3, S5, S8, D30 |
| task-005 | Live check on Linux, documents, spec close | test | task-003, task-004 | § Acceptance (Addition) |

t001, t002 and t003 in parallel; t004 after t001 and t002; t005 last.

> **Daemon performance** (`features/daemon-performance.md`; audit and owner choices O1–O4 of 2026-12-07).
> Planned and built on 2026-12-07 as sprints 165–167 (live results in `packages/server/docs/{idle-processes,stream-subscriptions,lazy-history}-live-results.md`). **165 runs beside 166; 167 follows 166.** 165 and 166 meet in
> `daemon/bootstrap.ts`, `agent/agent-service.ts` (`ensureSession`) and `packages/server/AGENTS.md`.
> 166 is a breaking wire change with no compatibility path: `packages/client` and `packages/cli` tests
> that drive a real daemon are red between its task-003 and task-006, and the full gate is expected green
> from task-006 on. Each of 166 and 167 raises the version floor and `MIN_CLI_VERSION` in its own pull
> request. Three tasks probe a risk before they build and go to `blocked/` if it holds: s165/t001 (an
> idle Pi with the curated packs has no child process), s167/t001 (a worker thread in the compiled
> binary), s167/t005 (a stable scroll position when rows are added above). Live checks never touch the
> owner's daemon, and copy only the `litellm` API key.

### sprint-165-idle-pi-processes
> **What it ships.** A conversation left alone for 20 minutes stops costing a Pi process; the next prompt resumes it.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | A provider session can say whether it has child processes | feature | none | A3, A4, O2, P2 |
| task-002 | The daemon closes idle Pi processes | feature | task-001 | A1, A2, A5, A6, O2, O3, P1 |
| task-003 | Live check of idle closing, and the documents | test | task-002 | § Acceptance Part A |

Sequential.

### sprint-166-agent-stream-subscriptions
> **What it ships.** An agent's stream goes only to the clients watching it, in fewer frames, and attaching to a running turn loses and repeats nothing.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol: the stream subscription messages; `hello.agentStreams` removed | feature | none | B1, B2, P3, P4 |
| task-002 | The timeline store has an id and reports `hasOlder` | feature | none | B4, P6 |
| task-003 | The daemon sends an agent's stream to its subscribers only | feature | task-001, task-002 | B1, B2, B5, P5, P7 |
| task-004 | Text and reasoning deltas are batched for 40 ms | feature | task-003 | B6, P8 |
| task-005 | SDK: `timeline.subscribe` subscribes on the daemon | feature | task-003 | B3, B7 |
| task-006 | CLI: `run`, `send`, `attach` and `wait` on subscriptions | feature | task-005 | B8 |
| task-007 | External fixtures, the desktop transfer handshake, the version floor | chore | task-003, task-005 | B1, B9, fixtures `formatVersion` 3 |
| task-008 | Live check of stream subscriptions, and the documents | test | task-004, task-006, task-007 | § Acceptance Part B |

t001 and t002 in parallel; t003; then t004 beside t005; t006 beside t007; t008.

### sprint-167-lazy-history
> **What it ships.** Connecting costs one agent list; a chat opens with its newest page and loads the rest on scroll; reading a long session file no longer stalls the daemon.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pi's session file is read in a worker thread | refactor | sprint-166/task-003 | C1, P9 |
| task-002 | `hasHistory` in the agent list; idle timelines leave memory | feature | task-001, sprint-166/task-003 | C2, C3, P10, P11 |
| task-003 | Workbench: a session's timeline is a window, in pure TypeScript | feature | sprint-166/task-005 | C2, C5, C6, P12 |
| task-004 | Workbench: nothing is fetched at connect; a tab loads its newest page | feature | task-002, task-003 | C4, C5, C7, O4 |
| task-005 | Workbench: older pages load when the user scrolls up | feature | task-004 | C6, O4 |
| task-006 | Version floor, live check with measurements, documents, spec close | test | task-002, task-005 | § Acceptance Part C, § Measurements |

t001 beside t003; t002 after t001; t004 after t002 and t003; t005; t006.

> **Extension compatibility** (`features/extension-activity-timeline.md`, `extension-tool-calls.md`,
> `extension-surfaces.md`; survey, live probe and owner decisions D1–D8 in `notes/extension-compat-survey.md`)
> and **timeline row folding** (`features/timeline-row-folding.md`). Planned 2026-12-08. **168 is independent
> and goes first** (workbench only). 169 introduces `stripAnsi` (s169/t001), which 170 and 171 use; 170 and 171
> can run beside each other after 169. 170 is a breaking wire change with no compatibility path and raises the
> version floor, `minDaemonVersion` and `MIN_CLI_VERSION` in its own pull request; 169 and 171 change no wire
> shape that an older client rejects. 170/t003 and 171/t003 build on 168's fold wiring in `Timeline.tsx`.
> Live checks rebuild the probe from the note's appendix on a throwaway home and port (a local stub model, no
> credential) and never touch the owner's daemon.

### sprint-168-timeline-row-folding
> **What it ships.** A finished tool call stays open while it is the newest thing in the chat; thinking reads as a quiet, foldable line.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | The fold rule, in pure TypeScript | feature | none | § Fold rule |
| task-002 | Tool cards fold by position | feature | task-001 | § Tool card, § Behavior |
| task-003 | Thinking as a disclosure line; documents and browser check | feature | task-002 | § Thinking row, § Acceptance |

Sequential.

### sprint-169-extension-activity
> **What it ships.** What extensions add to a conversation (their messages, injected prompts, turns they start on their own) shows up live and after a reload, and a turn Pi starts behaves like yours.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol: `custom_message` stream event and `stripAnsi` | feature | none | § Wire, § Shared helper, D3, D4, D8 |
| task-002 | Pi adapter: user and custom messages, any run, held early events | feature | task-001 | § Provider contract, § Pi adapter, § Hydration, P1, P3 |
| task-003 | Mock provider: `#ext` recipes | test | task-001 | § Mock provider |
| task-004 | One recorder per attached session | refactor | task-002, task-003 | § Recorder, § Echo matching, D2, P4 |
| task-005 | A turn Pi starts runs like a client's | feature | task-004 | § A turn Pi starts on its own, D1, P5, P6 |
| task-006 | Workbench and CLI show custom messages | feature | task-001 | § Shared helper, workbench, CLI |
| task-007 | Live check against a real Pi; documents; spec close | test | task-005, task-006 | § Acceptance, § TODO(verify) |

t001; then t002 beside t003 and t006; t004; t005; t007.

### sprint-170-extension-tool-calls
> **What it ships.** An extension's tool call shows its arguments as a readable field list, its output and its images.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Daemon helpers: argument trimming and image picking | feature | sprint-169/task-001 | § `ToolCallDetail` caps, D6 |
| task-002 | The `tool` kind on the wire; built-in names narrowed | feature | task-001 | § `ToolCallDetail`, § Name mapping, § CLI, D5, P7 |
| task-003 | Workbench: the generic tool card | feature | task-002, sprint-168/task-002 | § Workbench, § Arguments field list |
| task-004 | Version floor, live check, documents, spec close | test | task-003 | § Acceptance |

Sequential.

### sprint-171-extension-surfaces
> **What it ships.** Extension notifications stay in the chat, their status shows in the status bar and their widgets beside the composer, all without escape codes, including what they set at startup.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pi adapter: clean UI text, map select answers back, hold early requests | feature | sprint-169/task-001 | § Daemon, D8, P8, P9 |
| task-002 | SDK selectors and notify timestamp; mock recipes | feature | none | § SDK |
| task-003 | Workbench: notifications as notice rows | feature | task-002, sprint-168/task-002 | § Notification row, D7 |
| task-004 | Workbench: status chips and widget blocks | feature | task-002 | § Status, § Widget |
| task-005 | Live check against a real Pi; documents; spec close | test | task-001, task-003, task-004 | § Acceptance |

t001 beside t002; then t003 beside t004; t005.

> **Questionnaire form** (`features/questionnaire-form.md`, owner decisions Q1–Q7 and approved mockups,
> 2026-12-08). rpiv-ask-user-question's RPC walk asks one dialog per question with no way back; the workbench
> recognises it, shows one form, and answers the dialogs itself on Submit. The only wire change is additive
> (`details`/`detailsCut` on the `tool` kind, no floor, Q6). The workbench mirror of rpiv's walker is the sixth
> deliberate copy of an outside internal (root `AGENTS.md` § Pi dependency posture); drift fails closed to
> today's cards. Live checks use a throwaway home and port and never touch the owner's daemon.

### sprint-172-questionnaire-form
> **What it ships.** A batch of questions from `ask_user_question` is one form you can move back and forth in and review before sending; once answered, the call reads as questions and answers. Every dialog card shows its question.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol and daemon: the tool result's `details` on the `tool` kind | feature | none | § Wire, § Daemon, Q1 |
| task-002 | Mock provider: `#ask` recipes mirroring rpiv's dialog walk | test | task-001 | § Mock provider |
| task-003 | Workbench: dialog titles on ask cards | feature | none | § Dialog titles on cards |
| task-004 | Workbench: the mirror, binding and submit logic (pure) | feature | task-001 | § The mirror, § Recognition and binding, § Submit, Q4 |
| task-005 | Workbench: the questionnaire form | feature | task-002, task-004 | § The form, § Submit, § Announcements, Q2, Q3, Q5 |
| task-006 | Workbench: the answered group | feature | task-005 | § The answered group, Q1, Q6 |
| task-007 | Live check against a real Pi; documents; spec close | test | task-006 | § Acceptance, § TODO(verify) |

t001 beside t003; then t002 beside t004; t005; t006; t007.

> **SVG diagrams** (`features/svg-diagram-rendering.md`, owner decision 2026-12-08: `<img>` + theme
> substitution). Mermaid's sibling for what Mermaid cannot draw. The agent's SVG never enters the DOM as
> markup: it is shown as a `data:` image with the theme's colours substituted in, and recoloured on a theme
> switch. One additive capability string; no wire message, no fixture change.

### sprint-173-svg-diagrams
> **What it ships.** An agent can draw a mockup or figure as an SVG and it shows in chat as an image in your theme's colours, with its source one click away.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol and daemon: `svg_diagram_markdown` and its instruction | feature | none | § Capability flag, § Agent instruction |
| task-002 | Workbench: `prepareSvgImage` theme substitution (pure) | feature | none | § Palette, § Substitution, S2, S3 |
| task-003 | Workbench: `SvgBlock`, dispatch, source toggle, theme recolouring, capability advertised | feature | task-002 | § Render dispatch, § `SvgBlock`, S1, S4 |
| task-004 | Live check (browser and desktop webview, hostile SVGs); documents; spec close | test | task-001, task-003 | § Security, § Acceptance, § TODO(verify) |

t001 beside t002; t003; t004.

> **Custom message rows** (`features/custom-message-rows.md`, owner decisions C1–C9 and the mockup,
> 2026-12-08). Extension custom messages read as quiet lines, machine-oriented markup as a titled card, and
> streams as one stack, with no code that knows an extension: every rule reads the shape of a message or value.
> The only wire change is additive (`details`/`detailsCut` on `custom_message`, no floor, reverses D4).
> Independent of 173 (different files); both may run at once. Live checks use a throwaway home and port and
> never touch the owner's daemon.

### sprint-174-custom-message-rows
> **What it ships.** An extension's messages stop flooding the chat: a notification reads as one line with its status, opens to a tidy card with its data, and a stream of events is one line you can open.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol and daemon: `details` on `custom_message` | feature | none | § Wire, § Daemon, C2 |
| task-002 | Mock provider: `#ext` recipes; external fixture; e2e case | test | task-001 | § Mock provider, § Wire (fixture) |
| task-003 | Workbench: markup detection and field summary (pure) | feature | none | § Markup detection, § Field summary, C1, C7, C8 |
| task-004 | Workbench: stacking, shared prefix, `custom` fold kind (pure) | feature | none | § Fold rule, § Stacks, C3, C4 |
| task-005 | Workbench: the custom message row (line, card, code, Details) | feature | task-001, task-003, task-004 | § One custom message, C3, C5, C6, C9 |
| task-006 | Workbench: the stack item | feature | task-004, task-005 | § Stacks, C4 |
| task-007 | Live check against a real Pi; documents; spec close | test | task-002, task-006 | § Acceptance, § TODO(verify) |

t001 beside t003 and t004; then t002 beside t005; t006; t007.

> **Composer and timeline features** (`features/agent-status-line.md`, `composer-prompt-history.md`,
> `timeline-copy-actions.md`, `model-favourites.md`; owner decisions 2026-12-08). Workbench only: no protocol or
> daemon change. The four sprints are independent except where two tasks edit the same file: `Composer.tsx`'s
> `handleKeyDown` (s175/t003 → s176/t003) and `Composer.tsx` again (s176/t004 → s178/t004). Live checks use a
> throwaway home and port and never touch the owner's daemon.

### sprint-175-agent-status-line
> **What it ships.** While an agent works you see what it is doing and for how long, right above where you type, and two presses of Esc stop it.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pure `deriveStatusLine` and phrase table | feature | none | § Public contract, § Behavior |
| task-002 | Status line component; compaction moves in; sweep removed | feature | task-001 | § Purpose, § Behavior |
| task-003 | Double-Esc stops a turn or compaction | feature | task-002 | § Behavior (Esc) |
| task-004 | Live check, docs, spec close | test | task-003 | § Acceptance criteria |

t001; t002; t003; t004.

### sprint-176-prompt-history-drafts
> **What it ships.** Up arrow brings back earlier prompts, a half-written message survives a reload, and a failed send gives you your text back.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pure prompt-history helpers | feature | none | § Public contract |
| task-002 | Drafts persisted in `host.storage` | feature | none | § Behavior (Drafts) |
| task-003 | ArrowUp/ArrowDown recall in the composer | feature | task-001, sprint-175/task-003 | § Behavior (recall) |
| task-004 | Failed send or steer puts the text back | feature | task-003 | § Behavior (Failed send / steer) |
| task-005 | Live check, docs, spec close | test | task-002, task-004 | § Acceptance criteria |

t001 beside t002 (and beside s175); t003 after s175/t003; t004; t005.

### sprint-177-copy-actions
> **What it ships.** One click copies a code block, a table (as Markdown or CSV) or a whole message.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pure `tableToMarkdown` / `tableToCsv` | feature | none | § Public contract (helpers) |
| task-002 | Shared copy button; code block header | feature | none | § Public contract (code), § Behavior |
| task-003 | Copy as Markdown / CSV on tables | feature | task-001, task-002 | § Public contract (tables) |
| task-004 | Copy on assistant and user rows | feature | task-002 | § Public contract (rows) |
| task-005 | Live check (browser and desktop), docs, spec close | test | task-003, task-004 | § Acceptance criteria |

t001 beside t002 (independent of 175, 176, 178); t003 beside t004; t005.

### sprint-178-model-favourites
> **What it ships.** Star the models you use, see them first, order them in Settings, and flip between them with Alt+] and Alt+[.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Favourites store and pure helpers | feature | none | § Public contract (identity, storage, helpers) |
| task-002 | Star toggle and Favourites section in ModelMenu | feature | task-001 | § Menu (A) |
| task-003 | Settings → Models: reorder and remove | feature | task-001 | § Settings (C) |
| task-004 | Alt+] / Alt+[ cycle favourites | feature | task-001, sprint-176/task-004 | § Shortcuts, § Behavior |
| task-005 | Live check, docs, spec close | test | task-002, task-003, task-004 | § Acceptance criteria |

t001 (beside 175–177); t002 beside t003; t004 after s176/t004; t005.

> **Figures in the timeline and the managed Python** (`features/timeline-figures.md` D1–D10,
> `features/managed-python.md` D1–D9; owner decisions and sketches 2026-12-10). Two independent features: the
> agent shows a plot as a figure card through a tool built into the daemon, and the Science pack brings its own
> Python where the host lacks numpy, pandas or Matplotlib. Every failure path is bounded so it cannot load a
> shared host (pull request 83). The four sprints run in order: 179 and 181 both edit
> `packages/server/src/daemon/bootstrap.ts` and `packages/server/AGENTS.md` (s179/t003–t004, s181/t005), so they
> do not run at once. Root `AGENTS.md` is edited only in the two closing tasks (s180/t005, s182/t003).
> s182/t002 also needs s179/t003. s179/t003 starts with a probe of `-e` in the compiled binary; if it fails the
> task is blocked and the plan is revisited. Live checks use a throwaway home and port and never touch the
> owner's daemon.

### sprint-179-figures-tool
> **What it ships.** The agent can call `show_figure`: the plot and its script are saved with the conversation, and the model can look at what it drew.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol: `figureDetailsSchema` | feature | none | § The tool (Result), P5, D10 |
| task-002 | Server: the built-in `show_figure` extension | feature | task-001 | § The tool, D3, D4, D9, D10, P1–P4, P12, P15, P16, § Load safety |
| task-003 | Server: load the extension into every Pi session | feature | task-002 | § Daemon, D2, P9, P10 |
| task-004 | Server: figure folders removed with their agent | feature | task-003 | § Daemon (figure-store), L10 |
| task-005 | Mock provider: `#figure` recipes | test | task-001 | § Mock provider |

t001; t002 beside t005; t003; t004.

### sprint-180-figure-row
> **What it ships.** A shown plot appears in the chat as a figure with its caption and links to the script it was made with, and inline images refresh when the agent rebuilds them.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Workbench: `parseFigure` and the link groups (pure) | feature | sprint-179/task-001 | § Recognition, P6, D10 |
| task-002 | Workbench: inline image cache limits | feature | none | P13, L6–L8 |
| task-003 | Workbench: the figure row | feature | task-001, task-002, sprint-179/task-005 | § The figure row, P7, P8, § Appendix |
| task-004 | Workbench: inline images refresh when their file changes | feature | task-002 | § Inline image refresh, D8, P14, L9 |
| task-005 | Figures: live check against a real Pi; documents; spec close | test | task-003, task-004, sprint-179/task-003, sprint-179/task-004 | § Acceptance criteria, § TODO(verify) |

t001 beside t002; t003 beside t004; t005.

### sprint-181-managed-python-daemon
> **What it ships.** On a daemon whose host lacks Matplotlib, choosing Science installs a Python for plots in the background, within limits that keep a shared server safe when anything fails.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol and config: prerequisites on the wire, the off switch | feature | none | § Catalog and state, § Wire, P9, P11 |
| task-002 | Server: the pinned Python set | feature | none | P4, P6, P7, D8 |
| task-003 | Server: install state, lock and retry policy (pure) | feature | none | § Retries, L1, L11 |
| task-004 | Server: the probe and the installer (`managed-python.ts`) | feature | task-002, task-003 | § Behavior, § The probe, § Limits, D2, D3, P3, P10, P12 |
| task-005 | Server: Python in the sync pass, Pi processes, broadcast and shutdown | feature | task-001, task-004 | § Daemon, P1, P2, P5, D5, D7, L2, L12 |

t001 beside t002 and t003; t004; t005.

### sprint-182-managed-python-close
> **What it ships.** Settings shows whether plots have a Python and lets you retry, the Science pack uses it and shows its figures, and every failure path has been seen on real hosts.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Workbench: the "Python for plots" line | feature | sprint-181/task-001 | § Workbench, D4 |
| task-002 | pi-molagent: use the managed Python and show figures | feature | sprint-179/task-003, sprint-181/task-005 | § pi-molagent (both specs), D6 |
| task-003 | Managed Python: live check in containers; documents; spec close | test | task-001, task-002 | § Acceptance criteria, § TODO(verify), D9 |

t001 beside t002; t003.

**Done 2026-12-11** (all three tasks). `/api/health` reports `pid`; Stop and Restart answer `foreign_daemon` on a PID mismatch. Live-checked against a real OpenSSH container (daemon A on the entry port from another folder, daemon B in the default folder): both refused, both daemons kept running. Results: `desktop/docs/platform-checks.md`.

> **Stop and Restart for an SSH host's daemon** (`features/desktop-ssh-daemon-stop-restart.md` T1–T11; owner request
> 2026-12-11, revised the same day after a review against the code; both buttons ask first, "Agents running on this
> daemon will stop", by the owner's decision after it). The local daemon's row already has both; the
> SSH row gets them through the same remote queue and supervisor as Start and Install. Three rules come from the
> review: `stopping` is reported only after the host's facts allow the stop (the window leaves on it), the port is
> asked after `daemon stop` (the CLI stops the PID in the host's folder, whatever the port), and a Restart is refused
> when the running daemon's version is not the binary's. t001 holds model, engine and supervisor together because
> the new enum variants break the supervisor's exhaustive matches. t003 needs nothing from Rust: the host contract
> is fixed by the spec. `desktop/AGENTS.md` is edited by t001 and t002 in sequence. The live check uses container
> hosts and a throwaway config dir, never the owner's daemon.

### sprint-183-ssh-daemon-stop-restart
> **What it ships.** The Daemons screen can stop and restart the daemon on an SSH host; the window disconnects on a stop and reconnects after a restart or a start.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Engine and remote supervisor: Stop and Restart for the SSH daemon | feature | none | T1–T5, T10, § Public contract (Engine), § Behavior |
| task-002 | App: a Stop forgets the daemon was seen up; a Restart reconnects the page | feature | task-001 | T6, T7 |
| task-003 | Workbench: Stop and Restart on the SSH row; the window follows the stop | feature | none | T8, T9, T11, § Public contract (Workbench, Daemons screen) |
| task-004 | Desktop host: `remote.stop` / `remote.restart` and the new states over the bridge | feature | task-003 | § Public contract |
| task-005 | Documents and changelog fragment | docs | task-001, task-002, task-003, task-004 | § Public contract, § Known limit |
| task-006 | Live check against a real OpenSSH host; gates; spec close | test | task-005 | § Acceptance criteria, § Known limit, § TODO(verify) |

t001 beside t003; t002 beside t004; t005; t006.

**Done 2026-12-11** (all six tasks). Live-checked on Linux against a real OpenSSH host in a container, in the real webview: Stop ("Stopping…" 0.3–0.5 s) leaves the window and the app no longer remembers the daemon up; Start and Install after it run on the host; Restart reconnects the window with the open chat's history (about 1 s); `foreign_daemon` for an npm-only host and a version mismatch, `stop_failed` for a daemon on the port from another folder (Retry connects), `config_unreadable` keeps the old daemon; the control socket runs both without a question; the app's log holds no host command or output. A daemon frozen with `SIGSTOP` showed "Stopping…" for 30.4 s and ended `stopped`. macOS and Windows hosts not run. Results: `desktop/docs/platform-checks.md` § SSH daemon Stop and Restart; summaries per task.

> **Edit, Send now and Send all now for queued steering messages** (`features/steering-queue-controls.md` S1–S16; owner
> request 2026-12-11; S1's merge, S2's put-back of extension-queued messages with the lost-notes limit, S3's stay-queued
> rule with its order inversion, and S16's Send all now — the oldest becomes the prompt, the rest stay queued, a bar
> above the composer — are the owner's decisions). Send all now is `steer_force_request` without a message id: no new
> request, no new task. Pi's queue has no ids and can only be emptied whole, so
> the daemon keeps its own copy of each agent's queue and puts the rest back after every clear, one queue change at a
> time per agent, holding Pi's `queue_update`s meanwhile. The review against the code found three gaps fixed on the way:
> the queued chip shows only in the window that steered, a steer an input hook handled leaves a row, and (inferred)
> Stop then Send records a still-queued message twice. t001 fixes the wire contract so t005 runs beside the daemon
> work; t002 (providers) has no dependency on t001.

### sprint-184-steering-queue-controls
> **What it ships.** A queued steering message can be taken back into the composer, or sent at once by stopping the current turn; all queued messages can be sent at once, oldest first.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol and client SDK: queue ids, retraction event, retract and force requests | feature | none | S6–S8, S16, § Public contract (Wire, Client SDK) |
| task-002 | Providers: steer and follow-up as requests, `clearQueue` | feature | none | S2, S5 |
| task-003 | Daemon: the agent queue copy, queue ids, echo carry-over, handled steers | feature | task-001, task-002 | S4–S6, S12, S15, § Review findings |
| task-004 | Daemon: `steer_retract_request` and `steer_force_request` | feature | task-003 | S1–S3, S8–S11, S14, S16, § Behavior, § Edge cases |
| task-005 | Workbench: Edit and Send now on a queued row; the Send all now bar; queued state by id; composer images in the store | feature | task-001 | S1, S6, S7, S13, S16, § Public contract (Workbench), § Mockups |
| task-006 | Documents and changelog fragment | docs | task-004, task-005 | § Public contract, § Known limits |
| task-007 | Live check with real Pi in a browser and the desktop app; gates; spec close | test | task-006 | § Acceptance criteria, § TODO(verify) |

t001 beside t002; t003 beside t005; t004; t006; t007.

**Done 2026-12-11** (all seven tasks). Live-checked with real Pi 1.8.0 in two headless WebKit windows and through the SDK: all ten criteria seen; Send now inside a bash call shows "(canceled)" about 100 ms after the click (answer 6–11 ms, no `cancel_timeout` in 5 runs, including a command ignoring `INT`/`TERM`/`HUP`); Send all now with three queued gives the model the prompt and the first queued message in one request, then one per step; finding 3 confirmed before the sprint (2 rows) and gone after (1); a `/skill:` steer matches Pi's expanded form; an old daemon shows no buttons. The desktop window was not run (shared workbench; the desktop gate covers the build). Results: `packages/server/docs/steering-controls-live-results.md`.

> **SSH Stop/Restart refuse a daemon from another folder** (owner request 2026-12-11, follow-up of sprint 183's
> known limit; minimal testing, same PR). The daemon reports its PID on `/api/health`; the app compares it with the
> folder's `pi-studio.pid` before Stop or Restart and answers the existing `foreign_daemon` when they differ, so no new
> reason passes through model, engine, workbench or host. An older daemon without `pid` keeps today's behaviour.

### sprint-185-ssh-daemon-pid-check
> **What it ships.** Stop and Restart on the Daemons screen no longer act on a different daemon than the one on the entry's port.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Daemon: `/api/health` reports its PID | feature | none | § Known limit |
| task-002 | Desktop: Stop and Restart refuse when the port's daemon is not the folder's | feature | none | § Known limit |
| task-003 | Docs, changelog, live check of the known-limit case; gates; spec close | test + docs | task-001, task-002 | § Known limit |
| task-004 | A probe of a daemon the app has not reached asks its port; finding it running reconnects the page | fix | none | live-run finding |

t001 beside t002; t003.

> **Four small improvements** (owner request 2026-12-14, scoped the same day; decisions recorded in each spec): a
> stable Open Workspace dialog, the prompt put back after Stop, fork to a new session, and multi-select in the
> Project panel. The four sprints are independent of each other; 188 and 189 both edit
> `packages/protocol/src/client-capabilities.ts`, so run them one after the other.

### sprint-186-open-workspace-dialog
> **What it ships.** The Open Workspace dialog keeps one size while browsing, keeps the previous listing under a spinner while the next loads, and explains bad paths.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pure picker state: listing states, messages, parent path | feature | none | § States inside the listing area, § Path field, § Seed and navigation fixes |
| task-002 | Fixed-size dialog, loading overlay, readable errors | bugfix | task-001 | § Public contract, § Loading without resizing, § Create folder, § Seed and navigation fixes |
| task-003 | Docs, changelog, browser check, gates, spec close | test + docs | task-002 | § Acceptance criteria |

t001; t002; t003.

### sprint-187-cancel-prompt-restore
> **What it ships.** Stop or Esc Esc puts the cancelled prompt, text and images, back in the composer of the window that sent and stopped it.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pure restore model: own sends, current turn prompt, restore intent | feature | none | § Public contract, § Behavior & algorithms, § TODO(verify) (turn markers) |
| task-002 | Composer: record sends, arm on Stop, restore on cancel | feature | task-001 | D1–D5, § Error handling & edge cases |
| task-003 | Docs, changelog, live check, gates, spec close | test + docs | task-002 | § Acceptance criteria, § TODO(verify) (mock `#stream`) |

t001; t002; t003.

### sprint-188-fork-new-session
> **What it ships.** "Fork from here" opens a new session holding the conversation before that message, with the message in its composer; the original session is not changed.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol and SDK: new fork answer, `forkNewSession` flag (additive) | feature | none | § Public contract (`agent_fork_request`) |
| task-002 | Providers: `forkSession` and `forkMessages` from the session file | feature | none | § Provider contract, § Pi provider, § TODO(verify) (SDK) |
| task-003 | Keep figure folders a fork still shows (`figureSources`) | feature | none | § Data & persistence touchpoints, § TODO(verify) (figures) |
| task-004 | Daemon: fork creates a new agent; numbered titles; in-place path and reset fixture removed | feature | task-001, task-002, task-003 | D1, D2, D4, § Daemon: `handleFork`, § Title, § Error handling, § Removed (server) |
| task-005 | Workbench: fork opens a new session with a prefilled composer | feature | task-001 | D3–D5, § Workbench |
| task-006 | Remove the in-place fork's wire and client surface | refactor | task-004, task-005 | § Removed |
| task-007 | Documents and changelog fragment | docs | task-006 | § Public contract, § Removed |
| task-008 | Live check with real Pi (direct and relay); gates; spec close | test | task-007 | § Acceptance criteria |

t001 beside t002 and t003; t004 beside t005; t006; t007; t008.

### sprint-189-explorer-multi-select
> **What it ships.** The Project panel selects several files and folders (Ctrl/Cmd+click, Shift+click) and moves, copies, cuts and pastes, or deletes them together, on local and remote daemons.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Daemon: `file_copy_request`, `file_move_request.overwrite`, `fileCopy` flag | feature | none | § Public contract (daemon), D2 (copy naming) |
| task-002 | Pure selection model and batch planner | feature | none | § Selection model, § Running a batch (plan), § Drag and drop (legality) |
| task-003 | Wire helpers, shared move reconciliation, batch runner | feature | task-001, task-002 | § Running a batch, § Delete (cleanup) |
| task-004 | Explorer: multi-select clicks, highlight, multi-item drag, keyboard | feature | task-002, task-003 | D1, § Keyboard, § Clipboard, § Drag and drop |
| task-005 | Context menu for selections, conflict dialog, multi-delete confirm | feature | task-004 | D2, D3, § Context menu, § Delete |
| task-006 | Docs, changelog, live check (local and SSH), gates, spec close | test + docs | task-005 | § Acceptance criteria |

t001 beside t002; t003; t004; t005; t006.

### sprint-190-context-shake-engine
> **What it ships.** Nothing user-visible yet: the tested shake engine (plan + spill store) both the daemon and a Pi extension can load. **Done 2026-12-14.**

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Shake text helpers (port of omp `shake-text.ts`) | feature | none | § Planner (blocks, structural compaction, wording), T5 |
| task-002 | Region collection and scoring over a Pi branch | feature | task-001 | § Planner steps 1–2, "Never touched", D4 |
| task-003 | Planner, presets and `context_edit` drafts | feature | task-002 | § Planner step 3, replacement mechanics, D6 |
| task-004 | Shake store: spill files, cap, cleanup, fork sources | feature | none | D5, § Fork, delete, archive, § Limits, T3 |
| task-005 | Ship the shake modules in npm and the single binary | chore | task-003 | § Ground truth (self-contained extensions) |

t001 beside t004; t002; t003; t005.

### sprint-191-manual-shake
> **What it ships.** A Shake button in the context meter and `/shake` shrink an idle session's context without a model call; a divider shows what was saved. **Done 2026-12-14**, live-checked on Anthropic and OpenAI (`packages/server/docs/context-shake-live-results.md`).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Protocol and SDK: `agent_shake_*`, shake fields on `compaction`, `contextShake` | feature | none | § Protocol |
| task-002 | Provider contract `shakeSession` and the Pi implementation | feature | s190/t003, s190/t004 | § Manual shake, § Provider contract |
| task-003 | Mock provider: scripted shake | feature | task-002 | § Provider contract (mock) |
| task-004 | Daemon: `agent_shake_request` handler | feature | task-001, task-002 | D2, § Manual shake, § Error handling, § Limits |
| task-005 | Hydration: `pi-studio-shake` marker becomes a divider row | feature | task-001 | D3, § Timeline and UI |
| task-006 | Workbench: Shake button, `/shake`, divider label | feature | task-001 | D7, § Timeline and UI, T4 |
| task-007 | Docs, changelog, live check with real Pi, gates, spec status | test + docs | task-003, task-004, task-005, task-006 | Acceptance 1–10, T2, T6 |

t001 beside t002; t003 beside t004, t005, t006; t007.

### sprint-192-auto-maintenance-settings
> **What it ships.** Sessions shake automatically when context reaches the threshold and summarize only when that is not enough; Settings → Context sets Auto-Compact, method order and the threshold like omp. **Done 2026-12-14**, live-checked (T8 measured).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Proofs: live boundary entries (T7), cancelled compactions (T10), summary at settle (T11) | test | none | T7, T10, T11 |
| task-002 | Protocol and SDK: `context_settings_*`, `contextSettings` | feature | none | § Protocol (settings), D9, D10 |
| task-003 | Daemon: Context settings file, RPC, broadcast | feature | task-002 | § Settings → Storage, D10 |
| task-004 | Built-in Pi extension `maintenance.ts` | feature | task-001, task-003, s190/t003, s190/t004, s190/t005 | D8, D11, § Automatic maintenance |
| task-005 | Daemon: live "(auto)" divider, hide held-back compactions | feature | task-001, task-004, s191/t004, s191/t005 | § Automatic maintenance (live divider), T7, T10 |
| task-006 | Workbench: Settings → Context category | feature | task-002 | § Settings (Context category) |
| task-007 | Docs, changelog, live check, gates, spec close | test + docs | task-004, task-005, task-006 | Acceptance 11–17, T8 |

t001 beside t002, t006; t003; t004; t005; t007. Sprint 192 needs 190 and 191 done (s192/t004–t005 link to them).

### sprint-193-skill-categories-daemon
> **What it ships.** Nothing visible yet: the daemon lists a package's skill categories and switches them through Pi's `skills` filter; switching a curated package's skills no longer reads "Changed by you". Planned 2026-12-15. **Done 2026-12-15**: all 6 tasks in `done/`, P1–P8 proven against Pi 1.9.1, full gates green (487 files, 7473 tests); not yet seen against a real daemon (s195/t004).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Proofs P1–P8: Pi's package skill filter with folder rules | test | none | § Ground truth P1–P8 |
| task-002 | Protocol and SDK: categories on the skill list, `skills_set_categories_*`, `skillCategories` | feature | none | § Wire, K10 |
| task-003 | Catalog reader and categories on `skills_list` | feature | task-002 | K1–K3, K5, § Package contract |
| task-004 | Category writer, `skills_set_categories_request`, `category_off` | feature | task-001, task-002, task-003 | K4, K6, K7, K12, § Storage algorithm |
| task-005 | Reconcile after syncs, updates and at start; `skills_changed` after a sync | feature | task-004 | K5, § Reconcile |
| task-006 | Curated planner: a `skills`-only filter stays `installed` | feature | none | K8, § Planner rule |

t001 beside t002, t006; t003; t004; t005.

### sprint-194-molagent-categories
> **What it ships.** On pi-molagent's `skill-categories` branch: the version-2 catalog and no work profile. Merged by the owner after the Pi Studio release (K16). Planned 2026-12-15. **Done 2026-12-15** on the unmerged branch `skill-categories` of `../pi-molagent` (nothing committed): all 5 tasks in `done/`, acceptance 255, release 34, updates 21, init 10, tools 9 pass; probe-4, four skill checks and 14 tsc errors fail on `HEAD` as well.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | pi-molagent: catalog version 2 and the `piStudio.skillCategories` key | feature | none | K2, K3, K13, § pi-molagent |
| task-002 | pi-molagent: remove `/molagent:onboarding` and the work profile | refactor | task-001 | § pi-molagent |
| task-003 | pi-molagent: name only the skills Pi loaded | feature | task-002 | § pi-molagent, TODO(verify) |
| task-004 | pi-molagent: force-field pipelines need no Gaussian skill's instructions | docs | none | § pi-molagent |
| task-005 | pi-molagent: docs, changelog, version, gates | docs | task-001, task-002, task-003, task-004 | K16 |

t001 beside t004; t002; t003; t005. Independent of sprint 193 (runs beside it).

### sprint-195-skills-panel-categories
> **What it ships.** Settings → Skills shows a package's categories with one switch each; no confirmation on curated skills. Planned 2026-12-15. **Done 2026-12-15**: 4 tasks in `done/`; live-checked against a real daemon with the pi-molagent branch (`packages/server/docs/skill-categories-live-results.md`), the panel seen in Chromium.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Skills presentation: category groups, search, no curated confirmation | feature | s193/t002 | § Settings → Skills, K9, K12 |
| task-002 | `useSkills`: optimistic category switch | feature | s193/t002 | § Settings → Skills |
| task-003 | SkillsPanel: category rows, lock, switches, "No skills yet." | feature | task-001, task-002 | § Settings → Skills |
| task-004 | Live check: Settings → Skills with categories against a real daemon | test | task-003, s193/t004, s193/t005, s193/t006, s194/t001 | Acceptance 2–10 |

t001 beside t002; t003; t004.

### sprint-196-research-interests-step
> **What it ships.** The MolAgent onboarding asks research areas with native checkboxes instead of molagent's chat questions; the summary and the workspace screen read as the PM asked. Planned 2026-12-15. **Done 2026-12-15**: 4 tasks in `done/`; seen in Chromium with a stand-in desktop host against a real daemon; **the desktop app itself was not run** (no display here), and one visual defect found by the check (Select all alignment) was fixed.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Onboarding flow: the `interests` step, its model and the summary rows | feature | s193/t002 | desktop-onboarding R1–R10, R12 |
| task-002 | Workspace screen: texts and icons | feature | none | desktop-onboarding R11 |
| task-003 | InterestsStep, SummaryStep, and removal of the science step | feature | task-001 | R1–R12 |
| task-004 | Live check: the onboarding with research interests (desktop, Linux) | test | task-002, task-003, s193/t004, s194/t001 | desktop-onboarding § Acceptance (2026-12-15) |

t001 beside t002; t003; t004. Sprints 195 and 196 can run beside each other once 193 is done.

### sprint-197-skill-categories-close
> **What it ships.** Docs, changelog fragments, the last live proofs and green gates. Planned 2026-12-15. **Done 2026-12-15**: both tasks in `done/`; all gates green (npm and `cargo xtask ci`); not seen live: acceptance 3, 7, 8, the desktop app itself, the update-triggered reconcile.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Docs and changelog fragments | docs | s193/t005, s193/t006, s195/t003, s196/t003 | docs rule |
| task-002 | Full gates, remaining live proofs, spec close | test + docs | task-001, s194/t005, s195/t004, s196/t004 | Acceptance 1, 11, 12, P7 |

t001; t002.

### sprint-198-skill-categories-review-daemon
> **What it ships.** The code review of the skill-categories PR (2026-12-15), daemon half: no false `settings_unreadable` and no interleaved writes, a simpler package contract, the start reconcile as its own call. Planned 2026-12-15.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Category manifest: folder contract, rename, lighter reader, pure planners | refactor | none | K17, K20, K23 |
| task-002 | One lock for every Pi settings write; Pi's own load error; one list build per switch | bugfix | task-001 | K18, K20, K23 |
| task-003 | The reconcile at start is its own call | refactor | task-001 | K19 |
| task-004 | pi-molagent: categories list folders | refactor | none | K17 |

t001 beside t004; t002 beside t003.

### sprint-199-skill-categories-review-workbench
> **What it ships.** Review, workbench half: Settings → Skills built in one pass, disabled switches for a switched-off package, messages for every error; the onboarding keeps choices already made. Planned 2026-12-15.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Skills presentation in one pass; package-off switches; error texts | refactor + bugfix | none | K21 |
| task-002 | One optimistic-mutation helper for skill and category switches | refactor | none | review finding 8 |
| task-003 | Onboarding ticks follow the daemon's current choice; switched-off packages skipped | bugfix | none | K22, desktop-onboarding R5–R6 |

t001 beside t002, t003. Independent of sprint 198 (no wire change).

### sprint-200-skill-categories-review-close
> **What it ships.** Docs, gates, a live check of the review fixes, and the PR branch re-cut into layered commits (not pushed). Planned 2026-12-15.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Docs follow the review changes | docs | s198/t001–t003, s199/t001–t003 | docs rule |
| task-002 | Gates and live check | test | task-001, s198/t004 | K17–K23 |
| task-003 | Split the branch into layered commits | chore | task-002 | review finding 15 |

t001; t002; t003.

### sprint-201-mcp-servers-wire-proofs
> **What it ships.** The open checks the design rests on, answered with the bundled Pi 1.11.0 before any daemon code, and the wire contract with its SDK facade. Planned 2026-12-19. Re-checked 2026-12-22: Pi reached 1.11.0 outside the plan (PR #98), so task-001 is now only the checks that PR did not run. Sprints 201–205 ship in one pull request (the `mcpServers` flag is advertised from s201 on; the panel arrives in s204).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Close out the Pi 1.11.0 bump: removed models, overrides proof | test | none | Pi dependency posture, § Ground truth |
| task-002 | Live proofs T2, T4, T5, T6 against Pi 1.11.0 | research + test | none | T2, T4, T5, T6 |
| task-003 | Zod mirror of Pi's `mcp.json` entry | feature | none | D13, D22 |
| task-004 | `mcp_servers_*` messages, pushes, feature flag, `parentCallId` | feature | task-003 | P1, D7, D17, § Wire |
| task-005 | Client facade for MCP servers | feature | task-004 | § Client |

t001, t002 and t003 side by side; then t004; t005.

### sprint-202-mcp-servers-daemon
> **What it ships.** The daemon manages `<agentDir>/mcp.json` and reports server status over the wire. Planned 2026-12-19.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | `mcp.json` reader, writer, pure operations and views | feature | s201/t003, s201/t004 | D7, D12, D14, D19, D22, P2, acceptance 1, 3, 4, 5 |
| task-002 | Single-flight status run of `pi mcp list --json` | feature | s201/t002, s201/t004 | D8, D23, D25, P4, acceptance 6 |
| task-003 | `McpServersService`, RPC handlers, pushes, sign-out | feature | task-001, task-002, s201/t004 | P1, P8, D6, D21, acceptance 7 |

t001 beside t002; t003.

### sprint-203-mcp-servers-agents
> **What it ships.** Running agents pick up changes, idle agents with MCP servers are reaped, nested codemode calls carry their parent. Planned 2026-12-19. If s201/t002 finds T2 unsafe, t001–t002 change to "applies to agents started after the change" (owner to confirm first).

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Hidden `pi-studio-reload` and `reloadResources` on the provider contract | feature | s201/t002 | D15 |
| task-002 | Changes reach live agents by fingerprint | feature | task-001, s202/t003 | D15, P3, acceptance 2 |
| task-003 | Reaper ignores the agent's own stdio MCP servers | feature | task-001, task-002, s202/t001 | D16, D26, P5, acceptance 9 |
| task-004 | `parentCallId` on live and hydrated tool calls | feature | s201/t002, s201/t004 | D17, P6 |

t001 beside t004; t002; t003 (same files as t001/t002).

### sprint-204-mcp-servers-workbench
> **What it ships.** Settings → MCP Servers and readable MCP tool calls in the chat. Planned 2026-12-19.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Pure view, form and import modules | feature | s201/t003, s201/t005 | D7, D10, D11, D22, P2, P8 |
| task-002 | Settings → MCP Servers: category, list, status, switches, remove | feature | task-001, s202/t003 | P7, D1, D6, D14, D20, D21, acceptance 11, 12 |
| task-003 | Add/edit form and Paste JSON dialogs | feature | task-001, task-002 | D10, D11, acceptance 3, 8 |
| task-004 | MCP tool titles, badge and nested calls in the chat | feature | s201/t004 | D17, P6, acceptance 10 |

t001 beside t004; t002; t003. Independent of sprint 203: t001 and t004 need only 201, t002 needs the daemon of 202 for its browser check.

### sprint-205-mcp-servers-close
> **Implementation built; verification partial (2026-12-30).** Task-001 docs/fragment are implemented.
> Task-002 records T1 seen, partial Linux T3 and acceptance 2/4/5/6/8/9/10/11 seen against a throwaway production
> daemon. Other acceptance items, full T3 and native desktop/Cargo remain open; no Docker, Mac, uvx or Cargo available; local scripted model used with real Pi. Inherited npm gate pass excludes bootstrap.test.ts; no product-code changes,
> so no duplicate npm gate run. Evidence: `packages/server/docs/mcp-servers-live-results.md`, sprint-205.
> Sprint-204/task-004 real-Pi codemode browser check is now seen (live and after daemon restart);
> its task note records the evidence. This sprint is not an all-green live close.

| Task | Title | Type | Depends on | Covers |
|------|-------|------|------------|--------|
| task-001 | Docs, fern page and changelog fragment | docs | s202/t003, s203/t002–t004, s204/t003, s204/t004 | docs rule |
| task-002 | Gates, live proofs T1/T3, acceptance run, spec close | test + docs | task-001 | T1, T3, acceptance 1–12 |

t001: docs implemented; t002: evidence recorded, outstanding verification remains open.

## Coverage check

Every feature and architecture scope is covered by at least one task, with **two deliberate
exceptions** introduced with sprint-073: `architecture/viewer-plugin-system.md` is only
partially covered (s073 ships its § Prerequisite; the contract/registry/move is unplanned) and
`features/viewer-unbound-tabs.md` is not planned at all — both are later chunks of
`docs/MOLVIEWER_DECOUPLING.md`, written ahead of scheduling on purpose so the phase boundaries
are contracts rather than prose. See their rows in the table below. The last remaining gap,
`features/provider-auth-ui.md`, is planned in sprint-065 (client SDK + web UI), which consumes
sprint-055's wire contract verbatim and adds no protocol messages of its own — so the provider-auth
family is now planned end to end across three independent scopes: CLI-local (s054, done), daemon
(s055, done), browser (s065, not yet implemented).
`features/thinking-level-selector.md` (new with sprint-070) is fully planned by that sprint's six
tasks — provider layer, wire surface, persistence chain, SDK, web UI, live E2E close — and also
covers the previously-unowned `composer-ui.md` § toolbar-controls "Thinking" row, plus the dormant
`thinkingOptionId` plumbing `agent-providers.md` lists as an optional session capability
(`setThinkingOption` — declared since sprint-005, implemented by nobody until now).
`features/preinstalled-extensions.md` is now fully planned across two sprints: the engine in
sprint-056 (server only) and the wire/SDK/CLI surface in sprint-057. Sprint-056 stands alone as a
complete, controllable feature via `config.json` and the two env vars; sprint-057 makes it
discoverable.
`features/extension-ui-rpc.md` is fully planned in sprint-066 (server side only: protocol family,
provider channel + Pi adapter, correlating service, attach hook + handlers + both bootstraps, MCP
mirror, real-Pi E2E). It is the first scope written to **supersede** part of an older one rather than
extend it: `features/tool-permissions.md` § Question-permission bridge planned to route Pi's dialogs
through `agent_permission_request`, and that route is now closed off in writing — the permission
family had zero production callers, and half of Pi's UI surface has no response at all, so the two
concepts do not cohere. Sprint-066 deliberately stops at the socket: it is verifiable end to end with
the mock provider plus one real-Pi run, and a sibling UI scope (SDK + web-client renderer registry)
consumes the contract afterwards — the same CLI→daemon→browser split the provider-auth family used
across s054/s055/s065. `features/tool-permissions.md`'s remaining half (genuine mode-gated tool-call
approval) stays dormant and unplanned, which the coverage row now says explicitly rather than
implying coverage that never shipped.
`features/extension-ui-client-sdk.md` is **shipped** in sprint-067 — the "sibling UI scope" the
paragraph above promises, but only its **non-rendering half**: SDK surface, pure reducer,
controller, cross-package E2E against a real dev daemon, plus a real-Pi smoke run answering a real
`select`/`input` dialog pair through `PiStudioClient.respondToUi` end to end (daemon → Pi →
extension → tool result → model). The **rendering** half is split by surface across three sibling
sprints against a mock-accurate visual authority, `swe/UI design/redesign 0.1.0/Extension Dialogs
Visual Spec.html`: **sprint-068** is **shipped** (dialog cards, lifecycle, concurrency, keyboard
ownership — § 00–§ 07, § 12, § 13 — all nine tasks done, live-verified against a real dev daemon +
browser, four documentation defects found in the visual spec itself filed as corrections rather
than silently worked around); **sprint-069** (attention badging on four surfaces plus the
`notify`/`set_editor_text` transients — § 08, § 11) is **shipped** (all nine tasks done: sidebar
row/collapsed workspace header/tab strip dot+pulse+context menu, a new app-wide toast host,
effect routing for both transients, screen-reader announcements for all seven § 08 events plus
§ 11's copy, and the pending card's `role="group"` name — cross-surface consistency verified,
live-verified against a real dev daemon + browser); the **retained surfaces** (widget
blocks, status strip, title suffix — § 09, § 10) are scoped by the same document but **not yet
planned** (the sprint number this passage once forecast for them, 070, was taken by the
thinking-level selector), so this row claims no coverage for them. The split
is by surface, matching how the 0.1.0 redesign shipped (timeline, tab strip, sidebar each took their
own sprint), and it is ordered by evidence rather than by section number: the dialog half is proven
live end to end (s067/t004 answered a real `select`/`input` pair through a real extension), while
§ 09's widget blocks have **no known producer** — this Pi version never emits factory-form
`setWidget` or `ctx.ui.custom(...)` over RPC at all, so `rpiv-todo` and `pi-powerline-footer` stay
invisible to RPC-mode clients and only the string-array form can fill that surface. That is recorded
here because it inverts the original justification: the widget panel was the feature's headline
example, and it is the one part that may ship without a real extension able to exercise it. Until
s069 lands, s068 also carries an accepted gap — a dialog in a **background** session is invisible
until the user opens it. The cost s067 recorded (zero user-visible change, infrastructure held for
one sprint) is discharged by s068 and no longer open.
`features/tool-output-streaming.md` is fully planned in sprint-058 (protocol field, Pi mapper +
coalescer, ephemeral broadcast, web-client tail + terminal-state fixes, CLI watch suppression,
E2E + docs) — it ships as one vertical slice because a partial event that is produced but not
rendered, rendered but persisted, or persisted but spamming the CLI is worse than none.
The 0.1.0 UI redesign (`swe/UI design/redesign 0.1.0/Redesign Handoff Spec.dc.html` — renamed from
`swe/design/…` after sprints 059/060 ran, so their `done/` task files still cite the old path and are
deliberately left as written) is a **design handoff, not a `swe/features/*.md` scope**, so it is
tracked per-sprint rather than as a coverage row: sprint-059 implements its § 04 (chat timeline),
sprint-060 the turn-progress bar out of § 05, sprint-061 its § 07 (workspace tab strip), and
sprint-062 its § 03 (workspace/sessions sidebar — § 07's own step 1, reached last of the four
because the other three had no dependency on it) — **shipped**, all five tasks done.
§ 08 (main toolbar → connection bar) was added to the handoff spec after sprint-062 closed and
shipped **outside the sprint sequence**, as a single reviewed pass rather than a sprint: it is one
component plus one pure module (`features/connection/ConnectionBar.tsx` +
`connection-presentation.ts`, retiring `Toolbar`/`ConnectionStatus`), with zero protocol, server or
persistence work — too small to justify five task files. Two spacing rungs (`11`, `26`) were added
to `theme/tokens.ts`, which § 08's CSS references but the scale lacked.
What remains unplanned is the rest of § 05 (composer + `ModelMenu` move, queue chips, `StatusBar`'s
model chip) and § 06's FileExplorer chrome — one sprint each when they are taken up.
Sprint-059/task-005, sprint-060/task-003, sprint-061/task-005 and sprint-062/task-005 keep the
affected scope docs honest against the new visual language (row treatments, the running footer, the
tab strip, and the sidebar respectively) rather than letting the shipped UI and the written scope
diverge.
`features/html-file-preview.md` is planned across two sprints: sprint-063 (the registry
generalization, the shared size ladder, and the sandboxed document preview) and sprint-064 (local
asset inlining). Sprint-063 stands alone as a complete, useful feature for self-contained HTML — the
common agent-produced case — and sprint-064 is what makes a multi-file report render as authored;
splitting them keeps the security-relevant asset-fetch gate in a sprint of its own rather than
bundled behind a UI change. The spec's browser-platform-constraints section is measured behavior
(headless Chromium, 2026-08-19), not inference, and is the grounding both sprints' decisions cite.

`features/desktop-daemon-registry.md` (specified 2026-11-15) was left unplanned by sprints 102–106
and is planned by sprints 107–111; see its row at the end of the table.

| Scope file | Covered by |
|------------|-----------|
| features/agent-sessions.md | s002/t003, s005/t001-002, s006/t002,t004, s011/t002, s045/t006 (capability-gated create-time system-prompt composition), s051/t005 (generalized N-capability composition) |
| features/agent-providers.md | s002/t005, s005/t001-003, s006/t005, s010/t001, s015/t007 (capability-flag extension for rewind), s045/t005 (resume honors per-session systemPrompt), s058/t002-003 (mapper stops dropping `tool_execution_update`; per-`callId` coalescing lives with the adapter because chattiness is a provider trait), s066/t002 (the UI channel is two optional `AgentSession` members and **every** Pi UI semantic — blocking set, namespaced surface keys, clear forms, response envelope — stays inside the adapter, so the service above it never compares a `method` string; also the strongest test of the isolation invariant so far, since a future provider with a different interactive protocol implements the same two members and the whole stack works untouched) |
| features/timeline-streaming.md | s002/t003, s006/t001,t003, s015/t001, s058/t004 (second member of the ephemeral no-`seq` family, and the task that finally makes `queue_update`'s specified never-persisted status true in code), s058/t007 (live-vs-authoritative convergence exercised for a streamed tool call) |
| features/open-workspace-dialog.md (owner request 2026-12-14) | s186/t001-003 (pure picker state; fixed dialog; docs, browser check and close). Not turned into tasks, by decision: path autocomplete |
| features/cancel-prompt-restore.md (D1–D5, owner request 2026-12-14) | s187/t001-003 (pure restore model; composer wiring; docs, live check and close). Not turned into tasks, by decision: removing the cancelled message from the agent's history (D5), pulling queued steers back on Stop |
| features/file-explorer-multi-select.md (D1–D3, owner request 2026-12-14) | s189/t001-006 (daemon copy and move overwrite; pure selection and batch plan; batch runner; explorer clicks, drag and keys; menu and dialogs; docs, live check and close). Not turned into tasks, by decision: arrow-key navigation, OS clipboard, undo, trash |
| features/conversation-fork.md (rewritten 2026-12-14: fork to a new session) | s188/t001-008 (new behaviour; replaces the in-place design below). Earlier, in-place design: s071/t001-004 (daemon: rewind-surface removal, `resetTimeline` + `forkTimelineSync`, `handleFork` resync + `agent_timeline_reset` broadcast, close), s072/t001-006 (web-client: reset receipt, affordance + ordinal correlation, dialog + picker, completion/prefill/errors, compact + keyboard, live E2E). The fork RPCs themselves shipped in s037/t004 — this pair adds the resync and the UI those RPCs never had a consumer for |
| features/tool-output-streaming.md | s058/t001-007 (optional `partial` field; mapper + `partialResult` reader; coalescer with terminal-cancellation; ephemeral broadcast + mock partials; `ToolCard` live tail + turn-terminal row closing + terminal-output authority; CLI watch suppression; cross-layer E2E + docs) |
| features/tool-permissions.md | s002/t003, s006/t005, s010/t001 (MCP mirror), s011/t004 (permit), s015/t003-004. **§ Question-permission bridge is SUPERSEDED** by features/extension-ui-rpc.md (s066) — Pi's dialogs are bridged by the generic `agent_ui_*` family instead. **The whole channel is retired by s086/t001-003** (daemon service, contract members, MCP tools, CLI `permit` removed; wire schemas kept unread) |
| features/projects-workspaces.md | s008/t001-002, s013/t003 |
| features/worktrees.md | s003/t003, s008/t003, s011/t004, s013/t003 |
| features/git-checkout.md | s008/t004-006, s009/t006 (diff highlight), s016/t003 |
| features/terminals.md | s002/t004, s007/t003, s009/t001-002, s016/t004; s052/t001-006 (PTY size-ownership conformance: create-time/change/focus claims, dedupe+coalescing, escape-safe snapshot ring, reset-before-replay), s053/t002-006 (appearance-driven emulator, exited state, reflowable restore tier 2) |
| features/chat-rooms.md | s010/t002, s011/t004 |
| features/schedules-heartbeats.md | s010/t003, s011/t004, s013/t005 (UI) |
| features/loops.md | s010/t004, s011/t004 |
| features/mcp-server.md | s010/t001 (tool registry + `create_agent` semantics + injection-config generator — **transport deliberately deferred as "a bootstrap step" and never picked up**); s066/t005 (`list_pending_ui_requests`/`respond_to_ui_request` mirror tools). **Coverage is surface-only: the spec is NOT delivered.** No `/mcp/agents` route, no `McpBackend` implementation, no `daemon.mcp` config, and no spawn site passes `--mcp-config`, so every tool here is unreachable at runtime. Do not plan work that depends on an agent calling these tools until a wiring sprint exists (see `mcp-server.ts`'s header for the two non-trivial parts: MCP protocol layer, and the `auth:false` vs `authenticateHttp` contradiction) |
| features/service-proxy.md | s003/t003, s009/t003, s016/t005 |
| features/file-explorer-transfer.md | s002/t005, s009/t004-005, s016/t001-002, s045/t001,t003 (shared `~` resolution, `Begin` mimeType, inline-image reuse of the download path), s046/t001,t004,t006 (move RPC on the same service, watch-driven refresh of both affected directories) |
| features/file-explorer-move.md | s046/t001-006; s047/t001 (trimmed-basename fix at the source), t005 (same-parent rename destination), t006 (docs: the anticipated affordance landed) |
| features/file-explorer-improvements.md | s047/t002-006 (item 9 rename; item 8 was delivered by s046) |
| features/subagents.md | s005/t005, s014/t001, s016/t005 (parent-label cascade on archive/delete, workspace-activity rollup, UI affordances — all real and tested). **But agent-initiated spawning has never run**: `PARENT_AGENT_ID_LABEL` is written by exactly one production line (`mcp-server.ts:196`, inside the dormant `create_agent` tool), so no parent/child relationship is created in practice. The cascade machinery is correct and would work the moment MCP is mounted |
| features/cli.md | s011/t001-004; s054/t003 (`auth` group registration), t006 (command-tree docs); s057/t005 (`extensions` group: first command needing an explicit per-call RPC timeout, and first CLI runtime import of server modules for `--local`); s058/t006 (`agent attach` suppresses ephemeral partial events — the guard sits at the subscription site because `--json` bypasses `formatStreamEvent`) |
| features/provider-auth-cli.md | s054/t001-006 |
| features/provider-auth-rpc.md | s055/t001-005 |
| features/extension-ui-rpc.md | s066/t001-006 (wire family with opaque payloads and open-string `reason`/`error`; provider UI channel + Pi adapter replacing the auto-cancel stub, owning the dialog set, method-namespaced surface keys, clear→`removed` and envelope stamping; `AgentUiService` with daemon-minted wire ids, surface retention/deletion, first-wins resolution and terminal-only sweeps; `AgentManager.onSessionAttached` choke point + handlers + both bootstraps; MCP mirror; real-Pi E2E with `rpiv-ask-user-question`/`rpiv-todo` and docs) |
| features/provider-auth-ui.md | s065/t001-007 (SDK correlation incl. the subscribe-before-request buffering lock; pure login-flow reducer; capability-gated settings dialog shell — gear at ConnectionBar top-right, category sidebar, Model Providers as the sole category, because web-client has no settings screen or router yet; dialog prompt core finishing API-key login; OAuth `auth_url`+QR+`device_code` rendered concurrently with `manual_code`; Timeline empty-state nudge; live browser+relay E2E and docs) |
| features/preinstalled-extensions.md | s056/t001-006 (engine: verified pi behavior, manifest+guard test, config+state, pure planner, isolating executor, service+bootstrap sync); s057/t001-006 (surface: wire pairs + feature flag, server config writer, handlers, SDK facade, `extensions` CLI group, E2E+docs) |
| features/connection-resilience.md | s050/t001-004; relay connect limit + refusal reasons in s100/t004, daemon redial backoff + dead-socket detection in s100/t001,t003, relay pings in s099/t005 (document in s101/t002) |
| features/desktop-app.md | s024/t001-004, s025/t001-005, s013/t002,t004 (local-vs-remote daemon mode UI); s012/t006 (branding config) |
| features/app-navigation-screens.md | s013/t001-005 (logic); s017/t004, s019/t001-005 (render) |
| features/workspace-ui.md | s014/t001-004 (logic); s020/t001-004 (render); s061/t001-005 (0.1.0 redesign § 07: 36px band with the height declared once, soft-pill tabs that shrink-and-ellipsise before the strip scrolls, ＋/split row model, session-status attention dot on background chat tabs; t005 rewrites this doc's § Desktop tab strip, which still describes pre-redesign chips and never-implemented skeleton bars) |
| features/timeline-rendering.md | s015/t001-005 (logic); s021/t001-003 (render); s045/t004 (`img` markdown override), s051/t003 (`a` markdown override), s058/t005 (tool card gains a live output tail while running — first row content that streams without being persisted), s059/t001-005 (0.1.0 redesign of the rendered timeline: gutter rail + meta lines, frameless assistant/reasoning, rebuilt tool card with kind badges and output strip; t005 resyncs this scope doc, whose row treatments still describe the reference app's right-aligned bubbles), s060/t001-003 (0.1.0 redesign's turn-progress indicator: top-of-pane indeterminate bar replaces the working-dots footer; t003 resyncs this scope doc's "Running footer" section, which still specifies the reference app's elapsed timer) |
| features/inline-image-rendering.md | s045/t001-007; s051/t001-003 (amended: normalized/decoded classifier, pane-targeted click-to-open) |
| features/file-link-rendering.md | s051/t001-006 |
| features/html-file-preview.md | s063/t001-004 (descriptor registry + `ViewerProps.workspaceCwd`, shared size ladder, `html-sandbox`+`HtmlViewer`, docs/verification); s064/t001-003 (pure extraction/confinement/rewriting, fetch+`data:` inlining, fixture verification) |
| features/composer-ui.md | s015/t006 (logic); s021/t004 (render) |
| features/ui-components.md | s012/t002-004,t006 (logic); s018/t001-002 (render) |
| features/white-label-branding.md | s012/t006; s017/t002 (theme injection); s024/t001,t003 (desktop app name/icon/About) |
| architecture/daemon-bootstrap.md | s004/t001,t005, s023/t002, s024/t001, s056/t006 (fire-and-forget extensions sync after `httpServer.listen`, mirroring agent recovery; `dev-bootstrap` deliberately excluded), s066/t004 (registered in **both** bootstraps — the deliberate inverse of s056/t006's exclusion, because the mock provider is this family's designated producer and the dev daemon is mock-only; reuses each bootstrap's existing `manager.subscribe` fan-out rather than adding a second subscriber) |
| architecture/websocket-protocol.md | s002/t001-005, s004/t004-005, s045/t006 (`CLIENT_CAPS.inline_image_markdown`), s051/t005 (`CLIENT_CAPS.file_link_markdown`), s053/t004-005 (first live use of the `Restore` binary opcode + `terminal_reflowable_snapshot` × `terminal-restore-modes` negotiation), s055/t001,t004 (`providerAuth` server feature; first RPC family whose domain errors are `{ ok, error }` payloads rather than `rpc_error`, and first push family carrying a correlated prompt round-trip), s057/t001 (`extensionPacks` feature; `reason` deliberately typed as an open string so the daemon can extend its failure taxonomy without narrowing the wire), s058/t001,t004 (first *ephemeral* use of an existing event kind: an optional `partial` flag plus a deliberately omitted `seq` mark a frame as live-only, proving the append-only rules can carry a delivery-semantics change with no new message type), s066/t001 (`extensionUi` feature; first family carrying a **deliberately opaque** `payload: z.record(z.unknown())` the daemon never interprets — opacity achieved *inside* a typed envelope rather than by dropping to the passthrough fallback, which settles that the union-vs-passthrough line is *per-session subscription push* vs *agent-scoped broadcast*, not "typed vs untyped") |
| architecture/relay-e2ee.md | s004/t001, s023/t001-004, s013/t002, s019/t001; wire sections replaced by `architecture/relay-protocol.md` (s099–s100), document rewritten in s101/t002 (§ Pairing kept) |
| architecture/persistence.md | s001/t003, s003/t001,t004, s056/t003 (`extensions-state.json`: atomic store whose corrupt-file fail-safe is a distinct `"unreadable"` result, never an empty state) |
| architecture/auth-security.md | s004/t002-003, s009/t003-004, s025/t002,t005 |
| architecture/agent-lifecycle.md | s005/t004-005, s008/t002, s014/t001, s045/t005 (resume system-prompt fidelity), s066/t003-004 (extension-UI sweeps are **session-terminal only** — archive/delete/re-attach; interrupt and client disconnect deliberately preserve pending dialogs and retained surfaces, and the forced-respawn path gets a leading sweep so a dead process's ids cannot linger) |
| architecture/config.md | s003/t002-003, s005/t003, s013/t004, s055/t002 (`piHomeEnv`'s path rule exported as `resolvePiAgentDir`/`resolvePiAuthPaths`, making spawn-path/auth-path parity assertable), s056/t003 (`daemon.extensions` subtree + `PI_STUDIO_EXTENSIONS_AUTOSYNC`/`PI_STUDIO_EXTENSION_PACKS` overlay; reuses that same single derivation for the state key), s057/t002 (the daemon's **first** `config.json` writer — raw-file merge that must never persist the in-memory env overlay or materialise schema defaults) |
| architecture/client-app-runtime.md | s007/t001-003, s013/t001, s015/t001,t006, s017/t001,t003,t004 (render foundation), s024/t001, s025/t001,t003, s050/t001-003 (reconnect ladder + resume-trigger liveness), s052/t001-004 (terminal-stream router usage: subscription split from emulator, single `claimSize` seam), s053/t005 (`onRestore` becomes a live path) |
| architecture/structured-generation.md | s006/t006, s008/t005-006, s013/t004, s016/t003 |
| architecture/design-system.md | s012/t001-004,t006 (logic); s017/t002 (theme→CSS), s018/t001-002 (primitives/overlays); s053/t001-002 (resolved-`Theme` context for JS-configured surfaces; `colors.terminal` + scaled font scale finally consumed) |
| architecture/ssh-gateway-connections.md | s025/t001-005 |
| architecture/viewer-plugin-system.md | **partial** — s073/t001-007 ships only its § Prerequisite (the daemon-backed settings store phase 1's enabled-filter reads). The contract, registry, barrel, panel host and the molviewer move (chunks B/C of `docs/MOLVIEWER_DECOUPLING.md`) are **not yet planned** |
| features/viewer-unbound-tabs.md | **not planned** — phase 5 / chunk D of `docs/MOLVIEWER_DECOUPLING.md`; depends on chunk B's barrel and stable-id rule |
| features/context-compaction.md | s074/t001-009 (wire variant + flag; Pi mapping, hydration and mock; daemon subscription window, `busy` guards and resume-on-compact; SDK/CLI timeout; upserted divider row; context meter with the percent-scale fix; popover + shared action; composer gate and `/compact` built-in; real-Pi E2E and docs) |
| features/skills-manager.md | s075/t005-007 (list, toggle, panel), s076/t006-008 (remove, update all), s077/t006-008 (install dialog, full acceptance) |
| architecture/pi-resource-management.md | s075/t001-004 (wire, toggle mirror, catalog, service + watcher), s076/t001-005 (spawn/queue/redaction, remove, update all), s077/t001-005 (source detection, preview, installs, TODO(verify) spike) |
| features/pdf-file-preview.md | s078/t001-005 (build plumbing + data assets; `PdfViewer`; registry `pdf` kind + `toggle` gate; Settings row; live E2E + docs) |
| features/agent-todos.md | s079/t001-009 (spike; wire + flag; contract + Pi mirror; adapter wiring; mock recipes; service; handlers/bootstraps/fork hook; SDK; real-Pi E2E + docs) |
| features/agent-todos-ui.md | s080/t001-004 (pure model + collapse codec; store + boot; `TodoPanel`; live checks across dev, real Pi, relay + docs) |
| features/composer-path-drop.md | s081/t001-006 (spike; pure helpers; path-ref payload; pane-host yield; composer drop zone; cross-browser checks + docs). Spec TODO #4 (`relativeToRoot` bug) deliberately left as a follow-up |
| features/web-ui-agent-deep-link.md | s082/t001-003 (pure parse/strip + store; apply after restore + `hashchange`; live browser checks + docs) |
| architecture/external-client-fixtures.md | s083/t001-007 (spike + recorder; test client + producers; stage 1 fixtures; Layer A + signature guard; Layer B; publish + docs); stage 2 fixtures in s085/t005; `relay/` subdirectory in s099/t006 (document in s101/t002) |
| features/daemon-status-rpc.md | s084/t001-006 (version source; schemas; `Session` metadata; service; handlers/bootstraps/E2E; docs); flag + fixtures in s085/t005 |
| features/daemon-log-streaming.md | s085/t001-006 (schemas; tap; service; handlers/bootstraps/E2E incl. redaction; flag + stage 2 fixtures; cost run + docs) |
| grills/ui-library.md (grilled brief; no scope doc by engineer's choice) | s088/t001-005 (baseline; scaffold; move non-primitive design system; move primitives/stores/reset; alias rename), s089/t001-005 (lib build; store/key; brand trim; dev warnings; token checker), s090/t001-005 (gallery; pack smoke + README; release wiring; budget/acceptance; docs). Deferred by the brief: terminal font, heavy renderers |
| architecture/workbench-package.md | s091/t001-003 (baseline; packaging spike; scaffold), s092/t001-005 (relative imports; move; shell components + fonts; `electron` removal; parity gate), s094/t001-004 (library build + `dist` assertions; public API; packed-tarball smoke; package docs), s095/t001-003 (release wiring + dry run; repo docs; acceptance + pre-merge gate) |
| architecture/workbench-host-adapter.md | s093/t001-007 (install + `app` + `storage`; clipboard/dialogs/links; launch; connection; files; pdf + Vite plugin; guard + acceptance); `files.upload` streaming in s096/t005 |
| features/desktop-client-protocol-followups.md | s096/t001-008 (`hello.platform`; daemon transfer hardening; upload ack; SDK paced upload; browser streaming upload; dev-daemon handlers + JSON fixtures; binary fixtures; docs + live checks). Non-goals by the spec: transfer resume, chunk size, `clientType` change |
| features/desktop-client-protocol-followups-2.md | s097/t001-007 (`Begin` fields; daemon download by path + token removal + fixtures v2; validator, tracking, cancel; SDK ranged download; additive fixtures; browser host; docs + live checks), s098/t001-004 (`hello.agentStreams` daemon side; SDK option + fixture; CLI `--json`; docs, spec close + live checks). Non-goals by the spec: upload resume, per-agent stream subscriptions, chunk size, relay multi-client, `WorkbenchHost` changes |
| features/relay-multi-client.md | s099/t001-006 (control module; legacy park; channel v2; relay server pairing + deletions; flow control + pings; fixtures), s100/t001-006 (`RelayConnection`; per-connection sessions; control socket + cutover; SDK transport + `RelayConnectError`; protocol-1 deletion; cross-package E2E), s101/t001-003 (600 MiB + memory proof; documents; compose and old-version live checks, spec close). Non-goals by the spec: protocol 1 kept alive, Cloudflare relay, CLI over relay, forward secrecy / Noise, any daemon-protocol or pairing change. Deferred by the grill: separate pairing secret, per-device credentials, per-address cap, statistics endpoint, throughput pass mark |
| architecture/relay-protocol.md | s099/t001 (§ 1–3), s099/t003 (§ 4), s099/t004-005 (§ Behavior — Relay), s100/t001-003 (§ Behavior — Daemon, § 5), s100/t004 (§ Behavior — Client), s099/t006 (fixtures pinning § 1, § 3, § 4), s101/t003 (§ TODO(verify) closed live) |
| features/desktop-native-host.md | s102/t001-005 (`model` crate; `store` crate; engine settings + storage; sample removed; Rust documents), s103/t001-004 (`boot` + `storage_set` + flush + command list; window and security configuration; frontend host + boot; live checks), s104/t001-008 (in-app rename; external links; `saveTarget` ranged save; native dialogs + `open_external`; save backend; host dialogs + links; host save + transfer count + close confirm; live checks), s105/t001-005 (spike; `HostPreview` seam; Rust preview origin; host member; live checks), s106/t001-004 (Linux acceptance + platform checklist; macOS and Windows run; documents + spec close; automated checks on macOS and Windows runners). Left to the registry by the spec: the `daemons` member, `app.minDaemonVersion`, the confirm on a daemon switch (D25's other half) |
| features/desktop-native-host.md — criteria that need the registry | s111/t001 (two entries keeping separate layouts while sharing the theme, also s109/t006 and s110/t007; a corrupt `daemons.json`; `ui.inspect` returning the registry view, also s107/t005), ticked in the spec by s111/t003 |
| features/desktop-daemon-registry.md | s107/t001-005 (registry model; private files; engine registry + list/switch; add/update/remove; `ui.inspect` + secret guard), s108/t001-005 (CLI answers; process hooks + CLI lookup; `daemon.local.*`; supervisor + dial answer; `packages/cli` contract tests), s109/t001-006 (`HostDaemons` contract; app launch + snapshot + page commands; switch; native menu; frontend member; live checks), s110/t001-007 (boot through the registry; switcher; Daemons screen; forms; reactions; outdated notice; live checks), s111/t001-004 (Linux acceptance; macOS and Windows run; documents + spec close; automated registry checks on macOS and Windows runners) |
| architecture/workbench-host-adapter.md § Amendment (2026-11-15), now § History | s104/t001 (`dialogs.prompt` removed), s104/t002 (external links), s104/t003 (`saveTarget`, added at planning), s105/t002 (`preview`), s106/t003 (built rows folded into the main contract), s109/t001 (`daemons`, `app.minDaemonVersion`, with the settings added at planning), s110/t001-006 (their consumers), s111/t003 (`daemons` and `minDaemonVersion` moved into the main contract; the amendment kept as history) |
| features/desktop-transport-bridge.md | s112/t001-007 (daemon frame sizes; benchmark application + baseline; `net` pure parts; bridge candidates; load, hidden window, memory; runner workflow; runs + note + gate), s113/t001-008 (`secrets` crate; keychain backend; registry v2 model; engine store + migration; engine commands; backend choice + `--secret-store`; workbench line; live checks + documents), s114/t001-004 (wake; network; host `onResume`; live check), s115/t001-004 (dial; connection; address rule; bridged `Transport`), s116/t001-005 (commands + channel; `ui.inspect`; `createTransport`; no password in the dial answer; live checks), s117/t001-004 (Linux acceptance + checklist; runner checks; sleep and wake by a person; documents + spec close). **Sprints 115–116 are built only if s112/t007 states the gate as passed.** Non-goals by the spec: relay entries on the bridge (milestone 4), the transfer engine (milestone 3), an HTTP proxy, moving the handshake or reconnect into Rust |
| features/desktop-transfer-engine.md | s118/t001-003 (daemon: temporary file and rename; pacing; live check), s119/t001-004 (`TransferOptions` and the browser host; activity store; explorer lines; live check), s120/t001-004 (crate + `net` limit; wire against the fixtures; stand-in daemon; bulk connection), s121/t001-005 (upload; save; queue + snapshot; recovery; hardening), s122/t001-007 (`--transfers` + `boot.transfers`; `upload_pick`; `Saves` sink; `ui.inspect`; the commands + wiring; desktop host; Linux live checks), s123/t001, t004 (5 GiB check + checklist; documents + `minDaemonVersion` + spec close). **Being built 2026-11-22.** Not turned into tasks, by decision: relay entries and dropped files (D2, D3, stay on the page's path), upload resume, a transfers list, HTTP transfer endpoints; dropped by the owner 2026-11-22: runner checks and manual checks on macOS and Windows (D17's macOS/Windows half) |
| architecture/workbench-host-adapter.md § The 2026-11-22 amendment | s119/t001 (`TransferOptions`, `saveToDisk`'s options, the browser host; the rows move into the contract), s122/t006 (the desktop host's members) |
| features/desktop-relay-ssh.md | s124/t001-004 (crates + dependencies + licences; macOS and Windows build; pairing-link parser; `DaemonSocket`), s125/t001-003 (channel against the fixtures; connect and reasons; the channel as a socket), s126/t001-004 (relay plan without the link; app dial; desktop host + CSP; live checks), s127/t001-004 (config; known hosts; connect and login; channels and commands), s128/t001-005 (registry v3 + secrets; engine commands; remote supervisor; shared session; host-key dialog + host list + `ui.inspect`), s129/t001-005 (contract; form; row; desktop host; live checks), s130/t001-002 (memory and rates; documents + close). **Planned 2026-11-22.** Not turned into tasks, by decision: Stop and Restart over SSH, a runtime secret prompt, `ProxyCommand`/`Match`, installing the daemon over SSH (milestone 6), macOS and Windows checks (owner) |
| features/desktop-self-update.md | s131/t001-003 (plug-in + config + test overlay + 0.3.0; key in a `main`-only environment; manifest script + contract test), s132/t001-004 (setting, state, schedule, hook; commands, menu, `boot`/`ui.inspect`; check, kind, `--update-manifest`, event, dialog; download, install, `pkexec`, restart), s133/t001-003 (host member + indicator; desktop host; Linux live checks), s134/t001-004 (release check script; workflow with signing, manifests, check and promotion; documents; first two publishing runs after the merge). **Planned 2026-11-23.** Not turned into tasks, by decision: everything in the spec's Out of scope; macOS keychain prompts and the Downloads-folder case (no Mac) |
| features/self-update.md | s135/t001-004 (shutdown closes agents and removes the PID file; health version and wait-for-exit; engine in the server and install kind; `update` restarts), s136/t001-006 (protocol family + flag; SDK; service, check, timer, setting; apply, helper, rollback; live npm run with a local registry; dev daemon scripts), s137/t001-004 (pill; dialog; Settings → Daemon; browser check), s138/t001-005 (desktop local and SSH Update; Daemons screen; live desktop run; documents and close). **Planned 2026-11-23.** Not turned into tasks, by decision: the spec's Non-goals; macOS and Windows live runs (no machine) |
| architecture/workbench-host-adapter.md § `updates` (2026-11-23) | s133/t001 (types and indicator), s133/t002 (desktop host) |
| features/single-binary-daemon.md | s139/t001 (Pi settings gate), s140/t001-004 (entry, sub-commands, build; excluded packages; smoke test; live Pi check), s141/t001-004 (release files; binaries workflow; desktop pin step; pull request run), s142/t006 (first published binaries), s143/t001-005 (pin and states; `install` crate; supervisor; Daemons screen; command-line tool), s145/t001-003 (live run; documents; first desktop release). **Planned 2026-11-24.** Not turned into tasks, by decision: the spec's Non-goals (Windows, musl, removing a daemon, resume, OS signing); a run on a real Mac (D16) |
| features/desktop-ssh-daemon-install.md | s144/t001-003 (send over SSH; remote supervisor install; SSH row), s145/t001 (live run). **Planned 2026-11-24.** Not turned into tasks, by decision: Windows and musl hosts, the host downloading the file, removing a daemon |
| architecture/single-binary-daemon.md (designed 2026-11-24) | s139/t001-004 (A1, A3–A6), s140/t001 and t003 (A2, A7–A9), s141/t002 (A10) |
| features/self-update.md (milestone 6 amendments) | s142/t001-005 (protocol; skipped version; workbench; binary path; live run), s143/t003 and s144/t002 (desktop Update installs the pin) |
| features/desktop-app.md (addendum) | **superseded 2026-11-14** — no further Electron work is planned; desktop is a Tauri app in a separate repository (`docs/desktop-client-handoff.md`). The row above keeps the historical task mapping |
| `docs/daemon-audit-handoff.md` (daemon audit and owner decisions, 2026-11-24) | M1: s146/t001-006; M2: s147/t001-006, s148/t001-005; M3: s149/t001-005, s150/t001-005; `architecture/agent-timeline-persistence.md` written by s150/t002 and **not adopted** (owner, 2026-11-25). M4: s151/t001-004, s152/t001-005; M5: s153/t001-006, s154/t001-005, s155/t001-005, s156/t001-005 (**planned 2026-11-25**; s156/t004, an update check on connect, is an owner addition of the same day, not an audit finding; scope in the handoff's "M4 and M5: what was fixed while planning"; folded fixes F1 → s156/t001, F3 → s156/t002, F4 → s154/t004 and s153/t004, extension error text → s156/t003). Not turned into tasks yet, by decision: M6–M9 (planned when each comes up; M8 needs a design first); the parked desktop viewer bytes; the git, stash and GitHub hardening (before the desktop client first uses them); the rest of T5 (the PID file as a lock, `server_info.hostname`), T7 and T8; the rest of F4 (binary terminal output), F5 and F6; the rest of § 7 (install queue waits, the skills watcher window). T6 was fixed by sprint-142/task-002 |
| features/desktop-usage-data.md (grill `grills/desktop-usage-telemetry.md`) | s157/t001-006 (settings; shell state and view; Privacy panel; sender and wiring; desktop host; release token), s158/t001-003 (live check; documents; first-release check in PostHog). **Planned 2026-11-25.** Not turned into tasks, by decision: the grill's Deferred list (feature usage, system version, theme and zoom, a first-launch message, retries, a pass-through domain, self-hosting) |
| features/extension-packs-settings.md (grill `grills/desktop-onboarding.md`) | s159/t001-006 (wire + SDK; `science`; every pack + `syncInProgress`; removal; broadcast; CLI), s160/t002-004 (presentation; Settings → Extensions; live check + documents), s163/t001 (floor + `MIN_CLI_VERSION`). **Built 2026-11-30.** Not turned into tasks, by decision: installing arbitrary packages, changing `autoSync` from a client, more `science` packages |
| features/molecule-viewer-default.md | s160/t001 (default table, `setConfig`, tests), s160/t004 (`MOLVIEWER_DECOUPLING.md` § 4.4 and AGENTS texts). **Built 2026-11-30** |
| features/desktop-onboarding.md (grill `grills/desktop-onboarding.md`) | s161/t001-005 (host types + form; setting + classification + cleanup + select; shell stage, parts, requests, menu; app flag, probe gate, commands, Help item; desktop host), s162/t001-005 (flow model; welcome + tour; shell gate + persona; daemon step; finish, persona, provider, summary, toast), s163/t002-004 (Linux live — **blocked** on the SSH choice, the Help item and a credentialed provider step, the rest seen 2026-11-30; runners — **blocked** on a pull-request run; documents). **Built 2026-11-30.** Not turned into tasks, by decision: the grill's Deferred list (an "open a folder" step, theme choice, resume, video, usage data, stored persona, background download, re-running the whole onboarding, "Choose another" while waiting) |
| features/desktop-onboarding.md § Addition 2026-12-06 (grill round 6, D28–D34) | s164/t001-005 (flow and summary rows; runner, cleanup and sidebar filter; app name; step screen; live check and documents). **Built 2026-12-06.** Not turned into tasks, by decision: `/molagent:init` in the onboarding (D31), an Appearance switch for the app name (D34) |
| architecture/workbench-host-adapter.md § `onboarding` (2026-11-30) | s161/t001 (types), s161/t005 (desktop host), s163/t004 (folded into the main contract); `setAppName` s164/t003 |
| features/daemon-performance.md (performance audit and owner choices O1–O4, 2026-12-07) | Part A: s165/t001-003 (child-process check with the pack probe; idle clock, config and sweep; live check and documents). Part B: s166/t001-008 (wire; timeline id; subscriptions on the daemon; delta batching; SDK; CLI; fixtures, desktop transfer handshake and floor; live check). Part C: s167/t001-006 (session-file worker; `hasHistory` and idle eviction; window model; lazy restore and tab load; older pages on scroll; floor, measured live check, close). **Built 2026-12-07.** Not turned into tasks, by decision: native ciphers for the relay channel, a cheaper `page()`, the terminal's headless grid (measured, not bottlenecks); a daemon-owned timeline file (not adopted 2026-11-25) |
| features/timeline-row-folding.md (owner decisions 2026-12-08: rule A; thinking option 1 with option 3's tint) | s168/t001-003 (fold rule; tool cards; thinking row, documents, browser check). **Built and live-checked 2026-12-08** |
| features/extension-activity-timeline.md (survey and probe `notes/extension-compat-survey.md`, D1–D4, D8) | s169/t001-007 (wire and `stripAnsi`; Pi adapter; `#ext` recipes; session recorder; provider-started turns; custom rows in workbench and CLI; live check and close). **Built and live-checked 2026-12-08** |
| features/extension-tool-calls.md (D5, D6 as amended) | s170/t001-004 (trimming and images; `tool` kind and name mapping, fixtures `formatVersion` 4; generic card; floor, live check, close). **Built and live-checked 2026-12-08** |
| features/extension-surfaces.md (D7, D8) | s171/t001-005 (adapter hygiene and early requests; SDK selectors and mock recipes; notice rows; status chips and widgets; live check and close). **Built and live-checked 2026-12-08.** Not turned into tasks, by decision: `setTitle`, `ctx.ui.custom()`, factory widgets, header/footer, abort of a dialog by the extension (needs Pi) |
| features/questionnaire-form.md (Q1–Q7, mockups approved 2026-12-08) | s172/t001-007 (`details` on the `tool` kind; `#ask` recipes; titles on ask cards; mirror, binding and submit logic; the form; the answered group; live check and close). **Built and live-checked 2026-12-08.** Not turned into tasks, by decision: notes, rpiv's `rpiv:ask-user:answer` event, drafts kept across a reload or shared between windows |
| features/svg-diagram-rendering.md (S1–S4, 2026-12-08) | s173/t001-004 (capability and instruction; theme substitution; `SvgBlock`; live check and close). **Built 2026-12-08 (browser-checked in headless WebKit; Chromium and desktop webview not run).** Not turned into tasks, by decision: `![](x.svg)` file images (inline-image rendering, unchanged), editing or exporting, animation, CLI rendering |
| features/custom-message-rows.md (C1–C9, mockup 2026-12-08) | s174/t001-007 (`details` on the wire; recipes and fixture; markup and summary; stacks and fold kind; the row; the stack; live check and close). **Built 2026-12-08 (browser-checked; real `pi-patty-bg-tasks` run not done).** Not turned into tasks, by decision: renderers for named extensions, a styling convention for extensions, summaries built from `details`, `registerMessageRenderer` |
| features/agent-status-line.md (owner decisions 2026-12-08) | s175/t001-004 (pure derivation; component and sweep removal; double Esc; live check and close). **Built 2026-12-08 (browser-checked on Chromium against the mock provider; desktop webview, reduced motion and a narrow pane not run).** Not turned into tasks, by decision: provider retry state, a "Worked for …" line |
| features/composer-prompt-history.md (owner decisions 2026-12-08) | s176/t001-005 (helpers; persisted drafts; recall; failed-send restore; live check and close). **Built 2026-12-08 (browser-checked; desktop restart not run).** Not turned into tasks, by decision: images, a stored history list, a toast Restore action |
| features/timeline-copy-actions.md (owner decisions 2026-12-08) | s177/t001-005 (serializers; copy button and code header; table actions; row copy; live check and close). **Built 2026-12-08 (browser-checked; desktop webview, non-secure origin and a spreadsheet paste not run).** |
| features/model-favourites.md (mockups A + C, per device, 2026-12-08) | s178/t001-005 (store; menu star; Settings → Models; cycle shortcut; live check and close). **Built 2026-12-08 (browser-checked on Chromium with a patched mock catalogue; Firefox, desktop webview, macOS Option, drag and the `F` key not run).** Not turned into tasks, by decision: favourites synced through the daemon, the toolbar chips of mockup B |
| features/timeline-figures.md (D1–D10, sketch 2026-12-10) | s179/t001-005 (schema; the extension; loading and the binary; cleanup; mock recipes), s180/t001-005 (recognition; cache limits; the figure row; inline refresh; live check and close) — **built 2026-12-10**. Not turned into tasks, by decision: `plt.show()` capture, detection of new image files, interactive figures, a CSV table viewer |
| features/managed-python.md (D1–D9, 2026-12-10) | s181/t001-005 (wire and config; pinned set; state and retries; probe and installer; daemon integration), s182/t001-003 (UI line; pi-molagent; container live check and close) — **built 2026-12-10**. Not turned into tasks, by decision: RDKit, conda-only tools, Windows and musl hosts, an editable package list |
| features/desktop-ssh-daemon-stop-restart.md (T1–T11, owner request 2026-12-11, revised after review) | s183/t001-006 (engine and supervisor; app seen-up and reconnect; workbench row, question and lifecycle; desktop host; documents; live check and close). **Done 2026-12-11**, live-checked on Linux against a real OpenSSH host (`desktop/docs/platform-checks.md`); macOS and Windows hosts not run. § Known limit: s185/t001-003 (PID in `/api/health`, refusal as `foreign_daemon`), **done 2026-12-11**. Not turned into tasks, by decision: native menu items for the SSH daemon, stopping a daemon the app's binary is not installed for, counts of agents or transfers in the question |
| features/context-shake.md (D1–D11, owner decisions 2026-12-14; proofs P1, P2) | s190/t001-005 (text helpers; regions and scoring; planner and drafts; spill store; packaging), s191/t001-007 (wire and SDK; `shakeSession`; mock; daemon handler; hydration; workbench; live check and close), s192/t001-007 (proofs T7/T10/T11; settings wire; settings store; `maintenance.ts`; live dividers and hidden cancels; Context category; live check and close). **Planned 2026-12-14.** Not turned into tasks, by decision: reasoning-block removal (D4, T1), overflow recovery by shake, omp's other Context controls (per-model thresholds, idle compaction, mid-turn summarization, read superseding), per-workspace settings, more manual presets. Open choice from the mockups, taken as planned unless the owner changes it: "Compact now" stays the primary button; no "what was removed" list in the divider |
| features/steering-queue-controls.md (S1–S16, owner request 2026-12-11; Send all now added the same day) | s184/t001-007 (wire and SDK; providers; daemon queue copy; retract and force, with the oldest-message target; workbench row actions, the Send all now bar and composer merge; documents; live check and close). **Done 2026-12-11**, live-checked with real Pi in two browser windows (`packages/server/docs/steering-controls-live-results.md`); desktop window, Chromium, macOS and Windows not run. Not turned into tasks, by decision: editing in place in the timeline, sending a not-yet-queued message now, "Edit all", joining the queued messages into one prompt, CLI commands, reordering the queue, follow-up controls in the workbench, per-device access rules |
| features/skill-categories.md (K1–K16, PM request 2026-12-14 reviewed with the owner 2026-12-15) + desktop-onboarding.md § Addition 2026-12-15 (R1–R12) + amendments to skills-manager.md, pi-resource-management.md, extension-packs-settings.md, grills/desktop-onboarding.md (D35–D38) | s193/t001-006 (proofs; wire and SDK; catalog reader; writer and RPC; reconcile; planner), s194/t001-005 (pi-molagent: catalog v2; profile removed; readiness from Pi; pipeline texts; docs and 4.0.0), s195/t001-004 (presentation; hook; panel; live check), s196/t001-004 (flow and summary; workspace screen; step UI and removals; live check), s197/t001-002 (docs and fragments; gates and close). **Planned 2026-12-15.** Not turned into tasks, by the PM's request: a survey or sharing, free text, user-made categories, showing fields in Settings, partial downloads, moving folders, Coding changes. Known gap by design: a `pi update` outside Pi Studio leaves a new folder of an off category loaded until the next reconcile |
| features/mcp-servers.md (D1–D26 from grill `grills/mcp-servers.md`, owner 2026-12-19; P1–P8 scope proposals) + planned-change notes in daemon-performance.md § A4 and architecture/websocket-protocol.md | s201/t001-005 (Pi 1.10.0 upgrade; proofs; mirror; wire; SDK), s202/t001-003 (config store; status runner; service and RPC), s203/t001-004 (reload command; fingerprint reload; reaper matcher; nested calls), s204/t001-004 (pure modules; panel; dialogs; chat cards), s205/t001-002 (docs; gates, live proofs and close). **Built 2026-12-30; sprint-205 live close partial** (T1 and browser acceptance 2/4/5/6/8/9/10/11 seen; full T3, remaining acceptance and desktop gate open; results under server/docs). Not turned into tasks, by decision (spec § Later): panel OAuth sign-in (iteration 2, T7), project `.pi/mcp.json` and a trust UI, detecting an extension that replaces built-in MCP, other paste formats, CLI commands (D18), telemetry (D5), a file watch (D24) |
| features/sunset-relay-web-client.md (R1–R11) | 206–210 |

## Open questions — TODO(verify)
Carried from the scope; resolve against the live source while implementing the owning task.
- [ ] Full enumeration of WebSocket session message types + payload shapes (`packages/protocol/src/messages.ts`) — s002/t003.
- [ ] Current `CLIENT_CAPS` / `features.*` lists + floor versions + `COMPAT(...)` removal dates — s002/t002.
- [ ] Pi session JSONL directory layout/file naming + full Pi RPC surface + honored `params` keys — s005/t002.
- [ ] Exact `fetch_agent_timeline` field names + cursor encoding + page-limit merge counting — s006/t001,t003.
- [ ] Permission response option vocabulary + payload field names per provider — s006/t005.
- [ ] Per-request field shapes for checkout/git ops + diff projection format + `gh`/API surface — s008/t004-006.
- [ ] Live `pi install` behavior, all owned by s056/t001 and probed **before** the rest of that sprint
      is built: whether the **global** settings file is written under `PI_CODING_AGENT_DIR` (the whole
      path-parity guarantee rests on it — pi's docs only name the literal `~/.pi/agent/settings.json`);
      exit code + duplicate-entry behavior on reinstalling an identical spec (the benign cross-process
      race stance assumes idempotent success); whether any code path needs a TTY (a prompt would hang
      sync for the full 180 s timeout); how much of npm's own stderr (`404`/`E401`/`ETIMEDOUT`) survives
      into pi's output (decides whether `classify()`'s taxonomy is meaningful or collapses to
      `install_failed`/`unknown` — cosmetic either way, but the acceptance criteria must match what is
      observed); and whether a failed install can leave a half-written `settings.json` entry — s056/t001.
- [x] Terminal Restore opcode value — `0x05`, confirmed against the live codec; the reflowable payload
      format is unconstrained by any external peer and is fixed by s053/t004. Worker protocol remains
      open (see below) — s002/t004, s009/t001, s053/t004-005.
- [ ] File-transfer frame layout (opcodes/chunk/completion) + download-token TTL/single-use — s002/t005, s009/t005.
- [ ] Service-proxy branch/project slugging + public TLS handling — s009/t003.
- [ ] Schedule missed-run/catch-up across downtime; `create_heartbeat` vs `create_schedule` params — s010/t003.
- [ ] Loop worker-vs-verify ordering and whether `sleepMs` applies after success — s010/t004.
- [ ] Relay `offer` fragment encoding, in-session replay protection status, relay session-id routing — s023/t001,t003,t004.
- [ ] Whether any server-side staged/percentage rollout exists behind the desktop `stable`/`beta` update
      channels (client-side is channel-select only) + full preload bridge surface + multi-window state
      lifting — s024/t002-004.
- [x] ~~Rewind's daemon-side file-revert mechanism and `agent.rewind.*` field names — s015/t007.~~
      **Closed 2026-08-26:** `features/rewind.md` was deleted. Its conversation mode is superseded by
      `features/conversation-fork.md` (Pi's native `fork`) and `features/session-tree-navigation.md`
      (Pi's `/tree`); file revert is an extension concern (Pi's own `git-checkpoint.ts`), never a
      daemon one. `agent.rewind.*` schemas and the `supportsRewind*` manifest flags stay on the wire
      unread because both surfaces are append-only; the unwired `rewind-rpc.ts` and the falsely
      advertised `rewind` feature flag are removed by s071/t001, along with
      `AgentTimelineStore.truncateBeforeMessage` (that handler's only caller).
- [ ] Provider-usage daemon RPC (`provider_usage_list_request/response`) and per-provider retrieval
      mechanism — **new protocol/server scope**, needed before s013/t004's Provider Usage settings section
      and s015/t006's composer footer widget can show live data (build the UI against a mock/stubbed
      response in the meantime).
- [ ] RTL layout handling for Arabic locale — s012/t005.
- [ ] Exact empty-state copy per Schedules filter combination (host × active/ended) — s013/t005.
- [ ] `DesktopDaemonMode` (embedded/remote-only) is a Pi-Studio product decision layered on top of the
      reference app's always-on local daemon — there is no upstream behavior to verify against; exact
      Settings → Daemon copy/placement is open — s013/t002,t004; s024/t001.
- [ ] SSH gateway host-profile storage keys, OS secret-storage adapter, shared-vs-per-window tunnel policy, and possible future CLI `--ssh` support — s025/t001-005.
- [ ] Vite web/Electron build integration (loadFile vs dev-server URL), the `getIsElectron()` marker on
      each target, and the guarded dynamic-import helper for `*.electron.*` modules — s017/t001, s024/t001.
- [ ] Concrete DOM library confirmations where the design-system table lists alternatives (radix vs
      hand-rolled overlays; `react-markdown` remark plugin set; QR-decode lib) — s018/t002, s019/t001, s021/t002.
- [ ] Highlight package: highlighter library/grammar set (no dedicated scope file) — s009/t006.
- [ ] `Pi-StudioClient` exact method/signature surface per handle; reconnection backoff parameters — s007/t002, s013/t001.
- [ ] UI gaps carried from the new UI scope docs (own task in parens): theme appearance storage key (s012/t001); `?open=` workspace intent vocabulary (s014/t004); turn-footer metadata fields + full tool-type catalog (s015/t002-003); list-virtualization pin threshold + highlighter grammar set (s015/t001,t005); proxy-URL resolution for the browser pane (s016/t005). UI library choices are pinned in design-system § UI technology stack (mirror of the original's stack).
- [ ] Which extensions the web-client's viewer registry actually classifies as `image` (notably `.svg`,
      `.webp`, `.avif`) — this is the gate that decides what inline chat images will fetch, and the
      daemon's `mimeHintForFile` table covers a narrower set than the registry does — s045/t001-002.
- [ ] Whether the markdown *file* viewer should pass the viewed file's directory as its asset base
      (would make repository README images render inline for free). Behavior is desirable; whether it
      lands with this sprint is open — s045/t004.
- [ ] Safari/Firefox: whether dedicated-worker timers are exempt from visibility throttling under
      battery-saver modes (Chromium confirmed; others expected but unverified). Only affects how much
      of the throttling fix those browsers get — the `setTimeout` fallback keeps them at today's
      behavior either way — s050/t002,t004.
- [ ] Whether the production PTY should run in a dedicated worker process (`terminal-worker-protocol.ts`)
      or stay in-process behind `PtyBackend` as it does today. Carried unresolved from
      `features/terminals.md` § TODO(verify); untouched by s052/s053, neither of which depends on the
      answer.
- [ ] Renderer addon: `design-system.md` § UI technology stack lists `@xterm/xterm` ^6 beta with
      `addon-webgl`/`addon-search`/`addon-web-links`/`addon-clipboard`/`addon-image`/`addon-ligatures`/
      `addon-unicode11`; the app ships ^5.5.0 with `addon-fit` only, so it runs xterm 5's **DOM**
      renderer (a stale comment at `TerminalPanel.tsx:197-199` claims canvas — corrected by s052/t006).
      Whether to adopt the WebGL renderer for heavy-output throughput, and whether to move to the ^6
      line, is a deliberate open decision — not a prerequisite for either terminal sprint.
- [ ] Scrollback is hardcoded at 5000 lines; `feature-panels-ui.md` § Terminal pane says "configured
      scrollback" but no setting exists. Whether it becomes an appearance/terminal setting is open —
      s053/t002 deliberately does not invent one.
- [ ] `pi-studio terminal capture` renders `payload.text` while the daemon returns `screen`, so it
      prints an empty string; `terminal ls` renders a `title` column while entries carry `name`. Both in
      `packages/cli/src/feature-commands.ts`, both found while scoping s052, both deliberately out of
      scope there (CLI surface, unrelated to sizing) — needs its own small task.
- [ ] Whether Pi's own `partialResult` truncation (`details.truncation`) already bounds snapshots
      tightly enough that the daemon's 64 KiB tail cap effectively never triggers. Cosmetic either way
      — the cap is a frame-size guard, not a correctness requirement — but the answer decides whether
      the acceptance criterion is exercised by real traffic or only by a synthetic test — s058/t003,t006.
- [ ] Observed real-world partial rate from `pi` for a chatty tool (a build, a test run). Decides
      whether `PARTIAL_MIN_INTERVAL_MS = 200` is generous, tight, or irrelevant; recorded from the live
      run rather than guessed — s058/t006.
- [x] `queue_update` was specified as ephemeral/never-persisted (`timeline-streaming.md` § Timeline
      model) but is appended to the timeline like any other event. Found while scoping s058; resolved
      there by moving it onto the same ephemeral branch as partial `tool_call` frames — s058/t004.
- [ ] Whether any bundled `core`-pack extension emits extension UI **before** the daemon has attached
      its channel (e.g. from a `session_start` handler racing session construction). The attach hook
      fires inside `AgentManager.attachSession`, immediately after the provider session is
      constructed, which narrows the window to the provider constructor itself — but only a live run
      with the `core` pack settles it. If traffic is observed there, the Pi adapter gains a bounded
      internal queue that flushes to the first `onUiRequest` subscriber (not a contract change) —
      s066/t006 closes this either way, with evidence.
- [ ] Whether `pi install <source>` keeps the filter arrays of an existing same-identity object
      entry — s077/t001 answers it before s077/t004 builds the package path.
- [x] rpiv-todo's live RPC shapes: whether `tool_execution_end` for `todo` carries
      `result.details {tasks, nextId}`, and whether `getBranch()` yields `rpiv-todo-state` custom
      entries (including after a fork). Whether any `core`-pack path puts sub-agent tool events on
      the parent stream, and with what marker. **Resolved (s079/t001, rpiv-todo 2.15.0 on Pi 1.4.0):**
      yes to both; Pi also emits `entry_appended`; `parentToolCallId` marks same-session nested
      calls, which must be accepted; no core-pack child-session sub-agents exist.
- [x] Visual sign-off for `TodoPanel` (given on the live dev daemon), since § 09 of the visual spec has no extractable chrome:
      s080/t003 produces screenshots and s080/t004 records the outcome.
- [ ] Composer path drop: whether `execCommand('insertText')` inside a native `drop` on the controlled
      composer inserts, fires `onChange`, and makes one undo step in Chrome/Firefox/Safari, and what an
      unfocused textarea reports as its caret — s081/t001. Pane focus on drop defaults on
      (s081/t005); engineer to confirm.
- [ ] Follow-up (unplanned): `lib/paths.ts` `relativeToRoot("/repo2/x", "/repo")` yields `"2/x"` and
      returns out-of-root paths unchanged; it affects the Files tree's *Copy Relative Path*
      (`features/composer-path-drop.md` § TODO(verify) #4).
- [x] Deep link (s082): answered by s082/t002's layout-restore guard test. The apply runs after
      `runSessionRestore` settles, and a pane-claim restore does not replace the deep-link tab.
- [x] Fixtures (s083): answered by s083/t001 (`notes/external-client-fixtures-spike.md`). Mock
      producers were added for `reasoning`, `turn_failed` and `error`, and a mock fork rebind
      produces `agent_timeline_reset`. `agent_status` and `agent_ui_resolved.cancelled` have no
      daemon producer, so they are manifest exceptions. `fixtures/` ships in the protocol npm
      `files` (s083/t007).
- [x] Daemon status (s084): relay replacement now disposes per-session subscriptions (t003).
      `startedAt` is the bootstrap start, with both bootstraps building the service at the same
      point, and `clients[]` stays uncapped (t006).
- [x] Log streaming (s085): pino writes exactly one newline-terminated line per `write` (asserted
      in a test). Each bootstrap builds its own `LogTap` before its logger unless a `logTap` is
      injected, so bootstrap order is unchanged (s085/t002, t004).
- [x] **Daemon listen default (MAIN-SCOPE § 10, brief D35): decided 2026-11-13.** Loopback
      default, `daemon.listen` honoured, warn (not refuse) on an unprotected non-loopback bind, and
      the dev daemon included. Planned as s087.
- [x] **Tool-permission channel (MAIN-SCOPE § 10, brief D36): decided 2026-11-13, retire.** Planned
      as s086. s083 drops the permission fixtures, so no external client pins the family.
- [ ] Provider modes: the Pi manifest offers `plan`/`default`/`full-access` (`colorTier`
      `"dangerous"`), but `setMode` only stores the id locally and Pi enforces nothing. Either make
      a mode mean something (e.g. a pi-studio extension gating `tool_call` via `ctx.ui`, which would
      ride `agent_ui_*`) or stop offering modes that imply a guarantee. Unplanned; found while
      planning s086.
- [ ] UI library (s088–s090), engineer-owned, **before merging `feat/ui-lib`** (the branch actually used): placeholder
      `npm publish` of `@av-pi-studio/ui-library` + register `release.yml` as its Trusted Publisher
      (brief D22); manual web-client visual parity check (brief D34).
- [ ] UI library: Vite lib-mode handling of `process.env.NODE_ENV` in ES output — s089/t001.
- [ ] Workbench (s091–s095), engineer-owned, **before merging `feat/workbench`**: placeholder
      `npm publish` of `@av-pi-studio/workbench` + register `release.yml` as its Trusted Publisher.
      The engineer asked to be told when; s095/t003 does it.
- [ ] Workbench packaging: katex stylesheet inlining, font inlining, consumer pre-bundling, lazy
      `SettingsDialog` export, smoke form — s091/t002.
- [ ] Workbench public names `PaneArea` and `WorkspaceShell`: confirm with the engineer before
      the first publish — s094/t002.
- [ ] Workbench host: StrictMode-safe installation, drag-and-drop upload sources — s093/t007.
      Tauri-side questions (`window.confirm`, `target="_blank"`) belong to the desktop repository.
- [x] Follow-ups: does the dev daemon register file-transfer and terminal handlers? **No**
      (checked at planning, 2026-11-14) — s096/t006 registers them.
- [x] Follow-ups: buffered amount on the relay path; water marks; partial file after a failed
      upload; dashboard vendoring vs binary manifest — resolved in s096 (water marks chosen, not
      measured; relay downloads unpaced; see the spec's § TODO(verify)).
- [ ] Follow-ups II: what `daemon start --json` prints when the daemon is healthy but no key file
      exists (the spec's failure shape says `up: false`, which would be untrue). Engineer to
      decide — s098/t003.
- [ ] Follow-ups II: the error for "this session has no free download stream" (`stream` omitted,
      256 downloads running) is not in the spec. Planned default: reuse the upload's
      `no_free_stream` — s097/t003.
- [ ] Follow-ups II: whether `file_download_cancel_response` can be fixtured as `ok: true`
      deterministically, or only as `not_found` — s097/t005.
- [ ] Follow-ups II: the binary round-trip test asserts one fixture per frame; a second `Begin`
      fixture needs the test extended — s097/t005.
- [ ] Follow-ups II: the release that carries this work (`since`, `addedIn`) is assumed to be
      0.0.119 — s097/t002.
- [ ] Relay multi-client: S9 (an old daemon told from a stale tab by silence) still awaits the
      owner's confirmation. Built as specified; checked live with a real 0.0.120 daemon and the
      0.0.120 SDK as the stale tab (not a 0.0.120 browser tab) — s099/t004, s101/t003.
- [ ] Relay multi-client: the 100 MiB frame limit is confirmed but unmeasured (spec § TODO(verify))
      — s099/t004, s100/t001.
- [x] Relay multi-client: a parked 0.0.120 daemon answers pings and never redials — run in
      s101/t003 (8+ minutes, one connect, no 4108).
- [ ] Relay multi-client: the fixtures' `since` assumes the release is 0.0.121 — s099/t006.
- [ ] Relay multi-client: `fern check` was not run (the fern CLI is not installed here) — s101/t002.
- [ ] Relay multi-client: relay throughput was measured on loopback only (~143 / ~138 MiB/s) — s101/t001.
- [ ] Desktop native host: a sandboxed frame on a custom scheme must run scripts and stay isolated
      in each webview. **Linux: `origin`, measured** (s105/t001, s105/t005). macOS and Windows —
      s106/t002 (blocked, needs a person); until measured a platform ships `inert` (scripts
      disabled, a notice shown).
- [x] Desktop native host: Tauri's app-command list (build-script manifest + `allow-<command>`
      permissions) — **tried and works** (s103/t001, s103/t004 check 7): an unlisted command is
      refused with "not allowed", and a test pins the capability list.
- [ ] Desktop native host: whether a layout change made in the last 250 ms before a close or a
      reload reaches Rust (`pagehide`) — s103/t004. **Reload: yes. Window close: no**, the change
      is lost (known gap, still true in s106/t001; fix proposed in the spec, not planned).
- [x] Desktop native host: the 8 MiB save range and the per-chunk call into Rust are chosen, not
      measured — **measured (s104/t008, Linux): a 1 GiB save took 6.5 s (~160 MiB/s), SHA-256
      equal, memory 738 → 854 MiB, flat**; repeated in s110/t007 check 13.
- [ ] Desktop native host: the caps chosen at planning (key 256 bytes, 256 keys and 16 MiB per
      scope, `cliPath` 4,096 characters, dialog text 8,192 characters, 16 MiB per save write, 8 open
      saves, 32 MiB read cap for an app file) are recorded in the spec (s106/t003) and still await
      the owner's confirmation — s102/t001-002, s104/t004-005.
- [ ] Desktop native host: the file input opening the system picker and a file dragged from the
      OS onto the explorer, not verified in the headless container (s104/t008 check 9, s106/t001
      check 11); the save dialog's start folder; macOS and Windows — platform-checks N3, N4, N6,
      s106/t002. Answered on Linux: HTML5 drops with Tauri's handling off, the clipboard, native
      dialogs from an asynchronous call — s103/t004, s104/t008, s106/t001.
- [ ] Desktop native host: nothing has run on macOS or Windows; s106/t004 automates what a CI
      runner can check, s106/t002 (a person with those machines) the rest, and waits in
      `blocked/` until someone runs it. `desktop/docs/platform-checks.md` is the list.
- [ ] Desktop daemon registry: reading the user's shell environment (login, interactive, 5 s) —
      **Linux: bash, zsh and fish find the CLI; start-up files that print are harmless; one that
      takes 8 s gives `cli_missing` after ~5 s without a hang** (s111/t001). A real version manager
      (nvm, fnm, volta, Homebrew) and a launch from the macOS dock — s111/t002.
- [ ] Desktop daemon registry: the 90 s limit for `daemon start` against a slow first start — the
      first start measured 1.2–2.1 s (s109/t006, s110/t007); a slow one was not measured.
- [x] Desktop daemon registry: whether a rotated daemon key reaches the client as `wrong_key` or
      `daemon_offline` — **`daemon_offline`** through the relay (s110/t007 check 12). The "pairing
      link no longer valid" marker could not be reached live; its unit test covers it, and Replace
      link works. Whether any path yields `wrong_key` is not known.
- [ ] Desktop daemon registry: `minDaemonVersion` is 0.0.119 as the spec proposes (built, s109/t002;
      notice seen against a 0.0.100 daemon, s110/t007); confirm when the app is first released.
- [x] Desktop daemon registry: decisions taken at planning that change the spec's contract —
      **accepted by the owner 2026-11-20** (all seven): `LocalState` gains `checking`;
      `daemon.local.*` (refresh included) answer `{ accepted: true }`; `HostDaemons` carries the two
      settings; the native menu does nothing on the current entry; the stop confirm belongs to the
      caller; the dead-link marker is kept in memory; a `daemon.*` error text is its code. Recorded
      in the spec's § Decisions (P1–P7) and folded into its contract sections by s111/t003.
- [ ] Desktop daemon registry: a daemon started with another `PI_STUDIO_HOME` is invisible to the
      app unless that variable is in the shell environment (several local daemons are out of
      scope, D12); `daemon start` always listens on 6767 (`PI_STUDIO_LISTEN` does not apply); a
      daemon in WSL2 reached as a `direct` entry was not tried — s111/t002.
- [ ] Desktop daemon registry: on macOS and Windows only the automated checks have run (s111/t004,
      green on GitHub runners 2026-11-20); s111/t002 (a person with those machines) covers the
      rest, and waits in `blocked/` until someone runs it.
- [x] Desktop: the IPC benchmark that milestone 2 (the Rust transport) starts with — specified in
      `features/desktop-transport-bridge.md` § 1 and planned as sprint 112 (2026-11-21).
- [ ] Desktop transport bridge: the gate (s112/t007) is not measured yet. If it fails, sprints
      115–116 are blocked and another bridge design goes to the owner (T3). Decisions P1–P10 were
      accepted by the owner 2026-11-21.
- [ ] Desktop transport bridge: open in the spec's § TODO(verify) — B2's frame sizes and the
      128 MiB cap (s112/t001), which IPC path each webview uses (s112/t004), the keychain crate
      and its licences (s113/t002), how the engine reaches the store off the owner thread
      (s113/t004), the TLS crates' licences (s115/t001), the interface-address crate (s114/t002),
      the keychain on an unsigned macOS build (s117/t002-003).
- [ ] Desktop transfer engine: decisions S1–S12 are the spec's proposals, taken as accepted when the
      owner asked for the plan; R1–R4 follow the owner's rule of 2026-11-22 (compatibility does not
      matter). The values of S3 (30 s idle, 10 s / 30 s liveness, 1 s–30 s backoff, 16 MiB, 1 MiB
      hold) are chosen, not measured — s123/t001 reports how often they were reached.
- [ ] Desktop transfer engine: R4 stops reading a session's socket, which on the browser's one
      connection also delays its other requests, and over a relay must slow only that client
      (s118/t002, measured in s118/t003). R3's temporary file shows in the explorer during an
      upload; a daemon crash's leftover is removed at the next start (owner chose cleanup, s123/t005).
- [ ] Desktop transfer engine: the native open dialog has never been shown by the app
      (s122/t002, seen in s122/t007 on Linux only); a command left unanswered across a sleep is
      unverified on WKWebView and WebView2 — the macOS/Windows checks were dropped by the owner
      (2026-11-22). If an answer is lost, settlement moves into `transfer_progress`.
- [ ] Desktop transfer engine: `minDaemonVersion` needs a release number that does not exist until
      the branch merges (s123/t004).
- [ ] Single-binary daemon: whether both `SettingsManager` replacements take effect inside the
      compiled binary — the gate (s139/t001); the server suite never ran under Bun, `skills`
      operations, sync at boot, a full OAuth login, what Pi does when another extension fails, the
      oldest glibc (s140/t004); the Intel macOS runner label (s141/t002); an exec channel carrying a
      file on OpenSSH and a `ForceCommand` host (s145/t001); a macOS binary never started on a real
      Mac (owner's choice of proof, D16).
- [ ] Desktop onboarding: C1 — direct and relay daemons older than the minimum keep connecting with a
      toast; owner to confirm (s163/t002). `Storage::switch` without a reload during the onboarding
      (s161/t003); whether direct and relay failures reach the page with codes (s162/t004); `pi remove`
      for an absent git source and whether a removal fires `skills_changed` (s159/t004); whether anything
      calls `setConfig("molviewer", …)` (s160/t001); pi-molagent's repository public before the release (owner, D9).
- [x] Daemon performance (`features/daemon-performance.md` § TODO(verify)): answered by the live checks of
      2026-12-07 — an idle Pi with the `core` and `science` packs has no child process; a background job started
      through Pi's bash tool survives the close of Pi; a worker thread loads the Pi SDK in the compiled binary
      (linux-x64; macOS not run).
- [ ] Daemon performance, findings for the owner (2026-12-07): P11, a draft whose `/` menu was opened counts as having
      history and is no longer discarded when its tab closes; a failed session whose tab was never opened shows
      `turn failed` with no reason in the sidebar (needs a wire or workbench decision); the session-file worker's
      ~300 ms cold start delays the first conversation at connect by about 55 ms, and the idle daemon rests 25 MiB
      higher (157.7 vs 132.7 MiB); the thinking level of a closed agent is not shown after resume (as after a restart);
      a closed agent's open tab logs two `warn` lines about every 12 s (`agent_session_stats_request`,
      `agent_thinking_levels_request`, "has no live session"); a gap under 40 ms between two text frames in 2 of 10
      live runs, not attributed.
- [x] Extension activity (`features/extension-activity-timeline.md` § TODO(verify)): a steer of an extension command is
      accepted, shows the optimistic user row and never runs (no echo) — checked live 2026-12-08
      (`packages/server/docs/extension-activity-live-results.md`, finding 2).
- [ ] Extension compatibility, findings for the owner (2026-12-08): the command-started run of P6 is two turns with a
      1–2 ms `idle` between them (Pi acknowledges the command before it starts the run); a steered extension command
      leaves an optimistic user row for a command that did not run. macOS and Windows not run.
- [x] Questionnaire form (`features/questionnaire-form.md` § TODO(verify)): answered by the live check of 2026-12-08
      (`packages/server/docs/questionnaire-form-live-results.md`) — `result.details` reaches the client for an
      extension tool; the tool row precedes its first dialog; Pi runs two calls of one message in parallel.
- [ ] Questionnaire form, not seen live (2026-12-08): a collapsed pending card's title; the 10 s stop, a failed
      respond and the disconnected state; the "Sending answers" progress line; Enter and Space keys; reload during
      Submit; localised rpiv; the orphan-call fix (call left `running` by a dead Pi process; unit tests only).
- [ ] SVG diagrams (`features/svg-diagram-rendering.md` § TODO(verify)): a `data:` SVG image blocks scripts and
      external fetches in Chromium and WebKitGTK; WebKitGTK refuses an SVG without `xmlns` too; every `Markdown`
      call site renders inside `ThemeBoundary` (s173/t003, t004).
- [ ] Custom message rows (`features/custom-message-rows.md` § TODO(verify)): Pi's RPC `message_end` for a custom
      message carries `details`; whether 50 rendered members per open stack scroll smoothly (s174/t007).
- [x] Copy actions (`features/timeline-copy-actions.md` § TODO(verify)): the `table` component's `node` prop is the
      hast element the serializers take — confirmed (s177/t001), and the clipboard output was checked live.
- [ ] Composer and timeline features (s175–178, built 2026-12-08), not run: the desktop webview for all four, Firefox and macOS Option for
      Alt+] / Alt+[, reduced motion and a narrow pane for the status line, a spreadsheet paste of Copy as CSV, drag and
      drop in Settings → Models and the `F` key in the model menu. Finding: a catalogue row without `provider` cannot be
      cycled to (the stock mock provider omits it; a real Pi sets it).
- [x] Timeline figures (`features/timeline-figures.md` § TODO(verify)): `length: 0` was refused and is now
      accepted (s180/t004); `-e` and `resizeImage` in the compiled binary seen on linux-x64 (s179/t003, s180/t005;
      macOS not run); `executionMode` and `turn_start` read in Pi's code, six parallel calls seen in order
      (s180/t005). Still open in the spec: Pi with `-e` on a throwing file, `images.*` settings, `ctx.model.input`
      for a custom provider.
- [x] Managed Python (`features/managed-python.md` § TODO(verify)): uv's macOS floor is 13 (s181/t002);
      niceness inherited, 106 MiB download, ~310 MiB / 9,594 files on disk, uv 53 MiB on 1 CPU (s181/t004,
      s182/t003). Still open in the spec: the update paths leaving `python/` alone, pi-molagent's `env-check.ts`
      order, Matplotlib's font cache.
- [ ] SSH daemon Stop and Restart (`features/desktop-ssh-daemon-stop-restart.md`, 2026-12-11): T1–T10 are proposals taken as
      accepted with the plan (T11, the question before Stop and Restart, is the owner's decision);
      owner to confirm T2 (no Restart for an `outdated` daemon) and T4 (`foreign_daemon` instead of
      running `pi-studio` from `PATH` on an npm-only host, and for a Restart of a daemon whose version is not the binary's).
      Known limit for the owner: `daemon stop` / `restart` act on the PID in the host's folder, not on the entry's port, so a
      second daemon in that folder can be stopped by mistake when the entry's daemon runs from another folder; closing it
      needs the daemon's PID in `/api/health` (a daemon change, not planned). Finding for the local daemon:
      `{"stopped":false,"error":"still_running"}` is still read as `stopped` there (the SSH row asks the port instead).
      The local Restart still asks nothing, unlike the SSH one. The known limit was seen live (s183/t006): with a second
      daemon in the default folder, Stop stopped that one and the row said "The daemon is still running".
- [ ] Steering queue controls (`features/steering-queue-controls.md`, 2026-12-11): S1–S3 and S16 are the owner's decisions;
      the rest are proposals taken as accepted with the plan. Owner to confirm S13 (no question before Send now or Send
      all now, like the composer's Stop). Known limits: extension notes queued at that moment are lost; extension-queued
      messages come back as text only; Send now reads the forced message before older queued ones (Send all now does
      not); after Send all now Pi still hands the rest over one per step. Answered live (s184/t007): Pi's `queue_update`
      reaches the daemon before its answer to the same steer (S5); finding 3 was real and is fixed. Still open: a steer
      Pi rejects (an extension command typed during a turn) answers `rpc_error` and keeps a user row the model never got.- [ ] Four improvements (2026-12-14), owner decisions in each spec; the rest are proposals taken as accepted with the
      plan. Open: Open Workspace — whether `useExplorer` can take `placeholderData` per call, the file result shape
      (s186/t001-002); cancel restore — how turn ends appear in the workbench rows, whether the mock `#stream` honours
      `interrupt` (s187/t001, t003); fork — `SessionManager.open` rewriting an old-format source, `appendSessionInfo`
      on the branch file (s188/t002), a never-spawned record resuming with `config`'s model and thinking (s188/t004);
      explorer — `overwrite` replacing a non-empty folder (VS Code behaviour kept), Alt-drag in WebKitGTK (s189/t001,
      t006). Resolved while planning: fork figure rows hold absolute paths into the source's `figures/` folder, so
      s188/t003 keeps a folder while a fork references it; `MIN_CLI_VERSION` needs no bump (the `forkNewSession` flag
      gates the UI).
- [ ] Skill categories (`features/skill-categories.md`, 2026-12-15): K1–K16 and R1–R12 are the review's, accepted by
      the owner with the plan; the owner decided the catalog key (K2), the "workspace" wording and empty categories
      (D36, D37) and tracking pi-molagent here (K15). Resolved by s193/s194 (2026-12-15): P1–P8 (P7 on a local package, then on a GitHub source in s197/t002), where pi-molagent gets Pi's loaded skills, pi-molagent's gate list. Resolved by s196/s197: the pack request's answer names the installed identities. Open for the owner: merge pi-molagent `skill-categories` after the Pi Studio release (K16); README's skill count (32 vs 35 in the catalog).

> **Sprints 186–189 built 2026-12-14** (one pull request): all 20 tasks are in `done/`; final gates green (470 test files /
> 7138 tests). Live checks and their limits are recorded at the end of each spec. Still open after the build: the desktop
> app window for 186; real-Pi and failure-path checks for 187; the relay path and fork-figure survival after deleting the
> source for 188; an SSH daemon, Alt-drag copy and the 5-item delete for 189. Deviation found in 188/t4: a fork takes no
> claim on its source (busy pre-check only), because concurrent forks of one source must both succeed. Decided in
> 188/t4: a fork resumes with the model/thinking recorded in the branch at the fork point, not the source's current ones.
- [ ] MCP servers (`features/mcp-servers.md`, 2026-12-19): D1–D26 are the owner's (grill); P1–P8 are scope proposals taken as
      accepted with the plan unless the owner overrules them. Built, verification partial 2026-12-30:
      T1 seen; T4/T5 and T6 wire evidence recorded; T2 extension safety and full T3 remain open. Browser
      acceptance 2/4/5/6/8/9/10/11 seen, others not seen in full; native desktop/Cargo not run. T7 is iteration 2.
      Evidence: `packages/server/docs/mcp-servers-live-results.md` (sprint-205).
- [ ] Sunset of the relay and the web client (`features/sunset-relay-web-client.md`, 2026-12-23): R1 and R2 are the
      owner's; R3–R11 are proposals taken as accepted with the plan. **Run 206–210 before 201–205**: the MCP plan counts
      the relay as a way to a daemon (its D1), which s210/t002 corrects. One pull request (R11). Owner to confirm R7
      (deleting `daemon-keypair.json` at start).
