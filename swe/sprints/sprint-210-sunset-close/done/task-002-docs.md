# Task 002 — Docs, specs and changelog

- **Sprint:** sprints/sprint-210-sunset-close
- **Status:** done
- **Type:** docs
- **Area:** docs
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, sprint-206/task-003, sprint-208/task-002

## Goal
No current-state document mentions the relay, pairing or the web client.

## Scope references
- `README.md`, `CONTRIBUTING.md`, `AGENTS.md`, `docs/`, `packages/*/{README,AGENTS}.md`
- `fern/` (delete `web-ui.mdx`, `configuration/relay.mdx`; `docs.yml`)
- `swe/MAIN-SCOPE.md`, the retired specs' status lines, `swe/features/mcp-servers.md` D1
- `changes/`

## What to build
- Mark the retired specs retired; do not edit finished sprints.
- Fragments: `removed` for the relay and pairing, and for the web client.

## Acceptance criteria
- [x] Every hit of `git grep -iE 'relay|pairing|web.client'` outside `swe/sprints`, `fern/changelog` and dated results is explained by the spec.

## Test / verification plan
- `node --test 'scripts/release/*-test.mjs'`.
