# Task 003 — pi-molagent: name only the skills Pi loaded — Summary

- **Sprint:** sprints/sprint-194-molagent-categories
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
`lib/skill_map.mjs` gains `loadedSkills({piSkills, skills, locals})` (disk-scan records that Pi's list holds, matched under the skill's own name or its local version's; skills with `disableModelInvocation` excluded, like the map; `piOf` shared with `buildEntries`). `extension/index.ts` hands `buildContextBlock` a probe filtered by it whenever Pi gives a skill list, so every skill name in the block (ready, not ready, "MORE ON DEMAND … the skill X", plots) is a loaded one, with the map on or off and also without editable sections. The doctor, `/molagent:init`, `status.json` and `molagent_skills` keep using every skill on disk.

## TODO(verify) resolved
The session block is built only at `before_agent_start` (`extension/index.ts`, the single `buildContextBlock` call), where Pi's loaded list `event.systemPromptOptions.skills` is already in hand: nothing needed moving. If Pi gives no `skills` array (old Pi / A257), the block keeps the disk scan (unchanged).

## Files changed (../pi-molagent, branch skill-categories)
`lib/skill_map.mjs`, `lib/skill_map.d.mts` (generic declaration), `extension/index.ts`, `test/release/check.mjs` (new A270).

## A270
Drives the real extension with Pi's own `DefaultPackageManager.resolve()` and `skills: ["!packs/quantum-chemistry/**"]` (35 → 17 skills): with `skill_map.on` false and true no Gaussian skill is named, ready or not, and no "the skill gaussian" line; with everything on the 18 Gaussian skills are named. Verified to fail when the fix is removed.

## Build & test results
```
node --experimental-strip-types test/acceptance.mjs     255 passed, 0 failed
node --experimental-strip-types test/release/run.mjs     34 passed, 0 failed (A270 included)
node --experimental-strip-types test/init/check.mjs      10 passed, 0 failed
node --experimental-strip-types test/updates/run.mjs     21 passed, 0 failed
npx tsc --noEmit -p .                                    14 errors (pre-existing; none new)
```

## Acceptance criteria
- [x] With `skill_map.on: false` and `!packs/quantum-chemistry/**`, the session block names no Gaussian skill (A270).
- [x] With the map on, output unchanged (A257, A259, A262, A267 green).

## Follow-ups
task-005: document that the session block names only Pi-loaded skills; fill the gate list.
