# Task 001 — `mcp.json` reader, writer, pure operations and views

- **Sprint:** sprints/sprint-202-mcp-servers-daemon
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (new `mcp/`)
- **Priority:** P1
- **Estimated size:** L
- **Depends on:** sprint-201/task-003, sprint-201/task-004

## Goal
The daemon reads and writes Pi's global `<agentDir>/mcp.json` safely (D12, D14, D19) and turns it into
`McpServerView`s without ever exposing a secret (D7).

## Context / why
Pi has no config API; the daemon is the writer. Every write is a fresh read-modify-write of one target entry under the
daemon-wide Pi-config lock, so a hand edit of another entry or a concurrent pack sync is never lost.

## Scope references
- `swe/features/mcp-servers.md` § Reading and writing `mcp.json` (pseudocode), § Secret display, § Error handling rows 1–10, § Limits, D7, D12, D14, D19, D22, P2
- `packages/server/src/extensions/extensions-state.ts` (`effectivePiHomeKey`)
- `packages/server/src/daemon/bootstrap.ts:357` (`piPackagesLock`, a `LimitFunction`; injected, not imported)
- `packages/protocol/src/mcp-servers.ts` (mirror, collision key)
- New `packages/server/src/mcp/mcp-config.ts` (read, mutate, atomic write), `mcp-operations.ts` (pure save/patch/remove/import/setOptions), `mcp-view.ts` (view, `entryHash`, secret display, `builtinDisabled`), each with a `.test.ts`

## What to build
- `read(configPath)` → `{doc, indent, missing}` or `config_unreadable` with the parse message; a non-object root or a
  non-object `mcpServers` is unreadable. Indent detected from the file (default 2).
- `mutate(op)` runs inside the injected lock: fresh read, pure op, write a temp file in the same directory (0600),
  fsync, rename; creates `<agentDir>` if missing; keeps `$schema`, other entries, unknown keys and key order of
  untouched entries. A damaged file is never written (D14). Returns the new doc or the refusal.
- Pure ops exactly per spec pseudocode: `save` (`add`/`replace`, `expectedHash`, `keepSecrets`, keeps `oauth` and
  mirror-unknown keys of the stored entry, 64 KiB cap), `patch` (`enabled:true` deletes the key; `exposure:null`
  deletes the key), `remove` (hash check only; sign-out is the service's), `import` (≤ 64 entries, ≤ 256 KiB,
  all-or-nothing, `exists`/`stale` per spec, wholesale replace), `setOptions`. Collision by `mcpCollisionKey`.
- `entryHash(entry)` = sha256 hex of canonical JSON (keys sorted recursively, no whitespace).
- `view(doc)` → `McpServerView[]` including invalid entries (`valid:false`, `invalidReason`); secrets per § Secret
  display (`${NAME}`, `Word ${NAME}`, leading `!` → reference; else `{kind:"set"}`); `oauth` values never sent
  (`hasOAuthClient` only).
- `builtinDisabled(agentDir)`: `settings.json` `extensions` contains `-builtin:mcp`; unreadable → `false`.
- `enabledStdioEntries(configPath)`: enabled, valid stdio entries, cached by the file's `ino:mtimeMs:size`
  fingerprint (used by the reaper, s203/t003; `fingerprint()` exported for s203/t002).

## Out of scope
Spawning `pi` (task-002), RPC handlers, pushes, reloads (task-003, s203).

## Acceptance criteria
- [ ] Temp-dir tests: missing file → empty list, first write creates directory + file with mode 0600; damaged file →
      `config_unreadable` and bytes unchanged after every op; `$schema`, unknown top-level keys, other entries and
      their key order survive a save.
- [ ] `replace` with a wrong hash → `stale`; `add` of `a_b` when `a-b` exists → `exists`; `keepSecrets` key missing →
      `invalid`; `oauth` and an unknown key survive a form save; import replaces wholesale and is all-or-nothing.
- [ ] No secret value (env/header value that is not a reference, any `oauth` value) appears in `view()` output
      (test serializes the view and searches for the secrets).
- [ ] Two concurrent `mutate` calls on different entries both land (lock test with the real `p-limit` style limiter).

## Test / verification plan
- `npx tsc -b packages/server`, `npx vitest run packages/server/src/mcp`.
