# Task 001 — Pi's session file is read in a worker thread — Summary

- **Sprint:** sprints/sprint-167-lazy-history
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
- **Proof first (worker in the compiled binary):** a tiny `bun build --compile` of a main + worker pair that
  imports `SessionManager` from the Pi package and opens a session file in the thread: answered
  `{"n":2,"bun":"1.4.5"}`. Finding that shaped the build: an embedded entry is named by its path under the
  build's `--root`; `new URL("./worker.mjs", import.meta.url)` only resolves while the entries share one
  folder, the string `./<path under root>` always does. So `build-binary.mjs` pins `--root <repo>`, adds the
  worker as an extra entry and defines `PI_STUDIO_SESSION_WORKER` (the string) for the server. The real
  binary was then built and smoke-tested (below).
- `providers/pi/session-file-protocol.ts` (request/response, `answerSessionFileRequest`),
  `session-file-worker.ts` (the thread's entry), `session-file-reader.ts` (`SessionFileReader`: lazy start,
  shared in-flight reads per kind and file, 30 s idle end, restart after a death, `close()`; injectable
  `spawn`; `startInlineSessionFileWorker` for tests and TS sources).
- Contract: `hydrateTimeline`, `AgentClient.readTodos`, `AgentSession.readTodos` return promises. Pi uses the
  reader (`PiClientDeps.sessionFiles`, default inline; both bootstraps' `resolveProviderClient` pass the
  daemon's one reader); the mock resolves at once.
- `TimelineRegistry.seedOnce` / `isSeeding` (one seed per agent; an evict or reset while it runs wins over its
  result). `ensureTimelineSeeded` and `timelineFor` are async (checks before and after the seed); callers
  await: `acceptPrompt`, compaction, fork resync, fetch, subscribe. The subscribe handler re-checks agent,
  session (`isOpen`) and cap after the seed and then answers and registers without yielding.
- `AgentTodosService`: asynchronous reads with a per-entry generation (bumped by every publish and read
  start; a stale read is dropped); `list` awaits the first load (and a read that replaced it).
- Shutdown step `session files` (production order, after `agents`).
- `binary-smoke.mjs`: writes a `pi` agent record + a session file (Pi's own `SessionManager`) before the daemon
  starts, and a step `session file read in the worker thread` fetches its timeline. The mock-turn step moved to
  `subscription.ready` / `unsubscribe()` (the SDK's subscribe of sprint 166 returns a subscription, not a function).

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/agent/providers/pi/session-file-{protocol,worker,reader}.ts` | created |
| `.../session-file-reader.test.ts`, `session-file-worker.test.ts` | created (injected workers; the real thread from `dist/`, 10 MB file) |
| `packages/server/src/agent/{provider-contract,provider-registry,agent-service,agent-stream-rpc,timeline-registry,timeline-rpc,slash-command-operations}.ts`, `providers/pi/agent.ts`, `providers/mock/mock-provider.ts`, `agent-todos/{agent-todos-service,agent-todos-rpc}.ts`, `daemon/{bootstrap,dev-bootstrap}.ts` | modified |
| tests migrated to promises: `agent-todos-service`, `compact-handler`, `mock-provider`, `todos-wiring`, `seed-before-first-turn`, `timeline-eviction`, `timeline-rpc`, `shutdown` | modified; new cases in `agent-todos-service`, `timeline-registry`, `seed-before-first-turn`, `agent-stream-rpc`, `timeline-rpc` |
| `scripts/build-binary.mjs`(+test), `scripts/binary-smoke.mjs`(+test) | modified |
| docs: `packages/server/AGENTS.md`, `packages/cli/AGENTS.md`, root `AGENTS.md`, `swe/architecture/single-binary-daemon.md`, `swe/features/agent-todos.md` | updated (`packages/server/README.md`: nothing documented there changed) |

## How it satisfies the scope
Spec § C1, P9, § Error handling. Deviations:
- A worker death during a seed makes `ensureTimelineSeeded`/`timelineFor` **reject** (instead of counting as
  `[]`): `timelineFor` would otherwise create an empty store that hides the history until a restart. The fetch
  handler does what the spec table says (logs, answers an empty page, leaves no store, the next fetch reads
  again). A prompt or compaction racing a dead worker is refused with the error; subscribe answers `rpc_error`.
- A failed rebuild after a fork logs a warn and evicts the store (the fork stands; the next read rebuilds)
  instead of failing the fork.
- `postMessage(x, [])` in the reader/worker: an empty transfer list, because oxlint's
  `require-post-message-target-origin` flags every one-argument call.

## Build & test results
```
$ npm run build:server                                   -> success
$ npx vitest run packages/server/src/agent packages/server/src/daemon packages/server/src/runtime
 Test Files  78 passed (78)   Tests  1049 passed (1049)
$ npx oxlint packages/server/src/agent packages/server/src/daemon scripts   -> clean
$ npx oxfmt --check <changed files>                       -> clean (after oxfmt on the files I own)
$ node --test scripts/build-binary.test.mjs scripts/binary-smoke.test.mjs -> 15 pass, 0 fail
$ npm run build:binary -- --target linux-x64
 [103ms]  bundle  2660 modules / compile ... pi-studio-0.0.137-linux-x64/pi-studio
$ npm run test:binary -- dist-binary/pi-studio-0.0.137-linux-x64
ok   mock agent turn: answered smoke-c49e1771
ok   1 MiB upload and download: sha256 0ed8aab89d07
ok   session file read in the worker thread: 4 items from the session file
ok   --json daemon stop: process 422110 gone
binary smoke test passed
```
Event-loop stall while the rows are read (`monitorEventLoopDelay`, 1 ms resolution, the real worker from
`dist/`, generated files; `/tmp` script, not committed):
```
12.3 MB, 9900 rows   in the main thread: max 27.5 ms    worker, first read (thread start): max 13.1 ms   warm: max 7.2 ms
31.6 MB, base64 images (50 MB-class rows) 3300 rows
                     in the main thread: max 38.5 ms    worker, first read: max 8.2 ms                   warm: max 6.9 ms
```
(Base64 images cross the thread by structured clone: the 31.6 MB file with ~28 MB of image data stalls the
loop 7-8 ms, no more than the text-only one.)

## Acceptance criteria
- [x] Two concurrent fetches read the file once; a prompt accepted meanwhile follows the history
      (`seed-before-first-turn.test.ts`, `timeline-registry.test.ts`)
- [x] Missing/damaged file: rows `[]`; todo read rejects, the service warns with the agent id and keeps its list
      (`session-file-reader.test.ts`, `agent-todos-service.test.ts`)
- [x] A todo read pending when a live `onTodos` list is published is dropped (`agent-todos-service.test.ts`)
- [x] A worker that exits mid-read: that read fails, the next succeeds on a new worker; after 30 s no worker
      (`session-file-reader.test.ts`, fake timers)
- [x] Measured with the real worker from `dist/` on a >= 10 MB file: max stall 13.1 ms (< 25 ms), numbers above
- [x] `npm run build:binary` then `npm run test:binary` passes with the new step

## Follow-ups / TODO(verify)
- Answered for the spec's TODO(verify): the worker starts from the compiled binary and loads the Pi SDK (linux-x64
  only; macOS not run); base64 images cost 7-8 ms of main-thread stall at 31.6 MB (task-006 can copy this).
- The worker's cold start (module load of Pi in the thread) is ~300 ms wall on the first read after an idle end.
