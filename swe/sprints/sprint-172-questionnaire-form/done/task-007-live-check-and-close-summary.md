# Task 007 — Live check against a real Pi; documents; spec close — Summary

- **Sprint:** sprints/sprint-172-questionnaire-form
- **Completed:** 2026-12-08
- **Status:** done (live check run; full gates and the orchestrator-owned status edits are left to the orchestrator)

## What was implemented

- **Live check, for real.** Throwaway production daemon on `:6793` (own `PI_STUDIO_HOME`/`PI_STUDIO_PI_HOME`,
  autosync and update check off), bundled Pi 1.8.0, **rpiv-ask-user-question 2.16.0 installed with
  `pi install npm:@juicesharp/rpiv-ask-user-question@2.16.0`** into the throwaway Pi home (registry reachable; the
  cached local copy was not needed). A local OpenAI-compatible stub model: `ask me please` → one `ask_user_question`
  call with `askScriptCalls("default")`; after a tool result it echoes the tool message text (and logs every request).
  Workbench through Vite `:5191`, headless WebKit, a second window; frames read with the daemon's test client. The
  reference envelope comes from rpiv's own `runRpcQuestionnaire` + `buildQuestionnaireResponse` run with `bun`.
  Everything under `/tmp` deleted, processes stopped. Owner's daemon, `~/.pi-studio`, `~/.pi` untouched.
- **Result:** three runs (the owner's three questions with a change via Back; own text `2` only and typed `2`; `bash` +
  own `a; b` and typed `x; y`): the text the model received is **byte-identical** to rpiv's own envelope, run A's
  `details` too. Full table, TODO answers and findings in `packages/server/docs/questionnaire-form-live-results.md`.
- **Documents:** root `AGENTS.md` § Pi dependency posture ("Six places": `features/questionnaire/rpiv-walker.ts`,
  re-checked on an rpiv-ask-user-question bump, the `core` pack source unpinned, drift fails closed; the mock's
  `ask-script.ts` named as the test-side copy), root `AGENTS.md` protocol overview (`tool` kind gains
  `details?`/`detailsCut?`, additive fixture, `formatVersion` stays 4), `packages/workbench/AGENTS.md` (live-checked,
  and the known limit of finding 1). `packages/server/AGENTS.md` and `fern/` need nothing (no fern page describes
  extension dialogs).
- **No product code changed.** One finding (orphaned `running` call) is not fixed: the fix belongs in the timeline layer.

## Files created / changed

| File | Change |
|---|---|
| packages/server/docs/questionnaire-form-live-results.md | new: verdict, setup, results table, the three TODO answers, findings |
| docs/screenshots/questionnaire-form/172-*-real-pi.webp | new, 18 images (about 800 KB together) |
| AGENTS.md | § Pi dependency posture (sixth mirror), protocol overview `details`/`detailsCut` |
| packages/workbench/AGENTS.md | live-check pointer and the orphan-row limit in the questionnaire invariant |
| swe/sprints/sprint-172-questionnaire-form/in_progress/task-007-live-check-and-close-summary.md | this file |

## How it satisfies the scope

- Live check on a throwaway home and port with the real tool and a stub model; answered through the form, changed via
  Back, submitted, compared with rpiv's own walker, declined (button and Esc twice), reloaded mid-draft and after
  completion, second window, daemon restart (hydrated `details`), parallel calls, `#ask cut`/`#ask big` sizes against the
  real Pi.
- The three TODO(verify) items are answered (below). Spec status line, `TODO(verify)`, MAIN-SCOPE and PLAN.md are the
  orchestrator's and untouched.

## Build & test results

- `npm run build:server` (to have `dist` for the daemon): clean. No tests, no whole-repo gates run (no code changed;
  Markdown is outside oxfmt).
- Browser/daemon runs as above.

## Acceptance criteria

Task criteria:
- [x] Live results file with date, versions and each acceptance item seen or not.
- [ ] Full gates (`npm run build`, `typecheck`, `lint`, `test`, `fmt:check`): not run here, the orchestrator's.

