# Task 008 — Live check with real Pi (direct and relay); gates; spec close

- **Sprint:** sprints/sprint-188-fork-new-session
- **Status:** backlog
- **Type:** test
- **Area:** end to end
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-007

## Goal
The fork's acceptance criteria are seen with a real daemon and real Pi in a browser, on a direct
connection and over the relay.

## Scope references
- `swe/features/conversation-fork.md` § Acceptance criteria, remaining § TODO(verify)
- `swe/av-swe.config.json` `gateNotes.liveChecks`

## What to build
- Throwaway daemon (`HOME`/`PI_STUDIO_HOME` set per command, only `api_key` entries copied into the
  throwaway Pi home): a 5-message session with a fact stated in message 4 and an image in message 3.
  Fork from message 3: new tab, transcript 1–2, composer holds message 3 text and image; original
  unchanged and still remembers message 4's fact; the fork does not; the fork runs with the source's
  model and thinking level; titles across repeated forks and a fork of a fork; Pi's `/resume` list
  shows the fork title; restart the daemon and reload: both sessions intact; fork from the first
  message; delete the source and check the fork's figure rows still load (use `show_figure` once).
- One window over a real relay (pairing link) repeats a fork.
- Gates: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`.
- Record results in `packages/server/docs/fork-new-session-live-results.md`; tick spec criteria; mark
  the spec built in `swe/MAIN-SCOPE.md`; update `swe/sprints/PLAN.md`.

## Acceptance criteria
- [ ] Every spec acceptance criterion ticked with evidence or left open with a reason.
- [ ] Gates green.
