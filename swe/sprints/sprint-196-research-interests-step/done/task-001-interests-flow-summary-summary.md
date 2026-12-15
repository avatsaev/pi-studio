# Task 001 — Onboarding flow: the `interests` step, its model and the summary rows — Summary

- **Sprint:** sprints/sprint-196-research-interests-step
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
`onboarding-flow.ts`: step `science` → `interests`; `InterestsOutcome` (`saved{labels, alwaysLabels, setup?} | save_failed{setup?} | unavailable | skipped`); events `interestsEligibility`, `interestsEnded`; `PersonaPlan.packLabel` (null for coding, "MolAgent science tools" for scientist). New pure `interests-step.ts`: eligibility (R2), `interestsPlan` (installing/unavailable/ready), `packIdentities`, `categoriesFor`, checkbox model (initial ticks from `default`, Select all checked/unchecked/mixed, "<n> selected"), `requestsFor` (one per package, every non-`always` id), `interestsOutcome`, texts. `summary-step.ts`: "Connection", "Model providers", the persona's pack label, no "Kind of work", "Skill categories" and "Machine setup" per R9, `summaryButtonLabel(persona)`. `science-step.ts`, `use-science-eligibility.ts` deleted.

## Files changed
`onboarding-flow.ts`, `interests-step.ts` (+ test, 30 tests), `summary-step.ts`, `persona-apply.ts`, `onboarding-store.ts` (+ their tests), `packages/workbench/AGENTS.md`.

## Notes
- `always` categories (Core) are in the model for the summary only: never a checkbox, not counted in "<n> selected", not part of Select all, not sent.
- R5 TODO(verify) closed: both the set and the list pack answers carry `packs[].packages[].identity`, so `listExtensionPacks()` is not needed (covered in `interests-step.test.ts`).
- With several packages the summary's `setup` is the first group's that has one (one package exists today).
- The components were wired by task-003 in the same wave; this task and task-003 ended on one green gate.

## Build & test results
```
npx vitest run packages/workbench/src/features/onboarding packages/workbench/src/hooks   30 files, 415 passed
```
Wave gate (2026-12-15): `npm run build` ok; `npm run typecheck` 0 errors; `npm run lint` only pre-existing `no-array-sort` warnings (public-api.test.ts, use-explorer.ts); `npm test` 484 files / 7464 tests passed; `npm run fmt:check` flags only `.pw.mjs`, `.pwserver.mjs` (untracked, not this change) and three `context_settings_*` fixtures (pre-existing).

## Acceptance criteria
- [x] Unit: every R2/R4/R5/R8/R9 branch; Select all states and count; requests from ticks; "Coding" summary unchanged but for the renamed rows.
