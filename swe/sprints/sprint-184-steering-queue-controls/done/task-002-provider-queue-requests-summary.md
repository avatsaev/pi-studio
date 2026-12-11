# Task 002 — Providers: steer and follow-up as requests, clearQueue — Summary

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Completed:** 2026-12-11
- **Status:** done

## What was implemented
New `SteerResult` (`disposition: "queued" | "handled"`); `steer?`/`followUp?` resolve to it and a new optional `clearQueue?()` returns `{steering, followUp}`. Pi sends `steer`/`follow_up` via `transport.request` (non-`handled` maps to `queued`) and `clear_queue` via request, defaulting missing arrays to `[]`. Mock returns `SteerResult`, treats messages starting `#handled` as handled (queues nothing), and `clearQueue` empties both queues with one empty `queue_update`. `handleSteer` is unchanged and ignores the result.

## Files created / changed
- `packages/server/src/agent/provider-contract.ts`
- `packages/server/src/agent/providers/pi/agent.ts` (+ `pi-adapter.test.ts`)
- `packages/server/src/agent/providers/mock/mock-provider.ts` (+ test)
- `packages/server/AGENTS.md`

## How it satisfies the scope
Gives the daemon the queue answers tasks 003/004 build on, as in the sprint spec.

## Build & test results
Task-level (run by the implementing agent):
```
$ npx vitest run packages/server/src/agent/providers -> 27 files, 463 tests passed
$ npx tsc -p packages/server --noEmit -> clean
$ npx oxlint packages/server/src/agent -> clean
$ npx oxfmt (changed .ts files) -> run
```
Sprint-end gate (run by the orchestrator on the combined tree, after every code task):
```
$ npm run build            -> success
$ npm run typecheck        -> success (tsc -b)
$ npm run lint             -> 0 errors (pre-existing warnings only: daemon-client.ts no-underscore-dangle, Attachments.tsx prefer-add-event-listener)
$ npm run fmt:check        -> All matched files use the correct format (1484 files)
$ npm test                 -> 455 files, 7040 tests passed
$ cd desktop && cargo fmt --all && cargo xtask ci -> all 8 steps passed (fmt, web, clippy, layers, test, panic_hunt, doctest, wasm)
```

## Acceptance criteria
- [x] Pi: steer sends a request (not a notification) and returns the disposition; `clearQueue` returns Pi's lists.
- [x] Mock: `clearQueue` returns queued texts in order and empties both queues; `#handled` answers `handled`.

## Follow-ups / TODO(verify)
- None.
