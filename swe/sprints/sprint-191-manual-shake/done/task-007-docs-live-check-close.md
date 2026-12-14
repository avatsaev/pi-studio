# Task 007 — Docs, changelog, live check with real Pi, gates, spec status

- **Sprint:** sprints/sprint-191-manual-shake
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** test + docs
- **Area:** cross-package
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-003, task-004, task-005, task-006

## Goal
Manual shake is documented, live-checked with a real model, and the sprint gates are green.

## Scope references
- `swe/features/context-shake.md` § Acceptance criteria 1–10, § TODO(verify) T2, T6
- Root `AGENTS.md` (RPC families table, persistence layout `shake/<agentId>/`, places that mirror Pi
  internals), `packages/server/AGENTS.md`, `packages/protocol/AGENTS.md`, `packages/workbench/AGENTS.md`,
  `packages/client/AGENTS.md`; `fern/` if user docs mention compaction; `changes/` fragment

## What to build
- Docs per the docs-sync rule; one changelog fragment (`added`, products `desktop` and `daemon`).
- Live check with a throwaway daemon (`HOME`/`PI_STUDIO_HOME` per command) and a real Pi credential
  copied as `api_key` only: a session with large tool output, Shake, then a prompt; confirm the model
  request carries placeholders (T2 for Anthropic and one OpenAI model), the meter drops (T6), the
  agent reads a spill path back, the divider survives a daemon restart, a fork keeps the reduced
  context. Record results in `packages/server/docs/context-shake-live-results.md`.
- Spec status line updated; PLAN.md sprint note.

## Acceptance criteria
- [x] `npm run build`, `npm run typecheck`, `npm run lint`, `npm test` green.
- [x] Live results recorded, including what was not run.

## Test / verification plan
- Full gates from `swe/av-swe.config.json`; the live check above.
