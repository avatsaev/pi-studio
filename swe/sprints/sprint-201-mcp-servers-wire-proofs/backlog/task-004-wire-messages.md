# Task 004 — `mcp_servers_*` messages, pushes, feature flag, `parentCallId`

- **Sprint:** sprints/sprint-201-mcp-servers-wire-proofs
- **Status:** backlog
- **Type:** feature
- **Area:** packages/protocol
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-003

## Goal
The wire contract of spec § Public contract → Wire exists as schemas in the session message union, append-only.

## Context / why
P1: flat names, domain answers `{ok, error?, message?}` like `skills_*` / `pi_packages_*`. Two pushes without a
subscribe RPC. D17 needs one optional field on `tool_call`.

## Scope references
- `swe/features/mcp-servers.md` § Wire (tables and data shapes), P1, D7, D17
- `packages/protocol/src/messages.ts` (session union; the `skills_*` and `pi_packages_*` entries as the pattern; the `tool_call` stream event)
- `packages/protocol/src/client-capabilities.ts` (`SERVER_FEATURES`, `SERVER_FEATURE_COMPAT` with `addedIn` ≤ `packages/server/package.json` version)
- `packages/protocol/src/mcp-servers.ts` (from task-003)
- `swe/architecture/websocket-protocol.md` (row already added, marked planned)

## What to build
- Schemas for the eight request/response pairs in the spec table, with the listed inputs, outputs and `error` codes
  (open string on the wire, documented enum constant for the known codes). `entry` and `servers` in save/import use
  `mcpServerEntrySchema`.
- `McpServerView`, `SecretView`, `McpStatusSnapshot` schemas and inferred types, exactly as the spec's data shapes
  (`state` of a status server row is an open string; `error` ≤ 2 KiB is a daemon rule, not a schema limit).
- Pushes `mcp_servers_changed {reason}` and `mcp_servers_status_update {status}` as real union members (no
  passthrough fallback).
- `SERVER_FEATURES.mcpServers` + `SERVER_FEATURE_COMPAT` entry.
- `tool_call` stream event: optional `parentCallId?: string`.
- Mark the websocket-protocol.md row "planned" → keep; it is flipped at close (s205).

## Out of scope
Client facade (task-005); daemon handlers (s202). No external-client fixture change (spec § Docs: additive, not consumed).

## Acceptance criteria
- [ ] Round-trip parse tests for every request, response (ok and refusal), both pushes and a `tool_call` with and
      without `parentCallId`.
- [ ] An `McpServerView` with a secret value outside `SecretView` is not representable (type-level: `env` is a record of `SecretView`).
- [ ] Existing protocol tests (incl. Layer A external fixtures and the `addedIn` guard) still pass.

## Test / verification plan
- `npx tsc -b packages/protocol`, `npx vitest run packages/protocol`.
