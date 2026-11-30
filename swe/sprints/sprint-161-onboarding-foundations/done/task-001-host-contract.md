# Task 001 — Workbench: the `onboarding` host member and `DaemonForm` props

- **Sprint:** sprints/sprint-161-onboarding-foundations
- **Status:** done
- **Type:** feature
- **Area:** packages/workbench (host, daemons)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The workbench declares the optional `onboarding` host member, and `DaemonForm` can be embedded with a fixed
kind, a prefilled name and the added entry handed back.

## Context / why
`desktop-onboarding.md` § Public contract 3, O9, P10. The browser host has no `onboarding` member (D1).

## Scope references
- `swe/features/desktop-onboarding.md` § Public contract 3, § 4 (name prefill), O9
- `packages/workbench/src/host/types.ts` (`WorkbenchHost` `:576`, `HostDaemons.add` `:258` returns `DaemonEntryView`)
- `packages/workbench/src/host/browser-host.ts` (no member), `host-guard.test.ts`
- `packages/workbench/src/features/daemons/DaemonForm.tsx`, `daemon-form.ts` (`initialAddFields(kind)`, `formView`, `chooseSshHost`), `daemon-form-actions.ts` (`submitAdd`), `daemon-form.test.ts`

## What to build
- `HostOnboarding` per the spec: `current()`, `setAttempt(id|null)`, `select(id)`, `finish()`, `onTourRequest(listener)`; view `{ stage: "new"|"existing"|"done", forced: boolean, localDownloadBytes?: number }`. Exported types.
- `DaemonForm` optional props `kind` (fixes the kind, hides the selector), `initialName`; `onSaved` gets the added `DaemonEntryView` on add (`submitAdd` returns it).
- Name prefill rule in `daemon-form.ts` (pure): address → its host part while the name is untouched; link → "Paired daemon"; SSH unchanged (`chooseSshHost`).

## Acceptance criteria
- [ ] Types compile for both hosts; the Daemons dialog behaves as before (its tests pass unchanged).
- [ ] Form tests: fixed kind hides the selector; the address prefill follows the address until the name is edited; `submitAdd` returns the entry.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/daemons packages/workbench/src/host`
- `npm run typecheck`
