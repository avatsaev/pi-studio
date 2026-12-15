# Task 003 — pi-molagent: name only the skills Pi loaded

- **Sprint:** sprints/sprint-194-molagent-categories
- **Status:** done
- **Type:** feature
- **Area:** pi-molagent (`../pi-molagent`, branch `skill-categories`)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002

## Goal
A skill switched off in Pi's settings is never named to the model, whatever the skill-map setting.

## Context / why
The skill map is built from Pi's loaded skills, but the session block's readiness lines (`skillBlock`, used when
`skill_map.on` is false or Pi has no editable sections) and its "NOT ready" list come from the disk scan
(`probe.skills`). With the profile gone, switched-off skills would be named there as "ready" with a path to read.

## Scope references
- `swe/features/skill-categories.md` § pi-molagent, TODO(verify) (where Pi's list is available)
- `../pi-molagent/extension/context.ts` (`skillBlock`), `extension/index.ts:279-305` (`before_agent_start`,
  `opts.skills`), `lib/skill_map.mjs` (`buildEntries`)

## What to build
- The session block's ready and not-ready lists take the names of the skills Pi loaded for this session (the list
  `before_agent_start` receives) and keep only disk-scan entries among them; a skill of the user's own packs or of
  no pack follows the same rule.
- The doctor and `/molagent:init` keep using every skill on disk (programs for all, PM § 7).

## Acceptance criteria
- [ ] With `skill_map.on: false` and `!packs/quantum-chemistry/**` in Pi's settings, the session block names no
      Gaussian skill, ready or not.
- [ ] With the map on, unchanged output (A259-style check).

## Test / verification plan
- In `../pi-molagent`: a new acceptance or release check for the case above;
  `node --experimental-strip-types test/acceptance.mjs`, `node test/release/check.mjs`.

## Notes
TODO(verify): if the readiness block is built before Pi's list is known (session start), build it at
`before_agent_start` instead, as the map is.
