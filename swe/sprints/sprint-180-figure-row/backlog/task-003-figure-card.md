# Task 003 — Workbench: the figure row

- **Sprint:** sprints/sprint-180-figure-row
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (chat timeline, files)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-002, sprint-179/task-005

## Goal
A `show_figure` call reads as a figure card in the timeline: title, image on a light surface, caption, saved
and current links, Open and Save.

## Context / why
The user-visible half of the feature. Layout per the spec's appendix (owner-reviewed sketch, 2026-12-10).

## Scope references
- `swe/features/timeline-figures.md` § The figure row, P7, P8, D10, § Appendix
- New: `packages/workbench/src/features/figures/FigureCard.tsx` (+ `.module.css`)
- `packages/workbench/src/features/chat/Timeline.tsx` (tool row dispatch, around lines 185–245)
- The fold rule: `packages/workbench/src/timeline/row-model.ts` (`timeline-row-folding.md`)
- `packages/workbench/src/features/files/open-file-tab.ts` (`openTextTab`)
- `packages/workbench/src/timeline/InlineImage.tsx` (click to open, `file-open-target.ts`)
- Design tokens: `packages/ui-library` (a "paper" surface token with one value in every theme)

## What to build
- `FigureCard`:
  - header with title, **Open** (the snapshot in an image tab) and **Save** (`<title>.<ext>`);
  - the image through `acquireInlineImage(snapshot, {immutable: true})` as an `<img>` (never inline SVG
    markup), full width up to natural size, at most 480 px high, space reserved from `width`/`height`, on the
    paper surface; click opens full size;
  - caption; the two link groups from `figureLinks`, the current group with the tooltip "These files may have
    changed since the figure was shown.";
  - loading state; failed state ("This figure's image is no longer on the daemon." with the path and
    **Retry**);
  - alt text = title, then caption. Design tokens only.
- `Timeline.tsx`: a tool row for which `parseFigure` returns a figure renders `FigureCard`, else `ToolCard`.
- The fold rule leaves figure rows out: never folded, never grouped.
- `openTextTab(path, cwd, pane, label?)`: the saved script opens as `<name> (saved)`; both script links open as
  text whatever the extension.
- `packages/workbench/AGENTS.md`: a "Figures" invariant.

## Acceptance criteria
- [ ] `#figure`, `png`, `many`, `wide` render; no row jumps when an image loads; dark theme shows the image on
      the light surface.
- [ ] `#figure missing` shows the failed state with Retry; `#figure bad` the ordinary tool card; `#figure live`
      only the current group.
- [ ] A figure row among tool calls is never folded or grouped (unit test on the fold rule).
- [ ] The saved script opens in a tab labelled `<name> (saved)`, beside the current file's tab.

## Test / verification plan
- `npx vitest run packages/workbench/src/timeline/ packages/workbench/src/features/figures/`
- Browser on the dev daemon (`PI_STUDIO_LISTEN` on a spare port): the recipes, both themes, a narrow pane.
- `npm run build:ui-library` if a token is added; scoped `npx oxfmt` and `npx oxlint`.
