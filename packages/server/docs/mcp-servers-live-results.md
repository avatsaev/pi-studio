# MCP servers — live results (T2, T4, T5, T6)

Live checks of `swe/features/mcp-servers.md` § TODO(verify) against the bundled Pi **1.11.0** on Linux x64,
Node v24.23.0. None needed a model credential: **T6** (sprint-203/task-004) used a scripted OpenAI-compatible
endpoint (§ T6 setup). **T2** showed that RPC sends no lifecycle event for a reload; the `handled` ack means it is
done (§ T2). T1, T3 and T7 are out of scope for these tasks.

## Setup

- Pi: `@earendil-works/pi-coding-agent` 1.11.0 from this repo's `node_modules`, run as `./node_modules/.bin/pi`
  (the Node bundle, not the single binary).
- Throwaway Pi homes under `/tmp/mcp201/agent*`. Every command set `PI_CODING_AGENT_DIR=<tmp>/agent` (and
  `PI_OFFLINE=1`) on its own command line, never exported. This container had no `~/.pi`, no
  `~/.pi/agent/auth.json` and no `~/.pi-studio` before or after the runs (`ls` still reports ENOENT for both);
  there was no `auth.json` to copy, so no credentials entered a throwaway home.
- The working directory was `/workspace`; there is no project `.pi/mcp.json` there.
- Fixtures were throwaway files under `/tmp/mcp201/fixtures` (not committed):
  - `stdio-server.mjs [toolCount]` — minimal newline-delimited JSON-RPC MCP server. Answers `initialize`
    with protocol `2025-11-25`, `capabilities.tools: {}`, `serverInfo: {name:"mcp-live-stdio", version:"1.0.0"}`;
    `tools/list` returns `echo`/`add` for the default 2 tools, or `bulk_tool_0000`…`bulk_tool_<n-1>` for a
    larger count; `tools/call` returns a text content item; `ping` returns `{}`.
  - `http-server.mjs auth <port>` — answers every POST with HTTP 401, `WWW-Authenticate: Bearer realm="mcp-live"`,
    `Content-Type: application/json`, body `{"error":"sign in required"}`.
  - `http-server.mjs hang <port>` — accepts the request and never answers.
  - The two HTTP servers listened on `127.0.0.1:18641` (auth) and `127.0.0.1:18642` (hang).
- Sizes below are raw stdout/stderr bytes (including the trailing newline); durations are shell wall-clock
  times around the process (`date +%s%3N`), including Node startup (~150–250 ms).

## T2 — `/pi-studio-reload` in RPC mode: blocker on Pi 1.11.0

The probe used a throwaway home `/tmp/mcp203-t2-probe/agent` and working directory
`/tmp/mcp203-t2-probe/work`; it did not read or write the user's real Pi home. The command was:

```bash
cd /workspace
node /tmp/mcp203-t2-probe/probe.mjs
```

The probe spawned:

```bash
./node_modules/.bin/pi --mode rpc --offline -ns -np -nc --no-themes \
  -e /tmp/mcp203-t2-probe/reload-probe.mjs
```

with `HOME=/tmp/mcp203-t2-probe`, `PI_CODING_AGENT_DIR=/tmp/mcp203-t2-probe/agent`,
`PI_CODING_AGENT_SESSION_DIR=/tmp/mcp203-t2-probe/sessions` and `PI_OFFLINE=1` on that process only.
`reload-probe.mjs` registered `pi-studio-reload` with exactly `await ctx.reload(); return;`, and registered
`session_shutdown`/`session_start` handlers that sent RPC `notify` requests naming the event. The reload
`session_start` handler waited 2 s so commands could be sent during the reload. Before the command, the probe
changed an initially empty `mcp.json` to add a local stdio server whose one direct tool is `after_reload`.
The server and probe driver were throwaway `.mjs` files in the same `/tmp` folder.

Observed output (ids abbreviated, irrelevant `get_state.data` omitted):

```text
reload listed: true
reload ack: { "success": true, "data": { "disposition": "handled" } }
get_state during reload: { "success": true, "data": { "isStreaming": false, "isCompacting": false } }
/mcp sent during reload ack: { "success": true, "data": { "disposition": "handled" } }
/mcp sent after reload ack: { "success": true, "data": { "disposition": "handled" } }
session lifecycle raw events: []
probe notifications: [
  "probe:session_start:startup:begin",
  "probe:session_shutdown:reload",
  "probe:session_start:reload:begin",
  "probe:session_start:reload:end"
]
MCP notice during reload: "No MCP servers configured. Add them to /tmp/mcp203-t2-probe/agent/mcp.json or .pi/mcp.json."
MCP notice after reload: "added: connected, 1 tools (direct)"
extension errors: []
```

The bundled sources explain the empty raw-event list. `dist/core/agent-session.js:3202,3226` emits both lifecycle
events through the **extension runner**, not through the session's public `_emit()`. RPC forwards only
`session.subscribe(...)` events (`dist/modes/rpc/rpc-mode.js:237-245`). Therefore a transport-level wait for
`session_start {reason:"reload"}` cannot complete. The successful `handled` ack arrives after the command handler
(and thus `ctx.reload()`) has finished, but sprint-203/task-001 explicitly requires both the ack **and** that raw
event; returning on the ack alone would be an unapproved fallback.

The concurrent probe also found that `get_state` answers successfully during the delayed reload and a `/mcp`
prompt is handled immediately by the old extension runner: it reported the old empty configuration. A second
`/mcp` after the reload connected the added server. Thus MCP reload itself works, but other RPC commands are not
queued behind it.

**Verdict:** T2 does not establish the event behaviour on which sprint-203/task-001 depends. No daemon source was
changed and no ack-only implementation was substituted. Figure/todo/maintenance calls after reload were not
needed to decide this transport blocker and were not probed.

**Decision (2026-12-25, owner):** the `handled` ack alone means the reload is done. The spec and sprint-203/task-001
are changed; nothing waits for `session_start`.

### T2 — completed: figures, todos and maintenance after a reload (established in sprint-203/task-001)

The remaining T2 items were probed against the bundled Pi 1.11.0 with the command implemented
(`maintenance.ts` `RELOAD_COMMAND`, handler `await ctx.reload(); return;`). Throwaway homes under
`/tmp/mcp203t1*` again; every command set `HOME`, `PI_CODING_AGENT_DIR`, `PI_CODING_AGENT_SESSION_DIR`
and `PI_OFFLINE=1` on its own command line; the model was the same scripted OpenAI-compatible endpoint
as § T6 (prompts `CALL_FIGURE`/`CALL_TODO` make it call `show_figure`/`todo`). The process ran as the
daemon starts it: `pi --mode rpc --offline -ns -nc --provider fake --model fake-model -e <maintenance.ts>
-e <figures.ts>`, with `PI_STUDIO_FIGURES_DIR`/`PI_STUDIO_AGENT_ID` set; where the todo tool was needed,
`pi install npm:@juicesharp/rpiv-todo` had run in the throwaway agent dir first (the daemon's sync
executor's own command; ~1 s, registry.npmjs.org).

Findings, each read off the raw RPC records:

- **`get_commands` lists the hidden commands.** `pi-studio-reload`, `pi-studio-refresh-models`,
  `todos` (rpiv-todo), `llama`, `mcp`.
- **The ack means done, and nothing travels with it.** `prompt "/pi-studio-reload"` acked
  `{success:true, data:{disposition:"handled"}}` 21–23 ms after an `mcp.json` change, and the records
  between the request and the ack — and after the ack, before the next activity — were exactly none:
  no `session_start`/`session_shutdown`, no MCP notice, no `entry_appended`, no lifecycle event. So the
  reload cannot reach the timeline as rows and cannot flip the agent status; the figures/todos/
  maintenance recorders see nothing to misread.
- **The new server appears.** With `probe` (a local stdio server exposing one tool `after_reload`)
  added to `mcp.json`, a `/mcp` prompt after the reload acked `handled` and emitted one
  `extension_ui_request` notify: `probe: connected, 1 tools (codemode)`.
- **Figures after a reload.** A `show_figure` call after the reload produced the same
  `tool_execution_end` as before it — `result.details.figure` with `snapshot`/`sha256` — and the
  snapshot file was written into `figures/<agentId>/`.
- **Todos after a reload.** A `todo` call (rpiv-todo) after the reload produced the same
  `tool_execution_end` (`result.details.tasks`) and a new `rpiv-todo-state` custom entry
  (`entry_appended`); the extension's module state survived the reload (the next task id continued
  the series).
