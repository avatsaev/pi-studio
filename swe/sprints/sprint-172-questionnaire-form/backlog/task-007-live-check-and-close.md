# Task 007 — Live check against a real Pi; documents; spec close

- **Sprint:** sprints/sprint-172-questionnaire-form
- **Status:** backlog
- **Type:** test
- **Area:** server docs, workbench, root docs, swe
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-006

## Goal
The form works against a real Pi with rpiv-ask-user-question 2.16.0, the open questions are answered, and
every document says what was built.

## Scope references
- `swe/features/questionnaire-form.md` § Acceptance criteria, § TODO(verify)
- `swe/av-swe.config.json` § `gateNotes.liveChecks`
- `packages/server/docs/extension-activity-live-results.md` (method of the previous live checks)

## What to build
- Live check on a throwaway `PI_STUDIO_HOME`/`PI_STUDIO_PI_HOME` and port (never the owner's daemon), with the
  `core` pack (rpiv-ask-user-question 2.16.0) and a model that is asked to call `ask_user_question` with the
  owner's three questions (a local stub model if no credential, as in sprint 169). Answer through the form,
  change an answer via Back, submit; compare the tool output with what rpiv's walker produces for the same
  answers; decline once; reload mid-draft and after completion; record in
  `packages/server/docs/questionnaire-form-live-results.md`.
- Answer the three TODO(verify) items (details on `tool_execution_end`, ordering of the tool row and first
  dialog, parallel calls) in the spec and PLAN.md.
- Documents: root `AGENTS.md` § Pi dependency posture (the sixth mirror: `features/questionnaire/rpiv-walker.ts`,
  re-checked on an rpiv-ask-user-question bump) and the protocol overview (`details` on the `tool` kind);
  `packages/workbench/AGENTS.md` (questionnaire subsystem, owned dialogs, titles on cards); `packages/server/AGENTS.md`
  (`#ask` recipes); `fern/` if user docs describe extension dialogs; spec status line, MAIN-SCOPE row and PLAN.md
  coverage row → built.

## Acceptance criteria
- [ ] Live results file with date, versions and each acceptance item seen or not.
- [ ] Full gates green: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run fmt:check`.

## Test / verification plan
- The live check above; the full gates once at sprint end.
