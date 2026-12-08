# Task 004 — Version floor, live check, documents, spec close

- **Sprint:** sprints/sprint-170-extension-tool-calls
- **Status:** backlog
- **Type:** test
- **Area:** versions, desktop, docs
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-003

## Goal
The desktop app asks for a daemon that sends the `tool` kind, the probe's P7 is seen fixed against a real Pi,
and the spec is closed.

## Context / why
Task-002 removed `fetch`/`task` with no compatibility path, so a new workbench on an older daemon would reject
those tool calls. Release rule: `MIN_CLI_VERSION` above the floor needs the floor raised in the same pull request.

## Scope references
- `swe/features/extension-tool-calls.md` § Acceptance criteria
- `scripts/set-version.mjs`; `desktop/apps/pistudiodesktop/src/host/boot.ts` (`minDaemonVersion`);
  `desktop/crates/shell/src/cli_answers.rs` (`MIN_CLI_VERSION`)
- `swe/notes/extension-compat-survey.md` § Appendix (probe), `packages/server/docs/extension-activity-live-results.md`
- Documents: `docs/agent-stream-events.md` (tool kinds), root `AGENTS.md` (§ Protocol overview: tool kinds;
  `minDaemonVersion` in the desktop paragraph), `packages/protocol/AGENTS.md`, `packages/server/AGENTS.md`,
  `packages/workbench/AGENTS.md`, `swe/features/timeline-rendering.md` (tool card), `desktop/AGENTS.md` if it
  names the minimum, `swe/MAIN-SCOPE.md` row

## What to build
- Version X = the next release after the current floor: `npm run version:set -- X`; `minDaemonVersion` and
  `MIN_CLI_VERSION` = X (and their tests).
- Live: the probe's `probe_lookup` call (`use tool please`) against a real Pi on a throwaway home and port;
  the card's frames carry name, arguments and the PNG; after a daemon restart the fetched card is the same.
  Append a P7 section to the live-results file.
- Documents above; spec status line and `MAIN-SCOPE.md` row set to built.

## Out of scope
macOS and Windows runs.

## Acceptance criteria
- [ ] Lockstep versions, internal ranges, generated version files and the lock hold X; `minDaemonVersion` and
      `MIN_CLI_VERSION` are X.
- [ ] P7 results recorded.
- [ ] No document lists `fetch` or `task` as tool kinds.

## Test / verification plan
- Sprint gate: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`;
  `node --test 'scripts/release/*-test.mjs'`; `cd desktop && cargo fmt --all && cargo xtask ci`.
- The live run (orchestrator, after the gate), never on the owner's daemon.
