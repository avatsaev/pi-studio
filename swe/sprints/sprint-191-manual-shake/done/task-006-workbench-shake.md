# Task 006 — Workbench: Shake button, `/shake`, divider label

- **Sprint:** sprints/sprint-191-manual-shake
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001

## Goal
Users can shake from the context meter popover and from the composer, and see the result as a divider.

## Scope references
- `swe/features/context-shake.md` § Timeline and UI, D7, § TODO(verify) T4; mockups in the session of
  2026-12-14 (popover with "Compact now" primary and "Shake" outlined; slash picker row; divider
  "Context shaken · 84k → ~31k · 12 regions")
- `packages/workbench/src/features/workspace/ContextMeterPopover.tsx`, `compact-action.ts`
- `packages/workbench/src/features/chat/slash-commands.ts`, `Composer.tsx`
- `packages/workbench/src/features/chat/rows/CompactionRow.tsx`, `src/timeline/compaction.ts`,
  `src/stores/compaction-store.ts`

## What to build
- Popover: an outlined "Shake" button beside "Compact now" with the line "Remove heavy old tool
  output, no model call", disabled while running or compacting; on `nothing_to_shake` an inline note
  ("Nothing to shake: no heavy content outside the last ~4k tokens").
- `/shake` client-side built-in beside `/compact` ("Shake: remove old tool output, no model call");
  `nothing_to_shake` from `/shake` shows the existing toast.
- Divider: a `compaction` row with `method: "shake"` reads "Context shaken · X → ~Y · N regions",
  "(auto)" when `reason: "threshold"`; check a row without `reason`/`summary` renders cleanly (T4).
- Meter shows `~estimatedTokensAfter` until the next stats poll, like after a compaction.
- Hidden without `contextShake`. Pure label/decision logic in `.ts` with unit tests.

## Acceptance criteria
- [ ] Unit tests for the label builder and the action decision (enabled / disabled / hidden).
- [ ] Browser check against the dev daemon (mock): button, `/shake`, divider, nothing-to-shake note.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/workspace packages/workbench/src/features/chat packages/workbench/src/timeline`
- `npx tsc -b packages/workbench`; lint/fmt on changed files.