- **Maintenance after a reload.** With the trigger at 30 000 tokens, six ~6k-token turns after a
  reload shook exactly once (`pi-studio-shake` marker, `context_edit` entries, no Pi compaction) —
  the re-created extension runner behaves as at startup.
- **Caveat: a reload refused while busy still acks `handled`.** Sent during an active run (the model
  was executing a 6 s `bash`), the command acked `handled` but the reload did NOT happen; Pi emitted
  `extension_error` `command:pi-studio-reload` with "Wait for the current response to finish before
  reloading." (dist/core/agent-session.js `_tryExecuteExtensionCommand` catches the handler's error
  and still reports the command handled). The ack alone therefore cannot distinguish applied from
  refused-while-busy: a caller must not reload a claimed agent — which § Applying changes to agents
  already requires (`reloadIfChanged` only runs on unclaimed sessions).
- **A process without the command.** `/pi-studio-reload` on a process that does not list it acked
  `started` — it became a real model turn. This is why `reloadResources` asks `get_commands` first,
  exactly like `reloadModels`.

All of the above is pinned by committed tests: `agent/providers/pi/reload-resources.pi.test.ts` (the
reload's silence, the `/mcp` listing, figures and todos after the reload, through
`PiAgentSession.reloadResources`) and `agent/providers/pi/builtin-extensions/maintenance.pi.test.ts`
("keeps shaking after the hidden reload command rebuilt the extension runner"; the ack and the empty
session).

### T2 — re-established for sprint-203/task-002 (the ack means done, against the real `maintenance.ts`)

The fact task-002's tracker rests on — the `handled` ack arrives after `ctx.reload()` finished, and
the changed `mcp.json` is live at that moment — was re-run on 2026-12-26 against the bundled Pi
1.11.0, this time loading the daemon's real built-in extensions exactly as a spawned session does.
Throwaway home `/tmp/mcp203t2b/{home,agent,work,sessions,figures}`; every env var
(`HOME`, `PI_CODING_AGENT_DIR`, `PI_CODING_AGENT_SESSION_DIR`, `PI_OFFLINE`, `PI_STUDIO_FIGURES_DIR`,
`PI_STUDIO_AGENT_ID`) set on the process only. The command (from `/workspace`):

```bash
timeout 90 node /tmp/mcp203t2b/probe.mjs   # probe and fixtures are throwaway files under /tmp/mcp203t2b
```

The probe spawned:

```bash
/workspace/node_modules/.bin/pi --mode rpc --offline -ns -np -nc --no-themes \
  -e packages/server/src/agent/providers/pi/builtin-extensions/maintenance.ts \
  -e packages/server/src/agent/providers/pi/builtin-extensions/figures.ts
```

