# Task 005 — Workbench: fork opens a new session with a prefilled composer

- **Sprint:** sprints/sprint-188-fork-new-session
- **Status:** backlog
- **Type:** feature
- **Area:** workbench / chat, sessions
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
"Fork from here" and "Fork from…" create the new session, list it, open it in a tab and fill its
composer with the message; no confirm step; failures toast.

## Scope references
- `swe/features/conversation-fork.md` § Product decisions (D3–D5), § Workbench, § Error handling
- `packages/workbench/src/features/chat/`: `use-fork-action.ts` (silent `console.error` ~l.84-90),
  `fork-gate.ts`, `fork-correlation.ts`, `fork-result.ts`, `ForkDialog.tsx`, `fork-picker-nav.ts`,
  `rows/UserRow.tsx` (~l.117-127), `Timeline.tsx` (~l.181-193)
- `packages/workbench/src/stores/fork-store.ts`, `stores/session-store.ts` (`hydrate` ~l.154),
  `stores/draft-store.ts`, `features/sessions/open-chat-tab.ts`, `features/sessions/SessionContextMenu.tsx`
  (`useForkMenu`), `hooks/use-session-restore.ts` (`restoreAgents` mapping to reuse)
- `packages/workbench/src/features/chat/Attachments.tsx` (`pendingImageOf`)

## What to build
- Gate (`canOfferFork`) on `forkNewSession` instead of `forkTimelineSync`.
- Click: `forkMessages()` → `correlateForkTarget`; match → `fork(entryId)` at once; no match → picker;
  picking a message forks at once. `ForkDialog` keeps only the picker step (confirm step removed).
- Pending per source agent (`fork-store`): clicked button spinner, the session's other fork buttons
  disabled.
- Success: hydrate a session entry from `payload.agent` with the same mapping as `restoreAgents`
  (extract it into a shared helper rather than duplicating); `openChatTab` in the source tab's pane,
  activated; set the new session's draft text and images; focus its composer. Source untouched.
- Failure of `forkMessages()` or `fork()`: toast the mapped message (`not_forkable` → "This session
  has nothing to fork yet", `busy`, `invalid_entry`), button back to idle.
- Remove `fork-result.ts`'s prefill-into-source and cancelled handling; update its tests.

## Out of scope
Removing `agent_timeline_reset` handling in `use-agent-stream.ts` (task-006).

## Acceptance criteria
- [ ] Unit tests: gate on the new flag; success handler hydrates, opens and prefills (pure parts);
      failure toasts.
- [ ] The source session's draft is never written by a fork.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/chat packages/workbench/src/features/sessions`;
  `npm run build:workbench`; lint/fmt on changed files. Browser check in task-008.
