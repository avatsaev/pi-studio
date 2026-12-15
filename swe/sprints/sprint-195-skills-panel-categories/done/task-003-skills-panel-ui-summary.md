# Task 003 — SkillsPanel: category rows, lock, switches, "No skills yet." — Summary

- **Sprint:** sprints/sprint-195-skills-panel-categories
- **Completed:** 2026-12-15 (visual proof in task-004)
- **Status:** done

## What was implemented
`SkillsPanel.tsx` renders a package's categories when `useSkillCategoryToggle().available` and the group has `categories`: a row per category (expand arrow only when expandable; ellipsized label; count text when not expanded; lucide `Lock` labelled "Always on" for always-on rows, the panel's `Switch` otherwise); expanded rows show the category's skills with the existing skill row under a left guide line; "No skills yet." muted italics for an enabled empty category; "Other skills" after the categories. Expansion is component state, collapsed by default; switching off collapses. The category toggle error shows as a dismissable `rowError` above the categories. Without the flag or categories the group renders as before. Curated confirmation: already removed by task-001.

## Files changed
`packages/workbench/src/features/skills/SkillsPanel.tsx`, `SkillsPanel.module.css` (design tokens only).

## Deviation
While a package's category toggle is pending all of that package's category switches are disabled (the hook tracks pending per `source`).

## Build & test results
```
npm run build:workbench   ok (vite built, check-dist ok)
npx oxlint SkillsPanel.tsx   clean   (CSS not linted)
```
Wave gate (2026-12-15): `npm run build` ok; `npm run typecheck` 0 errors; `npm run lint` only pre-existing `no-array-sort` warnings (public-api.test.ts, use-explorer.ts); `npm test` 484 files / 7464 tests passed; `npm run fmt:check` flags only `.pw.mjs`, `.pwserver.mjs` (untracked, not this change) and three `context_settings_*` fixtures (pre-existing).

## Acceptance criteria
- [~] The panel shows the mockup's states: written, not yet seen (task-004).
- [x] Packages without categories and the other groups: same code path as before.
- [x] Lint clean for the changed TSX.
