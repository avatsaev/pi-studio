# Grill — MCP servers in Pi Studio

> Status: grilled
> Started: 2026-12-19   Last updated: 2026-12-19   Rounds: 5
> Engineer: avatsaev   Agent: Claude Code (claude-opus-5-5)

## Raw idea
hello I would like to implement MCP capability in Pi-Studio, I think Pi already supports the MCP natively, i'd like the users to be able to connect their own MCP servers in Pi Studio, is it something we could implement, and what would be the changes necessary to implement it

## Codebase context
| Area | Path(s) | Fact that matters |
|------|---------|-------------------|
| Pi version | `node_modules/@earendil-works/pi-coding-agent/package.json` | Pi 1.9.1 (range `^1.9.1`). |
| Pi built-in MCP | `.../docs/mcp.md`, `.../dist/extensions/mcp/index.js` | `builtin:mcp` loads by default: stdio + streamable HTTP (SSE rejected), OAuth, resources tools, exposure `codemode` (default) / `deferred` / `direct` / `hidden`, per-tool `toolExposure`. Disabled only by `--no-mcp`, `-builtin:mcp`, or an extension registering `/mcp` (e.g. `pi-mcp-adapter`). |
| Pi spawn args | `packages/server/src/agent/providers/pi/agent.ts:130` | Pi Studio passes only `-e <builtin extension>`; no `--no-mcp`/`-ne`, so built-in MCP is already active in every agent. |
| Pi config files | `docs/mcp.md` § Configure servers | User `<agentDir>/mcp.json`, project `.pi/mcp.json` (trusted projects only; project entry replaces same-name user entry; an entry without `command`/`url`/`type` overrides only `enabled`/`exposure`/`toolExposure`). OAuth tokens in `<agentDir>/mcp-auth.json`; server logs in `<agentDir>/mcp.log`. `auth: {provider}` (send a Pi provider credential) allowed only in the user file. |
| Pi config API | `.../dist/index.d.ts:11,32-33`, `package.json#exports` | Only types + `createMcpExtension` are exported. `loadMcpConfig`, `addMcpServerConfig`, `updateMcpServerConfig`, `removeMcpServerConfig`, `signInMcpServer` are NOT reachable (no subpath exports). |
| Pi MCP CLI | `.../dist/extensions/mcp/cli.js:18-60,406-554` | `pi mcp add|remove|list [--json]|login|logout`, `-l` = project file. No enable/disable or exposure-change verb (`add --exposure` replaces the entry). `list --json` connects to every enabled server and reports `{name, scope, source, override?, enabled, exposure, transport, authProvider?, state, tools[], toolExposure?, resources?, error?}` + `errors[]`. `login` binds a loopback callback on the host it runs on; without a TTY stdin it cannot take a pasted redirect URL (`cli.js:501`). |
| `/mcp` in RPC mode | `.../dist/extensions/mcp/index.js:1153-1230` | Non-TUI `/mcp` → `ctx.ui.notify(status)`; `/mcp login` → `notify(authUrl)` + `ctx.ui.input(paste redirect URL)`; `/mcp reconnect|logout` work. All reach clients over `agent_ui_*` (notices render as chat `NoticeRow`, `packages/workbench/src/features/chat/rows/NoticeRow.tsx`). |
| Pi reload | `docs/mcp.md`, `docs/extensions.md:1514` | Config is read at session start; changes need `/reload`. RPC has no reload command; extension command handlers have `ctx.reload()`. Sign-ins done by another process are picked up on the next turn. Precedent: hidden `pi-studio-refresh-models` command in `providers/pi/builtin-extensions/maintenance.ts`. |
| Process model | `docs/mcp.md` § Diagnose | Each Pi process connects every enabled server at session start; stdio servers are per Pi process (one per agent). Pi kills a stdio server's process group on shutdown. |
| Idle reaper | `packages/server/src/agent/idle-session-reaper.ts:87`, `providers/pi/child-processes.ts` | A Pi process with any child (`pgrep -P`) is never closed for idleness → one global stdio MCP server pins every agent's Pi process. |
| Project trust | `docs/security.md` § Project trust without an interactive prompt; `dist/main.js:642-672` | RPC mode cannot prompt; with default `defaultProjectTrust: "ask"` and no saved decision in `<agentDir>/trust.json`, project `.pi/mcp.json` is silently skipped. Pi exports `ProjectTrustStore`. Pi Studio has no trust UI (same gap for project extensions/skills). |
| Timeline mapping | `providers/pi/event-mapper.ts:92` | MCP calls map to generic `{kind:"tool", name:"mcp__<server>__<tool>"}`; codemode inner calls carry Pi's `parentToolCallId` but the protocol has no parent field → flat sibling cards. |
| Nested calls in Pi | `.../dist/core/extensions/types.d.ts:299-302`, `.../dist/core/nested-tool-calls.d.ts` | A call made via `ctx.executeTool()` gets id `<calling id>/<n>`; live `tool_execution_*` events carry `parentToolCallId`. Nested calls are NOT in the transcript: a bounded record is kept as `nestedCalls` on the calling tool's result message → history hydration (`session-hydration.ts`) must read that record to show nesting after reload. Pi Studio already ignores `parentToolCallId` on purpose in `pi/agent.ts:328` and `todos.ts:129`. |
| Reload precedent | `providers/pi/builtin-extensions/maintenance.ts:42,430` | Hidden `pi-studio-refresh-models` command; `ctx.reload()` (Pi `docs/extensions.md:1514`) emits `session_shutdown` then `session_start{reason:"reload"}`, reloads every extension/skill/prompt/MCP server, cannot run while the agent runs. |
| Spawn precedent | `packages/server/src/runtime/self.ts:71` (`piCommand`), `resources/resource-service.ts` | `pi <args>` runs on Node and in the single binary; package/skill mutations go through a FIFO queue + daemon-wide Pi-config lock, 600 s per spawn, secrets passed through `redactSource`. |
| Settings registry | `packages/workbench/src/features/settings/settings-categories.ts` | Category = `{id,label,icon,lazy component,available(caps)}`, gated on `server_info.features`; existing: providers, skills, extensions, context, daemon, appearance, models, viewers, privacy. |
| Lite access model | root `AGENTS.md`, mental model | Lite (web, relay pairing) excludes Settings and terminals; desktop + CLI are the full clients. |
| Pi home | root `AGENTS.md` (`PI_STUDIO_PI_HOME`) | Agent dir = `PI_STUDIO_PI_HOME/agent` or `~/.pi/agent`; `mcp.json`/`mcp-auth.json` follow it. |
| Shared-server safety | root `AGENTS.md` invariant 10 | No per-request process spawns, single-flight work, bounded concurrency — `pi mcp list` connects every server, so it cannot run per list request. |
| Engineer's machine | `~/.pi/agent/mcp.json` | Exists with zero servers (a `mcp.json.bak-20261011…` backup exists); `trust.json` holds 2 decisions. |
| Pi config schema | `.../dist/core/mcp-config-schema.d.ts`, `.../schemas/mcp.schema.json` (published as `https://pi.dev/schemas/mcp.schema.json`) | Stdio: `command`, `args`, `env`, `cwd`. HTTP: `url`, `headers`, `oauth.{clientId, clientSecret, callbackPort, callbackUrl, scope, authServerMetadataUrl, clientName, clientRegistration}`, `auth.provider`. Both: `enabled`, `protocol` (`auto`/`2026-07-28`), `type`, `description`, `timeout`, `exposure`, `toolExposure`. File-level: `autoEnableCodemode`. The JSON schema file ships in the package but is not in `exports`. Runtime keeps unknown fields. |
| `/mcp login` in chat | `.../dist/extensions/mcp/index.js:959-989` | Works on remote daemons today: URL via `notify`, pasted redirect URL via `ctx.ui.input` (an `agent_ui` dialog); the session completes the sign-in. |
| OAuth callback server | `node_modules/@earendil-works/pi-mcp/dist/oauth/callback.js:21-100` | Plain `node:http` loopback listener; accepts any GET on its path and matches only the `state` query param (no Origin/Host check). A daemon-side GET of a pasted redirect URL should therefore complete the flow. `pi mcp login` also calls `openBrowser` on the host it runs on. |