with `<agentDir>/mcp.json` holding one stdio server `before` (a minimal newline-delimited JSON-RPC
MCP server exposing one tool); then it added a second stdio server `after` to `mcp.json` (the daemon
write's effect), sent `prompt "/pi-studio-reload"`, and then `prompt "/mcp"`. Observed:

```text
reload command listed: true        # get_commands lists pi-studio-reload
reload ack: "handled"
/mcp ack: "handled"
extension ui request (the /mcp answer):
  "before: connected, 1 tools (codemode)
   after: connected, 1 tools (codemode)"
event kinds seen: ["extension_ui_request"]   # the reload itself emitted nothing
```

So the ack of `/pi-studio-reload` means the reload is done: the very next `/mcp` shows the added
server `connected` with its tool. No model credential was involved (`/mcp` and `/pi-studio-reload`
are extension-handled and never reach a model; the process had none configured). This matches the
findings above; nothing was blocked.

## T4 — `pi mcp list --json` on Pi 1.11.0

Every run used:

```bash
cd /workspace
PI_CODING_AGENT_DIR=/tmp/mcp201/agent PI_OFFLINE=1 ./node_modules/.bin/pi mcp list --json
```

stderr was empty (0 bytes) in every run below.

| Run | `mcp.json` | Exit | stdout bytes | Duration | `state` values seen |
|---|---|---:|---:|---:|---|
| No file | absent | 0 | 36 | 277 ms | — (`servers: []`) |
| Valid servers | `local` + disabled `off` | 0 | 619 | 202 ms | `connected`, `disabled` |
| One invalid entry | `legacy_sse` (`type:"sse"`) | 1 | 163 | 186 ms | — (`servers: []`; message in `errors`) |
| One hang (default timeout) | `hang` (HTTP) | 1 | 343 | 60 182 ms | `failed` |
| One needs-auth | `needs_auth` (HTTP 401) | 1 | 299 | 204 ms | `needs-auth` |
| Many tools | `many` (stdio, 1 000 tools) | 0 | 26 319 | 212 ms | `connected` |
| Mixed (D25) | `local`, `off`, `legacy_sse`, `needs_auth`, `hang` (`timeout: 2`) | 1 | 1 311 | 2 187 ms | `connected`, `disabled`, `needs-auth`, `failed` |

### 1 — No `mcp.json`

Command run in the empty `/tmp/mcp201/agent` directory (exit 0, 36 bytes, 277 ms):

```json
{
  "servers": [],
  "errors": []
}
```

### 2 — Valid servers (one connected stdio server, one disabled)

`mcp.json`:

```json
{
  "mcpServers": {
    "local": {
      "command": "node",
      "args": ["/tmp/mcp201/fixtures/stdio-server.mjs", "2"]
    },
    "off": {
      "command": "node",
      "args": ["/tmp/mcp201/fixtures/stdio-server.mjs", "2"],
      "enabled": false
    }
  }
}
```

Exit 0, 619 bytes, 202 ms, stderr empty:

```json
{
  "servers": [
    {
      "name": "local",
      "scope": "global",
      "source": "/tmp/mcp201/agent/mcp.json",
      "enabled": true,
      "exposure": "codemode",
      "transport": "node /tmp/mcp201/fixtures/stdio-server.mjs 2",
      "state": "connected",
      "tools": [
        "echo",
        "add"
      ]
    },
    {
      "name": "off",
      "scope": "global",
      "source": "/tmp/mcp201/agent/mcp.json",
      "enabled": false,
      "exposure": "codemode",
      "transport": "node /tmp/mcp201/fixtures/stdio-server.mjs 2",
      "state": "disabled",
      "tools": []
    }
  ],
  "errors": []
}
```

### 3 — One invalid entry

`mcp.json`:

```json
{
  "mcpServers": {
    "legacy_sse": {
      "type": "sse",
      "url": "http://127.0.0.1:18641/mcp"
    }
  }
}
```

Exit 1, 163 bytes, 186 ms, stderr empty. The invalid entry is reported under `errors`, not `servers`:

```json
{
  "servers": [],
  "errors": [
    "/tmp/mcp201/agent/mcp.json: server \"legacy_sse\": legacy SSE transport is not supported; use the streamable HTTP URL"
  ]
}
```

### 4 — One hang (default timeout)

`mcp.json`:

```json
{
  "mcpServers": {
    "hang": {
      "url": "http://127.0.0.1:18642/mcp"
    }
  }
}
```

Exit 1, 343 bytes, **60 182 ms** measured wall clock (the row's connect timeout is Pi's default 60 s),
stderr empty:

```json
{
  "servers": [
    {
      "name": "hang",
      "scope": "global",
      "source": "/tmp/mcp201/agent/mcp.json",
      "enabled": true,
      "exposure": "codemode",
      "transport": "http://127.0.0.1:18642/mcp",
      "state": "failed",
      "tools": [],
      "error": "MCP request timed out after 60000ms"
    }
  ],
  "errors": []
}
```

### 5 — One needs-auth server (HTTP 401)

`mcp.json`:

```json
{
  "mcpServers": {
    "needs_auth": {
      "url": "http://127.0.0.1:18641/mcp"
    }
  }
}
```

Exit 1, 299 bytes, 204 ms, stderr empty. No `error` field is emitted for `needs-auth`:

```json
{
  "servers": [
    {
      "name": "needs_auth",
      "scope": "global",
      "source": "/tmp/mcp201/agent/mcp.json",
      "enabled": true,
      "exposure": "codemode",
      "transport": "http://127.0.0.1:18641/mcp",
      "state": "needs-auth",
      "tools": []
    }
  ],
  "errors": []
}
```

`pi mcp list --json` created `<agentDir>/mcp-auth.json` while connecting this OAuth-capable URL: 2 bytes
`{}`, mode 0600 (verified in a fresh agent directory: `mcp.json` alone before, `mcp-auth.json` `{}` + `mcp.json`
after). The stdio-only valid run above created no `mcp-auth.json`.

### 6 — Server with many tools (1 000 tools)

`mcp.json`:

```json
{
  "mcpServers": {
    "many": {
      "command": "node",
      "args": ["/tmp/mcp201/fixtures/stdio-server.mjs", "1000"]
    }
  }
}
```

Exit 0, **26 319 bytes**, 1 016 lines, sha256 `39d53cd675c19a2f2f5fd3f4b61760e56751733a94daf4e906a91902a0e9ff87`,
212 ms, stderr empty. The exact JSON has `tools: ["bulk_tool_0000", …, "bulk_tool_0999"]` (1 000 entries;
26 319 bytes of pretty-printed JSON). First and last lines of the output:

```json
{
  "servers": [
    {
      "name": "many",
      "scope": "global",
      "source": "/tmp/mcp201/agent/mcp.json",
      "enabled": true,
      "exposure": "codemode",
      "transport": "node /tmp/mcp201/fixtures/stdio-server.mjs 1000",
      "state": "connected",
      "tools": [
        "bulk_tool_0000",
        "bulk_tool_0001",
        "bulk_tool_0002",
        "bulk_tool_0003",
        "bulk_tool_0004",
        "bulk_tool_0005",
        "bulk_tool_0006",
        "bulk_tool_0007",
        "bulk_tool_0008",
        … 990 more names …
        "bulk_tool_0993",
        "bulk_tool_0994",
        "bulk_tool_0995",
        "bulk_tool_0996",
        "bulk_tool_0997",
        "bulk_tool_0998",
        "bulk_tool_0999"
      ]
    }
  ],
  "errors": []
}
```

### 7 — Mixed run: hanging server beside the others (D25)

`mcp.json` (hang given `timeout: 2` so this run is short):

```json
{
  "mcpServers": {
    "local": {
      "command": "node",
      "args": ["/tmp/mcp201/fixtures/stdio-server.mjs", "2"]
    },
    "off": {
      "command": "node",
      "args": ["/tmp/mcp201/fixtures/stdio-server.mjs", "2"],
      "enabled": false
    },
    "legacy_sse": {
      "type": "sse",
      "url": "http://127.0.0.1:18641/mcp"
    },
    "needs_auth": {
      "url": "http://127.0.0.1:18641/mcp"
    },
    "hang": {
      "url": "http://127.0.0.1:18642/mcp",
      "timeout": 2
    }
  }
}
```

Exit 1, 1 311 bytes, 2 187 ms (the 2 s hang timeout plus process overhead), stderr empty:

```json
{
  "servers": [
    {
      "name": "local",
      "scope": "global",
      "source": "/tmp/mcp201/agent/mcp.json",
      "enabled": true,
      "exposure": "codemode",
      "transport": "node /tmp/mcp201/fixtures/stdio-server.mjs 2",
      "state": "connected",
      "tools": [
        "echo",
        "add"
      ]
    },
    {
      "name": "off",
      "scope": "global",
      "source": "/tmp/mcp201/agent/mcp.json",
      "enabled": false,
      "exposure": "codemode",
      "transport": "node /tmp/mcp201/fixtures/stdio-server.mjs 2",
      "state": "disabled",
      "tools": []
    },
    {
      "name": "needs_auth",
      "scope": "global",
      "source": "/tmp/mcp201/agent/mcp.json",
      "enabled": true,
      "exposure": "codemode",
      "transport": "http://127.0.0.1:18641/mcp",
      "state": "needs-auth",
      "tools": []
    },
    {
      "name": "hang",
      "scope": "global",
      "source": "/tmp/mcp201/agent/mcp.json",
      "enabled": true,
      "exposure": "codemode",
      "transport": "http://127.0.0.1:18642/mcp",
      "state": "failed",
      "tools": [],
      "error": "MCP request timed out after 2000ms"
    }
  ],
  "errors": [
    "/tmp/mcp201/agent/mcp.json: server \"legacy_sse\": legacy SSE transport is not supported; use the streamable HTTP URL"
  ]
}
```

### T4 verdicts

- **Shape:** matches the spec — top-level `{servers, errors}`; each server has `name`, `scope`, `source`,
  `enabled`, `exposure`, `transport`, `state`, `tools`, with `error` only on `failed`; invalid entries are in
  `errors` and omitted from `servers`.
- **`state` values seen:** `connected`, `disabled`, `needs-auth`, `failed`. `list` awaits every enabled server
  before printing, so `connecting` did not appear; `disconnected` and `closed` did not appear either.
- **Exit codes:** 0 only when there are no `errors` and every enabled server is `connected` (no file, valid,
  many tools); 1 for an invalid entry, `needs-auth`, `failed`, or any mix of those.
- **Hang row duration:** a hanging HTTP server is `failed` with `error: "MCP request timed out after <timeout>ms"`
  after the entry's `timeout` (default 60 s: measured 60 182 ms wall; `timeout: 2`: whole mixed run 2 187 ms).
  Other servers still reported their real states, but the run as a whole waits for the slowest server.
- **Output size:** 1 000 tools produced 26 319 bytes of pretty-printed JSON (well under the 1 MiB cap).
- **Side effect:** listing an enabled OAuth-capable HTTP server creates `<agentDir>/mcp-auth.json` (`{}`, 2
  bytes, 0600) if it is missing; stdio-only lists do not.

## T5 — `pi mcp logout` on Pi 1.11.0

Throwaway home `/tmp/mcp201/agent-t5` initially held only this `mcp.json` (no `mcp-auth.json`):

```json
{
  "mcpServers": {
    "needs_auth": {
      "url": "http://127.0.0.1:18641/mcp"
    }
  }
}
```

### 1 — Server without stored credentials

```bash
cd /workspace
PI_CODING_AGENT_DIR=/tmp/mcp201/agent-t5 PI_OFFLINE=1 ./node_modules/.bin/pi mcp logout needs_auth
```

- **Exit code:** 0
- **stdout (51 bytes):** `No stored credentials for MCP server "needs_auth".`
- **stderr:** empty (0 bytes)
- **Files after:** `<agentDir>/mcp-auth.json` was created as `{}` (2 bytes, mode 0600) even though nothing was
  removed; `mcp.json` unchanged.

### 2 — Unknown server name

Run in a fresh copy of the same directory with no `mcp-auth.json`:

```bash
cd /workspace
PI_CODING_AGENT_DIR=/tmp/mcp201/agent-t5-unknown PI_OFFLINE=1 ./node_modules/.bin/pi mcp logout unknown_server
```

- **Exit code:** 1
- **stdout:** empty (0 bytes)
- **stderr (62 bytes):** `No MCP server named "unknown_server". Configured: needs_auth.`
- **Files after:** still only `mcp.json` (no `mcp-auth.json` created).

### Extra — stdio server

`pi mcp logout local` on a stdio server exits 1 and writes to stderr (93 bytes):
`MCP server "local" does not use OAuth. Only HTTP servers without an Authorization header do.`
(consistent with P8: only HTTP URLs without an `Authorization` header are OAuth-capable).

### T5 verdict

`pi mcp logout <name>` succeeds with exit 0 when no credentials are stored, printing
`No stored credentials for MCP server "<name>".` to stdout, and still creates/initializes `mcp-auth.json`
(`{}`, 0600) if missing. An unknown name exits 1 and prints `No MCP server named "<name>". Configured: <names>.`
to stderr.

## Re-check for sprint-204/task-001 (2026-12-25, Pi 1.11.0)

The pure view/form/import modules rely on T4's status snapshot shape/states and on T5/P8's
OAuth sign-out eligibility. Re-established with the bundled `./node_modules/.bin/pi` (Node bundle,
not the single binary) in throwaway `PI_CODING_AGENT_DIR` directories under `/tmp/mcp204`, with the
same minimal stdio MCP fixture and a local HTTP server answering 401 on `127.0.0.1:18741`.
Commands were run from `/workspace` with `PI_OFFLINE=1` on each command line (never exported).

`/tmp/mcp204/agent/mcp.json` held a connected stdio server `local`, a disabled `off`, and a bare
HTTP `remote_bare` (`http://127.0.0.1:18741/mcp`):

```bash
PI_CODING_AGENT_DIR=/tmp/mcp204/agent PI_OFFLINE=1 ./node_modules/.bin/pi mcp list --json
```

- Exit 1; `servers` had `local` (`state:"connected"`, `tools:["echo","add"]`), `off`
  (`state:"disabled"`, `tools:[]`) and `remote_bare` (`state:"needs-auth"`, `tools:[]`);
  `errors: []`. `<agentDir>/mcp-auth.json` was created (`{}`, 2 bytes, mode 0600); `mcp.json`
  stayed mode 0644 and unchanged. This matches T4 and the status snapshot mapping (`connected`,
  `disabled`, `needs-auth`; no `error` on `needs-auth`).

`/tmp/mcp204/invalid/mcp.json` held only `legacy: {type:"sse", url:"http://127.0.0.1:18741/mcp"}`:

```bash
PI_CODING_AGENT_DIR=/tmp/mcp204/invalid PI_OFFLINE=1 ./node_modules/.bin/pi mcp list --json
```

- Exit 1; `servers: []`, `errors: ["/tmp/mcp204/invalid/mcp.json: server \"legacy\": legacy SSE
  transport is not supported; use the streamable HTTP URL"]`. Confirms invalid entries are omitted
  from `servers` and listed in `configErrors`.

Sign-out eligibility (P8), each in its own throwaway directory (no `mcp-auth.json`):

```bash
# bare HTTP server, no stored credentials
PI_CODING_AGENT_DIR=/tmp/mcp204/logout PI_OFFLINE=1 ./node_modules/.bin/pi mcp logout remote_bare
# unknown name
PI_CODING_AGENT_DIR=/tmp/mcp204/logout PI_OFFLINE=1 ./node_modules/.bin/pi mcp logout unknown
# HTTP with an Authorization header
PI_CODING_AGENT_DIR=/tmp/mcp204/header PI_OFFLINE=1 ./node_modules/.bin/pi mcp logout remote_header
# HTTP with auth.provider
PI_CODING_AGENT_DIR=/tmp/mcp204/provider PI_OFFLINE=1 ./node_modules/.bin/pi mcp logout remote_provider
```

- `remote_bare`: exit 0, stdout `No stored credentials for MCP server "remote_bare".`, and
  `mcp-auth.json` created (`{}`, 0600).
- `unknown`: exit 1, stdout empty, stderr `No MCP server named "unknown". Configured: remote_bare.`
- `remote_header`: exit 1, stderr `MCP server "remote_header" does not use OAuth. Only HTTP
  servers without an Authorization header do.` (no `mcp-auth.json` created).
- `remote_provider`: exit 1, stderr `MCP server "remote_provider" uses the credentials of provider
  "openai". Run "pi auth logout openai".` (no `mcp-auth.json` created).

This confirms P8: only a bare HTTP URL (no `Authorization` header, no `auth.provider`) is
OAuth-capable and can be signed out with `pi mcp logout`; the pure `mcpSignOutOffered` rule follows
it. The task's import/form/view modules do not depend on T2 or T6 (both need a model call and stayed
unchecked here).

