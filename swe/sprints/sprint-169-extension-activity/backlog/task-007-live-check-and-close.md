# Task 007 — Live check against a real Pi; documents; spec close

- **Sprint:** sprints/sprint-169-extension-activity
- **Status:** backlog
- **Type:** test
- **Area:** packages/server docs, docs, specs
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-005, task-006

## Goal
The probe's P1, P3, P4, P5 and P6 cases are seen fixed against a real Pi, and the documents describe the new
behaviour.

## Context / why
The gaps were found live; the fix is proven the same way.

## Scope references
- `swe/notes/extension-compat-survey.md` § Live probe and § Appendix (stub model, models.json, settings.json,
  probe extension, daemon environment)
- `swe/features/extension-activity-timeline.md` § Acceptance criteria, § TODO(verify)
- `swe/av-swe.config.json` `gateNotes.liveChecks`
- Documents: `docs/agent-stream-events.md`, root `AGENTS.md` (§ Protocol overview: a bullet for custom
  messages and provider-started turns), `packages/server/AGENTS.md`, `packages/workbench/AGENTS.md`,
  `packages/cli/AGENTS.md` (if it lists event formatting), `swe/features/timeline-streaming.md`,
  `swe/features/agent-sessions.md` (turn ownership), `swe/MAIN-SCOPE.md` row

## What to build
- Recreate the probe from the appendix in a throwaway directory: stub model on a free port, its own
  `PI_STUDIO_HOME` and Pi home, daemon on a port other than 6767, sync and update checks off. Drive it with
  `connectTestClient` and record frames for `use tool please`, `/probe-idle`, `/probe-run`.
- Answer the spec's TODO(verify): steer `/probe-idle` during a turn and record what Pi echoes.
- Restart the daemon and fetch the timeline: custom message and injected user rows in place.
- Results in `packages/server/docs/extension-activity-live-results.md` (dated, per P-case: before, after).
- Documents above; spec status line and `MAIN-SCOPE.md` row set to built.

## Out of scope
macOS and Windows; the desktop app (no desktop code changes).

## Acceptance criteria
- [ ] P1, P3, P4, P5, P6 each show the expected frames and statuses in the results file.
- [ ] The TODO(verify) is answered in the spec.
- [ ] No document describes the per-turn subscription window as current.

## Test / verification plan
- Sprint gate: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`.
- The live run above (orchestrator, after the gate). Never touch the owner's daemon on 6767.

## Notes
Delete the throwaway directory after the run.
