# Task 002 — Gates and live check

- **Sprint:** sprints/sprint-200-skill-categories-review-close
- **Status:** done
- **Type:** test
- **Area:** whole repo, live daemon
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, sprint-198/task-004

## Goal
Full gates green after the review changes; the fixes seen against a real daemon with the updated pi-molagent branch.

## What to do
- `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run fmt:check` (changed files clean),
  `cd desktop && cargo fmt --all && cargo xtask ci`.
- Throwaway daemon (own `PI_STUDIO_HOME`/Pi home per command, never the user's daemon) with `../pi-molagent` as a
  local package: categories listed; two concurrent `skills_set_categories_request` on two categories both land and
  answer `ok`; switching the package off disables the switches in Settings → Skills (Chromium); a start with
  `autoSync: false` completes a missing rule. Append the results to `packages/server/docs/skill-categories-live-results.md`.

## Acceptance criteria
- [ ] All gates green (pre-existing warnings/fixtures noted, not fixed).
- [ ] Live results appended.
