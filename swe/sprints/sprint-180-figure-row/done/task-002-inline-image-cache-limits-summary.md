# Task 002 — Workbench: inline image cache limits — Summary

- **Sprint:** sprints/sprint-180-figure-row
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
`lib/inline-image-cache.ts`: one queue of 2 downloads shared by every caller; the last release cancels a queued or running download (`file_download_cancel_request`); a failed path is remembered 5 minutes (`retryInlineImage`, `forgetInlineImageFailures`, cleared on reconnect and `clearInlineImageCache`); `immutable` records are never revalidated. `openForView(path, {signal})` passes the abort signal; `useInlineImage` returns `{state, retry}`.

## Files created / changed
- packages/workbench/src/lib/inline-image-cache.ts (+ test)
- packages/workbench/src/hooks/use-inline-image.ts (+ test)
- packages/workbench/src/timeline/InlineImage.tsx
- packages/workbench/src/host/{types,browser-files}.ts, host/files.test.ts
- packages/workbench/src/lib/connection/connection-store.ts
- packages/workbench/{AGENTS,README}.md

## Build & test results
Full gates after the wave: `npm run build`, `npm run typecheck`, `npm run lint` (no warnings in changed files), `npm run fmt:check` clean; `npm test` 447 files, 6854 tests passed (one run failed once in `idle-sessions-e2e.test.ts`, a load-timing test not touched here; passed 3/3 alone and on the full rerun). Desktop gate `cargo xtask ci`: all 8 steps passed.

## Acceptance criteria
- [x] Ten acquires of distinct paths open two downloads; the third starts when one ends.
- [x] Release of every acquirer before the end sends one cancel.
- [x] A failed path acquired ten times within 5 minutes makes one request; `retry` makes a second.
- [x] An immutable record is never fetched again while cached.

## Follow-ups / TODO(verify)
- Removed the old test "removes the cache entry on a rejected download so the next mount retries": it contradicted the failure memory.
