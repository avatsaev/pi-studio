# Feature — MCP Servers (manage Pi's built-in MCP from Pi Studio)

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: `daemon-performance.md` (idle reaper, A3/A4), `extension-packs-settings.md` (Pi-config lock,
> `pi` spawns, Settings category pattern), `skills-manager.md` (domain-answer RPC family, `*_changed` push),
> `provider-auth-ui.md` (provider list for `auth.provider`), `extension-ui-rpc.md` (`/mcp login` in chat),
> `model-list-refresh.md` (hidden maintenance command pattern), `extension-tool-calls.md` (generic tool rows),
> `websocket-protocol` architecture
> Status: **built 2026-12-30; live close partial** (sprints 201–204 implementation, sprint 205 docs and verification).
> T1 and acceptance 2, 4, 5, 6, 8, 9, 10, 11 seen; T3 and the other acceptance items remain open; desktop gate not run
> (no Cargo). Evidence: `packages/server/docs/mcp-servers-live-results.md`, sprint-205 section. Source of decisions: grill brief
> [`swe/grills/mcp-servers.md`](../grills/mcp-servers.md) (D1–D26, `Status: grilled`).

## Purpose

Pi (1.11.0, the bundled version) already runs MCP inside every agent: its built-in `builtin:mcp` extension reads
`<agentDir>/mcp.json`, connects stdio and streamable-HTTP servers, and exposes their tools to the model
(by default through `codemode`). Pi Studio does not switch it off (no `--no-mcp`/`-ne` in `buildPiArgs`).
Before sprints 201–204, management required a shell on the daemon host and the only status view was
`/mcp` typed in chat. The implementation below now provides management; live verification remains partial.

This feature adds **Settings → MCP Servers** to the desktop app (and any client that renders the workbench
Settings), on local and remote daemons alike. It lists, adds, edits, enables/disables, tests, signs out of
and removes the daemon's **global** MCP servers. Running agents pick up changes, the idle reaper stops
treating MCP servers as a reason to keep a Pi process alive, and MCP tool calls read well in the chat.

## Decisions

### From the grill (owner, 2026-12-19; brief § Decisions)

| # | Decision |
|---|----------|
| D1 | Desktop app on its local daemon **and** remote daemons (direct, SSH). |
| D2 | The configuration is Pi's own `<agentDir>/mcp.json`, shared with a hand-run `pi`. No Pi Studio registry, no `pi.registerMcpServer()` injection. |
| D3 | Global (user) servers only. Project `.pi/mcp.json` keeps Pi's behaviour (loaded only for trusted folders). |
| D5 | No telemetry. |
| D6 | No OAuth sign-in in the panel (iteration 2). A server that needs sign-in shows **Needs sign-in** naming the chat command `/mcp login <name>`; **Sign out** runs `pi mcp logout`. The form accepts OAuth servers (a URL without an auth header). |
| D7 | `env` and `headers` values are write-only: never sent to clients; references (§ Secret display) are shown as written; editing replaces a value, an untouched value is kept. |
| D8 | Listing reads only the file. Status comes from one single-flight `pi mcp list --json` run when the panel opens and after a change, cached 60 s; **Test** forces a fresh run. |
| D9 | Each row shows the tool names and their effective exposure from the last status run (read-only). |
| D10 | Full form except `oauth.*`: common fields, a collapsed Advanced section (`timeout`, `protocol`, `toolExposure` patterns, `auth.provider`), and the file-level `autoEnableCodemode` toggle. `oauth.*` only through Paste JSON in v1 and kept untouched on edit. |
| D11 | Paste-JSON import of an `mcpServers` block (or a whole Claude/Cursor-style config) with a per-server preview before writing. |
| D12 | The daemon writes `mcp.json` itself under the daemon-wide Pi-config lock: read-modify-write keeping other entries, unknown fields and `$schema`; atomic rename; mode 0600. `pi mcp` is used only for `list --json` and `logout`. |
| D13 | A Zod mirror of Pi's entry shape in `packages/protocol`, `.passthrough()`, checked by client and daemon. |
| D14 | A damaged `mcp.json` blocks every write; it is never rewritten, set aside or overwritten. |
| D15 | Running agents apply a change through a hidden `pi-studio-reload` command in `maintenance.ts` that calls `ctx.reload()`: idle live agents right away, busy ones before their next prompt; agents without a process need nothing. |
| D16 + D26 | The idle reaper ignores direct children of the Pi process that match an enabled stdio entry (argv-tail rule, § Reaper); any other child still keeps the process. |
| D17 | MCP tool cards get the title `<server> › <tool>` and an MCP badge; tool calls a `codemode` script makes nest under its card, live and after hydration, through a new optional `parentCallId`. |
| D18 | No `pi-studio mcp` CLI commands. |
| D19 + D24 | Every write re-reads the file under the lock and touches only its target entry; edits carry the hash of the entry the client saw and a mismatch is refused `stale`. No file watch: the panel lists on open, after its own writes and after `stale`; the daemon pushes after its own writes. |
| D20 | `-builtin:mcp` in Pi's global settings shows a banner; replacement by an extension (e.g. `pi-mcp-adapter`) is not detected. |
| D21 | Remove has **Also sign out**, on by default; `pi mcp logout` runs first. |
| D22 | Names are immutable; rename = remove + add. |
| D23 + D25 | Status runs use the agents' environment and agentDir; Pi's own per-server connect timeout reports slow servers as `failed`; the daemon kills a whole run after 90 s, and then every row shows status unavailable (timeout). |

### Proposed here (scope, 2026-12-19; owner may overrule)