## Re-check for sprint-204/task-002 (2026-12-25, Pi 1.11.0)

The panel depends on T4's status states and T5/P8's sign-out behavior, not on T2 or T6. Re-ran those
facts with the bundled `./node_modules/.bin/pi` (Node bundle, not the single binary) from
`/workspace`. The throwaway root was `/tmp/mcp204p`; every Pi command had its own
`PI_CODING_AGENT_DIR` and `PI_OFFLINE=1`. A minimal newline-delimited stdio fixture
(`/tmp/mcp204p/server.mjs`) answered `initialize`/`tools/list` with one `echo` tool.
`node /tmp/mcp204p/http.mjs` answered HTTP 401 with a Bearer challenge on `127.0.0.1:18743`.

`agent/mcp.json` contained a connected stdio `local` and a disabled stdio `off`:

```bash
PI_CODING_AGENT_DIR=/tmp/mcp204p/agent PI_OFFLINE=1 ./node_modules/.bin/pi mcp list --json
```

- Exit 0, stderr empty; `errors: []`. `local`: `state:"connected"`, `tools:["echo"]`; `off`:
  `state:"disabled"`, `tools:[]`. `mcp.json` unchanged.

`agent2/mcp.json` held only a bare HTTP `remote` (`http://127.0.0.1:18743/mcp`), listed while the
401 server ran:

```bash
PI_CODING_AGENT_DIR=/tmp/mcp204p/agent2 PI_OFFLINE=1 ./node_modules/.bin/pi mcp list --json
```

- Exit 1, stderr empty; `remote`: `state:"needs-auth"`, `tools:[]`, `errors: []` (no `error` field
  on `needs-auth`), and `<agentDir>/mcp-auth.json` was created as `{}` with mode 0600. These are the
  chips and expanded tool/error/login-hint states the panel renders (T4).

Sign-out probes (each in its own throwaway agent directory, with no `mcp-auth.json` beforehand):

