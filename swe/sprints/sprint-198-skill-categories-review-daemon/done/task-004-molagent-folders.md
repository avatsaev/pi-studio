# Task 004 — pi-molagent: categories list folders

- **Sprint:** sprints/sprint-198-skill-categories-review-daemon
- **Status:** done
- **Type:** refactor
- **Area:** pi-molagent (`../pi-molagent`, branch `skill-categories`)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
pi-molagent's `catalog.json` follows K17: each category lists `folders`; its own `fields` stays for its skill map.

## Scope references
- `swe/features/skill-categories.md` K17, § Package contract, § pi-molagent
- `../pi-molagent/catalog.json`, `test/acceptance.mjs` (A55 ~l.1710, the check near l.2423), `extension/catalog.ts`
  (`readFieldOrder`, reads `fields` only: unchanged), `README.md`, `CHANGELOG.md` (4.0.0 entry, unreleased), `docs/CONFIG.md`/`site/docs/CONFIG.md` if they show the shape

## What to build
- `categories[].fields` (ids) → `categories[].folders` (the fields' `folder` values, same order). No other change to
  ids, labels, order, defaults, `setup`.
- A55 validates the new contract (segment allowlist, 1–16 folders, no nesting, every folder is a `fields[].folder`
  so the skill map and the categories stay in step); the near-l.2423 check reads `folders`.
- Docs that describe the category shape follow; the 4.0.0 changelog entry says categories list folders.

## Acceptance criteria
- [ ] `node --experimental-strip-types test/acceptance.mjs` passes; `node --experimental-strip-types test/release/run.mjs` passes.
- [ ] `npx tsc --noEmit -p .` error count unchanged (15 before).
- [ ] Committed on `skill-categories` (not pushed).

## Test / verification plan
- The three commands above in `../pi-molagent`.