## Problem & outcome
- **Who:** a Pi Studio desktop user, connected to their local daemon or to a remote one (direct address, relay pairing, SSH).
- **Today:** MCP already runs inside every agent (Pi's `builtin:mcp`), but only someone with a shell on the daemon host can configure it (`pi mcp add`, hand-editing `<agentDir>/mcp.json`); status and sign-in are only reachable by typing `/mcp` in chat. Nothing in the UI says MCP exists.
- **Done means:** from the desktop app, on any daemon, the user can list, add, remove, enable/disable and test their own MCP servers, and running agents use the change.
- **Measured by:** the acceptance criteria; no telemetry (D5).

## Goals
- Manage global (user-scope) MCP servers of the daemon's Pi from the desktop app, local and remote daemons alike.
- One source of truth shared with a hand-run `pi`: Pi's own `<agentDir>/mcp.json`.
- An architecture whose OAuth part can be added without reshaping the rest (D4).

## Non-goals
- Project-scope servers (`.pi/mcp.json`), per-workspace overrides, a project-trust UI (D3).
- A Pi Studio-owned server registry or `pi.registerMcpServer()` injection (D2).
- Usage telemetry for MCP (D5).
- Lite (web client): already has no Settings.

## Happy path
1. The user opens Settings → **MCP Servers** in the desktop app (local or remote daemon). The list appears at once from `mcp.json` (name, transport, enabled, exposure, file path); a status run starts in the background and fills in state, tool count and errors per row.
2. They click **Add**, choose stdio or HTTP, fill the form (stdio: command, args, env, cwd; HTTP: URL, headers; description, exposure; Advanced: timeout, protocol, toolExposure patterns, `auth.provider`) or use **Paste JSON** with an `mcpServers` block and confirm the preview.
3. The daemon validates, writes the entry to `<agentDir>/mcp.json` under the Pi-config lock, pushes the new list to every client, refreshes status, and reloads idle live agents (running ones reload before their next prompt).
4. The row shows **connected · N tools**; expanding it lists the tool names with their exposure. An OAuth server shows **Needs sign-in** with the chat command `/mcp login <name>`.
5. In any agent, the model uses the server's tools; the chat shows `<server> › <tool>` cards with an MCP badge, and calls made from a `codemode` script nest under its card, also after a reload or a daemon restart.
6. The user can later toggle **Enabled**, change exposure, edit fields (secrets replace-only), **Test**, **Sign out**, or **Remove** (with **Also sign out**, on by default). Each change reaches agents the same way as step 3.

## Decisions
| # | Theme | Question | Decision | Rationale | Round |
|---|-------|----------|----------|-----------|-------|
| D1 | problem | Who must be able to add and sign in to servers? | Desktop app on its local daemon AND on remote daemons (direct, relay, SSH). | Remote daemons are first-class desktop targets; any flow that needs a browser on the daemon host is not enough. | 1 |
| D2 | scope | Where does the configuration live? | Pi's own `<agentDir>/mcp.json` (follows `PI_STUDIO_PI_HOME`), shared with a hand-run `pi`. | One source of truth: `pi mcp list`, `/mcp` and Pi Studio agree; OAuth credentials and `pi mcp login` keep working. | 1 |
| D3 | scope | Which scopes in v1? | Global (user) servers only. Project `.pi/mcp.json` keeps Pi's current behaviour (loaded only for trusted folders). | Project servers need a trust UI, a separate feature that also covers project extensions and skills. | 1 |
| D4 | scope | Smallest shippable version | Settings panel for header/token servers first; OAuth sign-in in the panel only if its cost is small, otherwise the second MCP iteration, with the v1 architecture ready for it. Until then OAuth works via `/mcp login` in chat. | Engineer: "depends on how much oauth costs". Cost decided in round 2. | 1 |
| D5 | problem | How is success judged? | Acceptance criteria only; no telemetry. | — | 1 |
| D6 | scope | OAuth sign-in in the panel? (resolves D4) | Deferred to iteration 2. v1 shows a **Needs sign-in** state naming the chat command (`/mcp login <server>`) and offers **Sign out** (`pi mcp logout`). The add form accepts OAuth servers (URL without auth header). | Estimated ~⅓ of the feature; `/mcp login` in chat already works on remote daemons, so v1 loses convenience, not capability. | 2 |
| D7 | scope | Secret values in `env` and `headers` | Write-only: stored as typed, never sent back to any client (shown as "set"); editing replaces the value. `${VAR}` / `!command` references are shown as written. | Values are credentials; the daemon answers many clients. | 2 |
| D8 | scope | Connection status | The list answers from `mcp.json` alone (no connection). Status comes from one single-flight `pi mcp list --json` run when the panel opens and after a change, cached 60 s; a per-row **Test** forces a fresh run. | `pi mcp list` connects every server and spawns every stdio server: never per list request (invariant 10). | 2 |
| D9 | scope | Per-server tools | Read-only list of tool names with their effective exposure from the last status run. | Discovered tools exist only after a connection. | 2 |
| D10 | data | Form breadth | Full form except the `oauth.*` client fields: common fields up front; a collapsed Advanced section with `timeout`, `protocol`, a `toolExposure` pattern editor, `auth.provider` (picker of the daemon's Pi providers); plus the file-level `autoEnableCodemode` toggle. `oauth.*` is settable only by paste JSON in v1 and preserved untouched on edit. | `oauth.*` only matters together with sign-in, deferred to iteration 2 (D6). | 3 |
| D11 | data | Paste-JSON import | Kept: accepts an `mcpServers` block or a whole Claude/Cursor-style config; preview per server (new / replaces existing / invalid) before anything is written. | Fastest migration path from other MCP clients. | 3 |
| D12 | data | Who writes `mcp.json` | The daemon, directly: read-modify-write that keeps other entries, unknown fields and `$schema`; atomic rename; mode 0600; under the daemon-wide Pi-config lock. Listed in root `AGENTS.md` among code that mirrors Pi internals. `pi mcp` is still used for `list --json` (D8) and `logout` (D6). | `pi mcp add` cannot express the D10 form or enable/disable; one write path. | 3 |
| D13 | data | Validation | Zod schema in `protocol` mirroring Pi's entry shape, `.passthrough()` so unknown fields survive; checked by client and daemon; Pi's own load errors surface through the next status run. | No new dependency; same convention as the rest of the protocol. | 3 |
| D14 | data | Damaged `mcp.json` | The panel shows the error and the path; every write is refused until fixed; the file is never rewritten, set aside or overwritten. | Same rule as `config.json`; the file belongs to Pi and possibly to a hand-run `pi`. | 3 |
| D15 | integration | How running agents pick up a change | Hidden `pi-studio-reload` command in `maintenance.ts` calling `ctx.reload()`. Idle agents with a live process: right after the change. Running/compacting agents: before their next prompt. Agents without a process: nothing (next spawn reads the file). | Pi's own mechanism; keeps the process and its background children. | 4 |
| D16 | integration | Idle reaper vs stdio MCP servers | A direct child of the Pi process whose command line equals an enabled stdio entry's `command`+`args` does not keep the process alive; any other child still does. **Matching rule superseded by D26.** | Pi kills its MCP servers' process groups on shutdown, so closing is safe; without this one stdio server disables idle cleanup for every agent. | 4 |
| D17 | integration | MCP calls in the timeline | `mcp__<server>__<tool>` cards get the title `<server> › <tool>` and an MCP badge. Codemode inner calls nest under their `codemode` card through a new optional `parentCallId` on tool-call stream events, live (from `parentToolCallId`) and after hydration (from the result message's `nestedCalls`). | Codemode is MCP's default exposure, so flat siblings are the common case. | 4 |
| D18 | integration | CLI commands | None. The bundled `pi mcp` covers the daemon host; remote daemons are managed from the desktop app. | — | 4 |
| D19 | edge cases | `mcp.json` changed outside the panel | Every write re-reads the file under the lock and touches only its target entry. Edit/replace/patch carry the hash of the entry the client saw; a mismatch is refused `stale` and the panel reloads. The daemon watches the file (debounced) and pushes the new list to every session. **File watch superseded by D24; the rest stands.** | Pi's `/mcp`, a hand-run `pi mcp add` and other windows write the same file. | 5 |
| D20 | edge cases | Built-in MCP disabled or replaced | Detect `-builtin:mcp` in Pi's global settings `extensions` and show a banner that the servers are not loaded in agents. Replacement by an extension (e.g. `pi-mcp-adapter`) is not detected in v1. | Detection of replacement needs a live session; `pi mcp` status still works because it always uses the built-in. | 5 |
| D21 | edge cases | Removing a server with OAuth credentials | The remove dialog has **Also sign out**, ticked by default: `pi mcp logout` runs first, then the entry is removed. | Leftover tokens for a server the user removed are a surprise. | 5 |
| D22 | edge cases | Renaming a server | Names are immutable after creation; rename = remove + add, and the form says so. | Credentials are keyed by name+URL and tool names embed the server name. | 5 |
| D23 | edge cases | Bounds of a status run | One run at a time, killed after 60 s; servers it did not report show `timeout`. It runs with the agents' environment (daemon env + `agents.providers.pi.env`) and the agents' agentDir. **Time limit and per-row timeout superseded by D25.** | Same `${VAR}` resolution as agents; matches Pi's per-request default timeout. | 5 |
| D25 | scope clarification | Status-run time limit (D23 contradicted: a killed `pi mcp list --json` prints nothing, so there are no per-row results) | Pi's own per-server connect timeout (entry `timeout`, default 60 s) yields `failed` rows inside a finished run. The daemon kills the whole run after **90 s** as a safety net; then every row shows "status unavailable (timeout)". Environment and agentDir as in D23. | One slow server must not hide the others' status. | S1 |
| D26 | scope clarification | Reaper match rule (D16 contradicted: `npx`/shebang servers appear as `node …/npx-cli.js …` / `python3 /path/server …`) | A direct child matches an enabled stdio entry when its argv ends with the entry's `args` (after `~/` expansion) and an earlier argv element's basename starts with `basename(command)`; with empty `args`, `basename(argv[0]) == basename(command)`. Linux: `/proc/<pid>/cmdline`; macOS: `ps -o args=` compared as space-joined strings. Live proof with npx, uvx, node, docker and a shebang script before done. | A miss keeps the process (today's behaviour); a false match is practically impossible. Pi's bash tool is also `detached`, so a process-group test cannot discriminate. | S1 |
| D24 | tension-release | Keep the daemon's watch on `mcp.json`? | Cut. The list is re-read from the file on every list request; the panel lists on open, after each of its own writes and after a `stale` refusal. The daemon pushes the new list to every session after its own writes only. The entry-hash `stale` check (D19) stays. | A watch on a file Pi replaces by atomic rename needs re-arming and debounce for a rare case (external edits while a panel is open); the hash check already prevents lost updates. | TR1 |

## Data & state
- **Stored (Pi-owned file, D2, D12):** `<agentDir>/mcp.json` — `mcpServers.<name>` entries and the file-level `autoEnableCodemode`. Pi Studio adds, replaces, removes and patches entries; it keeps every key it does not edit (other entries, unknown fields, `$schema`, `oauth.*`). Mode 0600 on write.
- **Not touched except through Pi:** `<agentDir>/mcp-auth.json` (OAuth tokens; only `pi mcp logout` removes them), `<agentDir>/mcp.log`.
- **Derived, in daemon memory only:** the status cache (D8): per server `state` (connected / needs-auth / failed / disconnected / disabled), tool names with effective exposure, a resources flag, last error; plus file-level config errors and the time of the run. Lost on restart; never persisted.
- **Wire view of an entry:** name, transport (stdio | http), command / args / cwd or url, `env` and `headers` keys with values withheld unless they are `${VAR}` / `!command` references (D7), description, exposure, toolExposure, timeout, protocol, enabled, `auth.provider`, whether `oauth.*` is present (not its values), and the file path.
- **New Pi Studio persistence:** none.
- **Migration:** none. Entries written by hand or by `pi mcp add` are listed as they are; an entry the Zod mirror rejects is shown as invalid with Pi's error and can be removed or replaced.
- **Retention:** removing a server keeps its OAuth credentials (Pi's behaviour); see edge cases.

## Integration points
| Existing module / service / config | How the feature touches it | Direction | Risk / note |
|------------------------------------|----------------------------|-----------|-------------|
| Pi `<agentDir>/mcp.json` | Read for the list; read-modify-write for add/replace/remove/patch/`autoEnableCodemode` | reads / writes | Pi-owned format, mirrored (root `AGENTS.md` Pi-internals list). agentDir must be resolved exactly as for spawned agents (`PI_STUDIO_PI_HOME`, `agents.providers.pi.env` `PI_CODING_AGENT_DIR`). |
| `pi mcp list --json`, `pi mcp logout` via `piCommand` (`runtime/self.ts:71`) | Status runs (D8), sign-out (D6) | spawns / consumes JSON | `list --json` output shape is a Pi contract to re-check on bumps; exits 1 when any server failed (not an error for us). |
| Daemon-wide Pi-config lock (`resources/resource-service.ts`, extensions) | Every `mcp.json` write takes it | uses | Serialises with pack syncs, skills, packages. |
| `protocol` | New `mcp_servers_*` family + `mcpServers` feature flag + push on change; Zod mirror of an entry (D13); optional `parentCallId` on tool-call events (D17) | adds | Additions only. |
| `client` | Facade methods for the family | adds | — |
| `maintenance.ts` built-in extension | Hidden `pi-studio-reload` command (D15) | adds | Reload re-runs every extension's `session_start`; figures/todos/maintenance must tolerate `reason:"reload"`. |
| `AgentManager` / Pi provider | Send the reload to idle live sessions; queue it for running ones until before the next prompt | calls | Never during a turn or compaction. |
| `idle-session-reaper.ts`, `pi/child-processes.ts` | Child check ignores this agent's stdio MCP servers (D16) | changes | Needs command lines of direct children (`ps`), not just `pgrep -P`; unknown → keep (fail closed as today). |
| `pi/event-mapper.ts`, `pi/session-hydration.ts` | Map `parentToolCallId` → `parentCallId`; hydrate nested calls from `nestedCalls` (D17) | changes | Ephemeral/partial events unchanged. |
| workbench `features/settings/settings-categories.ts` + new `features/mcp/` | Settings → MCP Servers category gated on `mcpServers` | adds | Desktop + direct clients; Lite has no Settings. |
| workbench chat tool cards | MCP title/badge; nested children under `codemode` (D17) | changes | — |
| `provider_auth_*` provider list | Source of the `auth.provider` picker (D10) | reads | — |

## Edge cases & failure modes
| Area | Condition | Decided behavior | Decision |
|------|-----------|------------------|----------|
| inputs | Name empty, or with characters other than letters, digits, `_`, `-` | Refused by the Zod mirror (client and daemon) | D13 |
| inputs | Name equal to an existing one, or differing only in `-`/`_` (Pi treats them as one) | Add refused `exists`; paste preview marks the row "replaces existing" and asks to confirm | D11, D13 |
| inputs | Both `command` and `url`, neither, or `type: "sse"` | Refused (Pi rejects SSE; `url` wins at runtime, so mixed entries are refused up front) | D13 |
| inputs | Oversized entry or paste | Entry ≤ 64 KiB, paste ≤ 256 KiB; larger refused `too_large` | D13 |
| inputs | Paste contains entries in another client's shape (VS Code `servers`, OpenCode `type: local`) | Only `mcpServers` blocks are accepted in v1; other shapes are reported invalid, naming Pi's migration table | D11 |
| inputs | Secret value edited | Replace-only; an omitted value keeps the stored one; values never returned | D7 |
| identity & access | Any authenticated client (desktop, direct, CLI) | Allowed: the same trust level as terminals, which already run commands on the daemon host. When the Lite device-scoped model lands, `mcp_servers_*` mutations join its deny list | D1 |
| state | Entry was edited externally since the panel loaded | `stale`, panel reloads | D19 |
| state | `mcp.json` changed on disk while a panel is open, without a save from that panel | Not shown until the panel lists again (reopen, its own next write, or a `stale` refusal); no file watch | D24 |
| state | Entry is invalid by Pi's rules (hand-written) | Listed as invalid with Pi's error from the status run; removable/replaceable, not editable in the form | D13 |
| state | `mcp.json` missing | Empty list; first write creates it (0600, parent dir created) | D12 |
| state | `mcp.json` damaged | Writes refused, error + path shown, file untouched | D14 |
| state | Entry has `oauth.*` fields | Kept untouched on edit; the form shows "custom OAuth client (edit via JSON)" | D10 |
| state | Built-in MCP disabled in Pi settings | Banner: servers not loaded in agents | D20 |
| state | Server removed while it has credentials | Also sign out (default on) | D21 |
| state | Rename requested | Not offered; remove + add | D22 |
| timing | Change while an agent is running or compacting | Reload deferred until before its next prompt; several changes coalesce into one reload | D15 |
| timing | Reload fails in a Pi process | Logged; the agent keeps its previous MCP set; the next spawn reads the file | D15 |
| timing | Status run hangs or downloads slowly | Killed at 60 s; unreported rows `timeout`; next run allowed | D23 |
| timing | Two clients press Test at once | Single flight: both receive the same run | D8 |
| timing | `pi mcp logout` fails during remove | Entry not removed; error shown; user can untick "Also sign out" | D21 |
| scale | Zero servers | Empty state with Add and Paste JSON | — |
| scale | Many servers (dozens, many stdio) | List is file-only and cheap; a status run starts every enabled stdio server at once (Pi's `Promise.all`) — accepted, bounded by D23 and single flight | D8, D23 |
| scale | N agents × M stdio servers | Each live Pi process runs its own copies; idle agents are closed again (D16) | D16 |
| dependencies | `pi` cannot be spawned, or `list --json` output does not parse | Status shows `unavailable` with the reason; list, add, remove and edit keep working | D8 |
| dependencies | Pi bump changes `mcp.json` fields or `list --json` shape | Root `AGENTS.md` Pi-internals list names the Zod mirror, the writer and the status parser | D12, D13 |
| data lifecycle | Entries written before the feature (hand / `pi mcp add`) | Listed as they are; nothing migrated | — |
| data lifecycle | `PI_STUDIO_PI_HOME` / provider env points at another agentDir | The panel manages that agentDir's `mcp.json`, the one agents read; the path is shown | D2 |
| observability & ops | Writes, status runs, reloads | Daemon log lines with server name, action, outcome and duration; never env/header values or args (args may hold tokens) | D7 |
| observability & ops | Server misbehaves at runtime | Panel shows the path of Pi's `mcp.log`; the status row shows the last error | D9 |
| observability & ops | Feature flag off / older daemon | Category hidden (`server_info.features.mcpServers` absent) | — |

## Non-functional constraints
| Concern | Constraint / decision |
|---------|-----------------------|
| Performance / volume | The list reads one small file, never connects. Status: single flight, 60 s cache (D8), 60 s cap (D23). Reload once per agent per batch of changes (D15). Reaper keeps closing idle agents despite MCP servers (D16). |
| Security & authorization | A stdio entry runs a command on the daemon host as the daemon user: same trust as terminals; any authenticated client may manage servers; future Lite deny list. `auth.provider` only in the user file (all we write). `mcp.json` written 0600. |
| Privacy | `env`/`headers` values are write-only (D7); `oauth.*` values never sent; log lines carry no values or args. |
| Backward compatibility | Protocol additions only (new family, flag, optional `parentCallId`); the stealth-project rule applies, so no compatibility shims. `mcp.json` stays a valid Pi file that a hand-run `pi` reads. |
| Rollout / feature flag | `server_info.features.mcpServers` gates the Settings category; no `MIN_CLI_VERSION` bump. Changelog fragment (`daemon` + `desktop`), fern docs page. |
| Observability | Daemon log lines per write, status run and reload; panel shows `mcp.log` path and per-server last error. |
| Rollback | Revert the release; `mcp.json` remains valid for Pi, so servers added through the panel keep working in agents. |

## Deferred
- **Project scope** (D3): project `.pi/mcp.json`, per-workspace on/off overrides, and a "Trust this project" UI (also needed by project extensions and skills).
- **Detecting an extension that replaces built-in MCP** (D20), e.g. `pi-mcp-adapter`.
- **Watching `mcp.json`** (D24): external edits show up in an open panel only when it lists again. Replaced by re-reading on every list plus the `stale` hash check; given up: live refresh of external edits. Can return as a debounced watch feeding the existing push.
- **Paste import of non-`mcpServers` shapes** (VS Code `servers`, Codex TOML, OpenCode) — v1 names Pi's migration table instead.
- **`pi-studio mcp` CLI commands** (D18). **Telemetry** (D5).
- **Panel OAuth sign-in** (iteration 2, D6): flow requests + flow-event push, daemon runner around `pi mcp login` with a daemon-side GET of the pasted redirect URL, sign-in dialog. v1's protocol and status model must leave room for it (a `needs-auth` state per server).

## Open questions — TODO(verify)
(None blocking.)
- [ ] Does a GET of a pasted loopback redirect URL, issued by the daemon on the daemon host, complete `pi mcp login`'s callback? Code reading says yes (`pi-mcp/dist/oauth/callback.js`: matches `state` only) — owner: agent (live proof before the OAuth task)
- [ ] Is `builtin:mcp` present in the single-binary daemon's Pi? — owner: agent (live proof)
- [ ] Shape of `nestedCalls` on a tool result message in the session file, and whether it is bounded enough to rebuild nested cards on hydration (`dist/core/nested-tool-calls.d.ts`) — owner: agent (scope)
- [ ] Do figures, todos (`rpiv-todo`) and `maintenance.ts` behave after `ctx.reload()` (`session_start` with `reason:"reload"`)? If not, D15 falls back to "applies to agents started after the change" — owner: agent (live proof, first sprint task)

## Acceptance criteria (draft)
- [ ] Given a desktop app connected to a remote daemon, when the user adds a stdio server through the form, then `<agentDir>/mcp.json` on the daemon host holds the entry (mode 0600, other entries and unknown fields unchanged) and `pi mcp list` run by hand on that host shows it.
- [ ] Given an idle agent with a live Pi process, when a server is added, then that agent's next prompt can call the server's tools without the user restarting anything; a running agent gets it on the prompt after its turn.
- [ ] Given a server with `env`/`headers` values, when any client lists servers, then no value is present on the wire except `${VAR}`/`!command` references; editing without retyping a value keeps it.
- [ ] Given the panel is open, when an entry changes on disk (hand edit or `pi mcp add`) and the user saves an edit of that entry, then the save is refused `stale`, the file keeps the external change, and the panel shows the current entry; when another client saves through the daemon, every open panel shows the change.
- [ ] Given a damaged `mcp.json`, when the panel opens, then it shows the error and path, every write is refused, and the file's bytes are unchanged.
- [ ] Given two clients press Test at once, then exactly one `pi mcp list` process runs, and it is killed after 60 s with unreported servers shown as `timeout`.
- [ ] Given an OAuth server without stored tokens, then its row shows Needs sign-in with `/mcp login <name>`; after the user runs that in chat, the next status shows connected; Remove with Also sign out deletes its credentials from `mcp-auth.json`.
- [ ] Given an idle agent whose only Pi children are its enabled stdio MCP servers, when the idle timeout passes, then the reaper closes it; an agent with any other child is kept.
- [ ] Given a model call made from a `codemode` script to an MCP tool, then the chat shows it nested under the `codemode` card, live and after reopening the agent (hydration).
- [ ] Given `-builtin:mcp` in Pi's global settings, then the panel shows a banner that servers are not loaded in agents.
- [ ] Given a daemon without the feature, then the desktop app shows no MCP Servers category.

## Round log
| Round | Theme | Summary |
|-------|-------|---------|
| 1 | problem & outcome + scope boundary (merged: recon showed Pi already runs MCP, so the problem is management) | Desktop on any daemon; Pi's `mcp.json`; global only; panel first, OAuth depends on cost; no telemetry. |
| 2 | scope boundary (panel details) | OAuth sign-in deferred (status + sign-out kept); secrets write-only; cached single-flight status; read-only tool list. Form breadth (engineer picked "full form", asked what it adds) re-asked in round 3. |
| 3 | data & state | Full form minus `oauth.*`; paste-JSON import with preview; daemon writes `mcp.json` directly under the Pi-config lock; Zod mirror validation; damaged file blocks writes. |
| 4 | integration points | Hidden reload command; reaper ignores matching stdio MCP children; MCP card titles + codemode nesting (live and hydrated); no CLI. |
| 5 | edge cases (+ non-functional, derived from earlier decisions) | Entry-hash `stale` check + file watch; detect `-builtin:mcp` only; remove signs out by default; names immutable; status run 60 s cap with agents' env. Routine rows decided by the agent from D7–D14. |
| — | acceptance + readout | Happy path, 11 acceptance criteria and handoff drafted by the agent; engineer confirmed the readout; `Status: grilled`. |
| S1 | scope clarifications | Code evidence contradicted D23 (no partial output from a killed run) and D16 (wrapped argv); engineer chose D25 (90 s safety net, Pi per-server timeout) and D26 (argv-tail match, on agent recommendation). |
| TR1 | tension-release | Candidates: D17 nesting, D19 file watch, D20 banner, D10 `toolExposure` editor. Engineer cut only the D19 file watch (D24, hash check kept); D17, D20 and D10 kept as decided. |

## Handoff to scope
Scoped 2026-12-19: [`swe/features/mcp-servers.md`](../features/mcp-servers.md) (new, indexed in `swe/MAIN-SCOPE.md`);
planned-change notes added to `swe/features/daemon-performance.md` § A4 and `swe/architecture/websocket-protocol.md`
§ Session message families. `docs/agent-stream-events.md` is code documentation and changes when the feature is built.

| Spec file to produce | Fed by brief sections |
|----------------------|-----------------------|
| `swe/features/mcp-servers.md` (new; index in `swe/MAIN-SCOPE.md`) | Problem & outcome, Goals, Non-goals, Happy path, Decisions D1–D23, Data & state, Edge cases, Acceptance criteria, Deferred |
| `swe/features/daemon-performance.md` (amend § idle reaper A3/A4) | D16, edge case "N agents × M stdio servers" |
| `swe/architecture/websocket-protocol.md` / `docs/agent-stream-events.md` (amend) | `mcp_servers_*` family and push, `parentCallId` on tool-call events (D17), Integration points |
| Root `AGENTS.md` Pi-internals list + RPC families table (in the implementing sprint, not by scope) | D12, D13, D23 (`list --json` parser), D15 (`pi-studio-reload`) |
