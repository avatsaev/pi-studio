# Task 004 — Live check: the onboarding with research interests (desktop, Linux)

- **Sprint:** sprints/sprint-196-research-interests-step
- **Status:** done
- **Type:** test
- **Area:** desktop + daemon
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002, task-003, sprint-193/task-004, sprint-194/task-001

## Goal
The onboarding's addition 2026-12-15 acceptance seen in the desktop app.

## Scope references
- `swe/features/desktop-onboarding.md` § Acceptance (Addition 2026-12-15)
- `desktop/docs/platform-checks.md` (O-L rows of the science step: replace them)

## What to build
Nothing permanent. With a new app folder (`--onboarding` or a scratch user-data folder) and a scratch daemon home:
1. "Computational Chemistry - MolAgent": the `science` pack installs pi-molagent from GitHub `main` (no catalog
   yet), so the step is skipped and the summary reads "All. Change them in Settings → Skills". Seen once.
2. Replace the installed checkout under the scratch Pi home (`<agentDir>/git/github.com/avatsaev/pi-molagent`)
   with the sprint-194 branch, then run the onboarding again on a new app folder with that daemon: the wait or
   the step, nine categories, defaults; Continue with only Molecular dynamics; `settings.json` holds
   `!packs/quantum-chemistry/**`; no agent was created; summary per R9 and "Start using MolAgent"; a new chat lacks
   the Gaussian skills. Again with nothing ticked: "None (Core only)".
3. "Coding": no step, "Start using Pi Studio".
4. Update `desktop/docs/platform-checks.md` and the spec's acceptance lines with what was seen.

## Acceptance criteria
- [ ] Each case recorded with date; anything not seen named.

## Test / verification plan
- The run above.
