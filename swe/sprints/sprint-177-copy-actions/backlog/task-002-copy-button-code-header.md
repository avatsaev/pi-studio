# Task 002 — Shared copy button; code block header

- **Sprint:** sprints/sprint-177-copy-actions
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
A code block shows its language and a Copy button that copies its source.

## Scope references
- `swe/features/timeline-copy-actions.md` § Public contract (code blocks, mermaid/SVG), § Behavior
- `packages/workbench/src/timeline/markdown.tsx` (`CodeBlock`, `MermaidBlock`, plain/streaming block), `timeline/SvgBlock.tsx`, `packages/workbench/src/timeline/CopyButton.tsx` (new)
- `packages/workbench/src/host/types.ts` `HostClipboard`

## What to build
- `CopyButton({text | getText, label, ariaLabel})` via `host.clipboard.writeText`; `Copied` 1.5 s, `Copy failed` on error.
- Header bar on code, mermaid and SVG blocks: language (`text` when none) + Copy; always visible; does not scroll horizontally with the code.

## Out of scope
- Tables, rows.

## Acceptance criteria
- [ ] Copy on a TypeScript block puts exactly its source on the clipboard; streaming block copies what exists.
- [ ] Keyboard reachable, `aria-label="Copy code"`.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.
