# Task 001 — Upgrade Pi to 1.10.0

- **Sprint:** sprints/sprint-201-mcp-servers-wire-proofs
- **Status:** backlog
- **Type:** chore (dependency)
- **Area:** packages/server, packages/cli, root docs
- **Priority:** P0
- **Estimated size:** M
- **Depends on:** none

## Goal
The daemon and the CLI run `@earendil-works/pi-coding-agent` 1.10.0 (lockfile included) before any MCP work, so every
live proof and every later task is checked against the Pi the feature ships with.

## Context / why
Pi 1.10.0 (2026-12-11) changes the built-in MCP extension this feature manages: a server with `codemode` or `deferred`
tools is a **pending namespace** while it connects (`pi.registerPendingNamespace()`), codemode scripts no longer wait
for servers up front, and a script's call to a still-connecting server shows as running and waits up to a minute.
That changes what T2 (reload: servers reconnect as pending) and T6 (nested calls that wait) observe. Pre-read diff of
the bundled package (2026-12-19), to be confirmed by this task: identical `dist/modes/rpc/*`,
`dist/core/session-manager.d.ts`, `dist/modes/json-event.d.ts`, `dist/core/agent-session-runtime.js`,
`dist/core/settings-manager.d.ts`, `dist/extensions/mcp/cli.js`, the `bin` field (`dist/bundle/cli.js`), pi-mcp's
`dist`, pi-ai's `types.d.ts` and `getSupportedThinkingLevels` (`models.js`). Changed: `index.d.ts` (new
`PendingNamespace` export), `core/extensions/types.d.ts` (`registerPendingNamespace`, `getPendingNamespaces`),
`core/agent-session.*` (system-prompt model fix), `core/resource-loader.js` (context files de-duplicated by real
path), codemode, llama (`chat_template_caps.reasoning_effort_levels` → `thinkingLevelMap`), MCP `index.js`, pi-ai
provider data (GPT-6.3 Astra). Breaking for extensions only: codemode's `reachesTools` returns `[]`.

## Scope references
- Root `AGENTS.md` § Pi dependency posture (range kept identical in server and cli; "When bumping Pi, diff" list; the
  Pi-internals list to re-check)
- `packages/server/package.json`, `packages/cli/package.json`, `package-lock.json`
- Mirrors to re-check: `providers/pi/thinking-levels.ts`, `extensions/pi-source.ts` (`splitGitRef`),
  `runtime/pi-overrides.ts` (proof `packages/server/scripts/pi-overrides-proof/run.sh`), `resources/toggle-patterns.ts`,
  `providers/pi/session-fork.ts`, `providers/pi/todos.ts`, workbench `features/questionnaire/rpiv-walker.ts`,
  `providers/pi/builtin-extensions/shake/`, `resources/pi-sdk.ts`, `maintenance.ts` (`pi-studio-refresh-models`)
- `providers/pi/event-mapper.ts` (loose event switch: grep `dist/bundle/chunks/` before removing any case)
- Custom models: `models.json` handling of the `provider_custom_*` family (owner's bump checklist)
- `swe/features/mcp-servers.md` § Ground truth (update to 1.10.0)

## What to build
- Raise the range to `^1.10.0` in `packages/server` and `packages/cli` (identical), `npm install` so the lockfile
  resolves 1.10.0 for pi-coding-agent and its `pi-*` 1.10.0 siblings; commit the lockfile.
- Run the "When bumping Pi, diff" list and each mirror above against the installed 1.10.0; adapt any mirror that
  drifted (the pre-read found none).
- Update root `AGENTS.md` (`^1.9.1` → `^1.10.0` in the stack table and § Pi dependency posture) and any other doc
  naming the Pi version (`rg -n "1\.9\.1"` outside `swe/sprints/` history and `node_modules`).
- Spec `mcp-servers.md` § Ground truth already states the 1.10.0 pre-read (pending namespaces, unchanged `cli.js`):
  confirm it against the installed package and correct it if anything differs.
- **Removed models.** 1.10.0's pi-ai catalogue drops, among others, OpenRouter `openai/o3`, `openai/o3-pro`,
  `openai/gpt-5-pro`, `openai/gpt-5-image`, the `:batch` variants, `liquid/d1.2-ultra`, `tencent/hy3`, and Vercel AI
  Gateway `openai/o3*`, `openai/gpt-5-pro*`, `openai/gpt-5-*-batch`, `openai/gpt-5-*-fast` (diff the
  `dist/providers/data/*.json` model ids of both versions for the full list). With a throwaway daemon on real Pi
  1.10.0, check and record in the task summary:
  - an agent whose recorded model is a removed one: resume of an idle agent with a saved session, a new prompt, and
    the agent's model chip/menu in the workbench (error text, silent fallback, or a stuck agent);
  - a new agent created with a removed model id (CLI or SDK);
  - a starred favourite (`features/model-favourites.md`) naming a removed model: the model menu, Settings → Models
    and the Alt+] / Alt+[ cycle;
  - the same for a model a custom `models.json` still defines (should keep working).
  A crash, a stuck agent or a broken menu is a bug to fix in this task (regression test with it); an understandable
  "model not available" path is only reported. Either way the fragment names the removed models' effect in user terms.
- One `changes/` fragment: `type: changed`, `products: [daemon, desktop]`, user terms (Pi 1.10.0: GPT-6.3 Astra,
  without a thinking-off level; llama.cpp thinking levels from the chat template; thinking off stays off on Qwen Token
  Plan models; MCP servers that connect slowly no longer hold up other codemode scripts; the removed models and what
  an agent or favourite using one does now).

## Out of scope
Any MCP management code. The minimum for `agents.providers.pi.command` overrides (≥ 1.1.0) does not change.

## Acceptance criteria
- [ ] `npm ls @earendil-works/pi-coding-agent` shows 1.10.0 under server and cli; `resolveBundledPiCli()` test passes.
- [ ] Every mirror in the list is confirmed unchanged or adapted, each named in the task summary with its verdict.
- [ ] `packages/server/scripts/pi-overrides-proof/run.sh` passes.
- [ ] Real-Pi tests (`*.pi.test.ts`) pass where the environment allows (record skips).
- [ ] Removed-model behaviour checked for an existing agent, a new agent and a favourite; each outcome recorded, any
      crash/stuck/broken case fixed with a regression test.

## Test / verification plan
- `npm run build:server && npm run build:cli`, `npx vitest run packages/server/src/agent packages/server/src/resources packages/server/src/extensions packages/server/src/runtime packages/cli`,
  the pi-overrides proof, `node --test 'scripts/release/*-test.mjs'` (fragment format).
