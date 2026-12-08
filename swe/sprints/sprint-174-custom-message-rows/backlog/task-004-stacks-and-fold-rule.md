# Task 004 — Workbench: stacking, shared prefix, `custom` fold kind (pure)

- **Sprint:** sprints/sprint-174-custom-message-rows
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (`src/timeline/`)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
Pure rules group consecutive same-type custom rows, find their shared text, keep a stack's open state by member,
and give markup custom rows the tool-call fold rule (C3, C4).

## Scope references
- `swe/features/custom-message-rows.md` § Fold rule, § Stacks, C3, C4
- `packages/workbench/src/timeline/row-folding.ts`, `format-meta-time.ts`; `swe/features/timeline-row-folding.md`

## What to build
- `row-folding.ts`: `FoldInput.kind` gains `"custom"`; `defaultOpen` returns `isNewest` for it in its own branch
  before the tool-status fallthrough.
- `src/timeline/custom-stacks.ts`: `stackCustomRows(composed)` (generic over the composed item type, so the
  module does not import `Timeline.tsx`), `sharedPrefix(members)` exactly as the spec (cut at last whitespace,
  separators, 8-character minimum, non-empty remainders, balanced inline markup, one-line prose only), and the
  open-state helpers (open when any member is marked; open marks all current members; close clears them).
- `format-meta-time.ts`: `formatMetaTimeSeconds(timestamp)`.
- Tests: `custom-stacks.test.ts` (spec § Test plan list), `row-folding.test.ts` (`custom` newest / not newest,
  pinned / not), `format-meta-time` test for seconds.

## Acceptance criteria
- [ ] The spec's prefix example (`Probe stream: …` → `Probe stream`; `tick 6`/`tick 7` → none) is a test.
- [ ] A custom fold input never stays open by falling through to the tool-status rule.

## Test / verification plan
- `npx vitest run` on the three test files; `npm run build:workbench`; scoped fmt and lint.
