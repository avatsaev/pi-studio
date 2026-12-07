# Task 001 — Pi's session file is read in a worker thread

- **Sprint:** sprints/sprint-167-lazy-history
- **Status:** backlog
- **Type:** refactor
- **Area:** packages/server (Pi provider, agent service, todos), scripts (binary build)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** sprint-166/task-003

## Goal
Rebuilding a timeline or a todo list from a Pi session file no longer blocks the daemon's event loop.

## Context / why
`hydrateTimelineFromSessionFile` and `readTodosFromSessionFile` call Pi's `SessionManager.open()`, which
reads and parses the whole file with `openSync`/`readSync`. Measured on a 14.7 MB session: 63 ms on the
event loop for the rows, during which terminals and every other agent's stream wait. The todo read runs
again after every turn and every completed compaction (`AgentTodosService.reconcile`). In a worker thread
the same read left a longest main-thread stall of 8 ms (the rows arriving). Pi's `SessionManager` stays the
only parser.

## Scope references
- `swe/features/daemon-performance.md` § C1 (contract and behaviour), P9, § Error handling (worker rows),
  § TODO(verify) (worker in the binary; base64 images)
- `packages/server/src/agent/providers/pi/session-hydration.ts`, `providers/pi/agent.ts`
  (`hydrateTimeline` `:836`, `readTodos`), `providers/mock/mock-provider.ts`
- `packages/server/src/agent/provider-contract.ts` (`hydrateTimeline` `:349`, `readTodos`)
- `packages/server/src/agent/agent-service.ts` (`ensureTimelineSeeded`, `timelineFor`, `acceptPrompt`),
  `timeline-registry.ts` (`seed`), `timeline-rpc.ts`, `slash-command-operations.ts` (`handleCompact`,
  the fork resync near `:304`), the subscribe handler of sprint 166
- `packages/server/src/agent/agent-todos/agent-todos-service.ts` (`attach`, `reconcile`, `list`, `read`)
- `scripts/build-binary.mjs` (`PI_WORKERS` `:46`, the entry list `:204`), `scripts/binary-smoke.mjs`,
  `packages/server/src/runtime/self.ts`, `packages/server/src/daemon/shutdown.ts`
- `swe/architecture/single-binary-daemon.md`

## What to build
- **Prove first** that a worker thread started from the compiled binary can import the Pi SDK and read a
  session file (a minimal worker entry added to the build, run once in a Node-less container or with
  `npm run build:binary` locally). If it cannot, move the task to `blocked/` with the finding.
- `providers/pi/session-file-worker.ts` (the worker entry: answers `rows` and `todos` requests with the
  two existing functions) and `providers/pi/session-file-reader.ts` (the main-thread side of § C1: lazy
  start, shared in-flight requests per kind and file, 30 s idle end, restart after a death, `close()` for
  shutdown). The executor is injectable so unit tests run the functions inline.
- Contract: `hydrateTimeline` and both `readTodos` return promises. Pi uses the reader; the mock resolves
  at once.
- `ensureTimelineSeeded` and `timelineFor` are asynchronous, with one seed per agent at a time
  (`TimelineRegistry`); every caller awaits (`acceptPrompt`, compaction, the fork resync, fetch, subscribe).
  In the subscribe handler, the answer and the registration still happen without yielding after the seed.
- `AgentTodosService`: asynchronous reads with a per-agent generation, so a read that finishes after a
  newer publish or a newer read is dropped. `list` awaits the first load.
- The binary build lists the worker as an extra entry; `binary-smoke.mjs` gains a step that fetches the
  timeline of a `pi` agent record written by hand with a small session file fixture (no Pi process is
  needed to rebuild a timeline).
- The shutdown steps end the worker.

## Out of scope
Idle eviction and `hasHistory` (task-002). Changing what the rows contain.

## Acceptance criteria
- [ ] Given two concurrent fetches for an agent with no store, the file is read once and both answer the
      same rows; a prompt accepted meanwhile records its user message after the history.
- [ ] Given a missing or damaged file, rows are `[]`; a todo read rejects, the service logs a warn with
      the agent id and keeps its list.
- [ ] Given a todo read still pending when a live `onTodos` list is published, the read's result is
      dropped.
- [ ] Given a worker that exits mid-read, that read fails as above and the next one succeeds on a new
      worker; after 30 s without work no worker thread exists.
- [ ] Measured with the real worker from `dist/` on a generated session file of 10 MB or more:
      `monitorEventLoopDelay` reports no stall above 25 ms while the rows are read. The number goes in the
      summary.
- [ ] `npm run build:binary` then `npm run test:binary` passes, including the new step.

## Test / verification plan
- Unit tests with the inline executor (reader, seeding, todos ordering); one test that runs the built
  worker from `packages/server/dist/`.
- `npx vitest run packages/server/src/agent packages/server/src/daemon`
- `npm run build:server`; `npm run build:binary -- --target <host target>` and `npm run test:binary`

## Notes
Under Vitest the sources are TypeScript with `.js` import specifiers, which a worker thread cannot
resolve: that is why the executor is injectable and the real worker is tested from `dist/`. Rows that
hold base64 images are copied to the main thread by structured clone; measure one such file and record
the stall.
