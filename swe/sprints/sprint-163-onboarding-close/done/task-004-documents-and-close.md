# Task 004 — Documents and spec close

- **Sprint:** sprints/sprint-163-onboarding-close
- **Status:** done
- **Type:** docs
- **Area:** desktop docs, workbench docs, fern, swe
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002, task-003

## Goal
Every document describes the onboarding as built, and the specs and plan record what was proven.

## Context / why
The repository's docs-sync rule; `desktop-onboarding.md` § Acceptance (docs).

## Scope references
- `desktop/AGENTS.md`, `desktop/README.md`, `desktop/docs/architecture.md`, `desktop/docs/control-protocol.md` (`--onboarding`, `onboarding_*` commands, the `onboarding_tour` event, `ui.inspect.onboarding`), `desktop/docs/platform-checks.md`
- `packages/workbench/AGENTS.md`, `packages/workbench/README.md` (the `onboarding` host member, `features/onboarding/`, `features/extensions/`)
- `swe/architecture/workbench-host-adapter.md` (the `onboarding` member into the main contract)
- `fern/` desktop pages (first launch), root `README.md` and root `AGENTS.md` (the desktop paragraph: first launch now asks before downloading)
- `swe/features/desktop-onboarding.md` status line and ticked criteria; `swe/MAIN-SCOPE.md` row and open-questions entry; `swe/grills/desktop-onboarding.md` (built note)

## Acceptance criteria
- [ ] No document says the first launch installs the local daemon without asking.
- [ ] The control protocol page lists the new flag, commands, event and `ui.inspect` part.
- [ ] Spec, index and plan rows say built, with sprints 159–163.

## Test / verification plan
- `cd fern && fern check`
- `grep -rn "first launch" desktop/docs desktop/README.md fern/pages README.md` reviewed.
