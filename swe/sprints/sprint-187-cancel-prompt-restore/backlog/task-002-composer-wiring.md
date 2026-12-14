# Task 002 — Composer: record sends, arm on Stop, restore on cancel

- **Sprint:** sprints/sprint-187-cancel-prompt-restore
- **Status:** backlog
- **Type:** feature
- **Area:** workbench / chat
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
Stop and Esc Esc put the cancelled prompt (text and images) back in the composer of the window that
sent and stopped it, merged before any draft typed meanwhile.

## Context / why
`Composer.tsx` `handleStop()` fires `void client.agent(agentId).interrupt()` and forgets the result;
nothing restores the prompt. Submit clears the draft before sending.

## Scope references
- `swe/features/cancel-prompt-restore.md` (whole spec, D1–D5, edge-case table)
- `packages/workbench/src/features/chat/Composer.tsx` (`submit`, `handleStop` ~l.664, Stop button,
  `handleEscapeStop`)
- `packages/workbench/src/features/chat/composer-send.ts` (send path, `clientMessageId` minting)
- `packages/workbench/src/hooks/use-agent-stream.ts` (where stream events reach the store) and
  `packages/workbench/src/hooks/use-session-restore.ts` (`applyAgentUpdate`)
- `packages/workbench/src/stores/draft-store.ts`; `features/chat/queue-actions.ts` (`mergeIntoDraft`,
  `mergePulled`)

## What to build
- At submit: `recordOwnSend(sessionId, clientMessageId, {text: what the user typed, images})` before
  the draft is cleared (steer sends too, so a steer that started nothing is simply never armed).
- `handleStop` (non-compaction): `arm` with `currentTurnPrompt(rows)` when it is an own send; then
  `interrupt()` with `.then(ok:false → disarm + toast)` and `.catch(→ disarm + toast)` using the
  existing toast host ("Couldn't stop the agent").
- Where the session's stream events are applied: on `turn_canceled` call `onTurnCanceled`; on a
  `turn_completed` / `turn_failed` call `onTurnEnded`. On a restore: merge into the draft at that
  moment with the steer-Edit rule (restored text, blank line, draft; images appended via
  `pendingImageOf`), then focus the composer with the caret at the end of the restored text if this
  session's composer is mounted.
- `forgetSession` when a session is removed.

## Out of scope
Queued steers on Stop (unchanged). Removing the cancelled message from history (D5).

## Acceptance criteria
- [ ] Stop and Esc Esc both restore text and images; the timeline keeps the user row and "(canceled)".
- [ ] A draft typed during the turn ends up after the restored text with a blank line between.
- [ ] Image-only prompt restores only the image.
- [ ] Other-window stops, extension-started turns and turns that complete before the abort restore
      nothing.
- [ ] A failed interrupt shows the toast; no unhandled rejection in the console.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/chat`; `npm run build:workbench`; lint/fmt on
  changed files. Browser check in task-003.
