# Task 002 — Region collection and scoring over a Pi branch

- **Sprint:** sprints/sprint-190-context-shake-engine
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** server / agent providers / built-in extensions (pure)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
Turn the active branch of a Pi session (as `SessionManager.getBranch()` returns it, with any existing
`context_edit` entries applied) into scored shake regions.

## Context / why
The planner needs every candidate region with its size, kind and a relevance score. Pi's entry and
message types differ from omp's, so this is where the port adapts to Pi.

## Scope references
- `swe/features/context-shake.md` § Planner steps 1–2 and "Never touched", § Ground truth
  (`context_edit` semantics, `buildSessionProjection`)
- omp `shake.ts` (region scanner, `scoreShakeRegionsAlgorithmically`)
- `node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.d.ts` (`SessionEntry`,
  `ContextEditEntry`, `buildSessionProjection`)
- New: `packages/server/src/agent/providers/pi/builtin-extensions/shake/regions.ts` (+ test)

## What to build
- `collectRegions(entries, {protectTokens, fenceMinTokens, toolCallArgMinTokens}, estimate)` →
  `Region[]` where a region is one of: tool result (paired by `toolCallId`), block inside a user /
  assistant / displayed custom-message text, or a tool-call exchange with an oversized string argument.
  Each carries `entryId`, the `toolCallId` when relevant, `tokens`, `kind`, `deadWeight` (useless:
  empty or error-only; superseded: later read of the same file or later edit/write to it) and the
  original text.
- Work on the projection: only entries after the latest compaction's `firstKeptEntryId`; an entry's
  content is its latest `context_edit` replacement when one exists.
- Exclusions: the protected tail (newest `protectTokens`), the newest user message, the latest
  assistant reply, user text outside fenced/XML blocks, image blocks, `skill` results and reads of skill
  files, and anything that is already a shake placeholder (task-001 `isShakePlaceholder`).
- `scoreRegions(regions)` → scores in [0, 1] from recency, kind and dead weight (omp's algorithmic
  scorer; no external ranker).
- Pure: no I/O; fixtures are entry arrays built in tests (or written with the SDK to temp files).

## Out of scope
Deciding what to elide/compact and building edits (task-003).

## Acceptance criteria
- [ ] A fixture with old large `bash`/`read` results, a big fenced block in an assistant reply, a large
      `write` call and a recent tail yields exactly the expected regions; nothing inside the protected
      tail or the newest user message.
- [ ] A result already replaced by a shake placeholder via `context_edit` produces no region.
- [ ] Entries before the latest compaction boundary produce no region.
- [ ] A later read of the same file marks the earlier read as dead weight; an error-only result is dead
      weight.
- [ ] Scores order dead weight first and older before newer for equal kinds.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/pi/builtin-extensions/shake`
- `npm run build:server`; lint/fmt on changed files.

## Notes
Pi's `thinking` blocks are never regions in version 1 (D4).
