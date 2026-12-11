# Task 005 — Workbench: queued-row actions (Edit, Send now, Send all now) — Summary

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Completed:** 2026-12-11
- **Status:** done

## What was implemented
Reducer marks a confirmed row queued exactly when its `clientMessageId` is in `steeringIds ∪ followUpIds` (pending rows keep their flag; no ids falls back to the text rule); `user_message_retracted` removes the row. Draft store gained per-session `images` (`setImages`, `addImages`, `removeImage`, `NO_IMAGES`) and `Composer.tsx` uses it. `queue-actions.ts`: `mergeIntoDraft`, `countQueuedRows`, `showQueueBar`, `canShowRowActions`, `editQueuedMessage`, `forceQueuedMessage` (Send all now = no id); every `reason` maps to its toast or a merge (`busy` merges the returned message). `queue-action-store.ts` tracks in-flight requests; `use-queue-actions.ts` checks the `steeringControls` flag; `UserRow` shows pencil and send buttons on queued confirmed rows; `QueueBar` shows with the flag and two or more confirmed queued rows.

## Files created / changed
- `timeline/reducer.ts` (+ test), `timeline/row-model.ts` (comment)
- `stores/draft-store.ts` (+ test), new `stores/queue-action-store.ts`
- `features/chat/Composer.tsx`, `Attachments.tsx` (`pendingImageOf`), `Timeline.tsx`, `rows/UserRow.tsx`, `rows/rows.module.css`
- new `features/chat/queue-actions.ts` (+ test), `use-queue-actions.ts`, `QueueBar.tsx`, `QueueBar.module.css`
- `packages/workbench/AGENTS.md`

## How it satisfies the scope
Implements the sprint's Edit/Send now/Send all now behavior; CSS uses tokens only, `.count` ellipsized. README needed no change.

## Build & test results
Task-level (run by the implementing agent):
```
$ npx vitest run packages/workbench/src/timeline packages/workbench/src/features/chat packages/workbench/src/stores -> 69 files, 1105 tests passed
$ npx vitest run packages/workbench -> 216 files, 3178 tests passed
$ npx tsc -b packages/workbench -> no errors
$ npx oxfmt (changed files) -> run
$ npx oxlint features/chat stores timeline -> only 2 pre-existing prefer-add-event-listener warnings (Attachments.tsx)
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
- [x] Reducer tests: ids mark/unmark confirmed rows, pending keeps flag, retraction removes pending or confirmed, no ids = old behavior.
- [x] Merge tests (blank/non-blank draft, image order); outcome tests for every reason for Send now and Send all now.
- [x] Selector tests: 0 or 1 confirmed queued rows → no bar; 2+ → count; pending/failed not counted.
- [x] Composer still attaches, shows and sends images via the store (existing tests pass; no render test, covered by task 007 live check).

## Follow-ups / TODO(verify)
- Visible UI is unit-tested only at its pure parts; task 007 does the live check.
- A late page fetch replaying `user_message_retracted` can't remove a row whose `user_message` is in an older, unloaded page.
