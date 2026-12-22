# MCP servers — live results (T4, T5)

Live checks of `swe/features/mcp-servers.md` § TODO(verify) against the bundled Pi **1.11.0** on Linux x64,
Node v24.23.0. Only **T4** and **T5** were run here: they need no model. T2 and T6 need a model call and were
**not checked here** (they stay open in the spec); T1, T3 and T7 are out of scope for this task.

## Setup

- Pi: `@earendil-works/pi-coding-agent` 1.11.0 from this repo's `node_modules`, run as `./node_modules/.bin/pi`
  (the Node bundle, not the single binary).
- Throwaway Pi homes under `/tmp/mcp201/agent*`. Every command set `PI_CODING_AGENT_DIR=<tmp>/agent` (and
  `PI_OFFLINE=1`) on its own command line, never exported. This container had no `~/.pi`, no
  `~/.pi/agent/auth.json` and no `~/.pi-studio` before or after the runs (`ls` still reports ENOENT for both);
  there was no `auth.json` to copy, so no credentials entered a throwaway home.
- The working directory was `/workspace`; there is no project `.pi/mcp.json` there.
- Fixtures are in `/tmp/mcp201/fixtures` (copies in `out/mcp-live/fixtures/`):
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

(The complete unmodified stdout is kept in `out/mcp-live/raw/many.out`; all raw outputs are in `out/mcp-live/raw/`.)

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

## Not checked here

- **T2** (`/pi-studio-reload` in RPC mode: command ack, events, MCP reconnect, `session_start {reason:"reload"}`,
  figures/todos/maintenance after reload, RPC behaviour during reload) — needs a model call to exercise prompts;
  not run, left open in the spec.
- **T6** (live codemode `tool_execution_*` events and `nestedCalls`, pending namespace, direct call error) — needs
  a model call; not run, left open in the spec.
