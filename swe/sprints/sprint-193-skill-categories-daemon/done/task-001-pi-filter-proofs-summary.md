# Task 001 — Proofs P1–P8 — Summary

- **Sprint:** sprints/sprint-193-skill-categories-daemon
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
`packages/server/src/resources/category-filters.pi.test.ts` (8 tests): a pi-molagent-shaped fixture package in a temp folder, resolved through `openPiResources` (real Pi 1.9.1). P1–P6 and P8 all hold, so the storage design (K4–K7) stands. P7 was run with the bundled Pi CLI on a local package in a throwaway `PI_CODING_AGENT_DIR`.

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/resources/category-filters.pi.test.ts` | created |

## Results per proof (2026-12-15, Pi 1.9.1)
P1 seen (`!packs/a/**` excludes one/two/three levels; `packs/ab`, `packs/b`, `packs/core` stay on) · P2 seen · P3 seen (`-` wins over `+`/`!` in any order) · P4 seen · P5 seen (`skills: []` lists all, enables none) · P6 seen (extension resolves with both `["!packs/a/**"]` and `[]`) · P7 seen on a local package: `pi install` and `pi update --extensions` keep an object entry's `skills` byte-identical (`cmp`); when the entry's `source` differs from Pi's normalised form, `pi install` rewrites only `source`; code reading: `addSourceToSettings` (`package-manager.js:668`). npm and git sources not run (network) · P8 seen.

## Build & test results
```
npx vitest run packages/server/src/resources/category-filters.pi.test.ts   8 passed
npm run build:server                                                        clean
npx oxlint / oxfmt on the file                                              clean
```
Wave gate (2026-12-15, shared tree), pi-studio: `npm run build` ok; `npm run typecheck` ok; `npm run lint` only pre-existing warnings (none in changed files except as noted per task); `npm test` 486 files / 7404 tests passed.

## Acceptance criteria
- [x] P1–P6 and P8 pass against the installed Pi; P7 run on a local package, npm/git sources deferred (needs network).
- [x] The spec's TODO(verify) "P1–P8" item updated by the orchestrator.

## Follow-ups / TODO(verify)
- sprint-197/task-002: run P7 once with a GitHub source. `pi install` rewrites a *local* package's source from an absolute to an agent-dir-relative path; the curated planner compares `source` with `installedSpec` (K8), so this matters for local sources only.
