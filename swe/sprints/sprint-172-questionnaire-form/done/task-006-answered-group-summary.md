# Task 006 — Workbench: the answered group — Summary

- **Sprint:** sprints/sprint-172-questionnaire-form
- **Completed:** 2026-12-08
- **Status:** done

## What was implemented
- `AnsweredGroup.tsx` (+ `.module.css`): a finished call whose binding view is `answered` or `declined`. Header = tool badge, `ask_user_question`, "✓ N answered" (success colour) or "Declined" (muted). One row per question: header (mono, muted; `Question N` without one), question (muted), answer (`AnswerLine`: option labels bold, own text italic in quotes + muted "typed", empty multi "nothing selected", unanswered "no answer"; a text the daemon cut ends with "…" inside the quotes). "preview ▸/▾" opens the chosen option's preview inline (mono, scrolling; "… preview shortened" when cut). A declined call shows the header and the toggle only.
- Preview source (`answer-view.ts` `chosenPreview`): the option's preview from the call's arguments, falling back to the result's `details` preview; if the arguments' copy was cut and the result's was not, the whole one wins.
- "▸ Arguments & raw output" shows the generic tool body: `ToolBodySections` was extracted from `ToolCard` (same markup, `ToolCard` now uses it) and is shared. The group itself is always open; the fold rule's `defaultExpanded` only decides whether that part starts open (user toggle overrides, as in `ToolCard`).
- `Timeline.tsx`: tool rows whose view is `answered`/`declined` render `AnsweredGroup`; `generic`, `unrecognised` and unbound rows stay `ToolCard`. The finished call keeps owning its dialogs (binding), so no ASK rows remain.
- Mock ordering fix (small): `runAskScript` in `mock-provider.ts` yields one macrotask after emitting the start rows and before the first dialog (and re-checks the turn is still active), so the recorder's async row stamp can no longer land after the first dialog's stamp. `START_SKEW_MS` in the binding stays (the real daemon has the same hop).
- `AnswerLine` (in `QuestionnaireCard.tsx`) now honours `cut` flags of custom/multi answers.

## Files created / changed
| File | Change |
|---|---|
| packages/workbench/src/features/questionnaire/AnsweredGroup.tsx, .module.css | the group |
| packages/workbench/src/features/questionnaire/answer-view.ts, answer-view.test.ts | `chosenPreview` + 4 tests |
| packages/workbench/src/features/questionnaire/QuestionnaireCard.tsx | `AnswerLine` shows cut texts with "…" |
| packages/workbench/src/features/chat/rows/ToolCard.tsx | `ToolBodySections` extracted and exported |
| packages/workbench/src/features/chat/Timeline.tsx | renders `AnsweredGroup` |
| packages/server/src/agent/providers/mock/mock-provider.ts | macrotask yield before the first `#ask` dialog |
| packages/workbench/AGENTS.md | answered group in the questionnaire layout entry and invariant |

## How it satisfies the scope
Spec § The answered group: collapsed face, rows, preview ▸, raw output behind a toggle, always-open group with fold only on the raw part, cut handling (cut string shown with "…"; a cut that removes answer items already gives `generic` in `answersFromDetails`), Q6 (no `details` → `generic` → `ToolCard`).

## Build & test results
- `npx vitest run packages/workbench packages/server/src/agent/providers/mock`: 203 files, 2789 tests passed (mock: 158 unchanged and green).
- `npm run build:workbench`: built, `check-dist: ok`. `npm run build:server`: ok (earlier in this task, after the mock edit).
- Throwaway-tsconfig typecheck of `questionnaire/*.ts` (tests included): no errors; file deleted.
- `npx oxfmt` / `npx oxlint` on the changed files: clean.
- Browser (dev daemon on 6792, Vite on 5173, headless Chromium; both stopped, `/tmp/qform-ws` removed):
  - `#ask` Submit (multi grep+read, Go, own text "calm-ish"): group shows "✓ 3 answered", Go with "preview ▸" (opened: the Go snippet), "calm-ish" typed; `[role=group]` count 0 (no ask cards / form) under the finished call.
  - Reload: same group. Second window opened fresh: same answers.
  - "Arguments & raw output" opens to the arguments field list and the output text.
  - `#ask` + Decline: group "Declined" with the toggle only.
  - `#ask cut`, Sidebar chosen: "✓ 1 answered"; preview opened, 8212 characters ending "… preview shortened". Toggle states across three groups: earlier ones folded (`false`), newest open (`true`); the groups themselves stayed open.
  - After the mock fix the form appeared immediately on every start (no "Waiting for the extension…" stall seen in 4 starts).

## Acceptance criteria
- [x] `#ask` Submit shows the three answers; after reload too; second window too; declined shows "Declined" — browser.
- [x] No ASK rows remain under a finished recognised call — browser (no `[role=group]` left, no ask cards).
- [x] A call with `details` missing shows the generic card — covered at unit level only: `binding.test.ts` ("gives the generic card, and the dialogs back, when there are no details") and `Timeline` renders `ToolCard` for any view that is not open/answered/declined. No mock recipe omits `details`, so it was NOT exercised in the browser.
- [ ] Not exercised: a result whose `detailsCut` cuts an answer text (the group's "…" path) in the browser; only `answersFromDetails`/`AnswerLine` logic by code and `rpiv-walker.test.ts`.

## Follow-ups / TODO(verify)
- The first `#ask` in a fresh page may still flash an ordinary ask card for a moment if a real daemon delivers the dialog frame before the row frame; it flips to the form when the row arrives (spec TODO(verify) about frame order stays open for the live check, task 007).
- Declined groups list no question rows (only the face and the raw toggle).
