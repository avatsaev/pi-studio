# Task 005 — Workbench: Edit and Send now on a queued row; queued state by id; composer images in the store

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
Every window shows which messages are queued and offers Edit and Send now on them; Edit and a `busy` Send now merge
the message back into the composer, text and images.

## Context / why
S1, S6, S7, S13 and § Public contract (Workbench). The contract is fixed by task 001, so this runs beside the daemon
tasks; the mock dev daemon gets the requests only after task 004.

## Scope references
- `swe/features/steering-queue-controls.md` § Public contract (Workbench), S1, S6, S7, S13
- `packages/workbench/src/timeline/reducer.ts` (`onQueueUpdate` ~385, `onUserMessage` ~312, `applyStreamEvent`)
- `packages/workbench/src/features/chat/rows/UserRow.tsx` (queued chip ~73), `Timeline.tsx` (~186, how `onFork`
  reaches the row)
- `packages/workbench/src/features/chat/Composer.tsx` (`images` state ~183, `addImageFile`, `handleRemoveImage`),
  `Attachments.tsx` (`PendingImage`)
- `packages/workbench/src/stores/draft-store.ts`, `features/chat/composer-send.ts` (`draftAfterFailure` pattern)
- Feature reads: `serverInfo?.features?.["…"]` (e.g. `use-fork-action.ts` ~39)

## What to build
- Reducer: `queue_update` with ids → confirmed rows queued exactly when their `clientMessageId` is in the ids; pending
  rows keep their flag; without ids, the current text rule. `user_message_retracted` removes the row with that
  `clientMessageId`.
- Draft store: per-session `images` (not persisted) with set/add/remove; `Composer.tsx` uses it instead of local
  state.
- Pure `mergeIntoDraft(draft, images, pulled)` per the spec, with a unit test (blank draft, non-blank draft, images
  order).
- Row actions (pure module + hook, like `use-fork-action.ts`): `retract` / `force` through the SDK, the outcome table
  of the spec (toasts, merges), in-flight state per row, Send now blocks the agent's other rows while it runs.
- `UserRow`: two `IconButton`s beside the chip when `queued && !pending && !failed` and the flag is present; titles
  and aria labels from the spec; hidden while their request runs.

## Acceptance criteria
- [ ] Reducer tests: ids mark and unmark confirmed rows; a pending row keeps its flag; retraction removes a pending or
      confirmed row; no ids → today's behavior.
- [ ] Merge tests as above. Outcome tests against a fake client: every `reason` maps to the spec's toast / merge.
- [ ] Composer still attaches, shows and sends images after the move to the store (existing composer tests).

## Test / verification plan
- `npx vitest run packages/workbench/src/timeline packages/workbench/src/features/chat packages/workbench/src/stores`
- `npm run typecheck`; `npm run lint`; scoped `npx oxfmt`. The UI itself is checked live in task 007.

## Notes
- Tokens only for any new CSS; reset button background, border and cursor; no literal font sizes.
- Icons from the set `UserRow` already uses (lucide); no new dependency.
