# Task 002 — Drafts persisted in `host.storage` — Summary

- **Sprint:** sprints/sprint-176-prompt-history-drafts
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
Drafts persisted in `host.storage` key `pi-studio-composer-drafts` (`{version:1,drafts}`), parse/prune/serialize helpers, 500 ms debounced writer flushed on `pagehide`, seeded when the host is installed, removed when a session leaves the store, pruned against live sessions after a successful `list_agents`. Deviation: a session with an agent is keyed `s-<first 12 chars of agentId>` (the id restore gives the chat after reload); duplicated from `use-session-restore.ts:187`.

## Files created / changed
| File | Change |
|------|--------|
| `stores/draft-persistence.ts` | created |
| `stores/draft-persistence.test.ts` | added tests (28) |
| `stores/draft-store.ts` | write-through, seeding, removal, prune |
| `stores/draft-store.test.ts` | tests (5) |
| `hooks/use-session-restore.ts` | one prune call |

## How it satisfies the scope
See the task's acceptance criteria; unit-testable parts are proven by 33 tests; criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build:workbench                -> success (check-dist: ok)
$ npx tsc -b                             -> success
$ npm run lint                           -> 0 errors (warnings only in other packages, pre-existing)
$ npx oxfmt <changed files>              -> clean
$ npx vitest run packages/workbench      -> 204 files, 2955 tests passed (wave gate)
```

## Follow-ups / TODO(verify)
Live check: reload and desktop restart.
