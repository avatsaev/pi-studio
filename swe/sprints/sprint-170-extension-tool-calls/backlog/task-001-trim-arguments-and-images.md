# Task 001 — Daemon helpers: argument trimming and image picking

- **Sprint:** sprints/sprint-170-extension-tool-calls
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (Pi provider)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** sprint-169/task-001

## Goal
Two pure helpers bound a tool call's arguments and images while keeping the arguments valid JSON.

## Context / why
The generic `tool` kind (task-002) carries arguments as a JSON value the client lays out field by field, so
trimming must happen inside the value (D6 as amended), and images need a count and size cap.

## Scope references
- `swe/features/extension-tool-calls.md` § `ToolCallDetail`, § Behavior & algorithms (`trimArguments`),
  § Error handling
- `packages/server/src/agent/providers/pi/` (new `tool-arguments.ts` beside `event-mapper.ts`)

## What to build
- `trimArguments(value: unknown): {value: unknown, cuts?: ArgumentsCut[]}` with `STRING_CAP` 8 KiB and
  `TOTAL_CAP` 64 KiB of compact JSON (UTF-8 bytes): string leaves cut at a whole character; then the longest
  array (ties: first in document order) loses items from its end until the value fits; then object fields past
  the budget dropped in document order. Each trim reported once per path as a JSON Pointer (RFC 6901, `~0`/`~1`
  escaping) with `omittedBytes`, `omittedItems` or `omittedFields`.
- `pickImages(content: unknown, max = 4, maxBytes = 1 MiB): {images?: ImageAttachment[], omitted?: number}`:
  image blocks with `data` and `mimeType`, in order; blocks without them skipped and not counted.
- Local `ArgumentsCut` type matching the spec (the protocol type lands in task-002; switch to it there).

## Out of scope
Using them in the mapper (task-002).

## Acceptance criteria
- [ ] Under the caps: value returned as is, no cuts.
- [ ] A multi-byte character straddling 8 KiB is not split.
- [ ] Array trimming order and tie-break as specified; field dropping as the last resort; result ≤ 64 KiB.
- [ ] Keys containing `/` and `~` escape correctly in paths.
- [ ] Six images → four, `omitted: 2`; a 2 MiB image is omitted and counted.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/pi/tool-arguments.test.ts`; `npm run build:server`;
  lint/format.

## Notes
Measure size with one `JSON.stringify` per step, not per leaf, to keep 64 KiB inputs cheap.
