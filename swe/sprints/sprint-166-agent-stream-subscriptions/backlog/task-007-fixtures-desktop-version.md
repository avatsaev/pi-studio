# Task 007 — External fixtures, the desktop transfer handshake, the version floor

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Status:** backlog
- **Type:** chore
- **Area:** packages/protocol (fixtures), packages/server (fixture scenario), desktop/crates/transfer, versions
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-003, task-005

## Goal
The published wire contract, the desktop app's file-transfer connection and the minimum daemon version
all describe the new wire.

## Context / why
Removing `hello.agentStreams` and its fixture is a breaking fixture change: it needs a `formatVersion`
bump and a dated changelog entry. The desktop transfer engine sends `agentStreams: "none"` in its `hello`
and refuses a daemon without `agentStreamsMode` (`wire/inbound.rs` `require_features`), so it would refuse
every daemon built from this sprint. The desktop window renders the workbench from source, whose SDK now
needs the subscribe requests: the app's minimum daemon version rises with this sprint.

## Scope references
- `swe/features/daemon-performance.md` § B1, B9, § Data & persistence touchpoints, § Error handling (last two rows)
- `swe/architecture/external-client-fixtures.md`; `packages/protocol/fixtures/external-clients/`
  (`manifest.json` `formatVersion` 2, `CHANGELOG.md`, `README.md`, `hello.agentStreams.json`,
  `fetch_agent_timeline_response.json`, `daemon_status_*.json`)
- `packages/protocol/src/external-fixtures.test.ts`, `packages/server/src/test-support/external-fixtures-scenario.ts`,
  `packages/server/src/daemon/external-fixtures-e2e.test.ts`, `packages/server/scripts/record-external-fixtures.ts`
- `desktop/crates/transfer/src/wire/outbound.rs` (`:21-29`), `wire/inbound.rs` (`ServerInfo`,
  `require_features`), `connection.rs` `:111`, the crate's `testing/` stand-in and tests,
  `desktop/apps/pistudiodesktop/scripts/platform-checks/stand-in-daemon.mjs`
- `desktop/crates/shell/src/cli_answers.rs` (`MIN_CLI_VERSION`, 0.0.137 at planning), `scripts/set-version.mjs`
- Precedent: `swe/sprints/sprint-163-onboarding-close/done/task-001-min-daemon-version.md`

## What to build
- Fixtures: remove `hello.agentStreams.json`; add `agent_stream_subscribe_request.json`,
  `agent_stream_subscribe_response.json`, `agent_stream_subscribe_response.unchanged.json`,
  `agent_stream_subscribe_response.refused.json`, `agent_stream_unsubscribe_request.json`,
  `agent_stream_unsubscribe_response.json`; `fetch_agent_timeline_response.json` gains `timelineId` and
  `hasOlder`; any status fixture loses `agentStreams`. `formatVersion` 3; signatures regenerated
  (`npm run fixtures:update -w @av-pi-studio/protocol`); a dated `CHANGELOG.md` entry that also records
  the behaviour changes (frames to subscribers only; batched text frames; a `final` frame may carry text).
- The fixture scenario subscribes before it expects `agent_stream`, and records the new messages.
- Desktop transfer crate: `hello` without `agentStreams`; `agent_streams_mode` leaves `ServerInfo` and
  `require_features`; stand-ins, pinned tests and comments follow.
- Version: X = the patch after the highest version npm has for the five published packages (or the floor
  if higher); `npm run version:set -- X`; `MIN_CLI_VERSION = X` with its assertions and the documents
  that name the minimum.

## Out of scope
The Rust clients consuming agent streams (they do not). Raising the floor for `hasHistory` (sprint 167).

## Acceptance criteria
- [ ] Layer A (`external-fixtures.test.ts`) and Layer B (`external-fixtures-e2e.test.ts`) pass;
      `manifest.json` says `formatVersion` 3 and lists exactly the files present.
- [ ] `CHANGELOG.md` has the dated entry naming the removed fixture, the new ones and the behaviour changes.
- [ ] `rg -n "agentStreams|agent_streams_mode|agentStreamsMode" desktop/crates desktop/apps --glob '!target'`
      finds nothing.
- [ ] The eight lockstep `package.json` files, internal ranges, generated version files and the lock hold
      X; `boot.app.minDaemonVersion` is X.

## Test / verification plan
- `npx vitest run packages/protocol packages/server/src/daemon/external-fixtures-e2e.test.ts`
- `node --test 'scripts/release/*-test.mjs'`
- `cd desktop && cargo fmt --all && cargo xtask ci`

## Notes
`desktop/daemon-pin.json` is written by the release's pin step, not by hand. If another push publishes X
before this merges, the release run takes the next patch by itself; `MIN_CLI_VERSION` then names a version
older than the first one that carries the change, which must be corrected before the merge.
