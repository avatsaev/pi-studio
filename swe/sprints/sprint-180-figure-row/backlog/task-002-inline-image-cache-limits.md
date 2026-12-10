# Task 002 — Workbench: inline image cache limits

- **Sprint:** sprints/sprint-180-figure-row
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (`lib/inline-image-cache.ts`)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
However many images a timeline holds, a connection has at most two image downloads open, cancels the ones
nobody sees, and never retries a failure by itself.

## Context / why
Load safety for the daemon's host (P13, L6–L8). Today a failed inline image is asked for again at every mount.
Figures and inline images share this cache.

## Scope references
- `swe/features/timeline-figures.md` § Workbench (cache row), P13, L6, L7, L8
- `packages/workbench/src/lib/inline-image-cache.ts` (+ its test)
- `packages/workbench/src/timeline/InlineImage.tsx`, `packages/workbench/src/hooks/use-inline-image.ts`
- `file_download_cancel_request` through the host's download path

## What to build
- `acquireInlineImage(path, { immutable?: boolean })`: an immutable record is never revalidated.
- One queue of two downloads per connection, shared by every caller.
- A download whose acquirers all released before it finished is cancelled.
- A failure is remembered for 5 minutes; until then an acquire returns the failure without a request. A
  `retry(path)` clears it (used by the rows' **Retry**). A reconnect clears all failures.
- The 32-entry limit stays.

## Acceptance criteria
- [ ] Ten acquires of distinct paths open two downloads; the third starts when one ends.
- [ ] Release of every acquirer before the end sends one cancel.
- [ ] A failed path acquired ten times within 5 minutes makes one request; `retry` makes a second.
- [ ] An immutable record is never fetched again while cached.

## Test / verification plan
- `npx vitest run packages/workbench/src/lib/inline-image-cache.test.ts`
- Scoped `npx oxfmt` and `npx oxlint`.