| # | Decision |
|---|----------|
| P1 | Flat `mcp_servers_*` names and the **domain-answer** idiom (`{ok, error?, message?}` with the post-change list), like `skills_*` / `pi_packages_*`. Malformed requests answer `{ok:false, error:"invalid"}`; `rpc_error` only for router-level failures. |
| P2 | Save and import carry entries **in Pi's own `mcp.json` shape**, validated by the one Zod mirror. A save keeps from the stored entry every key the form does not edit (`oauth`, keys unknown to the mirror, and an omitted stored `type` when compatible with the final merged entry) and every secret listed in `keepSecrets`; an import replaces an entry wholesale. |
| P3 | Changes reach a live agent by **fingerprint** (`ino:mtimeMs:size` of `mcp.json`), as `ModelCatalogue` does for models: a reload runs when the fingerprint differs from the one the session last applied. Consequence: a hand edit of `mcp.json` also reaches each agent at its next prompt. |
| P4 | The status run's working directory is `<agentDir>`, so `pi mcp list` never reads a project `.pi/mcp.json` (D3). |
| P5 | The provider contract member `hasChildProcesses` is replaced (clean cutover) by `hasBlockingChildProcesses`, which excludes the session's stdio MCP servers. The Pi provider receives the enabled stdio entries through an injected getter; `agent/` never imports the MCP service. |
| P6 | Nested calls rebuilt from history show name, arguments, status and error, **without output**: Pi's `nestedCalls` record keeps no results. |
| P7 | Settings category id `mcp-servers`, label "MCP Servers", lucide icon `Plug`, placed after Extensions, gated on `server_info.features.mcpServers`. |
| P8 | **Sign out** (row menu and the remove checkbox) is offered only for HTTP servers without an `Authorization` header and without `auth.provider`, the only ones Pi signs in with OAuth. |

## Ground truth (read 2026-12-19 against Pi 1.9.1 and 1.10.0; re-checked 2026-12-22 against the bundled 1.11.0)

The bullets below hold for 1.11.0. From 1.10.0 to 1.11.0, `dist/extensions/mcp/` (CLI and extension), `docs/mcp.md`,
RPC mode, pi-mcp's transports and the `nestedCalls` types are unchanged; pi-mcp's `oauth/` only passes a custom
`fetch` through and loads `node:http` lazily. Static comparison only: the live checks are § TODO(verify).

- **Config.** User file `<agentDir>/mcp.json` `{ "$schema"?, "autoEnableCodemode"?, "mcpServers": { <name>: entry } }`. Stdio entry: `command` (one executable), `args?`, `env?`, `cwd?`. HTTP entry: `url`, `headers?`, `oauth?` (8 client fields), `auth?: {provider}` (user file only, HTTPS except loopback). Both: `type?` (`stdio` | `http` | `streamable-http`; `sse` rejected), `enabled?`, `protocol?` (`auto` | `2026-07-28`), `description?`, `timeout?` (seconds, default 60), `exposure?` (`codemode` default, `deferred`, `direct`, `hidden`; alias `codemode-deferred`), `toolExposure?` (tool name or `*` pattern → exposure). `env`/`headers` values may use `${NAME}` or a whole-value `!command`; a leading `~/` in `command`, an arg or `cwd` names the home directory. Names: letters, digits, `_`, `-`; names differing only in `-`/`_` collide. Pi keeps unknown fields. (`dist/core/mcp-config-schema.d.ts`, `docs/mcp.md`.)
- **No library API.** `loadMcpConfig`, `addMcpServerConfig`, `updateMcpServerConfig`, `signInMcpServer` are not in the package `exports`; the published JSON schema file ships but is not exported either.
- **CLI.** `pi mcp list --json` connects every enabled server in parallel and prints `{servers: [{name, scope, source, override?, enabled, exposure, transport, authProvider?, state, tools: string[], toolExposure?: {tool: exposure}, resources?: true, error?}], errors: string[], note?}`; it exits 1 when any entry is invalid or any enabled server is not connected. Live on 2026-12-22 (Pi 1.11.0): states seen `connected`, `disabled`, `needs-auth`, `failed`; a hung **HTTP** server is `failed` after its `timeout` (default 60 s: `MCP request timed out after 60000ms`). A hung **stdio** server was not tried live: its `failed` after `timeout` is read from Pi's source (`McpTimeoutError` is transport-agnostic), not measured. `pi mcp logout <name>` deletes stored OAuth credentials; without stored credentials it prints `No stored credentials for MCP server "<name>".` and exits 0, and an unknown name prints `No MCP server named "<name>". Configured: …` on stderr and exits 1 (live, 2026-12-22). A killed run prints nothing. (`dist/extensions/mcp/cli.js:406-460`.)
- **Process model.** Each Pi process connects every enabled server at session start; stdio servers are spawned with `cross-spawn`, no shell, `detached` (own process group), and their group is killed when Pi closes them (`pi-mcp/dist/transports/stdio.js:96-103`). Pi's bash tool is detached too (`dist/core/tools/bash.js:80`).
- **Reload.** RPC mode has no reload command. An extension command's `ctx.reload()` emits `session_shutdown`, reloads every extension, skill, prompt and MCP server, then `session_start {reason:"reload"}`; it cannot run while the agent runs (`docs/extensions.md` § ctx.reload). RPC never sends those two lifecycle events (they go to extensions only); Pi's `handled` ack of the command arrives after `ctx.reload()` has finished, so the ack alone means the reload is done (probed and decided 2026-12-25). Other commands are not queued behind a reload: one sent meanwhile sees the old settings.
- **Nested calls.** A call made through `ctx.executeTool()` (e.g. from codemode) gets id `<calling id>/<n>`; its live `tool_execution_*` events carry `parentToolCallId`. It is not in the transcript: the calling tool's result message carries `nestedCalls: {calls: [{id, name, arguments?, argumentsBytes?, status: "ok"|"error"|"unfinished", durationMs?, error?}], complete}` with no results, at most 256 calls, 8 KiB of arguments per call and 32 KiB in total (`pi-ai/dist/types.d.ts:434-452`).
- **Pending namespaces (1.10.0).** A server with `codemode` or `deferred` tools is a pending namespace
  (`pi.registerPendingNamespace()`) while it connects without tools registered (first connection, and a reconnect or
  sign-in after a failure): the `codemode` system-prompt section lists it as connecting, scripts no longer wait for
  servers before they start, and a script's call to one of its tools (or an `api()` lookup naming it) shows as running
  and waits up to a minute, then fails saying whether the server failed, is still connecting, or has no such tool.
  Consequences here: after a reload (D15) a slow server holds up only the scripts that use it; a nested call can stay
  `running` for up to a minute before it starts (T6 records how that looks on the wire and in `nestedCalls`).
  (`docs/mcp.md`, `docs/extensions.md` § registerPendingNamespace, CHANGELOG 1.10.0.)
