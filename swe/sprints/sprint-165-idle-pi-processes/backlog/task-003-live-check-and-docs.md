# Task 003 — Live check of idle closing, and the documents

- **Sprint:** sprints/sprint-165-idle-pi-processes
- **Status:** backlog
- **Type:** test
- **Area:** packages/server, docs
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002

## Goal
Idle closing is seen on a real Pi, its open questions are answered with observations, and the documents
describe it.

## Context / why
The unit tests use the mock provider. What a real Pi does when it is closed and resumed, and what it
costs, has to be seen once. The audit also claimed that a background job dies with its Pi process; that
was never checked.

## Scope references
- `swe/features/daemon-performance.md` § Acceptance criteria Part A, § TODO(verify) items 2–5
- `swe/av-swe.config.json` `gateNotes.liveChecks`
- Documents: root `AGENTS.md` (§ Daemon configuration table, § Agent provider model),
  `packages/server/AGENTS.md`, `packages/server/README.md`, `README.md`, the daemon configuration page
  under `fern/`, `swe/architecture/agent-lifecycle.md`

## What to build
- A live run on a throwaway `PI_STUDIO_HOME` and Pi home, on a port other than the owner's daemon, with a
  real bundled Pi and only the `litellm` API key copied, period set to 1 minute:
  1. Two agents each run a turn. Record the Pi processes and their resident memory, then again after the
     period: both gone, statuses unchanged.
  2. A prompt to one of them: record the time from the request to the first stream row; the history is
     intact.
  3. An agent that started a background job through the bash tool (`sleep 600 &`): record whether the job
     is a child of Pi once the tool call ended, whether the agent is closed, and whether the job survives.
  4. An agent with a pending extension dialog and one mid-turn: not closed.
  5. In the workbench (headless Chromium): the status bar and the thinking menu of a closed agent; note
     what they show.
- Record the dated results in `packages/server/docs/` (a new `idle-processes-live-results.md`).
- Update the documents listed above: the config key and the environment variable (with default), the
  closing rule, what is lost, and that a closed agent equals an agent after a restart.
- In the spec: tick the Part A criteria that were seen, answer the TODO(verify) items, set the status
  line for Part A.

## Out of scope
macOS and Windows runs (state them as not run). Fixing what step 5 shows, unless it is a regression of
this sprint.

## Acceptance criteria
- [ ] The results file holds the observations of steps 1–5 with numbers.
- [ ] Every document in the list names the key, the variable and the default 20.
- [ ] The spec's Part A criteria are ticked or carry the reason they are not.

## Test / verification plan
- The live run above (orchestrator, after the wave gate).
- Sprint gate: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`.

## Notes
Never restart or query the owner's daemon. If step 3 shows the job dies with Pi although it is no longer
its child, record it as a finding for the owner; do not change the rule in this task.
