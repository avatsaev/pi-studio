# Task 003 summary — generic tool card

Built: tool tables for kind `tool` (`Wrench`, `TOOL` badge; `fetch`/`task` removed from tool-mapping.ts and row-model.ts `toolDetailText`); `timeline/tool-arguments.ts` (layout model, cut notes by JSON Pointer, `argumentPreview`, `argumentsJson`) + test; `ToolArguments.tsx`/css (field list, Show all, "and N more", Copy as JSON via `getHost().clipboard`); `toolBody` labelled sections (COMMAND/PATH/DIFF/QUERY/ARGUMENTS/OUTPUT/IMAGES), `toolStripText` with image count, `toolArgumentPreview`; ToolCard labels, header preview, image thumbnails with full-size dialog, "+N not shown" placeholder. Reducer test: arguments/argumentsCut survive the end event. No `kind === "fetch"/"task"` left in workbench tool code (`todo-panel-model` "task" is the todo row kind).

Commands: `npx vitest run` in packages/workbench: 2496 pass, 1 fail (`onboarding/welcome-assets.test.ts`, not related: bundled welcome images). `tsc --noEmit`: only WorkbenchA's in-progress Timeline.tsx errors. `npm run build:workbench` blocked by Timeline.tsx (WorkbenchA).

TODO(verify): browser check with `#tool ext` (header preview, field list, Copy as JSON, image, light/dark); rerun `npm run build:workbench` after WorkbenchA lands.
