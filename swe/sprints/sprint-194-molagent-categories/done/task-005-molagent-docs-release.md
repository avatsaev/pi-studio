# Task 005 — pi-molagent: docs, changelog, version, gates

- **Sprint:** sprints/sprint-194-molagent-categories
- **Status:** done
- **Type:** docs
- **Area:** pi-molagent (`../pi-molagent`, branch `skill-categories`)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, task-002, task-003, task-004

## Goal
pi-molagent's documents describe categories instead of the work profile, and the branch is ready for a pull
request that merges **after** the Pi Studio release carrying sprints 193–197 (skill-categories K16).

## Scope references
- `swe/notes/molagent-onboarding-skill-categories-pm.md` § 8.5
- `../pi-molagent/README.md`, `docs/CONFIG.md`, `docs/INSTALL.md` § 1, `docs/QUANTUM.md`, `site/docs/` copies,
  `site/index.html`, `site/docs.html`, `CHANGELOG.md`, `package.json` `version`, `AGENTS.md`

## What to build
- Docs: skills are grouped into categories switched in Pi Studio's Settings → Skills (or Pi's own skill filters
  in plain Pi); no `/molagent:onboarding`, no work profile; `/molagent:init` checks programs for every skill.
- `CHANGELOG.md`: a `4.0.0` entry (removed command and profile; catalog version 2; init for all skills; readiness
  names only loaded skills; pipeline texts). `package.json` version `4.0.0`.
- Run the repository's full gates.

## Acceptance criteria
- [ ] `grep -rn "molagent:onboarding\|work profile" README.md docs site` finds nothing.
- [ ] Every gate of the repository passes on the branch.

## Test / verification plan
- In `../pi-molagent`: `node --experimental-strip-types test/acceptance.mjs`, `node test/release/check.mjs`, and
  every other check its README or CI names (TODO(verify): the complete list).

## Notes
Do not merge or push to `main`: the curated source is unpinned, so a merge reaches every Pi Studio user at their
next update. The owner merges after the Pi Studio release.
