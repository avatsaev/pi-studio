# Task 002 — pi-molagent: remove `/molagent:onboarding` and the work profile

- **Sprint:** sprints/sprint-194-molagent-categories
- **Status:** done
- **Type:** refactor
- **Area:** pi-molagent (`../pi-molagent`, branch `skill-categories`)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
No command, message, doctor line, status field or config key of the work profile is left; `/molagent:init`
checks programs for every skill.

## Scope references
- `swe/features/skill-categories.md` § pi-molagent
- `swe/notes/molagent-onboarding-skill-categories-pm.md` § 8.2 (file list, line numbers as of `b11acab`)
- `../pi-molagent/extension/onboarding.ts` (whole file), `extension/index.ts:113-216, 312` (profile state, the
  session-start notice, `registerOnboarding`), `extension/commands.ts:121, 237, 309-325, 342, 557` (doctor),
  `extension/context.ts:189-224` (`Loading.loaded/notLoaded`, the "outside the user's work profile" line),
  `extension/config.ts:216-231, 264, 485` (`ProfileSchema`, `SharingSchema`, `USER_ONLY_KEYS`),
  `lib/status.mjs` (`loadedByWork`, `profile`, per-skill `loaded`), `lib/status.d.mts`, `test/status.schema.json`,
  `lib/updates.mjs:538-570` (`onboardingDate`), `lib/init.mjs:902-905, 1726`, `lib/skill_map.mjs` (`listed`),
  `examples/molagent.json.example`

## What to build
- Delete the command and its module; delete the session-start "Run /molagent:onboarding…" notice.
- Skill map and session block: every skill Pi loaded is listed (no `listed`/profile split, no "outside the user's
  work profile" lines).
- Doctor: no "Work profile" section and no "(outside your profile)" annotations.
- `status.mjs`/`status.json`: no `profile`, no per-skill `loaded`; bump the status contract version; update
  `status.d.mts` and `test/status.schema.json`.
- `updates.mjs`: no `onboarding` field. `init.mjs`: programs of every skill on disk (`neededPrograms(all skills)`).
- Config: `profile` and `sharing.profile|skills|records` removed from the schema, yet an existing user file holding
  them loads with no warning and no error (they are ignored); `sharing.feedback` unchanged. The byte-preserving
  writer stays only if `sharing.feedback` still needs it.
- Tests: A56–A60 removed or rewritten to the new behaviour (a saved profile ignored, no notice, no command);
  `test/release/check.mjs` A259, A267 and the other profile cases rewritten.

## Out of scope
Readiness from Pi's loaded skills (task-003); docs (task-005).

## Acceptance criteria
- [ ] `grep -rn "molagent:onboarding\|work profile\|loadedByWork\|readProfile" extension lib test` finds nothing
      but the CHANGELOG's history.
- [ ] A config with `profile` and the three removed `sharing` keys loads without a warning.
- [ ] `/molagent:init` lists programs of quantum-chemistry skills with a config that had a profile without them.

## Test / verification plan
- In `../pi-molagent`: `node --experimental-strip-types test/acceptance.mjs`, `node test/release/check.mjs`,
  `node test/status_check.mjs` (if it is a runnable check), and the TypeScript check the repository uses.
