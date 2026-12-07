# Task 001 — The molecule viewer is off by default — Summary

- **Sprint:** sprints/sprint-160-extensions-panel-viewer-default
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
`VIEWER_DEFAULTS = { molviewer: false }`; `isViewerEnabled(id) = viewers[id]?.enabled ?? VIEWER_DEFAULTS[id] ?? true` (store method and export); `setConfig` always sends `enabled` (row value, else the default); the molecule row says "Off by default."

## Files created / changed
| File | Change |
|---|---|
| `packages/workbench/src/viewer-plugins/viewer-settings-store.ts` | default table, `isViewerEnabled`, `setConfig` |
| `packages/workbench/src/viewer-plugins/viewer-settings-store.test.ts` | rewritten and extended |
| `packages/workbench/src/features/settings/ViewersPanel.tsx` | description, comment |
| `packages/workbench/src/features/files/open-file-tab.test.ts` | new: `.pdb` opens as text with no row |
| `packages/workbench/src/features/workspace/reopen-client-tabs.test.ts` | saved molecule tab reopens as file tab |
| `packages/workbench/src/hooks/use-external-pane-drop.test.ts` | tests that assumed a default molecule tab now enable the viewer |

## Build & test results
`npx vitest run packages/workbench/src`: 156 files, 2061 tests passed; `npm run typecheck` clean.

## Acceptance criteria
- [x] molviewer false / pdfviewer true with no row in every store state; unknown id true
- [x] `setConfig("molviewer", …)` with no row sends `enabled: false`
- [x] molecule file and saved molecule tab open as text with no row

## Follow-ups / TODO(verify)
No caller of `setConfig("molviewer", …)` exists in `packages/workbench/src`. Stale doc statements for 160/004: `docs/MOLVIEWER_DECOUPLING.md` :430, :467 (and the "degrade to enabled" passages near :820, :839, § 4.4); root `AGENTS.md` :621-632; `packages/workbench/AGENTS.md` :1442-1447 and :2132.

## Wave gate
Wave 1 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0 (warnings only, none in changed files); `npm test` 352 files / 5134 tests passed; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok after the two shell tests and one app test that assumed no settings.json after open were updated. `npm run fmt:check` reports 25 pre-existing files; none is a changed file.
