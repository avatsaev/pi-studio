# Task 003 — Thinking as a disclosure line; documents and browser check

- **Sprint:** sprints/sprint-168-timeline-row-folding
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (chat rows), docs
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002

## Goal
Thinking rows render as a muted disclosure line that opens onto a faintly tinted body and fold by the same
rule as tool calls; the spec is closed.

## Context / why
Today a reasoning row is always-open italic text dimmer than muted, which reads like faded prose. Owner's
pick: option 1 (disclosure line) with option 3's tint.

## Scope references
- `swe/features/timeline-row-folding.md` § Thinking row, § Acceptance criteria
- `packages/workbench/src/features/chat/rows/ReasoningRow.tsx`, `rows/rows.module.css` (`.reasoningBody`,
  `.reasoningDisc`, `.finalChip`)
- `packages/workbench/src/timeline/tool-mapping.ts` (`toolOutputLineCount`, reuse for the line count)
- Documents: `swe/features/timeline-rendering.md` ("Reasoning (web-client)", "Web-client tool card"),
  `packages/workbench/AGENTS.md` (ToolCard, ReasoningRow entries), `swe/MAIN-SCOPE.md` row

## What to build
- `ReasoningRow`: header line (chevron, `Thinking` / `Thinking…` while streaming, ` · N lines`, ` · HH:MM`)
  as a `role="button"` with `aria-expanded`, Enter/Space toggle, `foregroundMuted`, no box or badge. Body:
  the markdown as today, muted, not italic, normal body size, on `var(--pi-color-surface2)`, small radius
  and padding, no border. Remove the meta line and the `final` chip. Same `userExpanded ?? defaultExpanded`
  pattern; the timeline passes `defaultExpanded` (task-002's map already covers reasoning rows).
- Empty text: header only, chevron hidden, not focusable.
- CSS uses tokens only (no literal font sizes or colours).
- Update the documents listed above; set the spec's status line and the `MAIN-SCOPE.md` row to built.

## Out of scope
Changing how reasoning is streamed or merged.

## Acceptance criteria
- [ ] The spec's thinking criteria hold (look, streaming header, keyboard, fold rule).
- [ ] Light and dark themes checked in the browser (`#stream reasoning` on the dev daemon).
- [ ] `web-client` otherwise looks unchanged.
- [ ] Documents describe the new treatment; nothing still describes italic reasoning or the `final` chip.

## Test / verification plan
- `npx vitest run packages/workbench`; `npm run build:workbench`; `npm run typecheck`; lint/format on changed files.
- Browser check as above.

## Notes
The design-token tests reject literal font sizes and unknown tokens; run them.