```bash
PI_CODING_AGENT_DIR=/tmp/mcp204p/logout PI_OFFLINE=1 ./node_modules/.bin/pi mcp logout remote
PI_CODING_AGENT_DIR=/tmp/mcp204p/logout PI_OFFLINE=1 ./node_modules/.bin/pi mcp logout unknown
PI_CODING_AGENT_DIR=/tmp/mcp204p/header PI_OFFLINE=1 ./node_modules/.bin/pi mcp logout remote
PI_CODING_AGENT_DIR=/tmp/mcp204p/provider PI_OFFLINE=1 ./node_modules/.bin/pi mcp logout remote
```

- Bare HTTP `remote`: exit 0, stdout `No stored credentials for MCP server "remote".`, stderr
  empty; `mcp-auth.json` created as `{}` with mode 0600.
- Unknown name: exit 1, stdout empty, stderr `No MCP server named "unknown". Configured: remote.`
- HTTP with an `Authorization` header: exit 1, stderr `MCP server "remote" does not use OAuth. Only
  HTTP servers without an Authorization header do.`
- HTTP with `auth.provider: "openai"`: exit 1, stderr `MCP server "remote" uses the credentials of
  provider "openai". Run "pi auth logout openai".`

These results confirm the panel's P8 menu / "Also sign out" eligibility and the
remove-with-sign-out behavior (T5). For the header switch's absent-key state, Pi's
`dist/extensions/mcp/config.js` comment `The top-level autoEnableCodemode (default true)` and
`dist/extensions/mcp/index.js`'s `let autoEnableCodemode = true;` show an absent key is Pi's
on default; the panel therefore displays an absent key as on and writes an explicit boolean when
toggled.

## Re-check for sprint-204/task-003 (2026-12-25, Pi 1.11.0)

Task-003's form and Paste-JSON dialogs build entries in Pi's own `mcp.json` shape and rely on the
Zod mirror matching what Pi accepts (a T4-adjacent fact: entries the mirror passes must not be
refused by `pi mcp list`). Established with the bundled `./node_modules/.bin/pi` from `/workspace`
in the throwaway home `/tmp/mcp204t3/agent` (own `PI_CODING_AGENT_DIR`, `PI_OFFLINE=1`; no real
home touched). `agent/mcp.json` held three entries written exactly as the form/import build them:

- `form_stdio` (the add form's every stdio field): `command:"node"`, `args` (two), `cwd`, `env`
  with a `${GITHUB_TOKEN}` reference and a literal, `description`, `exposure:"codemode-deferred"`
  (the alias), `timeout:30`, `protocol:"2026-07-28"`, `toolExposure:{"echo":"direct"}`,
  `enabled:false` (an edit of a disabled entry keeps the key).
- `form_http` (the HTTP form fields): `url` (https), `headers` with a `Bearer ${TOKEN}` reference,
  `auth:{provider:"openai"}` and an `oauth` block (`clientId`, `clientRegistration:"dcr"`,
  `callbackPort`) — the block a form edit must keep untouched.
- `imported` (a Paste-JSON row): bare `url` + `timeout:45`, plus the doc's untouched
  `$schema` top-level key.

```bash
PI_CODING_AGENT_DIR=/tmp/mcp204t3/agent PI_OFFLINE=1 ./node_modules/.bin/pi mcp list --json
```

- Exit 1 only because the two enabled HTTP servers could not connect (`fetch failed` / an unset
  header reference), i.e. every entry was **accepted**: `errors: []`, no config errors, all three
  servers listed with their real transport. `form_stdio` reported `state:"disabled"` without a
  connect attempt; `form_http` reported `authProvider:"openai"`; `imported` tried its URL.
- Pi resolved the alias `codemode-deferred` to its canonical `codemode` in the listing — the
  panel stores what was written and Pi canonicalizes at load; no design change.
- `mcp.json` was unchanged by the run (`pi mcp list` only reads the config; `mcp-auth.json` was
  created as `{}`, 0600, because an enabled HTTP URL was listed).

This confirms the mirror's shape for everything the dialogs send (transport fields, exposure alias,
`toolExposure`, `protocol`, `timeout`, `auth.provider`, `oauth` client fields, `enabled:false`), so
the dialogs do not contradict the design. T2 and T6 remain out of scope for these dialogs.

## T6 — live codemode `tool_execution_*` events and `nestedCalls` (established in sprint-203/task-004)

### Setup (no model credential needed)

The model itself is scripted: `models.json` in the throwaway home registers provider `fakeprov` pointing at a
local HTTP server that speaks the OpenAI chat-completions SSE wire (`api: "openai-completions"`, `apiKey:
"local-dummy"`, one chat model `fake`). The server answers turn 1 with one tool call and turn 2 with plain text,
so a whole agent turn runs without any provider key. Fixtures were throwaway files under `/tmp/mcp203`
(not committed):

- `fixtures/fake-openai.mjs <port>` (listened on `127.0.0.1:18901`) — turn 1 streams a `tool_calls` delta for
  `codemode` (or, `SCENARIO=direct`, for the MCP tool itself); turn 2 streams text. Ends each response with a
  usage-only chunk and `data: [DONE]`.
- `fixtures/stdio-server.mjs [initDelayMs]` — the T4 stdio server, plus a `big` tool (echoes the payload
  length) and, with a delay argument, a slow `initialize` (pending-namespace probe). `boom` returns
  `isError: true` with text `boom failed on purpose`.
- `fixtures/rpc-driver.mjs <pi> <out> <message> <pi args…>` — spawns `pi --mode rpc`, sends one `prompt`, writes
  every stdout record to `<out>` until `agent_settled`.
- Agent dirs `/tmp/mcp203/agent` (and `agent-slow` with the delayed server as `slow`) held `models.json` and
  `mcp.json` (`demo` → `fixtures/stdio-server.mjs`). Every command set `PI_CODING_AGENT_DIR` and `PI_OFFLINE=1`
  on its own command line; nothing under `~/.pi` or `~/.pi-studio` was touched.

Run (the codemode turn):

```bash
cd /workspace
node /tmp/mcp203/fixtures/rpc-driver.mjs ./node_modules/.bin/pi /tmp/mcp203/rpc-records.jsonl \
  "call the demo tools" --mode rpc --tools +codemode --model fakeprov/fake \
  --session-dir /tmp/mcp203/sessions
```

The model's script made four nested calls: `bash` (streams partial output), `mcp__demo__echo` (ok),
`mcp__demo__boom` (error) and `mcp__demo__big` with a 9 000-character argument (over Pi's 8 KiB per-call
argument limit).

### Findings

- **Model-issued call: no `parentToolCallId`.** `tool_execution_start|update|end` for `call_codemode_1`
  (`codemode`) carry no `parentToolCallId` field at all.
- **Nested calls: `parentToolCallId` on every `tool_execution_*` event.** Verified on the wire for start,
  update and end (the `bash` child streamed four `tool_execution_update` records — each carries
  `parentToolCallId: "call_codemode_1"` alongside `toolCallId: "call_codemode_1/1"`):

  ```json
  {"type":"tool_execution_start","toolCallId":"call_codemode_1/2","toolName":"mcp__demo__echo",
   "args":{"text":"hello nested"},"parentToolCallId":"call_codemode_1"}
  ```

- **Nested id shape:** `<calling id>/<n>`, counting from 1 per calling call
  (`call_codemode_1/1` … `call_codemode_1/4`).
