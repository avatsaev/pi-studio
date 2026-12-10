# Task 001 — Protocol and config: prerequisites on the wire, the off switch

- **Sprint:** sprints/sprint-181-managed-python-daemon
- **Status:** backlog
- **Type:** feature
- **Area:** packages/protocol, packages/server (config)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The pack list answer and the sync report can carry a prerequisite's state, and the daemon has
`daemon.python.managed` with its environment overlay.

## Context / why
P11 (additive wire, no flag) and P9 (off switch for clusters and shared machines).

## Scope references
- `swe/features/managed-python.md` § Catalog and state, § Wire (additive), P9, P11
- `packages/protocol/src/messages.ts` (`extensionPackInfoSchema` around line 1108, the sync report and its
  `outcome` doc around line 1078, `extensionPacksChangedSchema` around line 2045)
- `packages/server/src/config/daemon-config.ts` (+ `.test.ts`; the `update.autoCheck` overlay is the pattern)

## What to build
- `prerequisiteStateSchema` (`.passthrough()`): `{ id, title, state: string, path?, step?, pythonVersion?,
  setId?, reason?, message?, command?, retryAt? }`.
- `extensionPackInfoSchema.prerequisites?`, the sync report's `prerequisites?: { id, state, reason? }[]`; the
  `outcome` doc says prerequisites do not change it. `extension_packs_changed`'s `reason` doc gains
  `prerequisite`.
- Config: `daemon.python.managed` (default `true`); `PI_STUDIO_MANAGED_PYTHON` (`"false"`/`"0"` turn it off;
  env wins).
- `packages/protocol/AGENTS.md`. Root `AGENTS.md` (the variable row) is written in sprint-182/task-003.

## Acceptance criteria
- [ ] Schemas accept the five states, tolerate unknown fields, and an older answer without the field.
- [ ] Config overlay: file default, file off, env off over file on.

## Test / verification plan
- `npx vitest run packages/protocol/src/messages.test.ts packages/server/src/config/daemon-config.test.ts`
- `npm run build:protocol && npm run build:server`; scoped `npx oxfmt` and `npx oxlint`.
