# Task 001 — Proofs P1–P8: Pi's package skill filter with folder rules

- **Sprint:** sprints/sprint-193-skill-categories-daemon
- **Status:** done
- **Type:** test
- **Area:** server (resources)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
A test file that proves, against the Pi we ship (1.9.1), every filter behaviour the category storage relies on.

## Context / why
The design (skill-categories K4–K7) stores a category that is off as `!<folder>/**` in a package's `skills`
filter and relies on how Pi orders `!`, `+` and `-` patterns. The PM asked for this to be proven by a test;
the spec's earlier ground truth was taken against Pi 1.4.0.

## Scope references
- `swe/features/skill-categories.md` § Ground truth (P1–P8)
- `swe/architecture/pi-resource-management.md` § Ground truth
- `packages/server/src/resources/pi-sdk.ts` (the only importer of Pi's SDK)
- `packages/server/src/resources/toggle-patterns.ts`, `toggle-patterns.test.ts` (existing pattern tests)
- `node_modules/@earendil-works/pi-coding-agent/dist/core/package-manager.js` (`applyPatterns`, `applyPackageFilter`)

## What to build
- `packages/server/src/resources/category-filters.pi.test.ts`: a fixture package in a temp folder shaped like
  pi-molagent (`pi.skills: ["./packs"]`, skills at `packs/<field>/<pack>/<skill>/SKILL.md`, one extension file), a
  temp agent folder whose `settings.json` lists it as a local package entry; resolve through `pi-sdk.ts`
  (`DefaultPackageManager.resolve`) and assert:
  - P1 `!packs/a/**` excludes skills one, two and three levels below `packs/a`, and nothing else;
  - P2 `+<rel SKILL.md>` re-includes one of them; P3 `-<rel>` excludes whatever `+`/`!` say;
  - P4 a rule for a missing folder changes nothing; a skill created there afterwards is excluded;
  - P5 `skills: []` excludes every skill; P6 the package's extension is still resolved with a `skills` filter;
  - P8 `applyPackageToggle` on another skill leaves the `!` rule in place and in order.
- P7 (`pi install` / `pi update --extensions` keep an object entry's `skills` array): run with the bundled Pi CLI
  against the local package if Pi accepts it offline; otherwise record what could be run and leave P7 to the live
  check (sprint-197/task-002).
- Record the results in the spec's Ground truth (proof table: seen / not seen, date).

## Out of scope
Any production code.

## Acceptance criteria
- [ ] P1–P6 and P8 pass against the installed Pi; P7 run or explicitly deferred with the reason.
- [ ] The spec's TODO(verify) "P1–P8" item is updated with the outcome.

## Test / verification plan
- `npx vitest run packages/server/src/resources/category-filters.pi.test.ts`
- `npm run build:server`

## Notes
Follow the existing `*.pi.test.ts` convention (real Pi, e.g. `maintenance.pi.test.ts`). If a claim fails, stop
and report: the storage design depends on it.
