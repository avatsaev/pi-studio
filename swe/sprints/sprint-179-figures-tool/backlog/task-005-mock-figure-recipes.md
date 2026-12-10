# Task 005 — Mock provider: `#figure` recipes

- **Sprint:** sprints/sprint-179-figures-tool
- **Status:** backlog
- **Type:** test
- **Area:** packages/server (mock provider)
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** task-001

## Goal
The dev daemon can produce figure rows without credentials, so the workbench can be built and checked against
it.

## Context / why
The dev daemon runs no Pi process. Same pattern as `#tool` and `#ask` (a pure parser plus help).

## Scope references
- `swe/features/timeline-figures.md` § Mock provider (`#figure` recipes)
- `packages/server/src/agent/providers/mock/` (existing `ask-script.ts`, the `#tool` script, the mock agent's
  dispatch)

## What to build
- `figure-script.ts` (+ `.test.ts`): recipes `#figure`, `live`, `png`, `many`, `wide`, `missing`, `bad`, `help`
  as listed in the spec. Each writes its snapshot (and script copy where the recipe has one) into a temporary
  figures folder and emits a running, then completed, `tool_call {kind:"tool", name:"show_figure"}` with
  `details.figure`.
- The PNG is generated in code (no binary fixture); the SVG is a small line chart.
- `#figure help` in the mock's help list.

## Acceptance criteria
- [ ] Each recipe's `details.figure` parses with `figureDetailsSchema`, except `bad` (`version: 2`).
- [ ] `missing` names a snapshot that does not exist; `live` has `script` and no `scriptSnapshot`.
- [ ] `many` emits three calls; `wide` a 4:1 and a 1:3 figure.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/mock/figure-script.test.ts`
- `npm run build:server`; scoped `npx oxfmt` and `npx oxlint`.
