# Task 002 — `hasHistory` in the agent list; idle timelines leave memory — Summary

- **Sprint:** sprints/sprint-167-lazy-history
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
- `acceptPrompt` stamps `lastUserMessageAt` through `AgentManager.setStatus(id, "running", { lastUserMessageAt })`
  (a new optional patch merged into the same record and the same save: one write).
- `hasHistory(record)` (`agent-manager.ts`): `lastUserMessageAt` set or a persistence handle present (P11). Both
  bootstraps' `list_agents_request` carry `agents[].hasHistory`.
- `AgentTimelineStore.lastUsedAt` / `touch()` (stamped by construction, append, page, replaceRows; clock injectable);
  `TimelineRegistry({ clock })`, `evictIdle(isHeld, now)` and `TIMELINE_IDLE_EVICT_MS` (10 min). A held or seeding
  agent's store counts as used at each pass, so its 10 minutes start when the last holder leaves. `AgentManager` builds
  its registry on its own `clock`.
- `agent/timeline-eviction-sweep.ts`: `startTimelineSweep` (60 s unref'd timer, `schedule` injectable) and
  `timelineIsHeld` (live session, stream subscriber, claim, spawn in flight, seed in flight; plus: a record with no
  persistence handle, see deviations). One `debug` line per eviction. Started in both bootstraps; stopped in the
  production `idle sweep` shutdown step and the dev `stop accepting` step.
- Fixture `list_agents_response.json`: `hasHistory: true` (additive, `formatVersion` stays 3), `.signatures.json`
  regenerated with `npm run fixtures:update -w @av-pi-studio/protocol`, additive `CHANGELOG.md` entry.

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/agent/timeline-eviction-sweep.ts` (+ `.test.ts`) | created |
| `packages/server/src/daemon/has-history-e2e.test.ts` | created (real daemon) |
| `packages/server/src/agent/{agent-manager,agent-service,timeline-registry,timeline-store}.ts`, `daemon/{bootstrap,dev-bootstrap}.ts` | modified |
| `timeline-registry.test.ts`, `agent-stream-rpc.test.ts` | new cases (evictIdle; old `timelineId` gets a page after an eviction) |
| `packages/protocol/fixtures/external-clients/{list_agents_response.json,.signatures.json,CHANGELOG.md}` | modified |
| docs: `packages/server/{AGENTS,README}.md`, `packages/protocol/AGENTS.md` | updated |

## How it satisfies the scope
Spec § C2, C3, P10, P11. Deviations and facts to know:
- **No schema or SDK type to edit:** `list_agents_response` has no Zod schema in `packages/protocol` (the daemon builds it
  inline; the fixture is its contract) and `packages/client` types only `agentId`/`status` of it (`agent-wait.ts`), so
  the "schema" and "SDK type" items reduce to the fixture + `packages/protocol/AGENTS.md`. `pistudio-client.ts` untouched.
- A store of an agent with **no persistence handle** is never evicted (a draft whose first start failed keeps its turn only
  there; nothing could rebuild it). Not in the spec's list of "held".
- `evictIdle` refreshes the store of a held agent (see above): so a conversation watched for an hour and then closed lives
  10 more minutes instead of being dropped by the next pass.
- **For the owner (P11, safe side):** opening the `/` menu on a draft spawns Pi (`handleListCommands`) and so gives it a
  persistence handle: such a draft now lists `hasHistory: true` and will not be discarded when its tab closes.

## Build & test results
```
$ npm run build:protocol && npm run build:server && npm run build:client      -> success
$ npx vitest run packages/protocol packages/server
 Test Files  159 passed (159)   Tests  2426 passed (2426)
$ npx vitest run packages/server/src/daemon/external-fixtures-e2e.test.ts   (live daemon vs fixtures, includes hasHistory)
 102 passed
$ npx oxlint packages/server/src packages/protocol/src scripts            -> clean
$ npx oxfmt <changed files>                                                -> applied
```

## Acceptance criteria
- [x] Draft: `hasHistory: false`; after its first accepted prompt `true`, also after a restart; an old record with a handle and
      no `lastUserMessageAt` lists `true` (`daemon/has-history-e2e.test.ts`)
- [x] No session, no subscriber: store gone after 10 idle minutes (fake clock), a later fetch rebuilds it with another
      `timelineId` (`timeline-registry.test.ts`, `timeline-eviction-sweep.test.ts`)
- [x] Not evicted: subscriber, live session, seed in flight, claim (`timeline-eviction-sweep.test.ts`,
      `timeline-registry.test.ts`)
- [x] A client holding the old `timelineId` gets a page on its next subscribe with `known`, not `unchanged`
      (`agent-stream-rpc.test.ts`)

## Follow-ups / TODO(verify)
- Memory with five conversations opened and then idle (task-006 step 4) is not measured here.
