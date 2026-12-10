# Task 003 — Server: load the extension into every Pi session — Summary

- **Sprint:** sprints/sprint-179-figures-tool
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
- `PiClientDeps.builtinExtensions`; `buildPiArgs` adds `-e <path>` for each, in `createSession` and `resumeSession`,
  before `--append-system-prompt`; the sessionless process (model list, default model) never gets it. A missing
  file is left out and logged once per daemon (`usableExtensions`).
- `builtin-extensions/paths.ts`: `builtinExtensionPaths()` (beside the module on Node; `builtin-extensions/figures.js`
  in the version folder in the binary). The daemon passes it and `figuresDir(home)` to `resolveProviderClient`.
- `figure-store.ts`: `figuresDir`, `agentFiguresDir`, `FIGURES_DIR_ENV`, `FIGURES_AGENT_ID_ENV`.
- `PI_STUDIO_FIGURES_DIR` for every Pi process (after the provider's own `env`, so it cannot be overridden);
  `PI_STUDIO_AGENT_ID` through `LaunchContext.env` on first spawn, resume (`spawnSession`) and the eager spawn at
  creation (`createEagerSession`), and, an addition to the task, on import: `ImportSessionArgs.env`, the agent id
  minted before the import (without it an imported agent's process would run without `show_figure` until its next
  respawn).
- `mapToolCall`: no `images` and no `imagesOmitted` for `show_figure` (`NO_IMAGE_TOOLS`); live and hydrated paths
  both go through it.
- `build-binary.mjs` (`BUILTIN_EXTENSIONS`) copies the file into the version folder; `binary-smoke.mjs` checks it.
- `packages/server/AGENTS.md`: source layout and a "Timeline figures" section.

## The probe (first step of the task)
A linux-x64 binary built from the sources, `figures.js` placed in `builtin-extensions/` beside it, run as
`pi-studio __pi --mode rpc -e <figures.js> -e <probe.mjs>` with both variables set, a second extension importing
`typebox` and `@earendil-works/pi-coding-agent` (`resizeImage`) and, from a `/probe-ok` command, writing
`pi.getAllTools()` to a file. Result: `typebox` and `resizeImage` resolved (both `function`); the tool list held
`show_figure`. `-e` loading, and both imports resolving, therefore work inside the compiled binary (Pi 1.8.0,
linux-x64). Not run: macOS binaries.

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/agent/figure-store.ts` | created |
| `packages/server/src/agent/providers/pi/builtin-extensions/paths.ts` (+ `.test.ts`) | created |
| `packages/server/src/agent/figures-launch.test.ts` | created (3 tests: all four routes) |
| `packages/server/src/agent/providers/pi/agent.ts` | `builtinExtensions`, `buildPiArgs`, `usableExtensions`, import env |
| `packages/server/src/agent/provider-registry.ts` (+ test) | `builtinExtensions`, `figuresDir` |
| `packages/server/src/agent/agent-service.ts`, `session-operations.ts`, `provider-contract.ts` | the agent id in `LaunchContext.env`; `ImportSessionArgs.env` |
| `packages/server/src/agent/providers/pi/event-mapper.ts` | `NO_IMAGE_TOOLS` |
| `packages/server/src/daemon/bootstrap.ts` | passes the paths and the folder |
| `packages/server/src/agent/providers/pi/{pi-adapter,tool-mapping,session-hydration}.test.ts` | added tests |
| `scripts/build-binary.mjs` (+ test), `scripts/binary-smoke.mjs` | the extension in the version folder |
| `packages/server/AGENTS.md` | documented |

## Build & test results
```
$ npm run build:server                                  -> success
$ npm run typecheck                                     -> success
$ npx oxlint <changed dirs/files>; npx oxfmt --check    -> clean
$ npx vitest run packages/server                        -> 160 files, 2277 passed
$ node --test scripts/build-binary.test.mjs scripts/binary-smoke.test.mjs   -> 16 passed
$ npm run build:binary -- --target linux-x64            -> success (builtin-extensions/figures.js in the folder)
$ npm run test:binary -- dist-binary/pi-studio-0.3.22-linux-x64   -> passed (new step "built-in extension in the version folder")
```

## Acceptance criteria
- [x] `-e` present for create and resume, absent for the sessionless process (`pi-adapter.test.ts`).
- [x] A session's environment has both variables on the launch path (`figures-launch.test.ts`, `provider-registry.test.ts`).
- [x] A `show_figure` row with an image in its result has no `images` (`tool-mapping.test.ts` live, `session-hydration.test.ts` hydrated).
- [x] `npm run test:binary` passes and checks the file.
- [x] The probe's result is above.

## Follow-ups / TODO(verify)
- Not seen live: a real model calling `show_figure` through a daemon (s180/t005 and s182 live checks).
- macOS binaries unchecked (the Linux build ran here).
