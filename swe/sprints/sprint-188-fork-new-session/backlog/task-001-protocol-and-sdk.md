# Task 001 — Protocol and SDK: new fork answer, `forkNewSession` flag

- **Sprint:** sprints/sprint-188-fork-new-session
- **Status:** backlog
- **Type:** feature
- **Area:** protocol, client
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The wire and the SDK can carry the new fork answer (the new agent, the message text and images) and
the daemon can advertise `forkNewSession`. Additive only: the old fields stay until task-006, so
every package keeps building.

## Scope references
- `swe/features/conversation-fork.md` § Public contract (`agent_fork_request`, Removed)
- `packages/protocol/src/messages.ts` (`agentForkResponseSchema` ~l.768, list-agents entry schema)
- `packages/protocol/src/client-capabilities.ts` (`SERVER_FEATURES`, COMPAT entries ~l.54/118;
  the guard test requires `addedIn` ≤ `packages/server/package.json` version)
- `packages/client/src/pistudio-client.ts` (`agent(id).fork`, `forkMessages`)

## What to build
- `agentForkResponseSchema.payload` gains optional `agent` (the `list_agents_response.agents[]` entry
  schema, reused not copied) and optional `images: {mimeType, data}[]`; `text` stays.
- `SERVER_FEATURES.forkNewSession` + COMPAT entry (`addedIn` = current floor version).
- SDK: `fork()` returns the parsed payload including `agent` and `images`; doc comment states the new
  meaning (a new session; the source is untouched).
- Tests: schema round-trip with and without the new fields; capabilities test expectation.

## Out of scope
Removing `cancelled`, `forkTimelineSync`, `agent_timeline_reset` (task-006). Daemon behaviour
(task-004).

## Acceptance criteria
- [ ] A response with `agent` and `images` validates; an old-shape response still validates.
- [ ] `forkNewSession` is in `SERVER_FEATURES` and the guard test passes.

## Test / verification plan
- `npx vitest run packages/protocol packages/client/src/pistudio-client.test.ts`;
  `npm run build:protocol && npm run build:client`; lint/fmt on changed files.