- **Direct calls (1.11.0).** While `codemode` is active, a model's direct call of a tool only scripts reach (an MCP
  tool behind codemode) fails with "Tool X is not available as a direct tool call: call it from a `codemode` script, …"
  instead of "Tool X not found" (`ToolDefinition.directCallError`). It is an ordinary failed tool result; no design
  change.
- **`/mcp` in chat** works in RPC mode: status as a notice, `/mcp login <name>` with the URL as a notice and the pasted redirect URL through an `agent_ui` input (`dist/extensions/mcp/index.js:1003-1030`).
- **Daemon seams.** Pi-config lock `piPackagesLock` (`daemon/bootstrap.ts:357`); agentDir `effectivePiHomeKey(config)` (`extensions/extensions-state.ts:110`); agent env `piHomeEnv(config)` + `agents.providers.pi.env` (`agent/provider-registry.ts:73`); `piCommand(args)` (`runtime/self.ts:71`); spawn seam `InstallSpawn` / `InstallProcesses` (stdout tail 16 KiB by default); hidden command pattern `pi-studio-refresh-models` (`maintenance.ts:430`, `PiAgentSession.reloadModels`, `ModelCatalogue.reloadIfChanged`); reaper `idle-session-reaper.ts:70-90`.

## Public contract

### Wire (`packages/protocol`, append-only)

Feature flag `SERVER_FEATURES.mcpServers` (`client-capabilities.ts`, with its `SERVER_FEATURE_COMPAT` entry).
All requests carry `requestId`; all responses are domain answers `{ok: boolean, error?: string, message?: string, …}`.

| Request → response | Inputs | Outputs (when `ok`) | `error` codes |
|---|---|---|---|
| `mcp_servers_list_request` | — | `configPath`, `logPath`, `servers: McpServerView[]`, `autoEnableCodemode?: boolean`, `builtinDisabled: boolean` | `config_unreadable` (also returns `configPath`, `logPath`; `message` = parse error) |
| `mcp_servers_save_request` | `name`, `mode: "add" \| "replace"`, `entry` (Pi shape), `expectedHash?` (required for `replace`), `keepSecrets?: {env?: string[], headers?: string[]}` | `servers` | `invalid`, `exists`, `not_found`, `stale`, `too_large`, `config_unreadable`, `write_failed` |
| `mcp_servers_patch_request` | `name`, `expectedHash`, `enabled?: boolean`, `exposure?: McpExposure \| null` (`null` = Pi default) | `servers` | `invalid`, `not_found`, `stale`, `config_unreadable`, `write_failed` |
| `mcp_servers_remove_request` | `name`, `expectedHash`, `signOut: boolean` | `servers` | `not_found`, `stale`, `sign_out_failed`, `spawn_failed`, `config_unreadable`, `write_failed` |
| `mcp_servers_import_request` | `servers: Record<name, entry>`, `replace: Record<name, expectedHash>` | `servers` | `invalid`, `exists` (a name present on disk but not in `replace`), `stale`, `too_large`, `config_unreadable`, `write_failed` |
| `mcp_servers_set_options_request` | `autoEnableCodemode: boolean \| null` (`null` removes the key) | `autoEnableCodemode?` | `config_unreadable`, `write_failed` |
| `mcp_servers_sign_out_request` | `name` | — | `not_found`, `not_oauth`, `sign_out_failed`, `spawn_failed`, `config_unreadable` |
| `mcp_servers_status_request` | `refresh?: boolean` | `status: McpStatusSnapshot` | — (an unavailable status is `ok:true` with `status.state:"unavailable"`) |

Pushes (union members, broadcast to every session, no subscribe RPC, no `requestId`):

| Push | Payload | When |
|---|---|---|
| `mcp_servers_changed` | `reason: string` (open; `mutation`) | After every successful daemon write, before the response |
| `mcp_servers_status_update` | `status: McpStatusSnapshot` | When a status run finishes (any outcome) |

Data shapes:

```
McpServerView = {
  name, entryHash,                       // sha256 hex of the stored entry's canonical JSON (keys sorted)
  transport: "stdio" | "http",
  valid: boolean, invalidReason?: string,  // daemon-side Zod mirror result
  enabled: boolean,                      // stored enabled !== false
  exposure?, toolExposure?, description?, timeout?, protocol?,
  command?, args?, cwd?, env?: Record<key, SecretView>,                   // stdio
  url?, headers?: Record<key, SecretView>, authProvider?, hasOAuthClient?  // http; oauth values never sent
}
SecretView = { kind: "reference", value } | { kind: "set" }
McpStatusSnapshot = {
  state: "none" | "running" | "ready" | "unavailable",
  reason?: "timeout" | "spawn_failed" | "unparsable",   // with "unavailable"
  checkedAt?: epoch ms, durationMs?,
  servers: [{ name, state: string /* Pi: connected | needs-auth | failed | disconnected | disabled */,
              tools: [{ name, exposure }], resources?: boolean, error?: string /* ≤ 2 KiB */, authProvider? }],
  configErrors: string[]
}
```

