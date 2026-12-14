# Task 006 — Docs, changelog, live check (local and SSH), gates, spec close

- **Sprint:** sprints/sprint-189-explorer-multi-select
- **Status:** backlog
- **Type:** test + docs
- **Area:** docs, swe, changes, end to end
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** task-005

## Goal
Documented, changelogged, and seen working against a local daemon and a daemon reached over SSH.

## Scope references
- `swe/features/file-explorer-multi-select.md` § Acceptance criteria, § TODO(verify) (Alt-drag in
  WebKitGTK)
- Root `AGENTS.md` (feature-flag list if it names file flags), `packages/server/AGENTS.md` (file RPCs:
  copy, move overwrite), `packages/workbench/AGENTS.md` (explorer section ~l.1454-1580, 2175-2182),
  `packages/protocol/AGENTS.md` (`fileCopy` flag), `swe/features/file-explorer-move.md` (copy no
  longer out of scope)
- `changes/README.md`

## What to build
- Doc updates; one fragment: `changes/explorer-multi-select.md` (`type: added`,
  `products: desktop, daemon` — the copy RPC is daemon-side).
- Live check in a browser against the dev daemon: every spec acceptance criterion with a temp folder
  tree; then in the desktop app against an SSH daemon (or a local daemon if no SSH host is available,
  stated in the results), including Alt-drag copy in the webview.
- Gates: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`.
- Tick spec criteria; mark built in `swe/MAIN-SCOPE.md`; update `swe/sprints/PLAN.md`.

## Acceptance criteria
- [ ] Every spec acceptance criterion ticked with evidence or left open with a reason.
- [ ] Gates green; fragment passes the changelog check.
