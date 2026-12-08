# Task 002 — Mock provider: `#ask` recipes mirroring rpiv's dialog walk — Summary

- **Sprint:** sprints/sprint-172-questionnaire-form
- **Completed:** 2026-12-08
- **Status:** done

## What was implemented

- `providers/mock/ask-script.ts`: pure `parseAskScript` (cheap `^#ask(\s|$)` prefix check; bare = `default`,
  unknown = `help`), the help text, the question sets, and **one copy of rpiv-ask-user-question 2.16.0's RPC
  walk** (`runAskWalk` = `runRpcQuestionnaire` + `askSingleSelect` + `askMultiSelect`, `formatOptionLine`,
  `buildPreviewBlock` with its 600-char slice, the sentinel `N. Type something.`, the `rpc.*` English strings,
  reply parsing incl. offered line / bare number / label / own text, the follow-up input, blank or cancelled
  follow-up returning to the options, `"1,3; text"` for multi-select) and the envelope (`buildAskEnvelope` =
  `buildQuestionnaireResponse` + `buildAnswerSegment` + `formatAnswerScalar`, decline text). The header comment
  names the rpiv files it mirrors and what is left out (notes, global note, `unanswered`: unreachable from the
  RPC walker).
- Exports for tests: `replayAskWalk(params, replies)` (runs the walk against scripted replies, returns
  `{dialogs, result, envelope}`, throws on missing or leftover replies), `askScriptCalls(recipe)`,
  `askDialogPayload`, `askStartEvent` / `askEndEvent` (the wire rows, arguments and `details` trimmed with the
  daemon's `trimJson`, `argumentsCut` / `detailsCut` when cut).
- Recipes: `#ask` (the owner's three: `Multi 4 opts` multi-select bash/grep/read/edit, `Preview code`
  Rust/Go/Python/TypeScript with previews, `Custom text` moods), `#ask one` (one single-select, `header: ""`),
  `#ask cut` (two previews of 10/12 KB, cut to 8 KiB at `/questions/0/options/{0,1}/preview` only), `#ask big`
  (3 questions x 4 options x 6000-char descriptions = 72 KiB; cut `{path:"/questions", omittedItems:1}`),
  `#ask two` (two calls: a single-select and a multi-select), `#ask help`.
- `mock-provider.ts`: `startAskScriptTurn` (after `turnDelayMs`; `help` = assistant text), `runAskScript` (emits
  the running row of every call, walks all calls concurrently with `Promise.all`, ends each call when its own
  walk ends, then `echo: #ask <recipe>` + `turn_completed`), `askDialogUi` (rpiv's `select`/`input` over the
  existing `raiseScriptedDialog` / `pendingScriptedResponses` path, which already awaits an answer; a cancelled
  or value-less answer is a dismissal; after an interrupt it raises nothing and dismisses so the walk ends).
  Wired in `startTurn` after `#ext`.
- Docs: `packages/server/AGENTS.md` (mock file tree, new "Mock `#ask` recipes" bullet, tests line) and root
  `AGENTS.md` (the mock-provider recipe sentence names `#ask`).

## Files created / changed

| File | Change |
|---|---|
| `packages/server/src/agent/providers/mock/ask-script.ts` | new: parser, sets, rpiv walk copy, envelope, `replayAskWalk`, event builders |
| `packages/server/src/agent/providers/mock/ask-script.test.ts` | new: 24 pure tests |
| `packages/server/src/agent/providers/mock/ask-recipes.test.ts` | new: 7 tests through `MockAgentSession` |
| `packages/server/src/agent/providers/mock/mock-provider.ts` | `#ask` turn, concurrent calls, dialog adapter |
| `packages/server/AGENTS.md` | mock tree, `#ask` recipes bullet, tests line |
| `AGENTS.md` | `#ask` in the mock-provider recipe sentence |

## How it satisfies the scope

- Same titles, option lines, sentinel, multi-select input and answer parsing as rpiv: the walk is a line-by-line
  copy; the tests pin the dialogs with strings derived by hand from `rpc-fallback.ts` / `locales/en.json` /
  `response-envelope.ts` (rpiv's TypeScript is not imported).
- Each dialog awaits its answer before the next (test: one dialog pending until answered; `#ask two` raises two
  at once and ends the calls independently).
- Cancelled dialog: `User declined to answer questions`, `details: {answers (so far), cancelled: true}`.
- `argumentsCut`: `#ask cut` on preview paths only, `#ask big` on `/questions` only (non-preview), others none.
- The mock imports the generic `trimJson` from `../pi/tool-arguments.js` (no Pi recognition logic) so the cut
  rows equal the daemon's.

## Build & test results

- `npx vitest run packages/server/src/agent/providers/mock` → 9 files, 158 tests passed (ask-script 24,
  ask-recipes 7; the other 127 unchanged and green).
- `npm run build:server` → clean (`tsc -b packages/server`).
- `npx oxfmt --check` on the four touched TS files → correctly formatted; `npx oxlint packages/server/src/agent/providers/mock` → no warnings.
- Not run: browser check (the orchestrator's), whole-repo gates.

## Acceptance criteria

- [x] `ask-script.test.ts`: each recipe's dialog sequence (method, title, options) equals rpiv's walker; answers
      yield rpiv's exact `output` and `details` (hand-pinned strings; default, one, cut sequences; envelope text
      with preview; decline; `(no input)`).
- [x] `#ask big` arguments carry `argumentsCut` on non-preview paths, `#ask cut` only on preview paths (pure test
      on `askStartEvent`, and through the session in `ask-recipes.test.ts`).
- [x] Concurrent `#ask two`: two running rows, interleaved dialogs (`ask-recipes.test.ts`).
- [ ] Manual `npm run dev:daemon` check: left to the orchestrator.

## Follow-ups / TODO(verify)

- The task text says `#ask big` cuts "whole options"; `trimJson` always drops from the largest array first, which
  is `/questions`, so the cut is one whole question (`omittedItems: 1`). Still a non-preview cut, so recognition
  fails closed; the spec's wording ("whole options are cut") could say "whole questions".
- Spec § Mock provider, `#ask cut`: the end row's `details` can itself be cut (`/answers/0/preview`) when the
  chosen option's preview is over 8 KiB; covered by a test, worth a line in the spec.
