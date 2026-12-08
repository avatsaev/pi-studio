# Task 002 — Status line component above the composer; compaction moves in; sweep removed

- **Sprint:** sprints/sprint-175-agent-status-line
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
Render the line above the composer card and make it the only busy indicator of a chat.

## Scope references
- `swe/features/agent-status-line.md` § Purpose, § Public contract (rendered text), § Behavior
- `packages/workbench/src/features/chat/Composer.tsx` (+ `.module.css`: drop `.compactStatus`), `ChatPanel.tsx`, `TurnProgressBar.tsx`/`.module.css` (delete), `features/workspace/tab-attention.ts` (comment only)
- `packages/workbench/src/features/chat/StatusLine.tsx` + `.module.css` (new)

## What to build
- `StatusLine` reads the session, compaction, agent-ui and timeline stores, calls `deriveStatusLine`, ticks once per second only while visible.
- `phrase · m:ss` left, `Esc Esc to stop` / `Press Esc again to stop` right; amber waiting variant with **Show** (scroll to + focus the pending dialog).
- Compaction status moves here; nothing renders under the card.
- Remove `TurnProgressBar` and its mount; update the `tab-attention.ts` comment.
- `aria-live="polite"` on phrase changes only; shimmer off under reduced motion; tokens only; narrow-pane truncation order per spec.

## Out of scope
- The Esc key behaviour (task-003).

## Acceptance criteria
- [ ] `#tool shell` shows `Running <cmd> · 0:0x` above the card, counting up.
- [ ] `/compact` shows `Compacting context` in the line; nothing under the card.
- [ ] `#ask` shows the amber line; Show focuses the dialog.
- [ ] No 2 px sweep anywhere.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.
- Dev daemon on a spare port (`PI_STUDIO_LISTEN=127.0.0.1:<port> npm run dev:daemon`, never the owner's 6767) and the web-client dev server against it; check in a browser; desktop webview where noted.
