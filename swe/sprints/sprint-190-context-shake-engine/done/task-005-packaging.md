# Task 005 — Ship the shake modules in npm and the single binary

- **Sprint:** sprints/sprint-190-context-shake-engine
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** chore
- **Area:** server build / scripts
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** task-003

## Goal
The compiled `builtin-extensions/shake/*.js` files exist next to `figures.js` in the npm package and in
the binary's version folder, so a Pi-loaded extension can import them by relative path.

## Context / why
Built-in extensions are loaded by Pi from files, not bundled; the binary copies each extension file by
name (`scripts/build-binary.mjs`) and `paths.ts` resolves them.

## Scope references
- `swe/features/context-shake.md` § Ground truth (built-in extensions are self-contained), § Planner
  (module location)
- `scripts/build-binary.mjs` (extension copy list ~l.59-67)
- `packages/server/src/agent/providers/pi/builtin-extensions/paths.ts` (+ `paths.test.ts`)
- `packages/server/package.json` `files`

## What to build
- Copy the whole `builtin-extensions/shake/` folder (compiled `.js`, no tests or maps) beside
  `figures.js` in the binary build; keep `paths.ts`'s comment in step.
- A test that every module under `builtin-extensions/shake/` imports only `node:` built-ins and
  relative paths.

## Out of scope
Loading a new extension into Pi (sprint-192 task-004).

## Acceptance criteria
- [ ] `npm run build:server` emits `dist/agent/providers/pi/builtin-extensions/shake/*.js`.
- [ ] `npm run build:binary` (current host target) places them under `builtin-extensions/shake/` in the
      version folder; `npm run test:binary` still passes.
- [ ] The import test fails when a shake module imports a workspace package.

## Test / verification plan
- `npm run build:server`; `npx vitest run packages/server/src/agent/providers/pi/builtin-extensions`
- `npm run build:binary` then `npm run test:binary` (host target only).
