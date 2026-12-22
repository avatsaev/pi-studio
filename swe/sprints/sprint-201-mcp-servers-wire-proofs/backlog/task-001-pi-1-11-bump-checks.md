# Task 001 — Close out the Pi 1.11.0 bump: removed models, overrides proof

- **Sprint:** sprints/sprint-201-mcp-servers-wire-proofs
- **Status:** backlog
- **Type:** test (dependency follow-up)
- **Area:** packages/server, packages/workbench (only if a bug shows)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The checks that the Pi upgrade did not run are run, and users are told which models went away.

## Context / why
PR #98 (2026-12-22) moved `@earendil-works/pi-coding-agent` from 1.9.1 to 1.11.0: range, lockfile, the Pi-internals
mirrors (all unchanged), docs and `changes/pi-1-11.md`. It did not run the single-binary overrides proof and did not
check what happens to a model that left pi-ai's catalogue. 84 ids are gone between 1.9.1 and 1.11.0, among them
`openai/gpt-5`, `gpt-5-mini`, `gpt-5-nano`, `gpt-5-pro`, `o3`, `o3-pro`, the same ids on `azure`, several
`cloudflare-ai-gateway`, `openrouter`, `vercel-ai-gateway`, `together` and `zai` models (diff the model ids in
`dist/providers/data/*.json` of both versions for the full list).

## Scope references
- Root `AGENTS.md` § Pi dependency posture
- `packages/server/scripts/pi-overrides-proof/run.sh` (needs docker and network)
- `swe/features/model-favourites.md`

## What to build
- With a throwaway daemon on the bundled Pi, check and record in the task summary:
  - an idle agent with a saved session whose recorded model is a removed one: resume, a new prompt, and the model
    chip and menu in the workbench (error text, silent fallback, or a stuck agent);
  - a new agent created with a removed model id (CLI or SDK);
  - a starred favourite naming a removed model: the model menu, Settings → Models and the Alt+] / Alt+[ cycle;
  - the same id defined by a custom `models.json` (should keep working).
  A crash, a stuck agent or a broken menu is a bug to fix here, with a regression test. A clear "model not available"
  path is only reported.
- Add a `changes/` fragment (`type: removed`, `products: daemon, desktop`) naming the removed models in user terms and
  what an agent or favourite using one does now. Do not edit `changes/pi-1-11.md` if it has shipped.
- Run the overrides proof.

## Out of scope
Another Pi upgrade; any MCP management code.

## Acceptance criteria
- [ ] Removed-model behaviour is recorded for an existing agent, a new agent and a favourite; any crash, stuck or
      broken case is fixed with a regression test.
- [ ] The fragment exists and passes `node --test 'scripts/release/*-test.mjs'`.
- [ ] `packages/server/scripts/pi-overrides-proof/run.sh` passes.
