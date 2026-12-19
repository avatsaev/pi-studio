# Task 002 — Single-flight status run of `pi mcp list --json`

- **Sprint:** sprints/sprint-202-mcp-servers-daemon
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (`mcp/`)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** sprint-201/task-002, sprint-201/task-004

## Goal
Server status (connected, needs sign-in, failed, tools with exposure) comes from one bounded `pi` run at a time, with
the agents' environment, never from the list request (D8, D23, D25, P4).

## Context / why
`pi mcp list --json` connects every enabled server; it is the only status source Pi offers. Shared-server safety
(invariant 10): single flight, 60 s cache, 90 s cap, 1 MiB stdout.

## Scope references
- `swe/features/mcp-servers.md` § Status runs (pseudocode), § Error handling (spawn, unparsable, hang, 90 s, two Tests), D8, D23, D25, P4
- `packages/server/docs/mcp-servers-live-results.md` T4 (real output shape and exit codes, from s201/t002)
- `packages/server/src/runtime/self.ts:71` (`piCommand`), `packages/server/src/resources/spawn-runner.ts` (`processEnvSnapshot`), `packages/server/src/agent/pi-home.ts` (`piHomeEnv`), `packages/server/src/extensions/sync-executor.ts` (`InstallSpawn` seam), `extensions/install-processes.ts` (tree kill, tails)
- New `packages/server/src/mcp/mcp-status.ts` (+ `.test.ts`)

## What to build
- `McpStatusRunner` with `status({refresh})` and `onSnapshot(cb)`: in-flight run shared; cache 60 s unless `refresh`;
  `invalidate()`.
- Run: `piCommand(["mcp","list","--json"])` (null → `unavailable/spawn_failed`), cwd `<agentDir>`, env
  `processEnvSnapshot() + piHomeEnv(config) + agents.providers.pi.env`, 90 s timeout with tree kill
  (→ `unavailable/timeout`), stdout cap 1 MiB. Parse stdout whatever the exit code, with a passthrough shape check;
  failure → `unavailable/unparsable`. Map rows: `tools[i]` → `{name, exposure: toolExposure[name] ?? server exposure}`,
  `error` cut to 2 KiB, `configErrors` from `errors`.
- While a run is in flight the snapshot `state` is `running`; every finished run (any outcome) calls `onSnapshot`.
- One log line per run `{outcome, durationMs, servers}`: no args, URLs or error bodies with secrets.
- Adapt the parser to what T4 recorded if it differs from the spec, and fix the spec.

## Out of scope
Broadcasting (task-003 wires `onSnapshot` to the push). Sign-out runs (task-003).

## Acceptance criteria
- [ ] Fake-spawn tests: two concurrent `status({refresh:true})` → one spawn, both get its snapshot; cached answer within
      60 s, new run after; exit code 1 with valid JSON → `ready` with `failed` rows; garbage → `unparsable`; a never-
      ending fake → killed at the (injected) cap → `timeout`; `piCommand` null → `spawn_failed`.
- [ ] The spawned env contains `PI_CODING_AGENT_DIR` from `piHomeEnv` and a `agents.providers.pi.env` value; cwd is
      the agentDir.
- [ ] Parser test on the real JSON captured in the T4 results.

## Test / verification plan
- `npx tsc -b packages/server`, `npx vitest run packages/server/src/mcp/mcp-status.test.ts`.
