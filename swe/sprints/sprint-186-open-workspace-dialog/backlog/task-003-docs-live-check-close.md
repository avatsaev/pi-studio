# Task 003 — Docs, changelog, browser check, gates, spec close

- **Sprint:** sprints/sprint-186-open-workspace-dialog
- **Status:** backlog
- **Type:** test + docs
- **Area:** workbench docs, changes, swe
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** task-002

## Goal
The fix is documented, has a changelog fragment, and is seen working in a real browser and the
desktop window.

## Scope references
- `swe/features/open-workspace-dialog.md` § Acceptance criteria
- `packages/workbench/AGENTS.md` (workspace-picker entry), `swe/architecture/workbench-package.md:102`
- `changes/README.md` (fragment format)

## What to build
- `packages/workbench/AGENTS.md`: the dialog's fixed size, listing states and seed-once rule.
- `changes/open-workspace-dialog-stable.md`: `type: fixed`, `products: desktop` (a workbench change).
  One user-facing sentence.
- Live check with `npm run dev:daemon` (set `PI_STUDIO_LISTEN` if 6767 is taken) and the web client:
  measure the card's bounding box (devtools / `getBoundingClientRect`) across a 0-, 10- and
  800-folder directory (create them under a temp dir), with network throttling for the overlay;
  typed missing path, file path and `~`. Repeat a short pass in the desktop app if available.
- Run the gates: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`.
- Tick the spec's acceptance criteria with what was seen; mark the spec **built** in
  `swe/MAIN-SCOPE.md`; update `swe/sprints/PLAN.md`.

## Acceptance criteria
- [ ] Every spec acceptance criterion ticked with observed evidence or left open with a reason.
- [ ] All four gates green.
- [ ] The fragment passes `node scripts/release/changelog.mjs check --base origin/main`.

## Test / verification plan
As above; record the measured bounding boxes in the task summary.
