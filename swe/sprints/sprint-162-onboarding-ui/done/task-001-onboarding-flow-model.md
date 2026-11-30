# Task 001 — The onboarding's flow, as pure TypeScript

- **Sprint:** sprints/sprint-162-onboarding-ui
- **Status:** done
- **Type:** feature
- **Area:** packages/workbench (onboarding)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** sprint-161/task-001

## Goal
Every decision of the onboarding lives in a tested, React-free module: steps and transitions, the daemon
step's failure and time-limit rules, which action Retry runs, the provider-skip rule, and the persona plan.

## Context / why
`desktop-onboarding.md` § Behavior (the page), O10–O12, D16, D20, D21, D26, D27, P4, P5. The project keeps
testable decisions in pure modules and checks UI in a real window.

## Scope references
- `swe/features/desktop-onboarding.md` § 4 (screens), § Behavior (the page), O10–O12
- `packages/workbench/src/host/types.ts` (`LocalDaemonState`, `RemoteDaemonState`, `DaemonErrorCode`)
- `packages/workbench/src/features/daemons/daemon-presentation.ts` (`localStateView`, `remoteStateView`, `FAILED_LABELS`), `connect-current.ts`
- `packages/workbench/src/features/chat/onboarding-nudge.ts` (the configured rule)
- Create `packages/workbench/src/features/onboarding/onboarding-flow.ts` (+ `.test.ts`)

## What to build
- A reducer over steps `welcome-1..5 | persona | daemon | provider | summary` with events (continue, back, skip intro, choose persona, choose kind, submitted, state change, connection open, failure, time limit, retry, choose another, finish). `existing` stage skips `daemon` (D20); D26 ends with "hand over, open the Daemons dialog".
- Daemon-step outcome from inputs (`LocalDaemonState`, `RemoteDaemonState`, transport error code, connection status, elapsed time): `waiting{text}` | `failed{reason, retry}` | `connected`. Time limits per O11 (15 s for address and link from the first dial; local and SSH from their own states). "Choose another" only on `failed` (D27).
- SSH auto-actions (P4): `not_installed` → install, `outdated` → update, `stopped` → start, `running` with an idle connection → connect.
- Provider step shown iff `providerAuth` and every provider `configured === false` (P5).
- Persona plan: `scientist` → [viewer on, add `science`]; `coding` → [].

## Acceptance criteria
- [ ] Tests for each transition, both stages, D26, each kind's failure and time limit, the absence of "Choose another" while waiting, each SSH auto-action, and the provider rule over `true`/`false`/`"unknown"`/no capability.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/onboarding`
