# Task 004 — Server: figure folders removed with their agent — Summary

- **Sprint:** sprints/sprint-179-figures-tool
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
- `removeAgentFigures(home, agentId, logger?)`: `AgentManager.deleteAgent` calls it after the record is deleted; a
  failure is logged and never thrown, so it cannot stop the delete. Archiving keeps the folder. A cascade
  (children) goes through `deleteAgent` too.
- `sweepFigures(home, { hasAgent, stopped?, logger? })`: removes every entry of `<home>/figures` no live or archived
  agent owns, one at a time, each judged by `manager.get` when it is reached (an agent created during the sweep keeps
  its folder); a failed listing or removal is logged and not retried. Started once per daemon process from the
  `listening` handler of `bootstrap.ts`, only after agent recovery succeeded (recovery now returns whether it did: an
  empty agent list after a failed load must never read as "nobody owns anything"), and never once shutdown began.
- `AGENTS.md` (server): layout and the "Cleanup" bullet.

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/agent/figure-store.ts` (+ `figure-store.test.ts`, 9 tests) | `removeAgentFigures`, `sweepFigures` |
| `packages/server/src/agent/agent-manager.ts` | `deleteAgent` removes the figures folder |
| `packages/server/src/daemon/bootstrap.ts` | `recovered` promise; the sweep in the `listening` handler |
| `packages/server/src/daemon/figures-cleanup-e2e.test.ts` | real daemon: sweep, archive keeps, delete removes |
| `packages/server/src/agent/one-process-per-agent.test.ts` | watch the spawn's outcome before the delete (the delete now does real file I/O, which let the spawn's rejection settle unobserved) |
| `packages/server/AGENTS.md` | documented |

## Build & test results
```
$ npm run build            -> success
$ npm run typecheck        -> success
$ npm run lint             -> 0 errors (warnings only in other packages, pre-existing)
$ npm run fmt:check        -> all matched files use the correct format
$ npm test                 -> 438 files, 6581 passed, 0 errors (sprint gate; the first run showed one unhandled
                              rejection in one-process-per-agent.test.ts, fixed as above, then re-run)
```

## Acceptance criteria
- [x] Deleting an agent removes `figures/<agentId>/`; a removal that fails still deletes the agent
      (`figure-store.test.ts` for the failure; the e2e for the delete).
- [x] A folder with no agent is removed by the next start; folders of live and archived agents stay (e2e).
- [x] The sweep runs once per start, after listening and recovery (`bootstrap.ts` listening handler).
      Limit: the test proves the outcome on a real daemon, not that the sweep had not started before the port
      was bound.

## Follow-ups / TODO(verify)
- A record the loader skips as unreadable (not corrupt: e.g. a dangling symlink) has no agent in memory, so the sweep
  treats its figures folder as an orphan. Same rule as the spec (L10); a damaged record is set aside and its agent is
  gone either way.
- Root `AGENTS.md`'s `figures/` entry: sprint 180 task 005 (as the task said).
