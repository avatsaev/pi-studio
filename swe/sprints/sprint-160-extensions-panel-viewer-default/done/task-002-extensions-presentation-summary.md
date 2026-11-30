# Task 002 — Extensions presentation — Summary

- **Sprint:** sprints/sprint-160-extensions-panel-viewer-default
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
Pure module `extensions-presentation.ts`: `statusView`, `reportLines`, `packState(pack, response, inFlight)`, `autoSyncNote`, `lastSyncLine`, types `StatusTone`, `StatusView`, `PackState`, `PackResponse`.

## Files created / changed
| File | Change |
|---|---|
| `packages/workbench/src/features/extensions/extensions-presentation.ts` | created |
| `packages/workbench/src/features/extensions/extensions-presentation.test.ts` | created, 13 tests |

## How it satisfies the scope
`packState` order: in flight, no response yet (`off`), an `Error`, set `ok:false`, a report failure for the pack, pack not selected (`off`), an entry `failed`, an entry `pending` (`not_installed_auto_off` when autoSync is false, else `installing`), else `installed`. The "no response yet" and "autoSync on and pending" cases are author choices. Failure lines: `Failed to <action|install> <source> (<pack>): <reason> — <first line, ≤100 chars>`.

## Build & test results
`npx vitest run packages/workbench/src/features/extensions`: 13 passed; `npx tsc -b packages/workbench` ok; oxlint, oxfmt clean.

## Acceptance criteria
- [x] Every status maps to its label; unknown passes through neutral
- [x] `packState` covers in flight, installed, autoSync off with pending, `ok:false` ("unknown pack: science"), report failure, RPC error

## Follow-ups / TODO(verify)
The onboarding summary (162/t005) calls `packState("science", …)` and uses `failed.reason`. Retry is not part of this module. `packages/workbench/AGENTS.md` does not list `features/extensions/` yet: add in 160/t003.

## Wave gate
Wave 2 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0; `npm test` 354 files / 5245 tests passed; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok.
