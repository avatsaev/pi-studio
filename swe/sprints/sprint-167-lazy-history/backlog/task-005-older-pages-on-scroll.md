# Task 005 — Workbench: older pages load when the user scrolls up

- **Sprint:** sprints/sprint-167-lazy-history
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (chat timeline)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-004

## Goal
Scrolling to the top of a long conversation loads the page before it, and the text the user was reading
does not move.

## Context / why
O4. A tab holds the newest 100 items after task-004. The list is virtualised (`@tanstack/react-virtual`)
and anchored to the bottom (`use-bottom-anchor.ts`); rows have measured, variable heights, so adding rows
above shifts everything unless the scroll offset is corrected in the same frame.

## Scope references
- `swe/features/daemon-performance.md` § C6, § Acceptance criteria Part C (second line)
- `packages/workbench/src/features/chat/Timeline.tsx` (the virtualizer `:241`, its resize handling, the
  bottom anchor `:276`), `use-bottom-anchor.ts`
- `packages/workbench/src/stores/session-store.ts` (the prepend action of task-003)
- `packages/workbench/AGENTS.md` (the timeline invariants)

## What to build
- A pure decision function: given the scroll offset, the window's `hasOlder`, and whether a request is in
  flight, should a page be requested.
- The request: `timeline.fetch({ direction: "before", cursor: String(seqStart), limit: 100 })`, one at a
  time per session; a stale page (another `timelineId`) is dropped and the tab subscribes again; a failed
  request shows a retry row at the top and does not loop.
- The prepend keeps the first visible row at the same screen position: the offset correction happens
  before paint, inside the virtualizer's own measurement path, as the bottom anchor's does.
- A small row at the top while a page loads; nothing at the top when `hasOlder` is false.
- Following the tail is unaffected: a user at the bottom stays at the bottom while pages load above.

## Out of scope
Jump-to-message, search across unloaded history, unloading old pages again.

## Acceptance criteria
- [ ] The decision function: requests near the top with `hasOlder`, never twice at once, never without
      `hasOlder`.
- [ ] In a browser, on a conversation of at least 1000 items: scrolling up reaches the first message
      through successive pages; after each prepend the row under the pointer is the same row at the same
      position (checked by element identity and bounding box, tolerance 1 px).
- [ ] While an answer streams and the user reads old history, the view does not move.
- [ ] A fork or reconnect that replaces the window while a page request is in flight drops that page.

## Test / verification plan
- Unit tests for the decision function and the stale-page rule.
- A browser check on the dev daemon (`npm run dev:daemon`, with a history of at least 1000 items),
  headless Chromium, with a screenshot before and after a prepend in the summary.
- `npx vitest run packages/workbench/src/features/chat`; `npm run typecheck`; `npx oxlint` on changed files

## Notes
This is the riskiest piece of the three sprints. If the offset cannot be kept stable inside the
virtualizer, record what was tried and move the task to `blocked/`; task-004 already ships a correct
(newest-page) view. The dev daemon may need a mock prompt that builds a long history quickly: add one to
the mock provider if none fits, and document it with the other `#` prompts.
