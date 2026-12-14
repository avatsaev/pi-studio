# Task 001 — Pure restore model: own sends, current turn prompt, restore intent

- **Sprint:** sprints/sprint-187-cancel-prompt-restore
- **Status:** backlog
- **Type:** feature
- **Area:** workbench / chat
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** none

## Goal
A pure, unit-tested module decides whether a Stop puts a prompt back in the composer, and which one.

## Context / why
Restore must fire only in the window that sent the prompt and pressed Stop (D2), only when the turn
really ends cancelled, exactly once, and must give back what the user typed (empty text for an
image-only send, not the stand-in "Describe this image").

## Scope references
- `swe/features/cancel-prompt-restore.md` § Public contract, § Behavior & algorithms, § TODO(verify)
- `packages/workbench/src/timeline/reducer.ts` (`onTurnCanceled`, `onUserMessage`, turn rows),
  `packages/workbench/src/timeline/row-model.ts` (user row `clientMessageId`, `images`)
- `packages/workbench/src/features/chat/queue-actions.ts` (`mergeIntoDraft` to reuse)
- `packages/workbench/src/features/chat/Attachments.tsx` (`PendingImage`, `pendingImageOf`)

## What to build
- Create `packages/workbench/src/features/chat/cancel-restore.ts`:
  - Own-sends record: `recordOwnSend(sessionId, clientMessageId, {text, images})`, bounded to the last
    20 per session; `forgetSession(sessionId)`.
  - `currentTurnPrompt(rows) → {clientMessageId} | null`: first user row after the last turn-end
    marker in the loaded window. Resolve the spec TODO(verify) on how turn ends appear in rows (and
    whether `turn_canceled` carries a `turnId`) and record the answer in the spec.
  - Intent state machine: `arm(sessionId, clientMessageId, now)`, `onTurnCanceled(sessionId, …, now)
    → {text, images} | null` (single-shot, 60 s expiry), `onTurnEnded(sessionId)` (completed/failed →
    clear), `disarm(sessionId)` (interrupt failed).
- Module-level state or a tiny zustand store, whichever matches `stores/` conventions; no React.

## Out of scope
Composer wiring and toasts (task-002).

## Acceptance criteria
- [ ] A prompt not in the own-sends record never arms.
- [ ] Apply happens once per arm; an expired or cleared intent returns null.
- [ ] A completed or failed turn clears the intent.
- [ ] `currentTurnPrompt` picks the turn's first user row, not a later delivered steer.

## Test / verification plan
- `packages/workbench/src/features/chat/cancel-restore.test.ts`;
  `npx vitest run packages/workbench/src/features/chat/cancel-restore.test.ts`.
- `npm run build:workbench`; `npx oxlint` / `npx oxfmt` on changed files.
