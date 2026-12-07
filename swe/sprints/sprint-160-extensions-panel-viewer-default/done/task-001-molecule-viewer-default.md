# Task 001 — The molecule viewer is off by default

- **Sprint:** sprints/sprint-160-extensions-panel-viewer-default
- **Status:** done
- **Type:** feature
- **Area:** packages/workbench (viewer plugins, settings)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
With no stored row, the molecule viewer reads off and the PDF viewer on, in every state of the store; a
config write never switches the molecule viewer on by accident.

## Context / why
Grill D10, P1, P2; `molecule-viewer-default.md` V1–V5. Workbench only: the daemon keeps "absent row =
enabled" for rows it creates and knows nothing about viewers.

## Scope references
- `swe/features/molecule-viewer-default.md` (all)
- `packages/workbench/src/viewer-plugins/viewer-settings-store.ts` (`isViewerEnabled` `:58-60`, module-level `:149`, `hydrate`, `setEnabled`, `setConfig`), `viewer-settings-store.test.ts` (`:70-75`, `:90-91`, `:109`, `:123`, `:140`)
- `packages/workbench/src/features/settings/ViewersPanel.tsx` (`VIEWER_ROWS`)
- Gate points that need no change but are checked: `features/files/open-file-tab.ts`, `features/workspace/reopen-client-tabs.ts` (`tabFromIdentity`), `TabStrip.tsx`, `FileContextMenu.tsx`

## What to build
- `VIEWER_DEFAULTS = { molviewer: false }`; `isViewerEnabled(id) = viewers[id]?.enabled ?? VIEWER_DEFAULTS[id] ?? true` for the store method and the export.
- `setConfig(id, config)` with no row sends `enabled: isViewerEnabled(id)` in the patch (V2).
- The molecule row's description says "Off by default".
- Tests: rewrite the store tests that assert the molecule viewer on without a row; add a `tabFromIdentity` test that a saved `molecule:<path>` reopens as a file tab with no row, and an `openFileTab` test that a `.pdb` opens as text.

## Acceptance criteria
- [ ] `isViewerEnabled("molviewer")` is false and `"pdfviewer"` true with no row: before hydration, after it, with an incapable client, after an RPC failure; an unknown id is true.
- [ ] `setConfig("molviewer", …)` with no row sends `enabled: false`.
- [ ] A molecule file opens as text and a saved molecule tab reopens as text with no row.

## Test / verification plan
- `npx vitest run packages/workbench/src/viewer-plugins packages/workbench/src/features/workspace packages/workbench/src/features/files`
- `npm run typecheck`

## Notes
TODO(verify) from the spec: whether anything calls `setConfig("molviewer", …)` today; V2 stays either way.
`docs/MOLVIEWER_DECOUPLING.md` § 4.4 and the AGENTS.md texts are updated in task-004.
