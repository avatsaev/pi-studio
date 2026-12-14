# Summary — task-005-menu-and-dialogs

File context menu composed per selection (file-menu-items.ts, unit-tested), right-click selects an unselected row, Cut/Copy/Paste/Copy Paths/Delete N items; ConflictDialog (Replace/Skip/Cancel) over conflict-store.ts wired into transfer(); composer path-drop accepts newline-joined paths (splitPathRefs), refusing the whole drop if any is outside the workspace. Wave gate: build, typecheck, lint (0 errors), npm test green. Rendered menus/dialog verified in the sprint close task.
