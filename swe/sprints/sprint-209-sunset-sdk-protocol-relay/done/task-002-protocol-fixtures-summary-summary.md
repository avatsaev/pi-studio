# task-002-protocol-fixtures-summary — summary

## What was implemented
Deleted relay fixtures, `formatVersion` 6, removed the `relay://` endpoint kind (and the now single-valued `kind` field).

## Files created/changed
`packages/protocol`, `swe/architecture/external-client-fixtures.md`.

## How it satisfies the scope
R10: the `transport` enum is kept.

## Build & test results
npm build, typecheck, lint (no errors), test (467 files, 7171 tests) green; oxfmt clean on changed files.

## Acceptance criteria
Met.

## Follow-ups
None.
