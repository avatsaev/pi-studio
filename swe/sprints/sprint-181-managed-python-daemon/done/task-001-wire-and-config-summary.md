# Task 001 — Protocol and config: prerequisites on the wire, the off switch — Summary

- **Sprint:** sprints/sprint-181-managed-python-daemon
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
`prerequisiteStateSchema` (passthrough, `state` a plain string: `host|installing|ready|failed|off`), optional `prerequisites` on `extensionPackInfoSchema` and on the sync report (never changes `outcome`), reason `prerequisite` documented on `extension_packs_changed`. Config `daemon.python.managed` (default true; `PI_STUDIO_MANAGED_PYTHON=false|0` wins).

## Files created / changed
- packages/protocol/src/messages.ts
- packages/protocol/src/prerequisites.test.ts (new)
- packages/server/src/config/daemon-config.ts (+ test)
- packages/{protocol,server}/AGENTS.md

## Build & test results
Full gates after the wave: `npm run build`, `npm run typecheck`, `npm run lint` (no warnings in changed files), `npm run fmt:check` clean; `npm test` 447 files, 6854 tests passed (one run failed once in `idle-sessions-e2e.test.ts`, a load-timing test not touched here; passed 3/3 alone and on the full rerun). Desktop gate `cargo xtask ci`: all 8 steps passed.

## Acceptance criteria
- [x] Schemas accept the five states, tolerate unknown fields, and an older answer without the field.
- [x] Config overlay: file default, file off, env off over file on.

## Follow-ups / TODO(verify)
- Fixture guard did not fail: no fixture or changelog change.