Zod mirror (`packages/protocol/src/mcp-servers.ts`): `mcpServerNameSchema` (letters, digits, `_`, `-`),
`mcpServerEntrySchema` (stdio xor HTTP by `command`/`url`; both or neither, or `type:"sse"`, invalid;
`type` consistent with the transport; exposures from the four values plus the alias; `timeout` > 0;
`auth` only with `url`, which must be `https:` unless the host is loopback), `.passthrough()` throughout,
`oauth`'s client fields validated like Pi's `validateOAuth` + `clientRegistration: "cimd"` rules. Plus the collision key `name.replaceAll("-", "_")`.

**Agent stream** (`messages.ts`, `tool_call` envelope): new optional `parentCallId?: string`, the
`callId` of the tool call that made this call. Absent for model-issued calls. No feature flag: clients
that ignore it render calls flat, as today.

### Client (`packages/client`, `PiStudioClient`)

`hasMcpServersCapability()`, `listMcpServers()`, `saveMcpServer(req)`, `patchMcpServer(req)`,
`removeMcpServer(req)`, `importMcpServers(req)`, `setMcpServerOptions(req)`, `signOutMcpServer(name)`,
`getMcpServerStatus({refresh?})` (timeout 100 s), `onMcpServersChanged(handler)`,
`onMcpServerStatusUpdate(handler)`. Domain refusals resolve, never throw.

### Provider contract (`packages/server/src/agent/provider-contract.ts`)

- `hasChildProcesses?()` → **replaced** by `hasBlockingChildProcesses?(): Promise<boolean>`: whether the runtime
  has child processes other than its own stdio MCP servers; an unanswerable question is `true`.
- New `reloadResources?(): Promise<boolean>`: re-read Pi's resources (MCP config included) in the live process;
  `true` when Pi acked it handled, which is after the reload finished.

## Behavior & algorithms

### Reading and writing `mcp.json` (`packages/server/src/mcp/`)

```
configPath = join(effectivePiHomeKey(config), "mcp.json")

read():
    bytes = readFile(configPath)            # missing → { doc: {mcpServers:{}}, missing: true }
    doc = JSON.parse(bytes)                 # throws → config_unreadable(message)
    if doc not object, or doc.mcpServers present and not object → config_unreadable
    return { doc, indent: detectIndent(bytes) ?? 2 }

mutate(op):                                  # every write
    piPackagesLock(() =>
        { doc, indent } = read()             # fresh read under the lock (D19)
        result = op(doc)                     # pure: refusal or new doc; touches only its target names
        if refusal: return refusal
        write tmp file in the same directory (mode 0600), fsync, rename over configPath; create the directory if missing
    )
    broadcast mcp_servers_changed {reason:"mutation"} to every session
    statusCache.invalidate(); startStatusRun()       # not awaited by the response
    reloadIdleAgents()                               # not awaited
    respond { ok:true, servers: view(read()) }

entryHash(entry) = sha256(canonicalJson(entry))    # keys sorted recursively, no whitespace
```

Operations (pure, over the parsed doc):

```
save(name, mode, input, expectedHash?, keepSecrets?):
    validate name and input with the mirror; serialized input ≤ 64 KiB          → invalid / too_large
    existing = findByCollisionKey(doc, name)
    add:     existing → exists
    replace: no existing → not_found; entryHash(existing) ≠ expectedHash → stale
             entry = input + {oauth, unknown keys} of existing + kept secrets from existing
             (a kept key absent from existing → invalid)
             when input omits type, preserve existing.type only if entry + existing.type passes the mirror
             never synthesize type when absent; explicit input type wins; discard incompatible stored type on transport switch
    doc.mcpServers[name] = entry

patch(name, expectedHash, enabled?, exposure?):
    enabled true → delete key (Pi default); false → set false
    exposure null → delete key; value → set

remove(name, expectedHash, signOut):
    check hash; if signOut and isOAuthCapable(existing): run `pi mcp logout <name>` first (outside the lock is fine);
    failure → sign_out_failed, file unchanged; then delete doc.mcpServers[name]

import(servers, replace):
    ≤ 64 entries, serialized ≤ 256 KiB; every entry valid → else invalid (names listed in message)
    for each name: present on disk and not in replace → exists; in replace with a different hash → stale
    all-or-nothing; replaced entries are replaced wholesale (no key preservation)

setOptions(autoEnableCodemode): null → delete key; boolean → set
```

`view(doc)` maps every entry to `McpServerView`, including entries the mirror rejects (`valid:false`,
removable and replaceable, not form-editable). `builtinDisabled` = `<agentDir>/settings.json` parses and its
`extensions` array contains the string `-builtin:mcp` (an unreadable settings file → `false`).
`logPath = <agentDir>/mcp.log`.

### Secret display (D7)

A value of `env` or `headers` is sent as `{kind:"reference", value}` only when it is exactly `${NAME}`,
a single word followed by one space and `${NAME}` (e.g. `Bearer ${TOKEN}`), or starts with `!`
(a command). Every other value is `{kind:"set"}`. `args`, `url` and `cwd` are sent as written; the panel
says that secrets belong in `env` or `headers`. Log lines never carry values, args or URLs' query strings.
In the form a stored `{kind:"set"}` secret is never the input's value: the field is empty and only its
placeholder says one is set. Leaving it empty keeps the stored value in `keepSecrets`; typing puts exactly
the typed value in `entry`. Only a row the user **added** may replace stored rows of the same name; an
edited stored row replaces its own exact key only. A non-empty added row whose key matches a kept or
reference stored key replaces it — that stored key is not also sent in `keepSecrets`; header keys match
case-insensitively, so an added `authorization` replaces a stored `Authorization`. Untouched stored rows
are never merged with each other: distinct stored header keys that differ only in case all stay
(references in `entry`, hidden secrets in `keepSecrets`), and editing one stored row leaves the others.
An empty duplicate row never replaces a kept secret, a stored reference or an earlier typed value.
Each stored row remembers its original key: renaming an empty kept secret without typing a new value is a
visible error (it would otherwise ask the daemon for a different stored secret or leave the old one
behind); typing a value allows the rename. Duplicate names are visible validation errors rather than
silent drops: two stored rows colliding after a rename (including a header rename colliding
case-insensitively with another stored header), two added rows with the same name (env exact; headers
case-insensitively), or an added row colliding with a typed value on a stored row. A secret key named
`__proto__` is also a visible error. The `env` or `headers` field error disables Save.

