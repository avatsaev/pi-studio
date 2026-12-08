# Task 002 — summary

**Built:** `Timeline.tsx` composes fold inputs from the composed list (`foldInputs`: tool and reasoning rows, `isNewest` = last composed item, so dialog cards and notices count) and keeps the fold-state map in `useState`, applied during render with `applyFolds(foldState, foldRows, pinned)` after `useBottomAnchor` (set-state-in-render only when the map instance changed). `renderRow` passes `defaultExpanded` to `ToolCard` and `ReasoningRow`. `ToolCard` takes a required `defaultExpanded` prop: `expanded = userExpanded ?? defaultExpanded`; its header comment says so.

**Files:** `features/chat/Timeline.tsx`, `features/chat/rows/ToolCard.tsx` (only the prop, default, and header comment).

**Commands:** see task-001 (all green).

**Acceptance:** rule behaviour is covered by `row-folding.test.ts` (pure). The view-level criteria (bottom anchor keeps pinned when a card folds, scrolled-up behaviour, reload) are not browser-verified.

**TODO(verify):** browser check against the dev daemon (`#tool`, `#tool shell`, several in a row), pinned and scrolled up, including that the bottom anchor stays pinned when the previous card folds as a new row arrives.
