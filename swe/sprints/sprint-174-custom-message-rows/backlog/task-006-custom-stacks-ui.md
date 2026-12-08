# Task 006 — Workbench: the stack item

- **Sprint:** sprints/sprint-174-custom-message-rows
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (`features/chat/`)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-004, task-005

## Goal
A run of same-type messages is one line with the newest and a count, and opens to a compact log with the shared
text once; a click wins over arriving members (C4).

## Scope references
- `swe/features/custom-message-rows.md` § Stacks, § Fold rule (members), § Error handling & edge cases (stack rows), C4

## What to build
- `Timeline.tsx`: `stackCustomRows` applied after `placeTimedItems` and before folds/virtualisation; a
  `custom-stack` composed item keyed by its first member's id; a timeline-owned stack open-state map beside
  `foldState`; a stack member is newest only when the stack is last and the member is its last.
- `features/chat/rows/CustomStack.tsx`: closed line (prefix muted ` — ` newest remainder, or the newest member's
  text or folded summary; count badge; newest time; the body under it when the newest is neither one-line prose
  nor markup); open log (header, per-member time with seconds when two share a minute, remainder or whole body
  via `CustomMessageRow`); last 50 rendered with "Show 50 more".

## Acceptance criteria
- [ ] `#ext stack`: closed `Probe tick` stack "Probe stream — done" count 5, a `Probe other` row, a stack of 2
      with no prefix; opened shows header and five entries and stays open across another `#ext stack`.
- [ ] Scrolled up: no stack closes; loading an older page keeps an open stack open.
- [ ] 2 000 members opened: 50 rendered; "Show 50 more" adds 50 (a dev-only script or a unit test of the slice).

## Test / verification plan
- `npm run build:workbench`; scoped fmt and lint; browser check in task-007.
