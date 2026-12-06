# Task 002 — The science runner: temporary agent, command, outcome, cleanup — Summary

- **Sprint:** sprints/sprint-164-science-work-step
- **Completed:** 2026-12-06
- **Status:** done

## What was implemented
`useScienceWorkStore.run(client, homeDir): creates a labelled `pi` agent in the home folder, lists its commands, sends `/molagent:onboarding`, ends at an `idle`/`error` `agent_update` (or an archive/delete notice; on reconnect `list_agents_request` catches a run that ended while the link was down or an agent that vanished, S9) and deletes the agent in every outcome. Outcomes: `unavailable` (command missing), `failed` (create/list/send rejected, agent `error`, agent vanished), `dismissed` (a dialog of the run was cancelled or expired), else `answered`. `deleteScienceLeftovers` + hook `useScienceLeftovers` (mounted in `Onboarding` and `WorkbenchBoot`) delete labelled agents but the running one on each connection open. `use-session-restore.ts` drops labelled agents, so the sidebar and pickers never see them.

## Files created / changed
`packages/workbench/src/features/onboarding/{science-agents,science-work-store,science-leftovers}.ts` (+ tests), `hooks/use-science-leftovers.ts`, `hooks/use-session-restore.ts`, `hooks/restore-hydration.test.ts`, `shell/WorkbenchBoot.tsx`, `features/onboarding/Onboarding.tsx`, `packages/workbench/AGENTS.md`.

## How it satisfies the scope
`SCIENCE_AGENT_LABEL` is defined in `science-agents.ts` (re-exported by the store); the phase union has an extra `idle`; a `reset()` was added; `run` takes a narrow `ScienceClient`.

## Build & test results
Agent: `npx vitest run …/onboarding/science … hooks/restore-hydration.test.ts` 4 files / 59 passed (the wider four-directory run passed except one test of the agent's own, fixed); oxfmt/oxlint clean.
Wave gate (orchestrator, combined tree, 2026-12-06): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` clean; `npm test` 372 files / 5496 tests passed; desktop app frontend `npm run check`, `npm test` (30 files / 411) and `npm run build` ok; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps passed; `oxfmt --check` on the changed files clean.

## Acceptance criteria
- [x] Each outcome of S6 against a fake client, the agent deleted in each
- [x] `leftoverScienceAgents` selects only labelled agents that are not the running one
- [x] Labelled agents are filtered out of the session list

## Follow-ups / TODO(verify)
A cancelled `input` ("Something else") reads as answered: the SDK keeps no cancel flag for `input` answers (needs an SDK change). `use-update-impact` still counts the temporary agent as running. Live: the run's end signal for `/molagent:onboarding` (relied on the spec's probe).
