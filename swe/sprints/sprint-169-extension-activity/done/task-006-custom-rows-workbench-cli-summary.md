# Task 006 — workbench part, summary (CLI half not done by this agent)

**Built:** `CustomRow {kind: "custom", id, customType, text, images?, timestamp?}` in `timeline/row-model.ts`; `reducer.ts` `onCustomMessage` (closes streaming rows, appends one row, `text` defaults to `""`, images kept only when present); `rows/CustomMessageRow.tsx` (rail disc `Puzzle`, muted monospace `[customType]` caption + dimmed time, body through `Markdown` with asset base/pane/cwd wiring, images through the new shared `rows/AttachedImages.tsx`, which `UserRow` now also uses); wired in `Timeline.tsx` `renderRow`. CSS in `rows.module.css` (`.customDisc`, `.customLabel`, `.customBody`, tokens only). Custom rows are never folded; they count as composed items for the fold rule.

**Files:** `timeline/row-model.ts`, `timeline/reducer.ts`, `timeline/reducer.test.ts` (3 tests: one row between its neighbours with images kept, empty text, streaming prose closed), `rows/CustomMessageRow.tsx`, `rows/AttachedImages.tsx`, `rows/UserRow.tsx`, `rows/rows.module.css`, `Timeline.tsx`, `packages/workbench/AGENTS.md`.

**Commands:** workbench vitest 186 files / 2503 tests passed; `npm run build:workbench` ok; lint/format clean.

**Open:** CLI half (`packages/cli/src/agent-commands.ts`, CLI test) and the browser check with `#ext custom` / `#ext idle` (light and dark) — TODO(verify).


## Completed by the orchestrator

CLI half done by ServerExtension: `packages/cli/src/agent-commands.ts` prints `[<customType>] <text>` for `custom_message`, live and from history (tests in `agent-commands.test.ts`). Browser check: the `[probe-in-turn]` and `[probe-idle]` rows render in the real-Pi workbench with markdown (bold) and the caption line, and again after a reload (`docs/screenshots/extension-compat/169-custom-injected-tool-real-pi.png`, `169-extension-started-turn-*.png`).

Acceptance: met. TODO(verify): light theme of the custom row was only seen in the shared light-theme shot of other rows.
