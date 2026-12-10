# Task 003 — Server: load the extension into every Pi session

- **Sprint:** sprints/sprint-179-figures-tool
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server, scripts (single binary)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002

## Goal
Every Pi session the daemon creates or resumes has `show_figure`; no look image ever reaches a client.

## Context / why
D2 (built in, `-e`), P9 (two environment variables), P10 (the look stays between Pi and the model). The single
binary needs the file beside the executable.

## Scope references
- `swe/features/timeline-figures.md` § Daemon (table), P9, P10, § TODO(verify) (first two items)
- `packages/server/src/agent/providers/pi/agent.ts` (`buildPiArgs`, `createSession`, `resumeSession`, around
  lines 102 and 800–870)
- `packages/server/src/agent/agent-service.ts` (the two sites that create or resume a session;
  `LaunchContext.env`)
- `packages/server/src/agent/providers/pi/tool-arguments.ts` (`images`, `imagesOmitted`)
- `scripts/build-binary.mjs`, `scripts/binary-smoke.mjs`
- New: `packages/server/src/agent/figure-store.ts` (path helpers only here)

## What to build
- **First, a probe:** build the binary (`npm run build:binary`) with the extension file beside it and confirm
  that `-e <file>` loads in a session and that `typebox` and `@earendil-works/pi-coding-agent` resolve. If it
  does not, move this task to `blocked/` with the finding and stop.
- `figure-store.ts`: `figuresDir(home)` and `agentFiguresDir(home, agentId)`.
- `buildPiArgs` takes the built-in extension paths and adds `-e <path>` for each, in create and resume alike.
  Sessionless Pi processes (the model list) do not get it. A missing file: no `-e`, one `error` log line.
- The extension's path: the compiled file in the server package (npm, Docker, source); in the single binary, the
  file in the version folder beside the executable.
- Every Pi process: `PI_STUDIO_FIGURES_DIR`; per session: `PI_STUDIO_AGENT_ID` through `LaunchContext.env`.
- `tool-arguments.ts`: a `show_figure` call carries no `images` and no `imagesOmitted`, live and hydrated.
- `build-binary.mjs` copies the file into the version folder; `binary-smoke.mjs` checks it is there.
- `packages/server/AGENTS.md`: the built-in extension, its path rule and the two variables.

## Out of scope
Deleting figures and the start-up sweep (task-004).

## Acceptance criteria
- [ ] `buildPiArgs` tests: `-e` present for create and resume, absent for the sessionless model-list process.
- [ ] A session's environment has both variables (test on the launch path).
- [ ] A `show_figure` tool row with an image in its result reaches the timeline without `images` (live and
      hydrated paths).
- [ ] `npm run test:binary` passes and checks the file in the version folder.
- [ ] The probe's result is written in the summary.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/pi/ packages/server/src/agent/agent-service`
- `npm run build:server`; `npm run build:binary && npm run test:binary`; scoped `npx oxfmt` and `npx oxlint`.
