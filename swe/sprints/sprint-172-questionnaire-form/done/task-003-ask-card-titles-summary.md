# Task 003 — Workbench: dialog titles on ask cards — Summary

- **Sprint:** sprints/sprint-172-questionnaire-form
- **Completed:** 2026-12-08
- **Status:** done (browser check not run, see Follow-ups)

## What was implemented
- `cardLabel(title, method)` in `prompt-text.ts`: first non-blank line of the title (trimmed), else the method.
- `ResolvedAskCard` and `CollapsedPendingCard` render it in `.resolvedMethodName` (already one-line, ellipsised) with the full title in the `title` attribute. Outcome side unchanged.

## Files created / changed
| File | Change |
|---|---|
| packages/workbench/src/features/agent-ui/prompt-text.ts | `cardLabel` helper |
| packages/workbench/src/features/agent-ui/prompt-text.test.ts | `cardLabel` tests |
| packages/workbench/src/features/agent-ui/AskCard.tsx | both cards use `cardLabel` + `title` attr |
| packages/workbench/AGENTS.md | documented `cardLabel` in the agent-ui layout entry |

## How it satisfies the scope
Cards show the question instead of `select`/`input`; CSS ellipsis already existed on `.resolvedMethodName`, so no CSS change.

## Build & test results
- `npx vitest run packages/workbench/src/features/agent-ui`: 11 files, 157 tests passed.
- `npm run build:workbench`: built, check-dist ok.
- `npx oxfmt` / `npx oxlint` on changed files: clean.

## Acceptance criteria
- [x] Helper tests (multi-line, blank/absent, leading blanks) — vitest.
- [ ] Browser check (`#ui select`, `#ui input:multiline`, long-title ellipsis) — NOT run.

## Follow-ups / TODO(verify)
- Browser check not performed (needs a daemon with a live agent running the `#ui` commands); ellipsis relies on the pre-existing `.resolvedMethodName` overflow/ellipsis rules.
