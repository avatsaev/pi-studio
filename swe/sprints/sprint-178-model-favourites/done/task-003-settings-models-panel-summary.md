# Task 003 — Settings → Models: reorder and remove — Summary

- **Sprint:** sprints/sprint-178-model-favourites
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
Settings → Models category: native drag, Up/Down, Alt+↑/↓, ×, `+ Add a model` (searchable, from `useProviderModels("pi")`), dimmed `Not available on this daemon` rows; without a catalogue the list shows undimmed with a note and Add disabled. Category sits after Appearance.

## Files created / changed
| File | Change |
|------|--------|
| `features/settings/settings-categories.ts` + test | modified |
| `features/settings/ModelsPanel.tsx`, `.module.css` | created |
| `features/settings/models-panel-view.ts` + test | created (6 tests) |

## How it satisfies the scope
See the task's acceptance criteria; testable parts are proven by 6 helper tests and the categories test; criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build:workbench                -> success (check-dist: ok)
$ npx tsc -b                             -> success
$ npm run lint                           -> no findings in changed files
$ npx oxfmt --check <changed files>      -> clean
$ npx vitest run packages/workbench      -> 205 files, 2962 tests passed (wave gate)
```

## Follow-ups / TODO(verify)
The panel intro names Alt+] / Alt+[ before the shortcut exists (task 178/004 confirms).
