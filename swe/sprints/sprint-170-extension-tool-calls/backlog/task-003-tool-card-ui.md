# Task 003 — Workbench: the generic tool card

- **Sprint:** sprints/sprint-170-extension-tool-calls
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (tool card)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002, sprint-168/task-002

## Goal
An extension tool's card shows its name with an argument preview, and opens onto labelled Arguments (a field
list), Output and Images sections; every tool card gets the section labels.

## Context / why
Owner-approved design (the three mockups of 2026-12-08): header preview, section labels, arguments as a
field list rather than raw JSON, Copy as JSON.

## Scope references
- `swe/features/extension-tool-calls.md` § Workbench (header, strip, body, § Arguments field list),
  § Error handling, § Acceptance criteria
- `packages/workbench/src/features/chat/rows/ToolCard.tsx`, `rows/rows.module.css`
- `packages/workbench/src/timeline/tool-mapping.ts` (`toolBody`, `toolInlineDetail`, `toolOutputLineCount`)
- `packages/workbench/src/timeline/reducer.ts` (`mergeTool`: arguments kept across the end event)
- `packages/workbench/src/timeline/InlineImage.tsx`, `features/chat/rows/UserRow.tsx` (image treatment)

## What to build
- `timeline/tool-arguments.ts` (pure): the layout model of a value per the field-list table (text one line /
  multi-line with 8-line cut, scalars, `null`, primitive arrays with 8-item cut, nested to two levels then
  compact JSON, empty `{}`/`[]`, bare non-object value), cut notes from `argumentsCut` by path, and
  `argumentPreview(arguments)` for the header.
- `ToolArguments.tsx`: renders the model; "Show all (N lines)", "and N more", Copy as JSON (pretty-printed,
  through the host's clipboard path the workbench already uses).
- `toolBody` returns labelled sections (`ARGUMENTS`, `OUTPUT`, `IMAGES`; built-in kinds get their own labels for
  their input section, e.g. `COMMAND`, `PATH`, `DIFF`, `QUERY`); `ToolCard` renders the labels and, for `tool`,
  the arguments, output and image thumbnails (click opens full size) and the "+N not shown" placeholder.
- Header: name then the muted preview, ellipsised; strip adds ` · N image(s)`.
- Tokens only in CSS.

## Out of scope
Folding (sprint 168).

## Acceptance criteria
- [ ] `tool-arguments.test.ts`: each value rule, depth limit, cut notes, preview (field choice, line breaks, none).
- [ ] `tool-mapping.test.ts`: sections and labels for every kind; strip text with images.
- [ ] Browser check with `#tool ext` on the dev daemon: header preview, field list, Copy as JSON, image,
      light and dark; built-in cards unchanged apart from the labels.

## Test / verification plan
- `npx vitest run packages/workbench`; `npm run build:workbench`; `npm run typecheck`; lint/format.
- Browser check as above.

## Notes
Field names are shown verbatim (no humanising).
