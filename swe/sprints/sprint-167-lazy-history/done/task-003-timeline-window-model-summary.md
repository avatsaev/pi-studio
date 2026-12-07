# Task 003 — Workbench: a session's timeline is a window, in pure TypeScript — Summary

- **Sprint:** sprints/sprint-167-lazy-history
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
- `timeline/window.ts` (pure): `TimelineWindow` (`TimelineState` + `timelineId`, `seqStart`, `seqEnd`, `hasOlder`, `loaded`,
  `firstClose`, `turnEnded`), `EMPTY_WINDOW`, `fromSnapshot(snapshot, pending)`, `prependPage(window, page, before)` →
  `{ window, stale }`, `applyLive(window, event, { seq, timestamp })`, `isPendingUserRow`.
- **How prepend gets the whole-range rows.** The window keeps rows only, no source events. A prepend replays just the new page,
  finalizes its open streaming rows, joins the window's rows that continue a row of the page (tool call by `callId`, compaction by
  `compactionId`: one row at the start's place, detail merged with the reducer's own `mergeTool`), applies to rows above what the
  window's events did to them (`firstClose`: first failed/canceled turn closes a call still running; `turnEnded`: a compaction still
  started is canceled), and rebuilds `toolIndexByCallId` and the streaming indexes. Rows the window already held keep their `id` and
  object identity (a list anchored on them must not remount).
- **Memory cost:** rows only (+ two scalars). Nothing is kept twice. A prepend costs O(page²) for its own replay + O(window) to rebuild
  the index map; the alternative (keep events, replay all) would be O(window²) per prepend because the reducer copies `rows` per event.
- `prependPage` takes the cursor `before` the page was requested with: stale when `timelineId` differs, the window is not loaded, or its
  `seqStart` is no longer that cursor (a reconnect/fork replaced the window meanwhile). Task 005 relies on this for "drops the page".
- Store: `SessionEntry.timeline: TimelineWindow`, `SessionEntry.hasHistory`; `userMessageCount` removed (nothing may read it as "has run";
  after the migration nothing read it at all). Actions `applySnapshot` (keeps pending optimistic rows the snapshot lacks; settles
  `hasHistory` from a non-empty page), `prependPage` (`"applied" | "stale"`), `markHasHistory`, `applyStreamEvent(sessionId, event, {seq, timestamp})`
  through `applyLive` (a duplicate returns the same state: no update; a live `user_message` marks `hasHistory`).
  `setTimeline`/`setTimelineByAgentId` still exist for the two legacy callers (resync, reset-watch) and wrap a `TimelineState` into a loaded
  window; they go with those callers in task 004.
- Readers moved to `hasHistory`: sidebar "empty" (`session-presentation.ts`), `discardIfEmpty` (refuses `hasHistory` with an unloaded window; any
  row also keeps), composer's thinking-level query gate (`Composer.tsx`, `use-thinking-levels.ts` doc), `use-session-restore.ts`'s title fallback
  (`hasHistory: !isEmptyDraft` until task 004 reads the list). `composer-send.ts` calls `markHasHistory` when the daemon accepts the prompt.
- `agent-stream-events.ts`/`use-agent-stream.ts` pass the frame's `seq` through.
- Reducer: `finalizeStreamingRows` and `mergeTool` exported; `addOptimisticUserMessage`/`markUserMessageFailed` made generic (`<S extends TimelineState>`) so a window stays a window.
- Fork: `fork-correlation.ts` `messagesOfWindow`, used by `use-fork-action.ts`.

