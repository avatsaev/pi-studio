# Task 006 — Curated planner: a skills-only filter stays installed — Summary

- **Sprint:** sprints/sprint-193-skill-categories-daemon
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
`offeredStatus` (`packages/server/src/extensions/sync-planner.ts`) reads an entry whose source equals the installed spec and whose only filter key is `skills` as `installed`; any other filter key (e.g. a switched-off package's `extensions: []`) or a repinned source stays `user_modified`. `findByIdentity` returns `hasNonSkillsKey` instead of `isObjectForm` (no other user). Remove pack therefore uninstalls such an entry.

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/extensions/sync-planner.ts` | rule + header comment |
| `packages/server/src/extensions/sync-planner.test.ts` | 4 new tests (skills-only ⇒ installed; every type [] ⇒ user_modified; skills + repinned source ⇒ user_modified; planRemovals removes a skills-only entry, keeps a switched-off one) |
| `packages/server/AGENTS.md` | planner paragraph |

## Build & test results
```
npx vitest run packages/server/src/extensions   9 files, 176 tests passed
npx tsc -p packages/server --noEmit             clean
```
Wave gate (2026-12-15, shared tree), pi-studio: `npm run build` ok; `npm run typecheck` ok; `npm run lint` only pre-existing warnings (none in changed files except as noted per task); `npm test` 486 files / 7404 tests passed.

## Acceptance criteria
- [x] All five (skills-only ⇒ installed; extensions filter ⇒ user_modified; every type [] ⇒ user_modified; repinned ⇒ user_modified; planRemovals).
