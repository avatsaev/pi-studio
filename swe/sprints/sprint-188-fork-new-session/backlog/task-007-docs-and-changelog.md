# Task 007 — Documents and changelog fragment

- **Sprint:** sprints/sprint-188-fork-new-session
- **Status:** backlog
- **Type:** docs
- **Area:** AGENTS.md files, docs, swe, changes
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** task-006

## Goal
Every document that describes fork says what the code now does.

## Scope references
- Root `AGENTS.md`: protocol push-families paragraph (drop `agent_timeline_reset`), RPC families table
  row `agent_fork_request` (new meaning: a new agent, no process spawned, numbered title), "places that
  mirror Pi internals" (add the Pi provider's `forkSession`, mirrors `agent-session-runtime.js`
  `fork()`), persistence layout (`figures/` kept while a fork references it)
- `packages/protocol/AGENTS.md`, `packages/client/AGENTS.md`, `packages/server/AGENTS.md`,
  `packages/workbench/AGENTS.md` (fork sections)
- `swe/features/session-tree-navigation.md`, `swe/features/agent-sessions.md`,
  `swe/features/timeline-figures.md` if they describe the in-place fork
- `changes/README.md`

## What to build
- Doc updates above.
- `changes/fork-to-new-session.md`: `type: changed`, `products: desktop, daemon`; one or two plain
  sentences ("Fork from here now opens a new session … the original stays as it was").

## Acceptance criteria
- [ ] `grep -rn "in place\|agent_timeline_reset\|forkTimelineSync" AGENTS.md packages/*/AGENTS.md docs swe/features`
      has no stale fork description.
- [ ] Fragment passes `node scripts/release/changelog.mjs check --base origin/main`.