Spec § Acceptance criteria that needed a real Pi (all against Pi 1.8.0 + rpiv-ask-user-question 2.16.0):
- [x] `details` on the completed `tool_call` frame, absent on start/running; on a hydrated row after a daemon restart.
- [x] `#ask`-shaped call: first dialog after the tool row; one form, three tabs and Review, no ask cards, nothing sent before Submit.
- [x] Back keeps and allows changing an answer; Review lists all three with Change.
- [x] Submit: the extension receives the walker's answers, the call completes, the group shows the answers from `details`; tool output equals rpiv's own walker's (three runs, byte-identical).
- [x] Typed `2` and typed text with `;` stay text.
- [x] Decline and Esc twice → "Declined".
- [x] Two windows: the other locks ("Being answered in another window") then shows the group.
- [x] Reload before Submit → form empty at question 1; after completion the group shows the answers; also after a daemon restart.
- [x] Two parallel calls and `#ask big`-sized arguments → today's cards; `#ask cut`-sized previews → recognised, "… preview shortened".
- [x] A resolved ask card shows its title (real rpiv `select`).
- [ ] Not seen: collapsed pending card title; stopped states (10 s, failed respond) and the disconnected state; the "Sending answers… (k of n)" line (about 25 ms); Enter/Space keys; reload during Submit; localised rpiv.

## Follow-ups / TODO(verify)

Answers for the spec's `TODO(verify)` (orchestrator to write into the spec and PLAN.md):
1. **`details` on `tool_execution_end`: yes.** The completed frame carries rpiv's `QuestionnaireResult` as `details` (multi without own text: `answer: null`, `selected: [...]`); the completed frame has no `arguments` (merged by `callId` from the running frame); hydration after a restart yields the same `details`.
2. **Tool row before the first dialog: yes**, every run: `started` and `running` frames, then `agent_ui_request`; stamps 2 ms apart (row first). `START_SKEW_MS` was not exercised against the real Pi.
3. **Parallel calls: yes.** Both `running` at once, both dialogs raised together, answerable in any order, each call ends on its own; the workbench shows ordinary cards for both, then a form for the survivor and an answered group for the finished call.

Findings and suggested spec/PLAN edits:
- **Finding 1 (open, not fixed): a call whose Pi process died stays `running` forever.** After a daemon restart mid-questionnaire the hydrated row is `running` with no dialog: a dead form on an idle session ("Waiting for the extension…", Decline disabled), and the next `ask_user_question` in that session renders as ordinary cards because two calls count as running (seen). Fails closed. Fix belongs where the timeline is built (daemon on hydration, or the SDK when a later `turn_started` arrives); a user row after the call is not proof (steering). Needs an owner decision on where. Screenshot `172-orphan-running-call-after-restart-real-pi.webp`.
- Spec edits still wanted from earlier tasks: § Recognition pseudocode (timestamp comparison has a skew `START_SKEW_MS`; `generic` also releases its dialogs; a dialog with `timeoutMs` and a row without a timestamp are never owned; the view field is `pending`, an array); § Mock `#ask big` says "whole options are cut" but the cut is one whole question (`{path:"/questions", omittedItems:1}`; the real Pi confirmed it); `#ask cut`'s end `details` can itself carry `detailsCut` (`/answers/0/preview`; seen live: 1808 bytes, wire-only, the model still receives the whole text); `extension-tool-calls.md`'s `details` line already points to this spec.
- The stub's first version reused one tool call id for every turn and merged rows (a stub artefact, fixed in the stub); worth one line if the spec ever lists provider assumptions.
- The headless WebKit screenshot of a page returns the previous frame when taken straight after an action; the images kept here were retaken after a settle and checked.

## Close-out by the orchestrator (2026-12-08)

- **Finding 1 fixed in the workbench** (`questionnaire/binding.ts`, `chat/Timeline.tsx`, `binding.test.ts`): a running call with no dialog is an orphan when the agent is idle or a row that is not a running tool call follows it; it renders as `generic` and does not count as a running questionnaire. Unit tests only (not re-checked live).
- **Cross-check of tasks 002 and 004:** the mock's default question set was aligned with the workbench's fixtures, and a throwaway test (deleted) showed the dialogs `replayAskWalk` raises equal the workbench's `ask-fixtures.ts` dialogs exactly.
- **Sprint-end gates, once, after the last edit:** `npm run build` ok; `npm run typecheck` ok; `npm run lint` ok (warnings only, in untouched `packages/client`); `npm test` 416 files, 6116 tests passed; `npm run fmt:check` fails on 25 files none of which this sprint touched (`fern/**`, package.json files, relay/cli test files, …), and `oxfmt --check` on every changed source file passes.
- Spec status, `TODO(verify)`, MAIN-SCOPE and PLAN.md updated to built.
