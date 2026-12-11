# Task 006 — Docs and changelog for steering controls — Summary

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Completed:** 2026-12-11
- **Status:** done

## What was implemented
Changelog fragment and documentation for Edit / Send now / Send all now and the new wire pieces.

## Files created / changed
- `changes/steering-edit-and-send-now.md` (new, `type: added`, `products: desktop, daemon`)
- `packages/protocol/AGENTS.md` (`queue_update` ids, `user_message_retracted`, four `steer_retract_*`/`steer_force_*` schema rows)
- `packages/client/AGENTS.md` (`retractSteer`, `forceSteer` rows)
- root `AGENTS.md` (RPC-families row for `steer_retract_*`/`steer_force_*`; trimmed by the orchestrator)

## How it satisfies the scope
No steering document still describes steering as fire-and-forget or the chip following text only. `packages/server/AGENTS.md`, `packages/workbench/AGENTS.md`, `docs/agent-stream-events.md` and `packages/server/README.md` were already correct.

## Build & test results
Task-level (run by the implementing agent):
```
$ node scripts/release/changelog.mjs check --base origin/main --allow-none -> "no changelog fragment (label no-changelog)", fragment parses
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
- [x] No steering document still says fire-and-forget or text-only chip.
- [~] `Changelog` check: fragment parses; "adds a fragment" can't be shown until committed.

## Follow-ups / TODO(verify)
- Re-run the plain changelog check after committing.
