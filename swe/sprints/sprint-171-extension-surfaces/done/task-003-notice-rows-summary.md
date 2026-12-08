# Task 003 — summary

**Built:**
- `stores/notice-store.ts` (zustand): `byAgent` notices `{id, level, message, createdAt}`, newest 100 per agent, `add`, `removeAgents`, `useNotices(agentId)` (stable empty array); a module-level `useSessionStore.subscribe` drops an agent's notices when its last session is removed (`removedAgentIds`, pure, tested).
- `agent-ui-store.ts` `notifyEffect`: appends the notice (with the SDK's `createdAt`), toasts (today's copy/variant/duration) only when `isTabVisible(tabIds.chat(session.id))` is false (`notify-effect.ts` `shouldToastNotify`), announcement unchanged.
- `ask-placement.ts`: `placeAsksInRows` became `placeTimedItems(rows, items, wrapRow)` over `TimedItem` (`timed` with `at`, or `glued` for the "more" marker) plus `mergeTimedLists` (stable interleave of the ask and notice lists); same one invariant (rows never move). Existing tests migrated.
- `rows/NoticeRow.tsx` (+ pure `rows/notice-text.ts`): info muted, warning/error with `statusWarning`/`statusDanger` rail and disc tint, text with line breaks (`pre-wrap`), cut at 12 lines with "Show all"/"Show less". No `role`/live region (the existing announcement is the screen-reader feedback).
- `Timeline.tsx`: `ComposedItem` gains `notice`; composed by `createdAt`; notices count as composed items for the fold rule.

**Files:** `stores/notice-store.ts(+test)`, `features/agent-ui/{agent-ui-store.ts,agent-ui-store.test.ts,ask-placement.ts,ask-placement.test.ts,notify-effect.ts,notify-effect.test.ts}`, `features/chat/Timeline.tsx`, `features/chat/rows/{NoticeRow.tsx,notice-text.ts,notice-text.test.ts,rows.module.css}`, `packages/workbench/AGENTS.md`.

**Tests:** notice-store (order, ids, cap 100, per agent, removal, session-removal subscription), placement (notices among rows and asks, ties, glued marker, unusable times, rows never permuted), `shouldToastNotify`, store-level (visible chat → notice and no toast; hidden → notice and toast), `notice-text`.

**Commands:** workbench vitest 186 files / 2503 tests passed; `npm run build:workbench` ok; oxlint/oxfmt clean on changed files (an unrelated pre-existing `Attachments.tsx` oxlint warning remains).

**TODO(verify):** browser check on the dev daemon: `#ui notify:long` with the chat visible → notice row, no toast; another chat visible → toast and the row is there on switching; reload → notices gone. Requires the daemon recipe `#ui notify:long` (sprint 171 task-002).
