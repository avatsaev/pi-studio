# Task 002 — Full gates, remaining live proofs, spec close

- **Sprint:** sprints/sprint-197-skill-categories-close
- **Status:** done
- **Type:** test + docs
- **Area:** whole repo
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, sprint-194/task-005, sprint-195/task-004, sprint-196/task-004

## Goal
The change is green on every gate and its specs say what was built and seen.

## Scope references
- `swe/features/skill-categories.md` § Acceptance 1, 11, 12, § TODO(verify)
- `swe/features/desktop-onboarding.md`, `swe/features/skills-manager.md`, `swe/MAIN-SCOPE.md`, `swe/sprints/PLAN.md`
- `swe/av-swe.config.json` gates; `desktop/` gate (`cd desktop && cargo xtask ci`) since workbench changed

## What to build
- Acceptance 11: a scratch daemon with the sprint-194 branch installed; add a field folder to an off category in the
  installed catalog, run Settings → Extensions → update (or restart the daemon): the folder's rule appears.
- Acceptance 12: the grep for `molagent` over `packages/*/src` (tests excluded) matches only display texts.
- P7 if sprint-193/task-001 deferred it: `pi update --extensions` keeps the `skills` array (GitHub source).
- Gates: `npm run build`, `npm run typecheck`, `npm run lint`, `npm run fmt:check`, `npm test`;
  `cd desktop && cargo fmt --all && cargo xtask ci`.
- Specs: status lines to "built" with dates and what was seen/not seen; tick acceptance; PLAN.md sprint notes.

## Acceptance criteria
- [ ] All gates green after the last change.
- [ ] Specs and PLAN.md updated.

## Test / verification plan
- The gates above.

## Notes
Release order (skill-categories K16): this branch's pull request ships first; the owner merges pi-molagent's
`skill-categories` branch after that release.
