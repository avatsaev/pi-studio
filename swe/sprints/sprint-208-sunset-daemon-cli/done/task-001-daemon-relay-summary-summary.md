# task-001-daemon-relay-summary — summary

## What was implemented
Removed relay transport from the daemon; an old `daemon.relay` block is warned about once and `daemon-keypair.json` is deleted at start (R7).

## Files created/changed
`packages/server`.

## How it satisfies the scope
Daemon has only the direct port.

## Build & test results
npm build, typecheck, lint (no errors), test (467 files, 7171 tests) green; oxfmt clean on changed files. Live: throwaway daemon with an old config started, warned once, removed the keypair.

## Acceptance criteria
Met.

## Follow-ups
R7 awaits the owner's confirmation in the PR.
