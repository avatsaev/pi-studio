# Task 002 — Mock provider: `#ask` recipes mirroring rpiv's dialog walk

- **Sprint:** sprints/sprint-172-questionnaire-form
- **Status:** backlog
- **Type:** test
- **Area:** packages/server (mock provider)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
The dev daemon can play an `ask_user_question` call exactly as rpiv-ask-user-question 2.16.0 plays it in RPC
mode, so the form can be built and checked in a browser without a model or credential.

## Context / why
The workbench recognises the questionnaire from the tool call's arguments plus the walker's dialog titles and
options (`swe/features/questionnaire-form.md` § The mirror). The mock must produce the same sequence: same
titles, option lines, sentinel, multi-select input, answer parsing, text envelope and `details`.

## Scope references
- `swe/features/questionnaire-form.md` § Mock provider, § The mirror
- rpiv-ask-user-question 2.16.0: `rpc-fallback.ts` (`runRpcQuestionnaire`, `askSingleSelect`,
  `askMultiSelect`, `formatOptionLine`, `buildPreviewBlock`), `tool/response-envelope.ts`,
  `tool/format-answer.ts`, `tool/types.ts` (read from the npm tarball: `npm pack @juicesharp/rpiv-ask-user-question@2.16.0`)
- `packages/server/src/agent/providers/mock/` (`ui-script.ts`, `tool-script.ts`, `ext-script.ts`, `mock-provider.ts`)

## What to build
- `mock/ask-script.ts` (+ test): a pure, cheap-prefix-checked parser for `#ask [one|cut|big|two|help]` and the
  question sets of § Mock provider (the default set is the owner's three questions: `Multi 4 opts` multi-select
  of bash/grep/read/edit, `Preview code` single-select with Rust/Go/Python/TypeScript code previews, `Custom
  text` single-select of moods).
- The walk in the mock: a running `tool_call {kind:"tool", name:"ask_user_question", arguments}`, then per
  question the dialog(s) rpiv raises, each awaited before the next; answers parsed by rpiv's rules (sentinel →
  follow-up input, blank own text returns to the options, `"1,3; text"` for multi-select); then the completed
  call with rpiv's envelope `output` and `details`. A cancelled dialog ends with the decline text and
  `details: {answers, cancelled: true}`. If the mock's dialog path cannot await an answer today, extend it.
- `#ask two` runs two calls concurrently (two running tool rows, interleaved dialogs).
- `#ask help` lists the recipes; the root `AGENTS.md` and `packages/server/AGENTS.md` mock-recipe lists name `#ask`.

## Out of scope
Workbench code. Localised rpiv strings (the mock uses English).

## Acceptance criteria
- [ ] `ask-script.test.ts`: each recipe's dialog sequence (method, title, options) equals what rpiv 2.16.0's
      walker raises for the same questions; answering yields rpiv's exact `output` text and `details`.
- [ ] `#ask big` arguments arrive with `argumentsCut` on non-preview paths; `#ask cut` only on preview paths.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/mock`; `npm run build:server`; scoped fmt and lint.
- Manual: `PI_STUDIO_LISTEN=127.0.0.1:6790 npm run dev:daemon`, `#ask` from the current workbench: four
  cards appear one after another and the call completes with `details`.

## Notes
Keep the walker copy in one place inside the mock and header-comment the rpiv version it mirrors.
