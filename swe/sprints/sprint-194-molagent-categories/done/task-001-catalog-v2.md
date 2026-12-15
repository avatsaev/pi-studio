# Task 001 — pi-molagent: catalog version 2 and the `piStudio.skillCategories` key

- **Sprint:** sprints/sprint-194-molagent-categories
- **Status:** done
- **Type:** feature
- **Area:** pi-molagent (`../pi-molagent`, branch `skill-categories`)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
pi-molagent declares its skill categories in the contract Pi Studio reads, without moving a folder.

## Scope references
- `swe/features/skill-categories.md` K2, K3, K13, § Package contract, § pi-molagent
- `../pi-molagent/catalog.json`, `../pi-molagent/package.json`
- `../pi-molagent/extension/onboarding.ts` (`readCatalog`), `../pi-molagent/extension/index.ts:297` (field order of the skill map)
- `../pi-molagent/test/acceptance.mjs` A55 (catalog vs `packs/` folders)

## What to build
- `catalog.json` → `"catalog": 2`:
  - `fields`: keep `id`, `title`, `folder` of today's seven; add one field per new category (`monte-carlo`,
    `kinetic-monte-carlo`, `qm-mm`, `cheminformatics`, folders `packs/<id>`, not created); drop `always` from fields.
  - `categories` in this order: Core (always: `core`, `building-analysis`); Molecular dynamics (default:
    `molecular-dynamics`, `force-fields`); Quantum chemistry and DFT (default: `quantum-chemistry`); Coarse-grained
    simulations (`coarse-grained`); Machine-learned interatomic potentials (MLIPs) (`ml-potentials`); Monte Carlo
    simulations; Kinetic Monte Carlo; QM/MM and multiscale; Cheminformatics and docking.
  - `setup`: "Run /molagent:init to configure scientific programs and cluster settings."
  - `choices` removed.
- `package.json`: `"piStudio": {"skillCategories": "catalog.json"}` (kept in `files` with `catalog.json`).
- Move the catalog reading the skill map needs (field order) out of `onboarding.ts` into a small module (e.g.
  `extension/catalog.ts`) that reads only `fields`; `index.ts:297` uses it instead of `state.profile.catalog`.
- A55 rewritten: every `packs/*` folder is a field; every field in at most one category; category ids unique;
  exactly one `always` category; the `piStudio` key names the file; the catalog passes Pi Studio's validation rules
  (ids, label length, no glob characters in folders, no nested folders).

## Out of scope
Removing the command and the profile (task-002).

## Acceptance criteria
- [ ] A55 passes; the skill map still orders groups by field.

## Test / verification plan
- In `../pi-molagent`: `node --experimental-strip-types test/acceptance.mjs` (A55 and the skill-map checks),
  `node test/release/check.mjs`.

## Notes
pi-molagent's code never reads the `piStudio` key (skill-categories K1).
