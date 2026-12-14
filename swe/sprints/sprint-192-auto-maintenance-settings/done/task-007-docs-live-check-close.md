# Task 007 — Docs, changelog, live check, gates, spec close

- **Sprint:** sprints/sprint-192-auto-maintenance-settings
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** test + docs
- **Area:** cross-package
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-004, task-005, task-006

## Goal
Automatic maintenance and the Context settings are documented, live-checked with a real model, and the
feature's spec is closed.

## Scope references
- `swe/features/context-shake.md` § Acceptance criteria 11–17, § TODO(verify) T8
- Root `AGENTS.md` (RPC families, persistence layout `context-settings.json`, built-in extensions,
  env vars `PI_STUDIO_SHAKE_DIR` / `PI_STUDIO_CONTEXT_SETTINGS`), package `AGENTS.md` files, `fern/`,
  `changes/`

## What to build
- Docs per the docs-sync rule; changelog fragment.
- Live check (throwaway daemon, real credential as `api_key` only): a long session crosses a 50 %
  threshold → "(auto)" divider, no summary; force a case where shake is not enough → one summary;
  Auto-Compact off → no maintenance; change a setting mid-session in a second window; measure the
  prompt-cache miss after an automatic shake on Anthropic and OpenAI (T8). Append results to
  `packages/server/docs/context-shake-live-results.md`.
- Spec status → built; PLAN.md coverage and sprint note.

## Acceptance criteria
- [x] Full gates green; live results recorded with what was not run.

## Test / verification plan
- Full gates from `swe/av-swe.config.json`; the live check above.