- **`nestedCalls` on the calling tool's result message** (read back from the session file Pi wrote):

  ```json
  {"calls":[
    {"id":"call_codemode_1/1","name":"bash","status":"ok","durationMs":1210},
    {"id":"call_codemode_1/2","name":"mcp__demo__echo","status":"ok","arguments":{"text":"hello nested"},"durationMs":3},
    {"id":"call_codemode_1/3","name":"mcp__demo__boom","status":"error","arguments":{},"durationMs":1,"error":"boom failed on purpose"},
    {"id":"call_codemode_1/4","name":"mcp__demo__big","status":"ok","argumentsBytes":9014,"durationMs":1}],
   "complete":false}
  ```

  Arguments over the 8 KiB per-call limit are omitted with `argumentsBytes` (9 014 here); the record then has
  `complete: false`. No nested results are recorded anywhere — the error text is the only failure detail.
- **Pending namespace** (second run, `mcp.json` naming `slow` — the same server with a 5 000 ms `initialize`
  delay): while the server connects, no nested `tool_execution_*` events are emitted; the script's pending call
  shows only inside the *calling* tool's own `tool_execution_update` partial `details.calls` as
  `{"id":"call_codemode_1/?","name":"mcp__slow__echo","args":"{\"text\":\"waited for it\"}","status":"running"}`
  — the `?` id marking a call whose real id Pi has not assigned yet. Once the server connected, the normal
  nested `start`/`end` records arrived (`call_codemode_1/1`, `parentToolCallId` set) and the record
  (`nestedCalls`) was `complete: true` with `durationMs: 2` — the wait is not counted as the nested call's
  duration.
- **Direct call of a codemode-only MCP tool** (`SCENARIO=direct`: the model calls `mcp__demo__echo` directly
  while codemode is active): one ordinary model-issued `tool_execution_start`/`end` pair with
  `isError: true` and the text `Tool mcp__demo__echo is not available as a direct tool call: call it from a
  codemode script, as await tools.mcp__demo__echo(args)` — the spec's 1.11.0 behaviour, no design change.
- **Cross-check in Pi's own source:** `dist/core/nested-tool-calls.js` assigns `${callerId}/${n}` and emits
  `parentToolCallId: callerId` on all three event kinds; `dist/extensions/codemode/tool.js` runs scripts'
  calls through it.

### T6 verdict

Exactly what the spec's § Timeline and § Ground truth assume: nested live events carry `parentToolCallId`, the
model-issued call carries none, nested ids are `<calling id>/<n>`, and the session file's `nestedCalls` keeps
name/arguments/status/error but never results, with oversized arguments replaced by `argumentsBytes` and
`complete: false`. No fallback needed: the daemon maps `parentToolCallId` → `tool_call.parentCallId` directly.

## Reaper matcher — source facts for sprint-203/task-003 (not a live proof)

