# Task 006 — Workbench: Settings → Context category

- **Sprint:** sprints/sprint-192-auto-maintenance-settings
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002

## Goal
A Context category with omp's four Compaction controls, saving on commit and following other windows.

## Scope references
- `swe/features/context-shake.md` § Settings (Context category) table and rules, D9, D10; the approved
  mockup of 2026-12-14
- `packages/workbench/src/features/settings/settings-categories.ts` (+ test), `SettingsDialog.tsx`,
  `DaemonSettingsPanel.tsx` / `daemon-settings-view.ts` / `daemon-settings-actions.ts` (pattern)

## What to build
- Category "Context" after Extensions, gated by `contextSettings`.
- Section "Compaction": Auto-Compact switch; Compaction Method Order select with the two options and
  their descriptions; Compaction Threshold select (Default "Window less its reserve", 10–95 % with
  omp's descriptions); Compaction Token Limit select (Default "Use percentage-based threshold", 25K,
  50K, 100K, 150K, 200K, 300K, 500K); the other three disabled while Auto-Compact is off.
- The effective-trigger line for a 200K window ("On a 200K window, compaction starts at 140K tokens"),
  following the precedence; note when a token limit exceeds the window.
- Save on toggle/select; failures toast; `context_settings_update` refreshes an open dialog.
- Pure view model (`context-settings-view.ts`) with unit tests; React panel renders it.

## Acceptance criteria
- [ ] View-model tests: precedence line, disabled state, option lists.
- [ ] Browser check against the dev daemon: change in one window shows in another.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/settings`; `npx tsc -b packages/workbench`.
