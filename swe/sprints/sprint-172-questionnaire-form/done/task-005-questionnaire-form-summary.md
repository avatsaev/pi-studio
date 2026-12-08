# Task 005 — Workbench: the questionnaire form — Summary

- **Sprint:** sprints/sprint-172-questionnaire-form
- **Completed:** 2026-12-08
- **Status:** done

## What was implemented
- **Form.** A running, recognised `ask_user_question` renders `QuestionnaireCard` in place of its tool card: `ASK` header (count, tool name, "waiting for you" / "review before sending" / "still waiting" chip / status text), tabs (✓ + answer, `Question N` without a header, dashed Review), radio rows (single) or checkbox rows (multi), an own-answer field (typing clears the radio; focusing it with text selects it), a preview pane beside the options (under them below 500px of card width, "… preview shortened" for cut previews), Review with Change links, footer (Decline, key hint, Back, Next / Submit answers). Finished calls still render the generic `ToolCard` (task 006).
- **Timeline.** `bindQuestionnaires` over rows + the agent's dialogs; owned dialogs are filtered out of the ask layout before `mergeAskEntries` (never ask cards, not counted toward "past four"); the form takes initial focus when its first owned pending dialog is `autoFocusRequestId`.
- **Draft store** (`draft-store.ts`, zustand, page lifetime): per agent + `callId` draft, active tab, `seenSent`, submit state; dropped when the agent's session goes; `stopped` calls feed the binding's new `released` argument so a stopped form shows its reason and leftover dialogs render as ordinary ask cards.
- **Runner** (`submit-runner.ts`): `submitQuestionnaire` drives `runSubmit` with `respondToUi`, the live bound dialogs and a store/timer change signal; `declineQuestionnaire` cancels the current dialog. States: submitting "Sending answers… (k of n)", declining, sent, stopped (reason), "Being answered in another window" (locks inputs), waiting for the extension (read-only), reconnecting (editable, Submit disabled).
- **Keyboard:** Enter = Next (Submit on Review), never on a button/link, not while composing; Esc arms Decline (warning "Esc again to decline all questions", focus to Decline), second Esc declines; focus follows the tab change.
- **Announcements:** `AnnouncementContext` gains `skipRequestIds` and `questionnaireCounts`; first owned dialog says "N questions waiting in <session>"; dialogs of a submitting call are silent; runner speaks "Answers sent" or the stop reason.
- Deviations/additions beyond the task text (all found in the browser):
  - `binding.ts`: `released` argument, and `START_SKEW_MS = 250`. The daemon stamps a tool row after the recorder's async hop but a dialog synchronously, so the first dialog can carry a stamp 1 ms *before* its call's row (seen: row `…56.054`, dialog `…56.053` → form stuck on "Waiting for the extension…", and with an earlier identical call the dialog went to that call). Spec § Recognition says `timestamp <= createdAt`; needs the skew. Binding tests adjusted (gaps now realistic: 1000 ms "older", 10 s between calls) + one new test.
  - An untouched multi-select (complete, nothing selected) shows its number, not ✓, on the tab.
  - A form opened mid-submit (reload) lets the person answer the remaining questions: Submit sends from `sentBefore`.

## Files created / changed
| File | Change |
|---|---|
| packages/workbench/src/features/questionnaire/QuestionnaireCard.tsx, .module.css | the form |
| …/questionnaire/draft-store.ts (+ test) | page-lifetime store |
| …/questionnaire/submit-runner.ts | Submit / Decline wired to the stores |
| …/questionnaire/form-state.ts (+ test), form-keys.ts | status, preview choice, Enter/Esc decisions (pure) |
| …/questionnaire/answer-view.ts (+ test) | labels vs typed text |
| …/questionnaire/announce-context.ts (+ test) | skip ids and counts for announcements |
| …/questionnaire/binding.ts, binding.test.ts | `released`, `START_SKEW_MS`, tests |
| packages/workbench/src/features/chat/Timeline.tsx | binding, owned filtering, form rendering, focus |
| packages/workbench/src/features/agent-ui/announce.ts, announce.test.ts | context fields, count text, skip |
| packages/workbench/src/features/agent-ui/agent-ui-store.ts, agent-ui-store.test.ts | builds the context; 2 integration tests; fixture sessions got `timeline` |
| packages/workbench/AGENTS.md | questionnaire layout entry, "Questionnaire form" invariant, announcements bullet |

## How it satisfies the scope
Each bullet of "What to build" maps to the items above. Nothing is sent before Submit (answers live in the draft store only); the runner answers dialogs in walker order through `respondToUi`; a stop marks the call released for this window.

## Build & test results
- `npx vitest run packages/workbench`: 194 files, 2627 tests passed.
- `npm run build:workbench`: built, `check-dist: ok`.
- Tests are outside the workbench `tsc` project; typechecked the questionnaire tests, `announce.test.ts` and `agent-ui-store.test.ts` with a throwaway tsconfig (`tsc -p`): no errors; file deleted.
- `npx oxfmt` and `npx oxlint` on the changed workbench files: clean.
- Browser: `PI_STUDIO_LISTEN=127.0.0.1:6792 npm run dev:daemon` + `vite` for web-client on 5173 (the dev daemon only allows the Vite origins 5173, so 5199 was refused) with `PI_STUDIO_DAEMON_PORT=6792`, headless Chromium, workspace `/tmp/qform-ws`. All processes stopped, temp dir removed.

## Acceptance criteria
- [x] Announcement tests (skipped ids, count text; unit + store integration) and draft-store tests (per call, per agent, removal, session removal) — vitest.
- [x] `#ask`: one form with 3 tabs + Review, no ask cards, call still running (no Submit) — browser.
- [x] Back keeps answers and they can be changed (Q1 checked bash+grep, Back from Q2, unchecked bash, checked read); Review lists all three with Change — browser.
- [x] Submit sends the walker's answers and the call completes: tool output "grep, read" / "Go" with its preview / own text "sfdsfsfsdfsdfsdfs sfdf" (multi `2,3`, option line, sentinel then own text) — browser, tool card output.
- [x] Decline button and Esc twice (armed hint "Esc again to decline all questions") both end the call with the decline output (1 line) — browser.
- [x] `#ask big`, `#ask two`: no form, ordinary ask cards (with titles; resolved card shows "[Group A] Which option of group A do you want?"), ordinary tool card; after the first of `two` ended, the second became a form — browser.
- [x] Second window: observed (MutationObserver reading only) "Being answered in another window" with 5 disabled inputs when window A submitted, then the form went away when the call finished — browser.
- [x] Reload before Submit: form reopens empty at question 1 (checked "edit" before reload; none after, tab 1 active, "still waiting" chip) — browser.
- [ ] Not verified in the browser: the stopped states (10 s no-dialog stop, failed respond) and the disconnected state; covered only by `submit.test.ts` / `form-state.test.ts`.
- [ ] Not verified: "Sending answers… (k of n)" and "Answers sent" lines on screen (the mock answers in milliseconds); announcements by ear.

## Follow-ups / TODO(verify)
- Spec § Recognition should say the dialog/row timestamp comparison has a skew (`START_SKEW_MS`), and that the form shows a short ordinary ask card if the dialog arrives before the row frame (it flips to the form when the row arrives).
- Mock `#ask`: the row and first dialog can be stamped in either order within a ms; consider emitting the first dialog after a macrotask so the mock keeps Pi's real order.
- After Submit the finished call shows the generic card until task 006.
- Footer hint wraps under the buttons below 500px (CSS only, checked once visually at 760px window width, before the final hint rule).
