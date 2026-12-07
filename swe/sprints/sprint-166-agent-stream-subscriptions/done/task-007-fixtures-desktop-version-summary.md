# Task 007 — External fixtures, the desktop transfer handshake, the version floor — Summary

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
- Fixtures: `hello.agentStreams.json` removed; added `agent_stream_subscribe_request`, `agent_stream_subscribe_response` (+ `.unchanged`, `.refused`),
  `agent_stream_unsubscribe_request`/`_response` (`since` 0.0.141, no feature flag); `fetch_agent_timeline_response` gained `timelineId`/`hasOlder`.
  `manifest.json` `formatVersion` 3 (93 entries - 1 + 6); `.signatures.json` regenerated; dated `CHANGELOG.md` entry (2026-12-07: removed fixture, new ones,
  migration, batched text frames, `final` frame carrying text, frames to subscribers only); fixtures `README.md` and `packages/protocol/AGENTS.md` updated.
- Layer B scenario (`test-support/external-fixtures-scenario.ts`): after the first turn it re-subscribes with a page, again with `known` (unchanged), to an
  unknown agent (refused), unsubscribes and subscribes again; `variantKey` knows the four answer variants (an empty page is not the page fixture).
- Desktop transfer crate: `hello` without `agentStreams`; `ServerInfo.agent_streams_mode`, `require_features` branch, stand-in `Features.agent_streams_mode` and
  its status flag removed (two features remain); tests, the pinned-fixture test (now `hello.platform`), `transfer_tests.rs` and docs follow.
  `stand-in-daemon.mjs` needed no change (it only replays `status.server_info.json`, which never listed the flag).
- Version: X = 0.0.141 (npm highest 0.0.140 for protocol/relay/client/server/cli; floor was 0.0.137). `npm run version:set -- 0.0.141`;
  `MIN_CLI_VERSION` = 0.0.141 with its assertions (`cli_answers.rs`, `daemons.rs`, `page.rs`, `commands/tests.rs`, `supervisor/tests.rs` pin and
  "newer binary" cases, `remote_supervisor/tests.rs`, `macos.mjs` comment) and docs naming the minimum (root + desktop AGENTS.md, architecture.md,
  control-protocol.md, development.md:577; dated live-check records left as they were).

## Files created / changed
Fixtures dir (6 created, 1 removed, manifest/signatures/changelog/README/fetch fixture), `packages/protocol/AGENTS.md`,
`packages/server/src/test-support/external-fixtures-scenario.ts`, 8 package.json + lock + generated version files, ~22 desktop files (listed above).

## Build & test results
```
$ npx vitest run packages/protocol packages/cli packages/server/src/daemon/external-fixtures-e2e.test.ts
  Test Files 50 passed, Tests 1181 passed
$ node --test 'scripts/release/*-test.mjs'      -> 19 pass, 0 fail
$ cd desktop && cargo fmt --all && cargo xtask ci
  CI summary: all 8 steps passed (fmt, web, clippy, layers, test, panic_hunt, doctest, wasm)
$ rg -n "agentStreams|agent_streams_mode|agentStreamsMode" desktop/crates desktop/apps --glob '!target' -> no match
$ npx oxlint / oxfmt --check on the scenario file -> clean
```

## Acceptance criteria
- [x] Layer A and Layer B pass; manifest `formatVersion` 3 and lists exactly the files present
- [x] `CHANGELOG.md` dated entry
- [x] `rg` over desktop finds nothing
- [x] eight lockstep package.json files, internal ranges, generated version files, lock hold 0.0.141; `minDaemonVersion` 0.0.141 (page.rs and commands tests)

## Follow-ups / TODO(verify)
- If another push publishes 0.0.141 before merge, `MIN_CLI_VERSION` must be corrected (task note).
- Sprint 167's `hasHistory` addition to `list_agents_response.json` was already in the tree; signatures regenerated after it.
- The first desktop gate run failed on 3 `supervisor` tests that used 0.0.140 as "a binary newer than the pin"; fixed (0.0.145). A later
  run failed once in `tsc -b` on another agent's half-finished workbench edit, then passed.
