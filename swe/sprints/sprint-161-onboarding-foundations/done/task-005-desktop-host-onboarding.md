# Task 005 — Desktop host: the `onboarding` member

- **Sprint:** sprints/sprint-161-onboarding-foundations
- **Status:** done
- **Type:** feature
- **Area:** desktop/apps/pistudiodesktop/src/host
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, task-004

## Goal
The desktop host implements `HostOnboarding` over `boot.onboarding`, the three commands and the
`onboarding_tour` event; `select` makes the desktop storage adopt the answered keys.

## Context / why
`desktop-onboarding.md` § Public contract 2–3, O4. The usage-data member (`usage-data.ts`) is the pattern.

## Scope references
- `swe/features/desktop-onboarding.md` § Public contract 2–3
- `desktop/apps/pistudiodesktop/src/host/boot.ts` (`BootSnapshot`, `parseBootSnapshot`), `desktop-host.ts`, `storage.ts` (`createDesktopStorage`; it holds the boot keys in memory), `ipc.ts` (event names), `usage-data.ts` (pattern)
- Create `desktop/apps/pistudiodesktop/src/host/onboarding.ts` (+ `.test.ts`)

## What to build
- Strict parse of `boot.onboarding`.
- `current()` from the snapshot, updated by `finish()`; `setAttempt`, `select` (replaces the storage's in-memory keys with the answer before it resolves), `finish` over `invoke`; refusals reject with the command's code.
- `onTourRequest` over `ipc.listen("onboarding_tour")`.

## Acceptance criteria
- [ ] Unit tests: parse accepts the spec's shape and refuses others; `select` swaps the storage's keys; `finish` turns `current().stage` to `done`; a refusal rejects with its code.

## Test / verification plan
- `cd desktop/apps/pistudiodesktop && npm run check && npm run lint && npm test`
