# Task 005 — pi-molagent: docs, changelog, version, gates — Summary

- **Sprint:** sprints/sprint-194-molagent-categories
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
pi-molagent's README, `docs/CONFIG.md` (profile section replaced by "Retired keys"; user-only keys `sharing`, `feedback`, `rules`), `docs/INSTALL.md` (step 1 "Your skills: categories"), `docs/QUANTUM.md`, `site/` (docs.html, index.html, install.sh, `site/docs/*` regenerated with the repo's `site/sync-docs.sh`) describe categories instead of the work profile: switched in Pi Studio's Settings → Skills or with Pi's own skill filters in plain Pi; `/molagent:init` and the doctor check programs for every skill; the session block names only loaded skills; the pipelines run with Quantum off. `piStudio.skillCategories` appears once, as a developer note. `CHANGELOG.md` `[4.0.0] - 2026-12-15`; version 4.0.0 in `package.json`, `package-lock.json` (2) and the site badges (3); release check A244 now pins 4.0.0 (previous heading `[3.3.0]`).

## Files changed (../pi-molagent, branch skill-categories)
`README.md`, `docs/CONFIG.md`, `docs/INSTALL.md`, `docs/QUANTUM.md`, `site/docs.html`, `site/index.html`, `site/install.sh`, `site/docs/{CONFIG,INSTALL,QUANTUM}.md`, `CHANGELOG.md`, `package.json`, `package-lock.json`, `test/release/check.mjs`. `AGENTS.md` never mentioned the profile.

## Deviations
- `site/index.html` had no "STEP 2" command left: the card became "Choose which categories are on" (no command); the commands tile went from 6 to 5; docs.html says "Four commands, plus /reload".

## Complete gate list (resolves the TODO(verify))
No CI config, no package scripts, no lint. Runnable checks: `node --experimental-strip-types test/acceptance.mjs` (also runs the release, update and feedback checks); `… test/release/run.mjs`; `node test/updates/run.mjs`; `… test/init/check.mjs`; `node test/probe/check.mjs`; `node test/tools/check.mjs`; `node test/skills/run.mjs` (35 skill checks); `node lib/status.mjs write …` + `node test/status_check.mjs <file>`; `npx tsc --noEmit -p .`.

## Build & test results
| Check | Result |
|---|---|
| acceptance | 255 passed, 0 failed (agent and orchestrator runs) |
| release/run | 34 passed, 0 failed (A244, A270 included) |
| updates/run | 21 passed, 0 failed |
| init/check | 10 passed, 0 failed |
| tools/check | 9 passed, 0 failed |
| status_check | valid |
| tsc | 14 errors (15 before this branch's work; none new) |
| probe/check | 10 passed, 1 failed (probe-4) |
| skills/run | 31 of 35 pass; failing: forcefield-opls (ligpargen-from-mol-1, -2), gaussian-adiabatic-ip-ea (-7, -13), plot-standards (-1), polymer-builder (-13) |
| `grep -rniE "molagent:onboarding\|work profile" README.md docs site` | no matches |

probe-4 and the four skill failures were reproduced by the task agent on a `git archive` of `HEAD` (same ids): not caused by this branch. [INFERENCE] likely local Python/matplotlib versions and a probe fixture holding the user id; not confirmed. The orchestrator did not re-run probe or skills.

## Acceptance criteria
- [x] The grep finds nothing.
- [~] "Every gate passes": all gates this branch touches pass; probe-4, four skill checks and 14 tsc errors exist on `HEAD` as well. The owner decides whether they block the merge.

## Follow-ups
- Untracked `test/init/pbs-login/molagent.json` is the regenerated expected output of that init fixture (task-002); it belongs in the branch's commit.
- Nothing committed, pushed or merged; the branch merges only after the Pi Studio release (K16).
