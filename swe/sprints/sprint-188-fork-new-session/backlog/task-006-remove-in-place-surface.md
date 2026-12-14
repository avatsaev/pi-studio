# Task 006 — Remove the in-place fork's wire and client surface

- **Sprint:** sprints/sprint-188-fork-new-session
- **Status:** backlog
- **Type:** refactor
- **Area:** protocol, client, workbench
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** task-004, task-005

## Goal
Nothing of the in-place fork remains: no `cancelled`, no `forkTimelineSync`, no
`agent_timeline_reset` handling.

## Scope references
- `swe/features/conversation-fork.md` § Removed
- `packages/protocol/src/messages.ts` (`cancelled` in the fork payload; `agent_timeline_reset` note
  ~l.2128), `packages/protocol/src/client-capabilities.ts` (+ test)
- `packages/client/src/agent-stream.ts` (reset case ~l.221-246, header comment), `pistudio-client.ts`
  (~l.225 doc), `test-support/scripted-daemon.ts` (fork reply ~l.34/130), `pistudio-client.test.ts`
- `packages/workbench/src/hooks/use-agent-stream.ts` (reset mention), any remaining `forkTimelineSync`
  use

## What to build
- Remove the symbols above and their tests; make `agent` required in the fork payload (the daemon
  always sends it after task-004). Clean cutover: no aliases or comments about the old behaviour.
- `grep -rn "agent_timeline_reset\|forkTimelineSync\|cancelled" packages/*/src` is clean of fork
  references afterwards (other `cancelled` uses are unrelated).

## Acceptance criteria
- [ ] No source reference to `agent_timeline_reset` or `forkTimelineSync` remains.
- [ ] Protocol, client and workbench build and their tests pass.

## Test / verification plan
- `npm run build:protocol && npm run build:client && npm run build:workbench`;
  `npx vitest run packages/protocol packages/client packages/workbench/src/hooks`; lint/fmt on changed
  files.
