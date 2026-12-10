# Task 001 — Protocol: `figureDetailsSchema`

- **Sprint:** sprints/sprint-179-figures-tool
- **Status:** backlog
- **Type:** feature
- **Area:** packages/protocol
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** none

## Goal
One schema in `@av-pi-studio/protocol` defines `details.figure` of a completed `show_figure` call. The
extension's tests and the workbench both check against it.

## Context / why
The tool (server) and the figure row (workbench) live in one repository and must agree on one shape (spec P5).
No wire message changes: the existing `tool` kind already carries `details` (D7, P11).

## Scope references
- `swe/features/timeline-figures.md` § The tool (`show_figure`) → Result, P5, D10
- `packages/protocol/src/` (new module, exported from the package index)
- `packages/protocol/AGENTS.md`

## What to build
- `figureDetailsSchema`, `.passthrough()`, for `{ figure: { version: 1, snapshot, sha256 (64 hex), mimeType
  (image/png | image/jpeg | image/webp | image/gif | image/svg+xml), bytes, width?, height?, title, caption?,
  source, script?, scriptSnapshot?, data? } }`, and its inferred type. Paths are strings.
- A `version` other than 1 is not rejected by the schema (passthrough); the workbench decides (s180/t001).
- Export it from the package index. Zero dependencies beyond zod.
- `packages/protocol/AGENTS.md`: one line naming the schema and its consumers.

## Out of scope
The tool itself (task-002); recognition in the workbench (s180/t001).

## Acceptance criteria
- [ ] Accepts the full shape and one with only the required fields.
- [ ] Tolerates unknown fields at both levels.
- [ ] Rejects a missing `snapshot`, a `sha256` that is not 64 hex characters, and an unknown `mimeType`.

## Test / verification plan
- `npx vitest run packages/protocol/src/<new>.test.ts`
- `npm run build:protocol`; scoped `npx oxfmt` and `npx oxlint` on changed files.