### Status runs (D8, D23, D25)

```
status(refresh):
    if run in flight: return await it
    if not refresh and cache and now - cache.checkedAt < 60 s: return cache
    return await startStatusRun()

startStatusRun():                            # single flight
    # No daemon running snapshot: workbench synthesizes Checking after a config-change push.
    cmd = piCommand(["mcp", "list", "--json"]);  null → unavailable(spawn_failed)
    spawn cmd, cwd = agentDir (P4),
          env = processEnvSnapshot() + piHomeEnv(config) + agents.providers.pi.env,
          timeout 90 s (tree kill), stdout cap 1 MiB, stderr tail as usual
    timed out → unavailable(timeout)
    parse stdout as JSON with a passthrough shape check, whatever the exit code; fails → unavailable(unparsable)
    map servers: tools[i] → {name, exposure: toolExposure[name] ?? server exposure}; cut error text to 2 KiB
    cache = snapshot; broadcast mcp_servers_status_update; log {outcome, durationMs, servers}
```

**Row `error`.** When the server's `mcp.json` entry has any `env`, `headers`, `oauth` or `auth` setting (literal or reference, even an entry Pi only partly loads), when the entry cannot be determined (no entry of that name, unreadable config, or the file changed under the run), or for every server when `<agentDir>/mcp-auth.json` exists after the run and does not parse as JSON or cannot be read (other than not existing), send only `connection failed, see the log` and none of Pi's text; otherwise send Pi's text cut to 2 KiB. Pi quotes invalid header values and stdio stderr tails that can print the environment, and a damaged `mcp-auth.json` makes Node print its stored tokens, so arbitrary Pi error text must not be shown when secrets may be present.

The run takes no daemon lock: `pi mcp list` only reads config files, except that for an enabled OAuth-capable
HTTP URL it creates `<agentDir>/mcp-auth.json` (`{}`, 0600) when missing (measured 2026-12-22, Pi 1.11.0).
That run locks `mcp-auth.json` and may refresh OAuth tokens through Pi's own lock files: read from Pi's
source, not measured.

Implementation note (sprint 205): unavailable snapshots are cached too; invalidation kills and repeats
an in-flight generation within the same 90 s deadline. `running` remains an allowed wire value, but
the daemon does not emit it. See the live-results section for the spec/code reconciliation.

### Applying changes to agents (D15, P3)

```
fingerprint() = stat(configPath) → "ino:mtimeMs:size" | "missing"
applied: WeakMap<AgentSession, {fingerprint, reloading?}>

on session spawn/resume/import attach: applied[session].fingerprint = fingerprint read just before spawn

reloadIfChanged(session):
    if applied.reloading: await it; recheck fingerprint and repeat if changed
    fp = fingerprint()
    if applied.fingerprint == fp: return
    applied.reloading = session.reloadResources()       # Pi: prompt "/pi-studio-reload" when get_commands lists it
    finally: applied.fingerprint = fp; clear reloading  # a failure counts as applied; logged once
    recheck fingerprint; repeat if another edit landed during the reload

reloadIdleAgents():                          # after a daemon write
    for each managed agent with a live session, not claimed, not spawning:
        reloadIfChanged(session) with background concurrency 2
        recheck that it is still live/unclaimed/non-spawning when its slot opens

AgentService, after startSession and before executeTurn: await reloadIfChanged(session)
    foreground reloads use no cross-agent limiter (the turn claim bounds work per agent)
    Stop cancels this entire pre-provider wait; archive/delete end it too
    a process exit is not cancellation: preserve turn_failed and error, never turn_canceled/idle
    race the wait against cancellation, release the turn claim, never call session.run for that turn
Before compaction, shake, fork, new-session, switch-session and clone start on a live session:
    await the in-flight reload, if any, under the operation's existing claim where applicable.
New-session, switch-session and clone reload waits:
    deadline = 15 seconds (well below the client's 90-second timeout)
    Stop → rpc_error canceled; deadline → rpc_error reload_timeout; both carry fixed clear messages
    never invoke the operation after either refusal; release the session claim and clear timer/cancel registration
    a following prompt is accepted even if the original reload remains stuck (Stop can cancel that prompt too)
    normal reload completion → recheck session identity, then synchronously hand off to the operation
```

The tracker reserves an in-flight reload synchronously before yielding, so a session operation cannot
miss a reload between its fingerprint read and the provider request. Only the wait is raced against
Stop/deadline, never a callback queued behind the reload: a refused operation cannot execute later.
The shared reload is not canceled, so a normal reload still reconnects each MCP server only once.
The session-replacement wait registration is removed before provider handoff; Stop after that point
retains its existing provider-interrupt behavior. Joining callers recheck after
every completed reload, including a second edit made while the first was in flight. Reload failures
log fixed diagnostic text only, never provider error strings (which may contain credentials).

`maintenance.ts` registers `pi-studio-reload` (hidden, like `pi-studio-refresh-models`); its handler runs
`await ctx.reload(); return;`. The constant is duplicated in `providers/pi/agent.ts` with an equality test.

### Reaper (D16, D26, P5)

