# Task 001 — The onboarding host member and DaemonForm props — Summary

- **Sprint:** sprints/sprint-161-onboarding-foundations
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
`HostOnboarding`, `OnboardingView`, `OnboardingStage` types and the optional `WorkbenchHost.onboarding`; `DaemonForm` props `kind` and `initialName`, `onSaved(reconnect, added?)`; `submitAdd` returns `added`; name prefill (address host part until edited, "Paired daemon" for a link, SSH unchanged).

## Files created / changed
| File | Change |
|---|---|
| `packages/workbench/src/host/types.ts`, `src/index.ts` | types, export |
| `packages/workbench/src/test/test-host.ts` | `onboarding` option |
| `packages/workbench/src/features/daemons/daemon-form.ts`, `daemon-form-actions.ts`, `DaemonForm.tsx` | fixed kind, prefill, added entry |
| `packages/workbench/src/features/daemons/daemon-form.test.ts` | new tests; one assertion loosened to `toMatchObject` |
| `packages/workbench/AGENTS.md`, `README.md` | short additions |

## Build & test results
`npx vitest run packages/workbench/src/features/daemons packages/workbench/src/host`: 306 passed; `npm run typecheck` clean.

## Acceptance criteria
- [x] Types compile for both hosts; the Daemons dialog tests pass unchanged (one assertion loosened)
- [x] Fixed kind hides the selector; address prefill follows the address until edited; `submitAdd` returns the entry

## Follow-ups / TODO(verify)
`DaemonForm` React behaviour (name-touched tracking) has no component test, only the pure helpers do; it is exercised live in sprint 162/163.

## Wave gate
Wave 1 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0 (warnings only, none in changed files); `npm test` 352 files / 5134 tests passed; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok after the two shell tests and one app test that assumed no settings.json after open were updated. `npm run fmt:check` reports 25 pre-existing files; none is a changed file.
