# Task 002 — Provider contract `shakeSession` and the Pi implementation

- **Sprint:** sprints/sprint-191-manual-shake
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** server / agent providers
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** sprint-190/task-003, sprint-190/task-004

## Goal
A process-less `shakeSession` that plans a manual shake over a session file in the session file worker,
writes the spill file, appends the `context_edit` entries and the `pi-studio-shake` marker, and returns
the result.

## Context / why
Pi has no RPC to append a `context_edit`; the daemon does it on the file while no Pi process is
attached (proven: § Ground truth P1). Like `forkSession`, the work runs off the event loop.

## Scope references
- `swe/features/context-shake.md` § Manual shake (daemon) pseudocode and write order, § Provider
  contract, § Ground truth (SDK `appendContextEdit`, `appendCustomEntry`, P1)
- `packages/server/src/agent/provider-contract.ts` (`AgentClient`, `forkSession?` pattern)
- `packages/server/src/agent/providers/pi/session-fork.ts`, `session-file-worker.ts`,
  `session-file-protocol.ts`, `session-file-reader.ts`, `agent.ts` (`PiAgentClient`)
- sprint-190 `builtin-extensions/shake/` (`planShake`, `MANUAL_PRESET`), `agent/shake-store.ts`

## What to build
- Contract: `shakeSession?(handle, {agentId, home}) → {outcome: "shaken", shakeId, tokensBefore,
  tokensAfter, regions} | {outcome: "nothing_to_shake", tokensBefore}`; throws typed `not_shakeable`
  / `cap_exceeded`.
- Pi: in the worker, `SessionManager.open(file).getBranch()` → `planShake(…, MANUAL_PRESET,
  estimateTokens)`; empty → `nothing_to_shake`; else `writeSpill` first, then one `appendContextEdit`
  per draft, then `appendCustomEntry("pi-studio-shake", {shakeId, auto: false, tokensBefore,
  tokensAfter, regions, spill})` last.
- Mirror note for root `AGENTS.md` "places that mirror Pi internals" (left to task-007; note in summary).

## Out of scope
Claiming the agent and closing its process (task-004); hydration (task-005).

## Acceptance criteria
- [ ] Against a temp session file written with the SDK: the result is `shaken`, the file gains the
      edits plus one marker, every earlier line is byte-identical, and `buildSessionContext()` shows the
      placeholders.
- [ ] Reading the spill path returns each region's original text.
- [ ] A session with nothing eligible returns `nothing_to_shake` and the file and shake folder are
      unchanged.
- [ ] A second shake on the result does not re-shake placeholders.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/pi`
- `npm run build:server`; lint/fmt on changed files.
