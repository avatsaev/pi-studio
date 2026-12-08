# Task 005 — Workbench: the questionnaire form

- **Sprint:** sprints/sprint-172-questionnaire-form
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (questionnaire, chat timeline, agent UI)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002, task-004

## Goal
A running, recognised `ask_user_question` call renders as one form (tabs, Back/Next, Review, Decline) in place
of its tool card and dialog cards, and Submit answers the extension's dialogs in order.

## Scope references
- `swe/features/questionnaire-form.md` § The form, § Submit, § Announcements, § Error handling, Q2, Q3, Q5,
  mockups "Open questionnaire" and "Review"
- `packages/workbench/src/features/chat/Timeline.tsx` (`composed`, `renderRow`, `autoFocusRequestId`)
- `packages/workbench/src/features/chat/rows/ToolCard.tsx`, `RowShell.tsx`
- `packages/workbench/src/features/agent-ui/` (`agent-ui-store.ts` `respondToUi`, `announce.ts`, `keyboard.ts`,
  `ask-list.ts` `isRecovered`, `AskCard.module.css` for the badge and disc styles)

## What to build
- `features/questionnaire/draft-store.ts` (zustand, page lifetime): per `callId` draft, active tab, submit state;
  dropped when the agent is removed.
- `Timeline.tsx`: `bindQuestionnaires` over rows and asks; owned dialogs leave the ask layout; a row whose view
  is `open` renders `QuestionnaireCard`; `unrecognised`/`generic` stay `ToolCard`. The form takes initial focus
  when its first owned pending dialog is `autoFocusRequestId`.
- `QuestionnaireCard.tsx` (+ CSS module, tokens only, rem sizes): header, tabs with ✓ and answer, radio/checkbox
  rows, own-answer field, preview pane (beside, under at the compact breakpoint), Sent chips, Review with
  Change links, footer (Decline, hint, Back, Next / Submit answers), the submitting, "being answered in another
  window" and stopped states, disconnected (Submit disabled).
- The Submit runner: drives `submit.ts` with `respondToUi` and the store's pending dialogs; a stop marks the call
  unrecognised for this window so remaining dialogs become ordinary cards.
- Keyboard: Enter Next / Submit, two-step Esc declines (warning "Esc again to decline all questions").
- `announce.ts`: context gains the request ids to skip; first owned dialog announces "N questions waiting in
  <session>"; "Answers sent" or the stop reason at the end.

## Out of scope
The finished call's answered group (task-006): until then a finished call shows the generic `ToolCard`.

## Acceptance criteria
- [ ] Announcement tests for skipped ids and the count text; draft-store tests (per call, removal).
- [ ] Browser, dev daemon `#ask`: one form, no ask cards, nothing sent before Submit; Back keeps and changes
      answers; Review lists all three; Submit sends multi `1,2`, an option line, sentinel then own text, and the
      call completes; Decline and Esc twice decline; `#ask big` and `#ask two` show ordinary cards with titles;
      a second window locks when the first submits; reload before Submit reopens empty at question 1.

## Test / verification plan
- `npx vitest run packages/workbench`; `npm run build:workbench`; scoped fmt and lint; browser check (dev daemon
  on a spare port, workbench dev server), screenshots in the summary.
