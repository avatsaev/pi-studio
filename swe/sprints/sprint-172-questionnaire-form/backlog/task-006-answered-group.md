# Task 006 — Workbench: the answered group

- **Sprint:** sprints/sprint-172-questionnaire-form
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (questionnaire, chat rows)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-005

## Goal
A finished `ask_user_question` call reads as its questions and answers, from `details`, live, after a reload
and in every window.

## Scope references
- `swe/features/questionnaire-form.md` § The answered group, Q1, Q3, Q6, mockup "Answered group"
- `packages/workbench/src/features/questionnaire/` (`binding.ts` `answered`/`declined` views, `QuestionnaireCard.tsx`)
- `packages/workbench/src/features/chat/rows/ToolCard.tsx` (generic body reused for "Arguments & raw output"),
  `packages/workbench/src/timeline/row-folding.ts`

## What to build
- `QuestionnaireCard` answered and declined faces: header "✓ N answered" / "Declined"; one row per question
  (header, question, answer per kind; own text italic, quoted, "typed"; empty multi "nothing selected"; cut
  string ends with "…"); "preview ▸" opening the chosen option's preview inline.
- "▸ Arguments & raw output" renders the generic tool body; the fold rule folds only this part.
- `Timeline.tsx` renders `QuestionnaireCard` for `answered`/`declined` views; `generic` stays `ToolCard`.

## Acceptance criteria
- [ ] Browser, dev daemon `#ask`: after Submit the group shows the three answers; after a reload too; a second
      window shows the same; a declined call shows "Declined"; a call from a daemon without `details` (mock
      recipe with `details` removed, or the pre-task-001 build) shows the generic card.
- [ ] No ASK rows remain under a finished recognised call.

## Test / verification plan
- `npx vitest run packages/workbench`; `npm run build:workbench`; scoped fmt and lint; browser check with
  screenshots in the summary.
