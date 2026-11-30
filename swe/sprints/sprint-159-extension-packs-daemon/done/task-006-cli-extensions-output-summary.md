# Task 006 — CLI: off packs, removed and kept lines — Summary

- **Sprint:** sprints/sprint-159-extension-packs-daemon
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
`extensions list` marks off packs (`<id> (off)`), entries `off` or `still installed`; `extensions list --local` merges `describeUnselected` so unselected packs show too; `renderSyncReport` prints `installed N of M` (omitted when only removed/kept), `removed N`, `kept <source> (<pack>): changed by you`, and `✗ remove <source> (<pack>): <reason> — <message>` for a failed remove; install failures keep their format; remove failures count toward neither the `of M` count nor the retry footer; exit codes unchanged.

## Files created / changed
| File | Change |
|---|---|
| `packages/cli/src/extensions-commands.ts`, `.test.ts` | rendering, `--local`, tests (24) |
| `packages/cli/README.md` | new `### extensions` section with `science` examples |
| `packages/cli/AGENTS.md` | rows and paragraphs |

## Build & test results
`npx tsc -b packages/cli` clean; `npx vitest run packages/cli/src/extensions-commands.test.ts`: 24 passed; oxfmt, oxlint clean.

## Acceptance criteria
- [x] Rendering tests cover an off pack, a removed entry, a kept entry and a failed remove; `--local` lists unselected packs
- [x] README example uses `science`

## Follow-ups / TODO(verify)
(live) `extensions list --local` and `select` against a real daemon: in 160/t004.

## Wave gate
Wave 4 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0; `npm test` 355 files / 5305 tests passed; desktop app frontend (`npm run check`, `npm test`: 29 files / 401 tests) green; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok on three runs; one earlier run in the same wave failed at its test step and the failing test was not captured, three later runs on the same tree passed (an unobserved flake; the 161/t003 agent also saw `process::tests::a_program_past_its_limit_is_killed_with_its_children` fail once under parallel load).
