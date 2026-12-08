# Task 003 — Workbench: dialog titles on ask cards

- **Sprint:** sprints/sprint-172-questionnaire-form
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (agent UI)
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** none

## Goal
A resolved or collapsed pending dialog card shows the question it asked, not `select`/`input`.

## Context / why
Today `ResolvedAskCard` and `CollapsedPendingCard` print `entry.method`; the title is on `entry.payload.title`
and is already used by the full pending card. This helps every extension, not only `ask_user_question`.

## Scope references
- `swe/features/questionnaire-form.md` § Dialog titles on cards, mockup "Other extensions' dialogs"
- `packages/workbench/src/features/agent-ui/AskCard.tsx` (`ResolvedAskCard`, `CollapsedPendingCard`, `Title`)
- `packages/workbench/src/features/agent-ui/prompt-text.ts` (title line handling), `AskCard.module.css`

## What to build
- A pure helper (next to `prompt-text.ts`) giving the card label: the title's first non-empty line, else the
  method. Both cards render it in one line, ellipsised (`text-overflow: ellipsis`), full title in `title`.
- The outcome on the right is unchanged; typed values stay hidden.

## Out of scope
Questionnaire ownership (task-005).

## Acceptance criteria
- [ ] Helper tests: multi-line title → first line; blank/absent title → method; leading blank lines skipped.
- [ ] Browser: `#ui select`, `#ui input:multiline` resolved cards show their titles; a long title ellipsises.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/agent-ui`; `npm run build:workbench`; scoped fmt and lint;
  browser check on the dev daemon.
