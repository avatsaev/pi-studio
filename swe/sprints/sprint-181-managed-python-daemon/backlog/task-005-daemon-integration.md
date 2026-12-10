# Task 005 — Server: Python in the sync pass, Pi processes, broadcast and shutdown

- **Sprint:** sprints/sprint-181-managed-python-daemon
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (extensions, bootstrap, shutdown)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-004

## Goal
Selecting Science (or the first start of the updated daemon for an existing Science user) installs Python in
the sync pass, every Pi process can find it, clients see its state, and nothing here adds a Pi process.

## Context / why
P1, P2, P5, D5, D7, L2, L11, L12. `bootstrap.ts:343` drops the model catalogue on every
`extension_packs_changed`; the `prerequisite` reason must not (pull request 83).

## Scope references
- `swe/features/managed-python.md` § Daemon (table), P1, P2, P5, D5, D7, L2, L11, L12
- `packages/server/src/extensions/curated-packs.ts` (`science` lists `prerequisites: ["python"]`)
- `packages/server/src/extensions/extensions-service.ts`, `packages/server/src/extensions/wire.ts`
- `packages/server/src/daemon/bootstrap.ts` (broadcast, catalogue invalidation, Pi process environment),
  `packages/server/src/daemon/shutdown.ts`, the dev bootstrap
- `packages/server/src/agent/pi-home.ts` (where Pi's environment is derived)

## What to build
- `CuratedPack.prerequisites?`; `science: ["python"]`.
- In a sync pass, after the packages step and outside the shared Pi packages lock: `ensure(reason)` when a
  selected pack lists `python`, `remove()` when none does. The sync's answer waits for it. Reasons:
  `bootstrap`, `selection`, `manual`. With `autoSync` off nothing runs at start or on selection.
- `describe()` and the list answer add `prerequisites` from `status()`; they start no process. The sync report
  carries `prerequisites`; its `outcome` is unchanged by them.
- Each `onChange` broadcasts `extension_packs_changed { reason: "prerequisite" }`, which does not invalidate
  the model catalogue.
- `host_busy` at `bootstrap`: one timer every 10 minutes, six looks, then manual only.
- Every Pi process of the production daemon has `PI_STUDIO_PYTHON=$PI_STUDIO_HOME/python/current/bin/python`,
  always.
- Shutdown stops a running uv group. The dev daemon reports no prerequisites and never installs.
- `packages/server/AGENTS.md`: the Python step, the variable, the reason, the load rules.

## Acceptance criteria
- [ ] A sync with Science selected calls `ensure` once after the packages step, outside the lock; deselection
      calls `remove`.
- [ ] Twenty list requests during an install start no process and no sessionless Pi process (catalogue kept).
- [ ] A `prerequisite` broadcast leaves the model catalogue alone; a `selection` one still drops it.
- [ ] Every Pi process's environment has `PI_STUDIO_PYTHON` (production bootstrap).
- [ ] Shutdown during an install stops uv; the next start reads `interrupted`.
- [ ] `host_busy` looks again six times, then stops.

## Test / verification plan
- `npx vitest run packages/server/src/extensions/ packages/server/src/daemon/bootstrap.test.ts packages/server/src/python/`
- `npm run build:server`; scoped `npx oxfmt` and `npx oxlint`.
