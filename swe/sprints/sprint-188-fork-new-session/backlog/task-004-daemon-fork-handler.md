# Task 004 — Daemon: fork creates a new agent; numbered titles; in-place path removed

- **Sprint:** sprints/sprint-188-fork-new-session
- **Status:** backlog
- **Type:** feature
- **Area:** server / agent
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-002, task-003

## Goal
`agent_fork_request` creates a new idle agent on the branched file with a numbered title and the
source's settings, spawns no process, and leaves the source untouched.
`agent_fork_messages_request` is answered from the file.

## Scope references
- `swe/features/conversation-fork.md` § Daemon: `handleFork`, § Title, § Error handling & edge cases,
  § Removed (server side)
- `packages/server/src/agent/slash-command-operations.ts` (`handleFork` ~l.247-293,
  `handleForkMessages` ~l.300, `onTimelineReset` dep ~l.36)
- `packages/server/src/agent/session-operations.ts` `handleImport` (record shape to borrow)
- `packages/server/src/agent/timeline-registry.ts` (`reset`), `agent/agent-todos/agent-todos-service.ts`
  (reset reconcile hook), `daemon/bootstrap.ts` and `daemon/dev-bootstrap.ts` (wiring, `forkNewSession`
  advertised; `list_agents_request` projection ~l.586-603 for the `agent` entry)
- `packages/server/src/test-support/external-fixtures-scenario.ts` (fork step waiting for
  `agent_timeline_reset`), `packages/protocol/fixtures/external-clients/` (`agent_timeline_reset.json`,
  `manifest.json` formatVersion 4, `CHANGELOG.md`, `.signatures.json`)
- `swe/architecture/external-client-fixtures.md` (breaking change procedure)

## What to build
- Pure `fork-title.ts`: `displayTitle(record)` (`labels.title ?? title ?? basename(cwd)`) and
  `nextForkTitle(base, existingTitles)` — nested, `max + 1`, base matched literally (regex-escaped).
- `handleFork`: lookup; `busy` when running/compacting/initializing; `not_forkable` without
  `forkSession` or a session file; under a daemon-wide fork lock compute the title over all records
  (archived included), call `forkSession`, add the record (copied `config`, labels minus `title`,
  `title`, `figureSources`, `persistence` = handle or absent, `lastStatus: idle`), no spawn; broadcast
  `agent_update {agentId, status: "idle", title}`; answer `{agent: <list entry>, text, images}` with
  `cancelled` omitted. Map provider `invalid_entry` to an `rpc_error` with that code.
- `handleForkMessages`: `forkMessages(source.persistence)` when available, without `ensureSession`.
- Remove the in-place branch: the `agent_timeline_reset` broadcast, `timelines.reset` (if no other
  caller), the agent-todos reset reconcile hook.
- Fixtures: drop the scenario's reset step and `agent_timeline_reset.json`; bump `formatVersion` to 5;
  dated `CHANGELOG.md` entry; `npm run fixtures:update -w @av-pi-studio/protocol`.
- Resolve the TODO(verify) on resuming a never-spawned record with `config` model/thinking (test or
  code read) and record it in the spec.

## Out of scope
Client/protocol removals (task-006); workbench (task-005).

## Acceptance criteria
- [ ] Daemon tests (mock provider): fork returns a new agent id; the source record, timeline and
      status are unchanged; the new record carries config, labels, title, `figureSources`.
- [ ] Titles: "X" → "X (Fork 1)", "X (Fork 2)"; "X (Fork 1)" → "X (Fork 1) (Fork 1)"; a user title
      "X (Fork 3)" makes the next "X (Fork 4)"; two concurrent forks get distinct numbers.
- [ ] No provider session is spawned by either RPC for a source without a live process.
- [ ] `busy`, `not_forkable`, `invalid_entry` answer as `rpc_error` with those codes.
- [ ] Layer A and Layer B fixture tests pass with formatVersion 5.

## Test / verification plan
- `npx vitest run packages/server/src/agent/slash-command-ops.test.ts packages/server/src/agent/fork-title.test.ts packages/server/src/daemon/external-fixtures-e2e.test.ts packages/protocol/src/external-fixtures.test.ts`
  (plus the e2e tests that referenced the reset: `agent-stream-subscriptions-e2e`, `mock-stream-producers-e2e`);
  `npm run build:server`; lint/fmt on changed files.
