# Task 004 — Workbench: the mirror, binding and submit logic (pure)

- **Sprint:** sprints/sprint-172-questionnaire-form
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (`features/questionnaire/`)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
All decisions of the feature as pure, tested TypeScript: what a questionnaire is, which dialogs belong to
which call, what to answer each dialog with, what a finished call's answers are.

## Context / why
The rendering tasks (005, 006) stay thin; every fail-closed rule (Q4) is decided and tested here.

## Scope references
- `swe/features/questionnaire-form.md` § The mirror, § Recognition and binding, § Submit, § Error handling, Q4, Q5
- rpiv-ask-user-question 2.16.0 `rpc-fallback.ts`, `tool/types.ts`, `tool/response-envelope.ts`
- `packages/workbench/src/timeline/row-model.ts` (`ToolRow`), `packages/client` (`AgentUiPendingEntry`,
  `AgentUiResolvedEntry`, `AgentUiResponse`)

## What to build
- `features/questionnaire/rpiv-walker.ts`: `parseQuestionnaire(tool)`, `optionLine`, `expectedDialog(q, step)`,
  `matchDialog(questions, dialog)`, `responseFor(draft, q, dialog, step)`, `encodeMulti`, `answersFromDetails`.
  Header comment: mirrors rpiv-ask-user-question 2.16.0 (files named), re-check on a bump, drift fails closed.
- `features/questionnaire/binding.ts`: `bindQuestionnaires(rows, pending, resolved)` →
  `{ byCallId: Map<callId, QuestionnaireView>, owned: ReadonlySet<requestId> }`, where the view is
  `open {questions, current, sentBefore, pendingByStep, recovered}`, `answered {answers}`, `declined`,
  `unrecognised` or `generic`.
- `features/questionnaire/submit.ts`: the Submit sequence as a state machine: given the questions, the draft and
  the next owned pending dialog, the response to send or a stop reason (`stopped_asking`, `respond_failed`,
  `answered_elsewhere`); the 10 s wait is a parameter.
- `features/questionnaire/draft.ts`: draft type per call (per question: option index | checked set | own text)
  and `isComplete(q, answer)`.

## Out of scope
React components, the zustand store, announcements (task-005).

## Acceptance criteria
- [ ] `rpiv-walker.test.ts`: header-less question; CRLF normalised; cut preview accepted, cut option rejected;
      select matched with a localised sentinel; responses for option, own text (number-like, label-equal, with
      `;`), multi (none, some, text only); `answersFromDetails` for each answer kind, declined, malformed → null.
      Dialog fixtures are literal copies of what rpiv 2.16.0's walker raises (the same sequences task-002's
      `ask-script.test.ts` pins; the workbench cannot import the server's mock).
- [ ] `binding.test.ts`: ownership; two running calls → unrecognised; out-of-order dialog → unrecognised;
      reload mid-submit → `current` and `sentBefore`; finished call with/without `details`.
- [ ] `submit.test.ts`: full sequence; stop on timeout; stop on failed respond; another window.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/questionnaire`; `npm run build:workbench`; scoped fmt and lint.
