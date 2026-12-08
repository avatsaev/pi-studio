# Task 007 — Live check against a real Pi; documents; spec close

- **Sprint:** sprints/sprint-174-custom-message-rows
- **Status:** backlog
- **Type:** test
- **Area:** workbench, server docs, root docs, swe
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002, task-006

## Goal
The rows read well with a real extension, the open questions are answered, and every document says what was built.

## Scope references
- `swe/features/custom-message-rows.md` § Acceptance criteria, § TODO(verify), § Dependencies on other specs
- `swe/av-swe.config.json` § `gateNotes.liveChecks`; `packages/server/docs/extension-activity-live-results.md` (method)

## What to build
- Browser check against the dev daemon on a spare port (never the owner's daemon), light and dark: every `#ext`
  recipe, keyboard, scrolled-up behaviour.
- Live check on a throwaway `PI_STUDIO_HOME`/`PI_STUDIO_PI_HOME` and port with `pi-patty-bg-tasks`
  (`monitor`, a background job's task notification); a local stub model if there is no credential. Record in
  `packages/server/docs/custom-message-rows-live-results.md` (date, versions, each acceptance item seen or not);
  answer both TODO(verify) items (is `details` on RPC `message_end`; does 50 members keep scrolling smooth — lower
  the bound if not).
- Documents: `extension-activity-timeline.md` wire line and D4 in `notes/extension-compat-survey.md`;
  `timeline-row-folding.md` table (`custom` kind); `timeline-rendering.md`; `packages/workbench/AGENTS.md`
  (CustomMessageRow, stacks, summary rules); `packages/server/AGENTS.md` (`#ext` recipes); root `AGENTS.md`
  protocol overview (`details` on `custom_message`, the new fixture); spec status line, MAIN-SCOPE row and the
  PLAN.md coverage row → built.

## Acceptance criteria
- [ ] Live results file written; review check: no `customType` or `details` field name compared in `packages/`.
- [ ] Full gates green: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run fmt:check`.

## Test / verification plan
- The checks above; the full gates once at sprint end.
