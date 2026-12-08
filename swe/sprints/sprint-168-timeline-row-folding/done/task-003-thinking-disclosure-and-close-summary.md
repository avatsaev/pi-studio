# Task 003 — summary

**Built:** `ReasoningRow` is a muted disclosure line (`role="button"`, `aria-expanded`, Enter/Space/click; chevron, `Thinking`/`Thinking…`, ` · N lines` via `toolOutputLineCount`, dimmed ` · HH:MM`) over a body on `surface2` (muted, not italic, `font-size-sm`, `radius-base`, padding, no border); meta line and `final` chip removed; empty text = header only, chevron hidden, `tabIndex -1`. Takes required `defaultExpanded` (same `userExpanded ?? defaultExpanded` pattern). Pure header text in `rows/reasoning-header.ts` (+ test; "1 line" singular).

**Docs:** `packages/workbench/AGENTS.md` (timeline/stores/rows entries, ToolCard fold sentence, new invariant "Row folding"), `swe/features/timeline-rendering.md` ("Reasoning (web-client)" bullet and the tool-card note's expand/collapse paragraph). Not touched (orchestrator-owned): the spec's status line and the `MAIN-SCOPE.md` row.

**Files:** `rows/ReasoningRow.tsx`, `rows/reasoning-header.ts`, `rows/reasoning-header.test.ts`, `rows/rows.module.css` (reasoning block rewritten, `.finalChip` removed; tokens only).

**Commands:** `npx vitest run packages/workbench` (incl. `design-tokens.test.ts`) all passed; `npm run build:workbench` ok; oxlint/oxfmt clean on changed files.

**TODO(verify):** browser check, light and dark themes (`#stream reasoning`), that `web-client` otherwise looks unchanged. `npm run typecheck` (root) not run (project-wide); the workbench's own `tsc -b` passed inside `build:workbench`.
