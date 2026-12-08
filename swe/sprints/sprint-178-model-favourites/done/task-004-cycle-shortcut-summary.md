# Task 004 — Alt+] / Alt+[ cycle favourites — Summary

- **Sprint:** sprints/sprint-178-model-favourites
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
Alt+] / Alt+[ cycle: shared `switchModel` (`features/chat/switch-model.ts`) used by the menu and the shortcut; pure `cycleTarget`; `cycleFavouriteModel` reads the cached catalogue; `use-shortcuts.ts` matches `event.code` BracketRight/BracketLeft with Alt only, skips `.xterm`, non-chat tabs, repeats and compaction; `Model: <label>` note via `model-switch-notice-store.ts`, refusal shown as the inline pick error.

## Files created / changed
| File | Change |
|------|--------|
| `features/chat/switch-model.ts`, `switch-model.test.ts` | created (9 tests) |
| `stores/model-switch-notice-store.ts` | created |
| `hooks/use-shortcuts.ts`, `use-provider-models.ts`, `use-is-compacting.ts` | modified |
| `features/chat/Composer.tsx` | modified |

## How it satisfies the scope
See the task's acceptance criteria; testable parts are proven by 9 unit tests; criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build:workbench                -> success (check-dist: ok)
$ npx tsc -b                             -> success
$ npm run lint                           -> no findings in changed files
$ npx oxfmt --check <changed files>      -> clean
$ npx vitest run packages/workbench      -> 206 files, 2985 tests passed (wave gate)
```

## Follow-ups / TODO(verify)
Not suppressed while Settings/another overlay is open over a chat tab; the note shows when the switch succeeds, under the card. Browsers/macOS: live check (sprint-178/t005).
