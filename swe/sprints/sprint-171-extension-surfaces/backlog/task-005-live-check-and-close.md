# Task 005 — Live check against a real Pi; documents; spec close

- **Sprint:** sprints/sprint-171-extension-surfaces
- **Status:** backlog
- **Type:** test
- **Area:** packages/server docs, docs, specs
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, task-003, task-004

## Goal
P8 and P9 are seen fixed against a real Pi, a styled `select` round-trips, and the documents describe the
surfaces.

## Scope references
- `swe/notes/extension-compat-survey.md` § Appendix (probe); `packages/server/docs/extension-activity-live-results.md`
- `swe/features/extension-surfaces.md` § Acceptance criteria
- Documents: root `AGENTS.md` (§ Protocol overview, `agent_ui_*` bullet: "Still unrendered" sentence),
  `packages/server/AGENTS.md` (Extension UI subsystem), `packages/client/AGENTS.md`,
  `packages/workbench/AGENTS.md` (Extension UI invariants, toast host), `swe/features/extension-ui-client-sdk.md`
  if it calls surfaces unrendered, `swe/MAIN-SCOPE.md` row

## What to build
- Probe extension from the appendix plus a command that opens a `select` with `theme.fg`-styled options and
  `notify`s the answer it received; run against a real Pi on a throwaway home and port; open the probe agent
  in the browser workbench served against that daemon.
- Record: the status chip from `session_start` (plain text), the `session_start` notice row, the styled select
  rendered plain and the extension receiving its original string. Append to the live-results file.
- Documents above; spec status line and `MAIN-SCOPE.md` row set to built.

## Acceptance criteria
- [ ] P8, P9 and the select round-trip recorded with what was seen.
- [ ] No document says retained surfaces are unrendered.

## Test / verification plan
- Sprint gate: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`.
- The live run (orchestrator, after the gate), never on the owner's daemon.