The reaper's `hasBlockingChildProcesses` (sprint-203/task-003) rests on the design's premise that Pi
starts every enabled stdio server in every Pi process, as a **direct child** whose argv begins as
`command` + `args` (the OS's shebang handling may wrap it). Established from the bundled Pi 1.11.0's
dist sources, not probed live — the live check of the matcher itself is T3 (sprint-205/task-002):

- `dist/extensions/mcp/runtime.js` `createDefaultTransport`: for a stdio entry it builds
  `new StdioTransport({ command: expandHome(config.command), args: config.args?.map(expandHome), cwd, env, stderr: "pipe" })`
  — one spawned process per enabled entry, a child of the `pi` process, with the entry's command and
  args as the argv. HTTP entries spawn nothing.
- `expandHome` (same file) expands `~` and a leading `~/` (and `~\\` on Windows) against `homedir()`
  in **both** `command` and each arg — the daemon's `matchesMcpEntry` expands the same entries the
  same way before matching, so raw `mcp.json` values and the child's argv agree.
- `dist/extensions/mcp/runtime.js` `McpServerConnection`: one connection per entry, reconnected lazily
  — a server that crashed leaves no child behind, a connected one holds one for the process's lifetime.

Consequence for the matcher: the direct child's argv is `[command, …args]` as configured, except where
the OS or the command itself replaces the head — `npx`/shebang scripts show up as
`<interpreter> <resolved script> …args`, and `uvx <tool>` execs into `<python> <resolved tool> …args`
(the shape the task's matcher criteria pin). The matcher's tail rule covers all three.

## Not checked here

- The codemode turn above ran against a **scripted** model, so nothing here says anything about how a real
  model paces its calls — only about the wire records Pi emits for the calls it does make.

## Sprint 205 close attempt — 2026-12-30 (Linux x64)

**Built, partially live-verified; not an unconditional acceptance close.** This section supersedes the
opening paragraph's “T1, T3 … out of scope” for this run only. No product code changed. Evidence artifacts
are in the delivered `out/205-*` files; scripts are also retained in `out/` (their `/tmp` paths describe
this run, not installed product requirements). Node v24.23.0, bundled Pi 1.11.0.

### Isolation and gates

- `npm ci`: exit 0 (`205-npm-ci.log`). Started the required dev daemon/UI, waited for :6767/:5173;
  dev HOME `/tmp/mcp205-dev`, state `/tmp/mcp205-dev/state`. Its answers are **not** acceptance evidence.
- Stopped only that dev daemon (PID 1647), then ran `node packages/server/dist/daemon/main.js` with
  `HOME=/tmp/mcp205-home`, `PI_STUDIO_HOME=/tmp/mcp205-state`, autosync/managed Python/update checks off,
  `PI_OFFLINE=1`, idle timeout `0.02` minutes and allowed origin `http://localhost:5173`.
  `205-production-daemon.log` records provider **pi**, PID 1955, isolated home, listening and recovery.
  Browser used exactly `http://localhost:5173`, forwarding to this production daemon. No user's daemon
  was restarted. No model key, Docker, Mac or external model/OAuth service was available. The review rerun below
  uses a local scripted model endpoint; lack of a key does not block deterministic Pi tool checks.
- npm build/typecheck/lint/test gates: **inherited pass**, user-provided `gate` job on merged code;
  487 files / 7716 tests, **bootstrap.test.ts excluded** (`205-inherited-gate-result.md`). Not rerun:
  this task changes documentation only, per the requested gate policy. This is not a claim that the
  unexcluded `npm test` ran here. `build:server` (dev startup) and `build:cli` ran to prepare live artifacts.
- Scoped `npx oxfmt --check` on all five changed Markdown files: **not checked**: formatter reports
  “Expected at least one target file. All matched files may have been excluded by ignore rules.”
  Retrying with `--ignore-path /dev/null` gave the same result (`205-format-check.log`); no format pass claimed.
  `git diff --check`: pass (`205-diff-check.log`). No TypeScript, CSS or runtime changes.
- `cargo xtask ci`: **not run**, attempted command exited 127, `cargo: not found`
  (`205-desktop-gate.log`). `cargo fmt --all`: **not run**, same missing toolchain. Native desktop:
  **not run**, no desktop runtime. Thus the all-gates task checkbox remains open.
- `npm run build:binary -- --target linux-x64 --out-dir /tmp/mcp205-binary`: exit 0
  (`205-binary-build.log`); `npm run test:binary -- /tmp/mcp205-binary/pi-studio-0.3.22-linux-x64`:
  exit 0 (`205-binary-smoke.log`). Its mock turn proves only the smoke contract, not MCP/Pi tool calls.

### T1 and T3

- **T1 — seen.** With this built executable and isolated HOME/state,
  `pi-studio __pi mcp list --json` exited 0 and listed global `baseline`, connected, tool `echo`
  (`205-T1.json`, empty `205-T1.stderr`). Local newline JSON-RPC fixture `mcp205-server.mjs`
  answered initialize/tools/list; **real bundled Pi**, not a mock daemon, made that connection.
- **T3 — not seen in full (partial Linux proof).** `205-T3.log` records real Pi agent
  `585b077b-d6d8-4c87-b21f-a9fb32b13af3`, direct node children and an npx startup child; after 75 s
  stats refused “has no live session”. Daemon log records its idle close. Follow-up
  `205-T3-confirm.log` captures Pi PID 6541 with four node children and PID 6574's actual NUL argv
  `npm exec @modelcontextprotocol/server-filesystem /tmp/mcp205-home`; after 75 s the newly created
  agent also has no live session. With multiple short-lived Pi processes, that follow-up PID capture
  is not uniquely tied to its newly created agent: it is corroboration, not a complete per-agent
  lifecycle proof. `205-npx-install.log` records real npm install exit 0; real Pi list subsequently
  reports `via-npx` connected with 18 tools. **Correction:** the original shell script execs node,
  so its connected status did not prove the shebang matcher. That original shebang claim is withdrawn.
  The review rerun below separately proves an identifiable shebang-only child and runs both negative
  controls using real Pi. **Not run:** uvx (not installed; Python registry unavailable), Docker
  (not installed), macOS (no Mac). T3 stays open for those matrix cells. An early harness attempt
  omitted `config.provider` and created a mock agent: that attempt is explicitly excluded from proof.

### Acceptance criteria (whole-criterion verdicts)

“Not seen” can include useful partial observations; no test fixture is substituted for Pi behaviour.

| # | Verdict | Evidence / remaining condition |
|---|---|---|
| 1 | **not seen** | Browser form added `browser-added`; `205-form-save-mcp.json` retains baseline unknown field, root unknown field and `$schema`, mode 0600; `205-form-saved.png`. Built Pi's later hand-run list shows it connected (`205-after-browser-pi-list.json`; exit 1 is baseline's deliberately unresolved env reference). Native desktop on a remote host not run. |
| 2 | **seen** | Review rerun: real Pi, scripted local model, same live session accepts idle-add, busy-turn add and hand edit; next prompts execute the respective MCP tools successfully. Browser saves and file reads in `205R-ac2-10.log`, `205R-added-mcp.json`, `205R-during-mcp.json`, `205R-hand-edit-mcp.json`; daemon PID 11653 reused through all three turns. See rerun details below. |
| 3 | **not seen** | Real daemon list redacts literal env SECRET to `{kind:"set"}`, retains `${PROOF_REF}` reference (`205-acceptance.log`); successful browser edit keeps secret and changes description (`205-secret-and-import.log`, `205-secret-confirmed-mcp.json`). HTTP headers and all reference forms not exercised in this run. The first “secret-save” in `205-acceptance.log` was actually stale, NOT a successful preservation proof; the later confirmed save is the evidence. |
| 4 | **seen** | External disk description retained after form Save, stale toast and current description visible (`205-stale.png`, `205-stale-save-mcp.json`, daemon save outcome stale). Import from another browser reached second open panel (`205-acceptance.log`); SDK patch also reached open import preview (`205-secret-and-import.log`). |
| 5 | **seen** | Damaged bytes `{broken-proof`: browser shows path/error and disables writes (`205-damaged.png`); valid save/patch/remove/import/set-options/sign-out requests all return config_unreadable, bytes checked after each (`205-damaged-rpcs.log`). Earlier malformed save returned invalid, not proof of this criterion. |
| 6 | **seen** | Review rerun: concurrent browser Test clicks share one real Pi and one hang-server launch (`205R-singleflight.log`); good connected, hang failed. Real 90 s timeout and both recorded PIDs gone after grace (`205R-timeout-confirm.log`); unavailable banner `205R-status-timeout.png`. |
| 7 | **not seen** | No reachable OAuth service/tokens; chat login, connected transition and credential-deleting removal not run. |
| 8 | **seen** | Three-server paste preview: two New, baseline Replaces existing, explicit opt-in (`205-import-preview.png`); one import RPC writes all three together (`205-import-save-mcp.json`, production log). While a later dialog was open, real SDK patch changed baseline; opt-in cleared (`205-import-tick-cleared.png`, `205-secret-and-import.log`, checked false). No new hash was submitted: Import stayed disabled until fresh opt-in. |
| 9 | **seen** | Review rerun: only npx MCP entry, real model-issued bash sleep 160 child keeps live Pi across timeout, then interrupt removes sleep and next sweep reaps (`205R-reaper.log`). Separate already-idle extension helper sleep remains attached across timeout (`205R-helper.log`), proving the unknown-child check independently of a running-turn claim. Full platform/launcher T3 remains open. |
| 10 | **seen** | Review rerun: real Pi codemode calls distinct demo echo and second tools, live browser shows nested cards, titles and MCP badges (`205R-distinct-live.png`, narrow variant, stream log). After production-daemon restart and reopening, same titles/cards but no child output (`205R-reopened.png`, narrow variant, `205R-hydrated-timeline.json`). Task-004 browser criterion now seen. |
| 11 | **seen** | Wrote isolated settings extensions `[-builtin:mcp]`, reopened category: warning banner (`205-narrow-banner.png`, 900×700); restored settings afterwards. |
| 12 | **not seen** | Production daemon advertises mcpServers; no real legacy daemon without that capability available. Did not forge its handshake or count a mock as acceptance. |

Every browser Save/import attempt was followed immediately by reading saved `mcp.json` and checking
its contents, including stale saves. File snapshots and logs are attached; the secret is an invented
sentinel, not a credential. All captured browser pageerror arrays were empty. The initial combined
harness exited 1 only at teardown (`disconnect` is not an SDK method); later scripts use `close`.

### Visual judgement and close limits

Opened every saved screenshot: the MCP panel, form, import, stale notice, disabled banner and damaged
file error show no overlapping controls or unreadable content. At 900×700 long lists scroll inside
Settings (last row below the fold is expected); dialogs and footer remain within the viewport.
Light and dark panel checks at 1280×800 and 900×700 are retained (`205-light-wide.png`,
`205-light-narrow.png`, `205-form-saved.png`, `205-narrow-banner.png`). Long command is ellipsized,
not painted over the status badge. No product CSS/code fix was needed, so no new regression test or
full npm rerun was warranted. Task-002 is verification-limited, not all green; unchecked items stay open.

### Spec/code differences (code is authoritative)

- sign-out can also answer `config_unreadable`; spec error table omitted it.
- Status runner never stores/emits a `running` snapshot; workbench synthesizes Checking after change,
  daemon broadcasts only at completion. It caches unavailable too, invalidates/repeats in-flight runs
  inside the same 90 s deadline. Spec pseudocode's running assignment was not executable behaviour.
- Hydrated nested calls map **every** status other than `ok` to error, not only error/unfinished.
- Reaper goes beyond the original tail pseudocode: npm 11 rewritten titles, interpreter-specific
  flags and exec'd-away uvx Python shape are recognized. These code paths are not all live-proven here.

The throwaway production daemon was stopped with SIGTERM after checks; its log records daemon shutdown.

## Sprint 205 review rerun — 2026-12-30

This section corrects the first close attempt, not an additional claim that unavailable platforms ran.
No product code changed. Every producer here is the actual production daemon and bundled Pi 1.11.0;
only the **model** is scripted, using a local OpenAI-completions SSE server. The previous “no model
key” reasons for leaving AC2/AC10 and sleep checks untried were wrong and are withdrawn.

### Setup and reproducibility

- New HOME `/tmp/mcp205R-home`, state `/tmp/mcp205R-state`, same port 6767 and browser host
  `http://localhost:5173`. Production daemon log `205R-daemon.log` shows provider pi, recovery and
  process spawn/close records. Autosync/updates/managed Python off, idle timeout 0.02 min, sweep 60 s.
- `review-provider.mjs` listens on 127.0.0.1:18905; `205R-models.json` registers `review/review`,
  local dummy key only. `205R-model-requests.jsonl` captures actual Pi requests; the endpoint emits
  tool-call deltas and then text after the actual tool result. It does not fabricate tool results,
  agent events, timelines, status answers or MCP connections. Fixture scripts and models/settings
  are retained in `out/`; none are product code or installed extensions outside the throwaway HOME.
- `mcp205R-server.mjs` answers echo and second MCP tools. `review-ac2-10.mjs` was run before adding
  second; final distinct-tool turns use `review-finalturn.mjs` and `review-distinct-browser.mjs`.
  `rpc.mjs` is the SDK connection helper. All browser saves were immediately followed by a read
  and judgement of saved mcp.json. Browser pageerror handlers reported none.

### AC2 — seen

Agent `9c4b3d39-05d3-48b8-b778-2a13006ea7a0`, session file suffix
`01a2c8d6-7730-743b-af0f-c52d1b011c0e`, was already live (stats captured). Browser adds `added`;
next prompt `CALL_added` executes `mcp__added__echo` successfully. A subsequent `HOLD_TURN`
keeps the real Pi waiting on the local model response while the browser adds `during`; release the
endpoint, wait for idle, then `CALL_during` executes `mcp__during__echo`. A direct disk edit adds
`hand`; `CALL_hand` executes `mcp__hand__echo`. All tool events are completed, turns end idle,
no daemon restart or Pi respawn between these operations (PID 11653 in daemon log). Evidence:
`205R-ac2-10.log` contains file reads, same session stats, events and settled outcomes;
`205R-added-mcp.json`, `205R-during-mcp.json`, `205R-hand-edit-mcp.json` retain each change.

### T3 — partial; AC9 — seen

`review-reaper.mjs` first configures **only** `/tmp/mcp205R-shebang`, no args. This is a Node
shebang whose process stays the interpreter and script, not a shell that execs another command.
`205R-reaper.log`: agent `01b8dc80-a1db-4203-a8df-bb93234c8334`, Pi PID 12230, direct child
12254 argv `["/usr/local/bin/node","/tmp/mcp205R-shebang"]`; actual built matcher returns true
against that only entry. After 70 s stats refuse “has no live session”, and daemon records idle close.
This replaces, not validates, the first attempt's exec-node shebang inference. An initial rerun used
an absent `/usr/bin/node` interpreter, failed to launch, and is not counted; corrected script uses
`/usr/local/bin/node` as shown in retained fixture.

Then config contains **only** npx filesystem. Real Pi agent `732d7c1e-8556-46a9-b4dc-89187e99a5a3`
(Pi PID 12413) executes the model-issued bash `sleep 160`; child PID 12440 plus npx PID 12428
are captured before and after 65 additional seconds. Stats still answer, toolResults is 0 (bash still
running). This tests the running-turn control; it alone would not isolate child matching. After
interrupt, sleep is gone; 70 s later stats refuse and daemon records its npx-only idle close.

For a **genuinely idle** negative control independent of the turn claim, `mcp205R-helper.mjs`
registers `/idle-helper`, starts `pi.exec("sleep",["150"])` without awaiting it and returns handled.
Agent `ac0e9320-18bc-46b4-bb71-2e408138b589` settles idle, Pi PID 14476 has direct npx PID 14500
and unmatched sleep PID 14508. After 70 s the same PIDs remain and live stats answer (`205R-helper.log`;
user/assistant/tool counts all zero). Thus an unknown extension child blocks reaping while only
MCP children do not. No injected provider/reaper answer or fake clock is used.

T3 is still **not seen in full**: uvx unavailable (no installed uvx/Python registry access), Docker
absent, no Mac. Linux node/npx/identifiable shebang, bash sleep and idle extension-helper controls
are now observed; AC9 does not require the remaining launcher/platform matrix.

### AC6 — seen

`review-status.mjs` configures good + real hanging stdio server; short timeout 3 s gives good
connected and hang failed (`MCP request timed out after 3000ms`), screen `205R-status-short.png`.
Its initial process sampler looked for an unmodified Pi argv and found none because Pi rewrites
its process title to `pi`: **empty samples are not concurrency proof**. Corrected sampler follows
`/proc` parentage from the production daemon in `review-singleflight.mjs`. Two browser panels open
Test menus, then click concurrently. During flight exactly one direct child Pi PID 14357 and its
hang PID 14366; one new fixture launch, not two, and after completion descendants empty. Good is
connected, hang failed at 5 s (`205R-singleflight.log`). This proves shared real status work, not
just equal answers.

With connect timeout 150 s (longer than daemon deadline), `review-timeout.mjs` records real Pi
PID 15693 and hang child 15711. At 90006 ms the RPC returns unavailable/timeout (durationMs 90004).
After 3.5 s grace **both PIDs are gone**, descendants empty (`205R-timeout-confirm.log`). The first
run sampled immediately at the response boundary and briefly saw the child; this was asynchronous
cleanup, not evidence of a surviving tree. Screenshot `205R-status-timeout.png` shows Unavailable
(timed out). Its command line still says short because hand edits have no config watcher; it is
not a claim the panel re-listed that edit. The actual long config and process argv are in the log.

### AC10 / sprint-204 task-004 browser check — seen

Final local model script invokes codemode, which calls **two distinct real MCP tools**:
`mcp__demo__echo` and `mcp__demo__second`. `205R-distinct-browser.log` contains live parentCallId
rows and completed real outputs while the browser is open. Open codemode body: 2 calls, indented
MCP badges and `demo › echo` / `demo › second` titles. Screenshots at 1280×800 and 900×700:
`205R-distinct-live.png`, `205R-distinct-live-narrow.png` (side panels collapsed for narrow chat).

Stop/restart **only the throwaway production daemon**, then select TWO_TOOLS and reopen codemode.
`205R-reopened.png` / `205R-reopened-narrow.png` show both children still nested with badges/titles,
without child output summaries. The parent's own output correctly remains. The restored timeline
`205R-hydrated-timeline.json` has arguments/status/parentCallId but no output on those child rows:
real Pi session-file hydration, not retained live frontend state. `205R-reopen.log` records text.

Opened all new screenshots with the image reader. Nested labels/status do not overlap; arguments
ellipsize rather than overpaint; 900-wide chat is usable with side panels collapsed. Earlier narrow
image with both panels open shows a much narrower scrollable chat; no layout fix was made. Dark
checks suffice for these no-color-change verification runs; previous light/dark panel proofs stand.

### Remaining close limits

Current whole-criterion verdicts are in the single 1–12 table above: **2, 4, 5, 6, 8, 9, 10, 11 seen**;
1, 3, 7, 12 not seen in full for the stated reasons. T1 seen; T3 partial. Cargo/native desktop,
Docker, Mac and uvx not run. npm gate provenance/exclusion is unchanged: documentation-only changes,
no runtime/CSS edits, no new regression test required, no duplicate npm full gates.

Review-run formatting check: supplied an outside-repo config with empty ignorePatterns to override
`.oxfmtrc.json`'s explicit Markdown/swe exclusions. The formatter now visits all six changed Markdown
files but reports formatting differences (`205R-format.log`), so **not passed**. No broad reformat of
these large existing spec/index files was applied. `git diff --check` passes (`205R-diff-check.log`).

The review throwaway daemon and local scripted model endpoint were stopped after checks;
`205R-daemon.log` records SIGTERM shutdown. The user daemon was never restarted.
