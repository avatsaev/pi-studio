# Summary — task-001-daemon-copy-and-overwrite

`files/copy-name.ts`, `FileExplorerService.copyEntry` + `file_copy_request`/`_response`, `moveEntry(...,overwrite)` (extra guard: overwrite onto an ancestor of the source is `into_descendant`), `SERVER_FEATURES.fileCopy`. Overwrite of a non-empty folder replaces it (VS Code behaviour). Wave gate on the combined tree: `npm run build`, `npm run typecheck` green; `npm run lint` 0 errors; `npm test` 464 files / 7111 tests passed. Live/browser checks remain for the sprint close task.
