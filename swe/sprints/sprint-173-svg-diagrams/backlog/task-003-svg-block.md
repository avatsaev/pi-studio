# Task 003 — Workbench: `SvgBlock`, dispatch, source toggle, theme recolouring, capability advertised

- **Sprint:** sprints/sprint-173-svg-diagrams
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (`src/timeline/`, `src/lib/connection/`)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002

## Goal
A finalized ` ```svg ` block in any markdown surface of the workbench renders as a themed image with a Source
toggle, recolours on a theme switch, and the workbench tells the daemon it can do this.

## Scope references
- `swe/features/svg-diagram-rendering.md` § Render dispatch, § `SvgBlock`, § Error Handling, S1, S4
- `packages/workbench/src/timeline/markdown.tsx` (`CodeRenderer`, `CodeBlock`, `MermaidBlock`, `PlainCodeRenderer`),
  `markdown.module.css` (`.mermaid`, `.mermaidError`)
- `packages/workbench/src/timeline/svg-image.ts` (task-002)
- `useResolvedTheme` from `@av-pi-studio/ui-library`
- `packages/workbench/src/lib/connection/connection-store.ts` (the `hello` capabilities, mermaid at line ~107)
- `Markdown` call sites: `features/chat/rows/{AssistantRow,CompactionRow,CustomMessageRow,ReasoningRow}.tsx`,
  `features/files/MarkdownFileViewer.tsx`

## What to build
- `src/timeline/SvgBlock.tsx` (+ styles in `markdown.module.css` or its own module, tokens only, rem units):
  colours read with `readSvgThemeColors()` and memoised on `[code, useResolvedTheme()]`; a figure with the
  `<img>` (`alt`, `loading="lazy"`, `max-width: 100%`, `height: auto`, width/height attributes when known) and a
  **Source** toggle button (`aria-pressed`, reset button background/border/cursor) switching to `CodeBlock`
  language `xml`; `too_large` / `not_svg` / `onError` show the code block with their muted message.
- `CodeRenderer`: `language === "svg"` → `SvgBlock`. `PlainCodeRenderer` unchanged (streaming shows code).
- `connection-store.ts`: advertise `CLIENT_CAPS.svg_diagram_markdown: true` (needs task-001's protocol build; if
  task-001 is not merged yet, use the string through `CLIENT_CAPS` once it exists — do not inline a literal).
- Confirm every `Markdown` call site renders under `ThemeBoundary` (spec TODO(verify)); report the finding.
- `packages/workbench/AGENTS.md`: the SVG branch beside the mermaid description.

## Out of scope
The browser and desktop live check (task-004, run by the orchestrator).

## Acceptance criteria
- [ ] A test that `CodeRenderer` picks `SvgBlock` for `language-svg` is NOT required (no RTL/jsdom); the pure
      parts are covered by task-002.
- [ ] `npm run build:workbench` passes; the dev daemon's echo (`npm run dev:daemon` on a spare port, a prompt
      containing a ` ```svg ` block) renders an image, if the implementer can run a browser; otherwise left to
      task-004 and said so.

## Test / verification plan
- `npx vitest run packages/workbench/src/timeline`; `npm run build:workbench`; scoped fmt and lint.
