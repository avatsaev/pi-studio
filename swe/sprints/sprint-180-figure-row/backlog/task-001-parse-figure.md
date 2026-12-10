# Task 001 — Workbench: `parseFigure` and the link groups (pure)

- **Sprint:** sprints/sprint-180-figure-row
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** sprint-179/task-001

## Goal
A pure function decides whether a tool row is a figure, and another builds the row's two link groups.

## Context / why
Recognition fails closed (P6): anything unexpected is the ordinary tool card. The link groups follow D10.

## Scope references
- `swe/features/timeline-figures.md` § Recognition, § The figure row (Links), P6, D10
- New: `packages/workbench/src/features/figures/figure-details.ts` (+ `.test.ts`)
- `packages/workbench/src/features/questionnaire/` (the same fail-closed pattern for rpiv's tool)

## What to build
- `parseFigure(row)`: the figure when the row is a `tool`-kind `show_figure` call, `completed`, without
  `detailsCut`, whose `details` parse with `figureDetailsSchema` and `version === 1`; otherwise `null`.
- `figureLinks(figure)`: `{ saved: [{label: "Script", name, path}] | [], current: [...Script, Data, Source] }`,
  each entry present only when its path is; an empty group is left out.

## Acceptance criteria
- [ ] `null` for: running, failed, another tool name, `detailsCut`, missing `details`, `version: 2`, a shape
      the schema rejects.
- [ ] The groups with and without `scriptSnapshot`, without `script`, without `data`.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/figures/figure-details.test.ts`
- Scoped `npx oxfmt` and `npx oxlint`.