## Whole-timeline readers and the decision for each
| Reader | Decision |
|---|---|
| `use-fork-action.ts` (`collectConfirmedUserRows`, `buildConfirmedOrdinalByRowId`) | The window is the TAIL, so a row's ordinal is its position among the window's confirmed user rows and the matching part of `forkMessages()` is its newest N entries (`messagesOfWindow`, when `hasOlder`). It does NOT need older pages loaded; text verification still guards a mismatch, and the picker fallback lists the whole branch. |
| `session-presentation.ts` empty state | `hasHistory`. |
| `session-presentation.ts` `lastErrorReason` | Reads the window's newest rows (where a failure is). **Behavior change:** with nothing fetched at connect, a failed session's one-line reason in the sidebar is null until its tab has loaded the newest page. Worth knowing for task 006's live check. |
| `isCompactionPending` readers (`use-is-compacting.ts`, `compaction-store.ts`, `ContextMeterPopover.tsx`) | The window is enough: a pending compaction is the newest activity. A session with no loaded window reads as "not compacting" until its tab opens; the compact action is only offered for the active (mounted) chat. |
| `Timeline.tsx` rendering | Renders the window (task 004/005 add the loading state and older pages). |
| `discardIfEmpty` (`materialize.ts`) | `hasHistory && !loaded` ⇒ keep; any row ⇒ keep. |
| `Composer.tsx` / `use-thinking-levels.ts` | `hasHistory`. |
| `use-session-restore.ts` title | `hasHistory` (list-driven in task 004). |

## Files created / changed
| File | Change |
|------|--------|
| `packages/workbench/src/timeline/window.ts` | created |
| `packages/workbench/src/timeline/window.test.ts` | created: property test (store model of the daemon's paging, 50 conversations × every tail size × page sizes 1/2/5; and live-after-snapshot at every event position), tool/compaction/streaming/close cases, stale pages, optimistic rows, live-event rules |
| `packages/workbench/src/timeline/reducer.ts` | `finalizeStreamingRows`, `mergeTool` exported; two helpers generic |
| `packages/workbench/src/stores/session-store.ts` | window + `hasHistory`, new actions; `userMessageCount` removed |
| `packages/workbench/src/stores/materialize.ts` | `discardIfEmpty` |
| `packages/workbench/src/features/sessions/session-presentation.ts`, `features/chat/{Composer.tsx,composer-send.ts,fork-correlation.ts,use-fork-action.ts}`, `hooks/{agent-stream-events.ts,use-agent-stream.ts,use-session-restore.ts,use-thinking-levels.ts}` | readers |
| tests | ~14 files: entries carry `EMPTY_WINDOW` + `hasHistory`; store tests for the new actions; `materialize` (unloaded history is kept); `composer-send` (`hasHistory` on accept only); `fork-correlation` (`messagesOfWindow`) |
| `packages/workbench/AGENTS.md` | layout (window.ts, session-store), new invariant "Timeline window", `discardIfEmpty`, compaction, fork correlation |

## Build & test results
```
$ npx tsc -p packages/workbench --noEmit                                  -> no errors
$ npx vitest run packages/workbench/src/timeline packages/workbench/src/stores packages/workbench/src/features/sessions
  Test Files  34 passed (34)   Tests  501 passed (501)
$ npx vitest run packages/workbench   (earlier, before the last test additions) -> 179 files, 2429 tests passed
$ npx oxlint <changed files>  -> only pre-existing warnings (SessionContextMenu, Attachments, sort in other files)
$ npx oxfmt --check packages/workbench/src/timeline packages/workbench/src/stores -> clean
Mutation check: removing the firstClose / turnEnded / callId-join / finalize steps each fails the property tests.
```

## Acceptance criteria
- [x] Property holds, tool call split across the boundary (one card) and assistant row sealed in the older page (window.test.ts; split counts asserted > 0)
- [x] `fromSnapshot` keeps a pending optimistic row only when the snapshot does not hold the message (window.test.ts, session-store.test.ts)
- [x] `applyLive` drops `seq <= seqEnd`, advances otherwise; no-`seq` event applied and `seqEnd` untouched (window.test.ts)
- [x] `discardIfEmpty` refuses `hasHistory: true` with an unloaded window (materialize.test.ts)
- [x] Whole-timeline readers listed above

## Follow-ups / TODO(verify)
- Row `timestamp`s are excluded from the property comparison: a row built from a live frame carries that frame's time, one from a replayed group the group's first row's time, which differ for the second row of a reasoning-then-answer group (`flattenTimelineItems` has always stamped it `undefined`). Tool-row timestamp retention is tested separately.
- One sequence the join cannot reproduce: a streaming assistant block left open (never closed by `final`) followed by `error`/`user_message`/`compaction` and then another assistant chunk in the same window. Real Pi streams close blocks; the generator never produces it.
