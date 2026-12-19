# Task 003 — Zod mirror of Pi's `mcp.json` entry

- **Sprint:** sprints/sprint-201-mcp-servers-wire-proofs
- **Status:** backlog
- **Type:** feature
- **Area:** packages/protocol
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
One schema, shared by daemon and workbench, that says whether an MCP server entry is one Pi 1.10.0 accepts (D13; the config loader in pi-mcp is unchanged from 1.9.1).

## Context / why
Pi exports no config API and no schema (spec § Ground truth). The daemon validates writes and lists invalid rows; the
form and Paste JSON validate before sending. Both must use the same rules.

## Scope references
- `swe/features/mcp-servers.md` § Ground truth (Config), § Wire (Zod mirror paragraph), D13, D22
- `node_modules/@earendil-works/pi-coding-agent/dist/extensions/mcp/` (config loader: the rules to mirror; read, do not import)
- New `packages/protocol/src/mcp-servers.ts` (+ `.test.ts`), `packages/protocol/src/index.ts` (export)

## What to build
- `mcpServerNameSchema`: letters, digits, `_`, `-` (check Pi's own rule, incl. length, and mirror it exactly).
- `mcpCollisionKey(name)` = `name.replaceAll("-", "_")`.
- `mcpExposureSchema`: `codemode | deferred | direct | hidden`; the entry schema also accepts the alias `codemode-deferred`.
- `mcpServerEntrySchema`, `.passthrough()` everywhere: stdio (`command` string, `args?` string[], `env?` record of
  strings, `cwd?`) xor HTTP (`url`, `headers?` record, `oauth?` any object, `auth?: {provider: string}`); shared
  `type?` (`stdio` | `http` | `streamable-http`, consistent with the transport; `sse` invalid), `enabled?`,
  `protocol?` (`auto` | `2026-07-28`), `description?`, `timeout?` (> 0), `exposure?`, `toolExposure?` (record of
  pattern → exposure). Both or neither of `command`/`url` invalid. `auth` only with `url`, which must be `https:`
  unless the host is loopback.
- `mcpConfigFileSchema`: `{ $schema?, autoEnableCodemode?: boolean, mcpServers?: record }`, passthrough (used by the
  Paste JSON parser and the daemon reader's shape check; entries are validated one by one, not as a whole).
- A helper returning the first issue as a short readable reason (used for `invalidReason` and preview rows).

## Out of scope
Messages and the feature flag (task-004). Hashing and secret display live in the daemon (s202).

## Acceptance criteria
- [ ] Unit tests: valid stdio, valid HTTP, HTTP with `oauth`, `auth` on loopback `http:`, unknown keys kept; invalid:
      both/neither transport, `type:"sse"`, `type:"stdio"` with `url`, `auth` on stdio, `auth` on remote `http:`,
      `timeout: 0`, bad exposure, bad name; collision key of `a-b` equals `a_b`.
- [ ] At least one test entry copied verbatim from Pi's docs/schema examples parses.
- [ ] Exported from the package root; `protocol` keeps zero workspace imports.

## Test / verification plan
- `npx tsc -b packages/protocol`, `npx vitest run packages/protocol/src/mcp-servers.test.ts`.
