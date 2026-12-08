# Task 004 — Failed send or steer puts the text back

- **Sprint:** sprints/sprint-176-prompt-history-drafts
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-003

## Goal
A refused send or steer returns the prompt to an empty composer.

## Scope references
- `swe/features/composer-prompt-history.md` § Behavior (Failed send / steer), § Error handling
- `packages/workbench/src/features/chat/composer-send.ts` (catch branch), `Composer.tsx` `submit` (steer branch)

## What to build
- On refusal, when the session's draft is empty, `setDraft(session, prompt)`; otherwise leave the draft.
- Images are not restored.

## Out of scope
- A Restore action on toasts (the toast store has none).

## Acceptance criteria
- [ ] Sending to a stopped daemon puts the prompt back in the empty composer.
- [ ] A steer refused with `{ok:false}` does the same.
- [ ] With new text typed meanwhile, the draft is untouched.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.
