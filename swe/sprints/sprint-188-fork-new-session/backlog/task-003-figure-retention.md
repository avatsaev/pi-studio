# Task 003 — Keep figure folders a fork still shows

- **Sprint:** sprints/sprint-188-fork-new-session
- **Status:** backlog
- **Type:** feature
- **Area:** server / figures, persistence
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** none

## Goal
Deleting the original session does not break figures the fork's copied history shows.

## Context / why
Resolves the spec's figures TODO(verify), checked while planning: `show_figure` rows store
**absolute** paths into `figures/<agentId>/` (`packages/protocol/src/figure-details.ts`), and deleting
an agent removes its folder (`figure-store.ts` `removeAgentFigures`, called from `agent-manager.ts`
~l.584); the start-up sweep removes folders of unknown agents. A fork's rows point into the source's
folder.

## Scope references
- `swe/features/conversation-fork.md` § Data & persistence touchpoints, § TODO(verify) (figures)
- `swe/features/timeline-figures.md` (folder rules, 500 MiB cap)
- `packages/server/src/persistence/entity-schemas.ts` (`agentRecordSchema`, passthrough)
- `packages/server/src/agent/figure-store.ts` (`removeAgentFigures`, `sweepFigures`),
  `packages/server/src/agent/agent-manager.ts` (delete path), `packages/server/src/daemon/bootstrap.ts`
  (sweep call)

## What to build
- `agentRecordSchema` gains optional `figureSources: string[]` (agent ids whose figure folders this
  agent's history references). Task-004 sets it to `[...source.figureSources ?? [], source.id]`.
- Rule: a figures folder is kept while any agent record (archived included) has that id as its own id
  or in its `figureSources`. Agent delete removes its own folder only when no other record lists it;
  the start-up sweep removes folders no record names either way.
- Tests in `figure-store.test.ts` / agent-manager tests: delete a source with a live fork keeps the
  folder; deleting the fork too leaves it to the sweep, which removes it.

## Out of scope
Copying figure files; per-agent cap accounting for shared folders (unchanged: the cap applies to the
folder's own agent).

## Acceptance criteria
- [ ] Source deleted, fork alive → source folder stays and the fork's figure rows still load.
- [ ] Both deleted → the folder is gone after the next start-up sweep.

## Test / verification plan
- `npx vitest run packages/server/src/agent/figure-store.test.ts packages/server/src/agent/agent-manager*.test.ts`;
  `npm run build:server`; lint/fmt on changed files.
- Update `swe/features/conversation-fork.md` (TODO resolved, rule stated) and
  `swe/features/timeline-figures.md` (folder lifetime rule).
