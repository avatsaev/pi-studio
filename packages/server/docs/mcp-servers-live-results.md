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
