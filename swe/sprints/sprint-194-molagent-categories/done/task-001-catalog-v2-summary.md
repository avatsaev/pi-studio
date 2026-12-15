# Task 001 — pi-molagent: catalog version 2 — Summary

- **Sprint:** sprints/sprint-194-molagent-categories
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
`catalog.json` v2: 11 fields (id, title, folder), the nine categories in order (Core always; Molecular dynamics and Quantum chemistry and DFT default on), `setup` text, no `choices`; four new field folders not created. `package.json` `piStudio.skillCategories`. New `extension/catalog.ts` `readFieldOrder(pkgRoot)` (reads only `fields`) feeds the skill map. A55 rewritten as a validator of the Package contract (limits, ids, folder rules, one always category, order, defaults, labels, setup).

## Files created / changed (../pi-molagent, branch skill-categories)
`catalog.json`, `package.json`, `extension/catalog.ts` (new), `extension/index.ts`, `extension/onboarding.ts`, `lib/status.mjs`, `lib/work_choices.mjs` + `.d.mts` (new, temporary), `test/acceptance.mjs`, `README.md`.

## Deviations
- The six old work `choices` moved verbatim into `lib/work_choices.mjs` so the profile code and its tests (A56–A60, A77/A78/A82, A90–A110) stay green until task-002, which deletes that module with the command and `loadedByWork`.
- `readCatalog` in `onboarding.ts` now needs `fields` and `categories` and derives `always` per field from the always category (also deleted by task-002).
- The A55 validator lives in the test: pi-molagent's code never reads `piStudio` (K1).
- A224 (feedback run-log order) failed once in two earlier runs and passed on the third and on a pristine HEAD copy: judged a timing flake. It passed in the wave gate.

## Build & test results
```
node --experimental-strip-types test/acceptance.mjs     258 passed, 0 failed (A55 included)
node --experimental-strip-types test/release/run.mjs    33 passed, 0 failed
npx tsc --noEmit -p .                                   15 errors, identical to before the change (stash comparison)
```
Wave gate, pi-molagent (branch skill-categories): `node --experimental-strip-types test/acceptance.mjs` 258 passed, 0 failed; `node --experimental-strip-types test/release/run.mjs` 33 passed, 0 failed; `npx tsc --noEmit -p .` 15 errors before and after (pre-existing, none introduced).

## Acceptance criteria
- [x] A55 passes; the skill map still orders groups by field (A259/A267 and A55's `readFieldOrder` check).

## Follow-ups
- task-002 deletes `lib/work_choices.*`. task-005 updates `README.md` l.61, `docs/CONFIG.md` l.86/91, `site/docs.html`, `site/index.html`.