```
hasBlockingChildProcesses():
    children = directChildren(pid)            # fail → true
        Linux: pids from `pgrep -P <pid>`; argv from /proc/<child>/cmdline (NUL-split)
        macOS: `ps -A -o pid=,ppid=,args=` filtered by ppid; argv = args split on spaces
    entries = enabledStdioEntries()           # injected getter; reads mcp.json (cached by fingerprint)
    return any child that matches no entry

matches(argv, entry):
    args = entry.args with a leading "~/" expanded; cmd = basename(expand(entry.command))
    if cmd == "npx" and argv represents a rewritten "npm exec ..." title:
        parse configured leading npm options (booleans, values, shorthand, = syntax and --)
        stop parsing at first positional; preserve everything after that boundary
        redact configured positionals as npm does (URL passwords, UUIDs, npm tokens)
        compare the entire expected title, never a suffix or a wildcard
        on macOS rejoin ps's split title and normalize spaces in the expected title
    if args empty:
        return basename(argv[0]) == cmd
            or argv is [known interpreter, optional flags, exact script path] (basename for a PATH command)
            with no interpreter-specific inline execution flags (shell -c, node/python eval/print/module)
    if argv does not end with args: return false
    return some element before the tail whose basename starts with cmd
```

Linux NUL splitting preserves empty arguments (including the last argument); only the final terminator
is discarded. npm's title overwrites argv and NUL-pads its unused memory: that padding is not empty
arguments. A real `npx -y node <script> ...` process on Linux has one `npm exec node <script> ...`
argument without `-y`, not the pre-title `node .../npx-cli.js -y ...` argv.

On macOS the tail comparison is between space-joined strings. Windows keeps today's answer (`true`).
The known no-argument shebang interpreters are node/nodejs, python (including version suffixes), ruby,
perl and sh/bash/dash/zsh. Interpreter flags such as `node --no-warnings` are allowed before the
script. Flags are interpreter-specific: for shells, `-e`, `-eu`, `-p` and other non-inline options
are allowed, while `-c` (including a combined flag such as `-ec`) means inline code and is not allowed.
For node/python-like interpreters the eval/print/command/module exclusions remain; execution helpers
such as `node --eval=... <script>` are not exempted. Unrecognized shapes conservatively
keep the process. The pure npm 11 option/redaction mirror is `npx-process-title.ts`: unknown npm options
fail closed instead of guessing their arity. It is tested against real npx processes and real `ps`
output, without spawning npm during an idle check or depending on npm's private modules at runtime.
Only configured arguments are normalized/redacted; observed titles are not redacted again, so a
mismatching plaintext credential cannot become a match. Titles and arguments never enter logs or UI.

### Timeline (D17, P6)

- **Live** (`event-mapper.ts`): `tool_execution_start|update|end` set `parentCallId = event.parentToolCallId`
  when present (also on ephemeral `partial` updates).
- **Hydration** (`session-hydration.ts`): after the `tool_call` row of a `toolResult` message, one row per
  `nestedCalls.calls[i]`: `callId = id`, `parentCallId = message.toolCallId`,
  `tool = mapToolCall({name, arguments})` (omitted arguments → `argumentsCut [{path:"", omittedBytes: argumentsBytes}]`),
  `status`: `ok` → `completed`, every other value → `error` with the error text (or "did not finish")
  as `output`; timestamp of the parent entry.
- **Workbench**: `ToolRow.parentCallId`. The composer renders a row whose parent row exists inside the
  parent card's body, as a collapsible list headed by the call count; a row whose parent is unknown renders
  flat. A nested `ask_user_question` renders its questionnaire form (or answered group) and a nested
  `show_figure` renders its figure card in place, like their top-level rows; the reader's open/fold choices
  survive timeline updates. `toolLabel(tool)` (`timeline/tool-mapping.ts`) turns `mcp__<server>__<tool>` into `<server> › <tool>` (split at the first `__`
  after the prefix); `toolBadge` returns an `MCP` badge for those names and for `list_mcp_resources`,
  `list_mcp_resource_templates`, `read_mcp_resource`.

### Panel (`packages/workbench/src/features/mcp/`)

- **Header:** Add, Paste JSON, the `autoEnableCodemode` switch, `configPath` and `logPath`, the
  `builtinDisabled` banner, and the `config_unreadable` state (message + path, every write control disabled).
- **Rows:** name, transport summary (command basename + args, or URL host), status chip (checking,
  connected · N tools, needs sign-in, failed, disabled, unavailable), Enabled switch (`patch`), menu: Edit,
  Test (`status {refresh:true}`), Sign out (P8), Remove. Expanding shows tools with exposure, the last error,
  and for `needs-auth` the chat command `/mcp login <name>`. Invalid rows offer only Remove and Replace via
  Paste JSON.
- **Form (add/edit dialog):** transport and name fixed on edit (D22); stdio: command, args, cwd, env rows;
  HTTP: URL, header rows; description; exposure; Advanced: timeout, protocol, `toolExposure` rows
  (pattern + exposure), `auth.provider` (from `useProviderAuthList`, HTTP only). Kept secrets render an
  empty field whose placeholder says the secret is set; untouched they are sent in `keepSecrets`, retyped
  the typed value replaces them. Validation covers only the active transport; whenever Save is disabled
  every validation reason is visible (inline, or in the summary next to the form when its field is in the
  collapsed Advanced section or hidden). The form body scrolls inside the dialog with the header and
  footer fixed; the Paste JSON body scrolls the same way. The summary and a daemon refusal sit
  between the scrolling body and the footer, so they are always in view. An entry with `oauth` shows "custom OAuth
  client — edit via Paste JSON". Client-side validation with the same mirror.
- **Paste JSON:** parses an object with `mcpServers` (a bare map of entries is also accepted), validates
  each entry with the mirror, compares with the current list, and previews each server as new, replaces
  existing (opt-in per row), or invalid with the reason; Import sends one `import` request. The preview is
  derived from the pasted text and the current server list, so it follows list changes; editing the text
  keeps the Replace ticks of rows whose pasted name remains — including while a row is temporarily invalid
  as a field is retyped — and a successful parse prunes only names absent from the parsed text (temporary
  invalid JSON prunes nothing). A Replace tick is bound to the existing entry's `entryHash` the user saw:
  when that hash changes (another client edited the server), the row is unticked and its new hash is not
  sent until the user ticks it again. `__proto__` is refused as an invalid name with a visible reason
  (never previewed as New).
