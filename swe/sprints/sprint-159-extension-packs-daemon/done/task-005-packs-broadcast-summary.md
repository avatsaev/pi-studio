# Task 005 — Broadcast extension_packs_changed — Summary

- **Sprint:** sprints/sprint-159-extension-packs-daemon
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
`ExtensionsService` takes an optional `onChanged(reason)` hook; `bootstrap.ts` wires it to a broadcast of `extension_packs_changed` to every active session (direct and relay). `"selection"` fires at the end of `setSelectedPacks` (not when `config.json` is unreadable; a disk write failure is only logged); `"sync"` fires after every `sync()` ends, whatever trigger and outcome, after the mutex is released (so a re-list sees the true `syncInProgress`); not when the daemon is stopping. A throwing hook is logged only. The dev bootstrap is untouched.

## Files created / changed
| File | Change |
|---|---|
| `packages/server/src/extensions/extensions-service.ts` | hook, `notifyChanged`, `sync()` try/finally |
| `packages/server/src/daemon/bootstrap.ts` | service built after `getActiveSessions`; hook wired |
| `packages/server/src/extensions/extensions-service.test.ts` | 6 hook tests |
| `packages/server/src/daemon/bootstrap.test.ts` | recording client, real-WebSocket two-session test |
| `packages/server/AGENTS.md` | service entry |

## Build & test results
`npx tsc -b packages/server` clean; `npx vitest run packages/server/src/extensions packages/server/src/daemon/bootstrap.test.ts`: 197 passed (83 re-run after a lint-driven hoist); oxfmt, oxlint clean.

## Acceptance criteria
- [x] A set request yields `selection` then `sync` on every session, the caller first, before its answer (WebSocket test)
- [x] Bootstrap and manual syncs yield `sync` (service tests; manual also over the WebSocket)
- [x] A second session receives both over a real WebSocket

## Follow-ups / TODO(verify)
The bootstrap sync was not asserted over a live WebSocket (a late client races it); relay delivery relies on `getActiveSessions()` and was not run through a relay: both covered by 160/t004's live step.

## Wave gate
Wave 4 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0; `npm test` 355 files / 5305 tests passed; desktop app frontend (`npm run check`, `npm test`: 29 files / 401 tests) green; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok on three runs; one earlier run in the same wave failed at its test step and the failing test was not captured, three later runs on the same tree passed (an unobserved flake; the 161/t003 agent also saw `process::tests::a_program_past_its_limit_is_killed_with_its_children` fail once under parallel load).
