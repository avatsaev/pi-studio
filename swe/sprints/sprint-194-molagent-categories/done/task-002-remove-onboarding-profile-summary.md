# Task 002 — pi-molagent: remove `/molagent:onboarding` and the work profile — Summary

- **Sprint:** sprints/sprint-194-molagent-categories
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
The command, its module and the session-start notice are gone. Nothing reads or writes `profile`; the skill map, context block, doctor and `status.json` show every skill. `profile` and `sharing.profile|skills|records` are stripped silently from every config layer before validation (`dropRetiredKeys`, `RETIRED_KEYS`); `sharing.feedback` stays and is user-only. `/molagent:init` computes programs and skill states from every skill on disk. `status.json` is contract 2 (no `profile`, per-skill `loaded`, or `needed_by[].loaded`; a version-1 `previous` file is not carried over). `lib/work_choices.*` (temporary, task-001) deleted.

## Files changed (../pi-molagent, branch skill-categories)
Deleted: `extension/onboarding.ts`, `lib/work_choices.mjs`, `lib/work_choices.d.mts`. Changed: `extension/index.ts`, `commands.ts`, `context.ts`, `config.ts`; `lib/skill_map.mjs`/`.d.mts`, `status.mjs`/`.d.mts`, `updates.mjs`, `init.mjs`; `test/status.schema.json`; `examples/molagent.json.example`; tests: `test/acceptance.mjs` (A56–A61 replaced by A56–A58; A62–A67, A77, A78, A82, A84, A161, A188 adapted; A90b new), `test/release/check.mjs` (A252, A259, A260, A266e, A267), `test/updates/p6.mjs`, `p6_fix.mjs`, `test/init/*` fixtures.

## Deviations
- `test/init/pbs-login` now asks a `programs_now` question (programs of every skill): `case.json` gained the answers `Later` and `true`; A188's expectation for it is `evidence,programs_now,write`. Other init fixtures changed in question text only; their inputs keep a saved `profile`, which tests that it is ignored.
- README, docs, CHANGELOG, `site/` untouched (task-005). Readiness block still on the disk scan (task-003). `lib/init_questions.json` text "the programs the loaded skills need" unchanged (fixtures embed it).
- pi-studio reads nothing of molagent's `status.json` (grep over `packages/*/src` and `desktop`): the contract bump is safe.

## Build & test results
```
node --experimental-strip-types test/acceptance.mjs      254 passed, 0 failed
node --experimental-strip-types test/release/run.mjs     33 passed, 0 failed
node --experimental-strip-types test/init/check.mjs      10 passed, 0 failed
node --experimental-strip-types test/updates/run.mjs     21 passed, 0 failed
npx tsc --noEmit -p .                                    14 errors (baseline 15; the removed onboarding.ts one is gone, none new)
node lib/status.mjs write … ; node test/status_check.mjs  valid
grep -rniE "molagent:onboarding|work profile|loadedByWork|readProfile" extension lib test   no matches
```
(Re-run by the orchestrator after the agent returned: acceptance, release, init, updates and tsc as above.)

## Acceptance criteria
- [x] The grep finds nothing in `extension lib test` (docs, CHANGELOG, site, README left to task-005).
- [x] A config with `profile` and the removed `sharing` keys loads without a warning (A62/A63).
- [x] `/molagent:init` lists quantum-chemistry programs for a config whose saved profile lacked them (A90b).

## Follow-ups
- `sharing.feedback` can no longer be written by a molagent command; hand-edited, read by `skill_feedback.py`.
