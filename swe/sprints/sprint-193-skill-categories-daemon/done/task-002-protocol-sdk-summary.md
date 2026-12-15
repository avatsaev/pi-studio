# Task 002 — Protocol and SDK — Summary

- **Sprint:** sprints/sprint-193-skill-categories-daemon
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
Append-only wire contract: `category?` on `skillInfoSchema`; `skillCategoryInfoSchema` `{id,label,always,default,enabled,skillCount}`; `skillCategories?: {setup?, categories[]}` on `piPackageInfoSchema`; `skills_set_categories_request/response` in the session union; feature key `skillCategories` (with its `SERVER_FEATURE_COMPAT` entry); SDK `PiStudioClient.setSkillCategories(source, enabled)`.

## Files created / changed
| File | Change |
|------|--------|
| `packages/protocol/src/messages.ts` | schemas, types, union entries |
| `packages/protocol/src/client-capabilities.ts` (+ test) | `skillCategories` feature |
| `packages/protocol/src/session-messages.test.ts` | list with/without fields, new messages, rejects non-boolean `enabled` |
| `packages/client/src/pistudio-client.ts` (+ test), `test-support/scripted-daemon.ts` | `setSkillCategories`, scripted reply |
| `packages/protocol/AGENTS.md`, `packages/client/AGENTS.md` | skills family lists |

## How it satisfies the scope
No deviations. No external-client fixtures: none of the fixtures cover a skills message.

## Build & test results
```
npm run build:protocol && npm run build:client      ok
npx vitest run (3 touched test files)               252 passed
npx oxlint packages/protocol/src packages/client/src   only 3 pre-existing warnings in relay-transport.ts
```
Wave gate (2026-12-15, shared tree), pi-studio: `npm run build` ok; `npm run typecheck` ok; `npm run lint` only pre-existing warnings (none in changed files except as noted per task); `npm test` 486 files / 7404 tests passed. The `addedIn` ≤ server-version guard test is inside that full run and passed.

## Acceptance criteria
- [x] Schemas parse with and without the new fields; non-boolean value rejected.
- [x] `client-capabilities.test.ts` lists `skillCategories`.
- [x] `setSkillCategories` sends the request type and resolves with the response.
