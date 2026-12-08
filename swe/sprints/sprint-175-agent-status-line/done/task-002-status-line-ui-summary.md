# Task 002 — Status line component above the composer; compaction moves in; sweep removed — Summary

- **Sprint:** sprints/sprint-175-agent-status-line
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
`StatusLine.tsx` mounted above the composer card: phrase + m:ss, hint, amber waiting line with Show (finds the dialog by `role=group` aria-label `Question in…` inside `data-chat-session`, clicks Jump to latest if virtualised), `aria-live` on the phrase only, narrow-pane truncation, reduced-motion. Compaction status moved in; `.compactStatus` removed; `TurnProgressBar` deleted; `tab-attention.ts` comment updated. Optional `stopArmedUntil` prop left for task 003.

## Files created / changed
| File | Change |
|------|--------|
| `features/chat/StatusLine.tsx`, `StatusLine.module.css` | created |
| `features/chat/Composer.tsx`, `Composer.module.css` | modified |
| `features/chat/ChatPanel.tsx` | modified (`data-chat-session`, sweep removed) |
| `features/chat/TurnProgressBar.tsx`, `.module.css` | deleted |
| `features/workspace/tab-attention.ts` | comment |

## How it satisfies the scope
See the task's acceptance criteria; testable parts are proven by the existing 27 derive tests; criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build:workbench                -> success (check-dist: ok)
$ npx tsc -b                             -> success
$ npm run lint                           -> no findings in changed files
$ npx oxfmt --check <changed files>      -> clean
$ npx vitest run packages/workbench      -> 205 files, 2962 tests passed (wave gate)
```

## Follow-ups / TODO(verify)
Timer starts at the first `running` this client sees (turn_started has no row). Stale `TurnProgressBar` mentions in `packages/workbench/AGENTS.md` and a comment in `ui-library/.../Announcer.module.css`; unused `.panel{position:relative}`; placeholder `esc cancel` while compacting (task 003).
