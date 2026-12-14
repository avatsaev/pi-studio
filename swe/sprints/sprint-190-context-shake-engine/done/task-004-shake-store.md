# Task 004 — Shake store: spill files, cap, cleanup, fork sources

- **Sprint:** sprints/sprint-190-context-shake-engine
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** server / agent
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
Own `$PI_STUDIO_HOME/shake/<agentId>/`: write a complete spill file per shake, enforce the per-agent
cap, remove the folder with its agent, sweep orphans at start, and keep a source folder a fork still
references.

## Context / why
Placeholders point at absolute spill paths the agent reads back. The folder follows the `figures/`
rules (removed with the agent, orphans swept at start, kept while a fork lists it).

## Scope references
- `swe/features/context-shake.md` D5, § Manual shake write order, § Fork, delete, archive, § Limits,
  § TODO(verify) T3
- `packages/server/src/agent/figure-store.ts` (pattern: dir helpers, remove, `sweepFigures`)
- `packages/server/src/agent/agent-manager.ts` (agent delete ~l.595, fork `figureSources`)
- `packages/server/src/daemon/bootstrap.ts` (start-up sweep ~l.970)
- New: `packages/server/src/agent/shake-store.ts` (+ test)

## What to build
- `shakeDir(home)`, `agentShakeDir(home, agentId)`, `SHAKE_DIR_ENV = "PI_STUDIO_SHAKE_DIR"`.
- `writeSpill(home, agentId, shakeId, items)` → absolute path; text file with one section per region
  (`region N — label` header + original text); written to a temp name then renamed, so it is complete
  before any edit names it. Refuses (typed error `cap_exceeded`) when the folder would pass 500 MiB.
- Delete with the agent; sweep orphans at start; a fork's record lists the source's shake folder the
  way `figureSources` lists figure folders, and the folder is kept while listed (resolve T3).
- Persistence layout entry for `shake/<agentId>/` in the root `AGENTS.md` (or leave to sprint-191
  task-007 with a note in the summary).

## Out of scope
Producing the items (task-003); calling it (sprint-191).

## Acceptance criteria
- [ ] A written spill file holds every region's original text under its number; no partial file is
      visible after a simulated failure midway.
- [ ] Over the cap → `cap_exceeded`, nothing written.
- [ ] Deleting an agent removes its folder; the start-up sweep removes folders of unknown agents and
      keeps folders a fork lists.

## Test / verification plan
- `npx vitest run packages/server/src/agent/shake-store.test.ts packages/server/src/agent/figure-store.test.ts`
- `npm run build:server`; lint/fmt on changed files.