- **Remove dialog:** a ui-library `Dialog` with an **Also sign out** checkbox, ticked, shown per P8.
- Data: a query keyed in `rpc-keys.ts`; `onMcpServersChanged` invalidates the list and marks the old
  status snapshot as running (rows show checking until the next `onMcpServerStatusUpdate` replaces it).
  A valid server missing from a finished snapshot shows Unavailable, and shows Checking only while the
  status query is fetching a new run (e.g. the panel reopened after another client's write); a cached
  `unavailable` snapshot (timeout) also reads as Checking while a new run is fetched. While a status run
  is in flight, a row keeps the last known tool list, error, resources and `/mcp login` hint until the run
  ends. `stale` → toast + reload; other refusals → inline error text from a pure function.
  Pure modules with node tests: `mcp-servers-view.ts` (rows, chips, secret display), `mcp-server-form.ts`
  (form ⇄ entry, validation, `keepSecrets`), `mcp-import.ts` (parse + preview).

## Data & persistence touchpoints

- **Writes:** `<agentDir>/mcp.json` only (mode 0600). **Reads:** `mcp.json`, `<agentDir>/settings.json`
  (`extensions`), `/proc/<pid>/cmdline` or `ps` output.
- **Through Pi only:** `<agentDir>/mcp-auth.json` (`pi mcp logout`; `pi mcp list` also creates it as `{}`, 0600
  when an enabled OAuth-capable HTTP URL is listed — measured 2026-12-22), `<agentDir>/mcp.log` (path shown).
- **Memory only:** status cache, per-session applied fingerprints. No new file under `$PI_STUDIO_HOME`.
- **Migration:** none; existing entries are listed as they are.

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| `mcp.json` missing | Empty list; the first write creates it (directory too), 0600 |
| `mcp.json` damaged | List answers `config_unreadable`; every write refused; file bytes unchanged (D14) |
| Entry changed on disk since the panel listed it | Save/patch/remove refused `stale`; panel relists (D19) |
| File changed on disk while a panel is open | Shown at the next list (open, own write, `stale`); agents get it at their next prompt (P3) |
| Name invalid, or colliding by `-`/`_` | `invalid` / `exists` (add); the preview marks it |
| Both `command` and `url`, neither, `type:"sse"`, `auth` on stdio or on a non-HTTPS remote URL | `invalid` |
| Entry > 64 KiB, import > 256 KiB or > 64 entries | `too_large` |
| `keepSecrets` names a key the stored entry lacks | `invalid` |
| A form row types a non-empty value for a key whose secret is kept | The typed value replaces it in `entry` (headers case-insensitively); the key is not sent in `keepSecrets`; an empty duplicate row leaves the stored secret kept |
| Untouched stored headers differ only in case | Every stored key stays: references in `entry`, hidden secrets in `keepSecrets` |
| Two added rows have the same name (env exact; headers case-insensitively) | `invalid` env/headers error; Save disabled; neither is silently dropped |
| A stored row is renamed onto another stored row's key, or to a new name with no typed value | `invalid` env/headers error; Save disabled; typing a value allows the rename |
| A header rename collides case-insensitively with another stored header | `invalid` headers error; Save disabled |
| An added row collides with a typed value on a stored row | `invalid` env/headers error; Save disabled; neither typed value is silently dropped |
| A secret key is named `__proto__` | `invalid` env/headers error; Save disabled; never silently dropped |
| A stored row is edited | Only its own exact key changes; other stored rows (including case variants) stay |
| A status run is in flight | Chips show Checking; an unchanged row keeps its last tools, error, resources and sign-in hint until the run ends |
| Pasted server named `__proto__` | Preview row `invalid` with a visible reason; never sent as New |
| Entry invalid on disk (hand-written) | Row `valid:false` with the reason; remove or replace only |
| Entry has `oauth` | Preserved on save; editable only by import replace |
| `-builtin:mcp` in global settings | Banner (D20); management still works |
| Remove with sign-out, logout fails | `sign_out_failed`; entry kept; user may untick |
| `pi` cannot be spawned | Status `unavailable/spawn_failed`; sign-out `spawn_failed`; list and writes unaffected |
| Status output unparsable (Pi drift) | `unavailable/unparsable`; list and writes unaffected |
| One server hangs | Pi reports it `failed` after its connect timeout; others report normally (D25) |
| Whole run exceeds 90 s | Killed; snapshot `unavailable/timeout` |
| Two clients press Test together | One run; both get its snapshot |
| Change while an agent runs or compacts | Reload before its next prompt; several changes → one reload |
| Reload fails or Pi lacks the command | Logged once; the agent keeps its old MCP set; next spawn reads the file |
| Prompt arrives while a reload runs | The prompt waits for the reload, then runs |
| Idle agent whose children are only its MCP servers | Closed by the reaper; Pi kills the servers' groups |
| Child argv cannot be read, or a child matches no entry | Kept (today's behaviour) |
| Nested record `complete:false` | Hydration shows the recorded calls only |
| Nested child arrives without a known parent row | Rendered flat |
| Status run starts every stdio server (`npx` downloads) | Accepted; single flight, 90 s cap |
| Any authenticated client | May manage servers: same trust as terminals; the planned Lite device model must deny `mcp_servers_*` mutations |

## Limits (shared-server safety, invariant 10)

One status run at a time, 60 s cache, 90 s cap, 1 MiB stdout; no connection on list. Reloads: at most 2
at a time for background sweeps, once per agent per fingerprint. Foreground prompts reload only their
own claimed agent and never queue behind another agent's reload; each agent remains single-flight.
Writes serialized by `piPackagesLock`. Request sizes as above.
No per-request process spawn except Test/sign-out, both bounded.

## Docs to update when built

Root `AGENTS.md` (RPC families row; Pi-internals list: the Zod mirror, the writer, the `list --json` parser,
`pi-studio-reload`, the argv matcher), `packages/{protocol,client,server,workbench}/AGENTS.md`,
`docs/agent-stream-events.md` (`parentCallId`, hydration of nested calls), `swe/architecture/websocket-protocol.md`
(families table, already noted), fern docs page, a `changes/` fragment (`daemon`, `desktop`).
No external-client fixture is required (additive; the family is not consumed by external clients).

## Dependencies on other specs

- `daemon-performance.md` — the reaper's child check changes (§ A3/A4 note points here).
- `extension-packs-settings.md` / `skills-manager.md` — lock, spawn seam, domain answers, `*_changed` push.
- `model-list-refresh.md` — hidden maintenance command and fingerprint reload pattern.
- `extension-ui-rpc.md` — `/mcp login` in chat until iteration 2.
- `provider-auth-ui.md` — provider list for `auth.provider`.
- `extension-tool-calls.md` — generic tool rows that MCP calls use.

## Later (not in version 1)

Panel OAuth sign-in (iteration 2: flow requests + `pi mcp login` runner + daemon-side GET of the pasted
loopback redirect URL); project scope and a project-trust UI; detecting an extension that replaces built-in
MCP; non-`mcpServers` paste formats; CLI; telemetry; a file watch (D24).

## TODO(verify)

- [x] T1. (2026-12-30, Linux x64, Pi 1.11.0; live-results sprint-205 section, `205-T1.json`.) The single binary carries `builtin:mcp` and the lazy `pi mcp` CLI: `pi-studio __pi mcp list --json` on a built binary.
- [ ] T2. `/pi-studio-reload` in RPC mode: Pi acks `handled`; figures, todos (`rpiv-todo`) and `maintenance.ts` work after `session_start {reason:"reload"}`; MCP servers reconnect; how Pi treats other RPC commands during the reload. If reload is unsafe, D15 falls back to "applies to agents started after the change". (2026-12-25: answered for the ack, the MCP reconnect and commands sent during a reload; RPC sends no `session_start`, so the ack means done. Still to check: figures, todos and maintenance after a reload.)
- [ ] T3. (2026-12-30: review rerun: Linux node/npx and identifiable shebang-only idle close; bash sleep and idle extension-helper controls seen; uvx, Docker and Mac not run; see live-results sprint-205 section.) D26 matcher, live, on Linux and macOS: servers launched by `npx`, `uvx`, `node`, `docker run -i` and a shebang script are matched; a bash-tool child and an extension helper are not.
- [x] T4. (2026-12-22, Pi 1.11.0, `packages/server/docs/mcp-servers-live-results.md`) `state` values seen: `connected`, `disabled`, `needs-auth`, `failed`; exit 0 only when no entry is invalid and every enabled server is connected (else 1); a hung HTTP server is `failed` after its `timeout` (default 60 s, error `MCP request timed out after 60000ms`) — a hung stdio server was not tried (read from Pi's source); 1 000 tools → 26 319 bytes of `--json` stdout.
- [x] T5. (2026-12-22, Pi 1.11.0, `packages/server/docs/mcp-servers-live-results.md`) Without stored credentials: exit 0, stdout `No stored credentials for MCP server "<name>".`; unknown name: exit 1, stderr `No MCP server named "<name>". Configured: <names>.`; logout creates `mcp-auth.json` `{}` (0600) when absent.
- [ ] T6. Live `tool_execution_*` events of codemode calls in RPC mode carry `parentToolCallId`.
- [ ] T7. (iteration 2) A daemon-side GET of a pasted loopback redirect URL completes `pi mcp login`.

## Acceptance criteria

2026-12-30 browser run against an isolated production daemon: 2, 4, 5, 6, 8, 9, 10 and 11 are fully seen after the review rerun.
All other items remain open (partial evidence is not a pass); native desktop and Cargo were unavailable.
Per-item evidence and reasons: `packages/server/docs/mcp-servers-live-results.md`, sprint-205 section.

- [ ] Given a desktop app on a remote daemon, when the user adds a stdio server through the form, then `<agentDir>/mcp.json` on that host holds it (0600, other entries, unknown fields and `$schema` unchanged) and `pi mcp list` run by hand there shows it.
- [x] Given an idle agent with a live Pi process, when a server is added, then its next prompt can call the server's tools without a restart; a running agent gets it on the prompt after its turn; a hand edit of `mcp.json` reaches each agent at its next prompt.
- [ ] Given entries with `env`/`headers` values, when any client lists servers, then only reference values (`${NAME}`, `Word ${NAME}`, `!command`) are on the wire; saving the form without retyping a secret keeps it.
- [x] Given an entry edited on disk after the panel listed it, when the user saves it, then the answer is `stale`, the file keeps the external edit, and the panel shows the current entry; a save from another client reaches every open panel through `mcp_servers_changed`.
- [x] Given a damaged `mcp.json`, then the list answers `config_unreadable` with the path, every write is refused, and the file's bytes are unchanged.
- [x] Given two Test presses at once, then exactly one `pi mcp list` process runs; a server that never answers shows `failed` while the others show their real state; a run over 90 s is killed and shows status unavailable (timeout).
- [ ] Given an OAuth server without tokens, then its row shows Needs sign-in with `/mcp login <name>`; after that command in chat, a refreshed status shows connected; Remove with Also sign out deletes its credentials.
- [x] Given a pasted Claude Desktop config with three servers, one of which exists, then the preview shows two new and one "replaces existing"; Import with that row opted in writes all three in one write; if that server changed while the dialog was open, its tick clears and its new hash is not sent without a fresh opt-in.
- [x] Given an idle agent whose only Pi children are its enabled stdio MCP servers (launched by `npx`), when the idle timeout passes, then the reaper closes it; with any other child it is kept.
- [x] Given a codemode script that calls two MCP tools, then the chat shows both nested under the `codemode` card with titles `<server> › <tool>` and an MCP badge, live, and after reopening the agent (without output).
- [x] Given `-builtin:mcp` in Pi's global settings, then the panel shows the banner.
- [ ] Given a daemon without `mcpServers`, then the MCP Servers category is hidden.
