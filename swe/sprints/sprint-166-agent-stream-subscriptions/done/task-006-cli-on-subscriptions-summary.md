# Task 006 — CLI: `run`, `send`, `attach` and `wait` on subscriptions — Summary

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
- `attachAgent` subscribes through `AgentStreamHub.of(client).subscribe` (limit 0, live rows), unsubscribes on
  turn end / abort. A refused or failed subscription (`not_found`, `too_many_subscriptions`) prints one
  `error: agent <id> not found` (or the matching) line and exits 1.
- `trackTurnFailures` is gone. When `run`/`send`/`wait` see the agent settle in `error`, `turnFailureReason`
  reads the timeline (`fetch_agent_timeline_request`, `direction: "before"`, `limit: 20`) and takes the newest
  `turn_failed` row, looking back no further than the turn's own `turn_started`/`user_message` row (an older
  turn's failure is not blamed). `idle`/`closed` read nothing.
- `--json` output, exit codes, plain output unchanged. `logs` already paged through `timeline.fetch`'s RPC: unchanged.
- Tests: fake daemon answers the (flat) subscribe/unsubscribe messages; new unit tests (unknown agent, limit 0 +
  unsubscribe, reason read from the timeline when no frame was seen, stale failure ignored, grouped items,
  idle never reads the timeline); new `agent-commands-e2e.test.ts` against `startDevDaemon`.
- Docs: `packages/cli/AGENTS.md`, `packages/cli/README.md`.

## Files created / changed
| File | Change |
|------|--------|
| `packages/cli/src/agent-commands.ts` | modified |
| `packages/cli/src/agent-commands.test.ts` | modified |
| `packages/cli/src/agent-commands-e2e.test.ts` | created |
| `packages/cli/AGENTS.md`, `packages/cli/README.md` | modified |

## How it satisfies the scope
Spec § B8. Deviation: `run` and `send` print only the agent id (sprint-152 contract; `--json` prints one line; scripts
read the id from stdout) and never printed stream rows, so they subscribe to nothing; "run prints the turn from its
first row" and "send subscribes before it sends when it prints the stream" therefore have no code to change. The
parts of B8 that apply (attach on a subscription, the failure reason from the timeline) are done.

## Build & test results
```
$ npm run build:cli                       -> success
$ npx vitest run packages/cli             -> Test Files 34 passed, Tests 691 passed
$ npx oxfmt --check / oxlint on the 3 files -> clean
$ rg -n '"agent_stream"' packages/cli/src (non-test) -> no match
```
Real dev daemon (agent-commands-e2e.test.ts): `run` completing exits 0; `run "#stream fail"` exits 1 with
`error: mock turn failure`; `send --json` + `wait` on the failed agent name the same reason; `attach --until-idle`
prints `turn started` / `turn failed` once each and exits 1; `attach no-such-agent` exits 1 with one error line.

## Acceptance criteria
- [x] `run` exits 0 / names the reason on `#stream fail` (e2e); rows are not printed by `run` (see deviation)
- [x] `send`, `wait`, `attach --until-idle` behave as their existing tests describe (all existing tests pass)
- [x] `attach <unknown id>` exits non-zero with an error line (unit + e2e)
- [x] no production `"agent_stream"` in `packages/cli/src`

## Follow-ups / TODO(verify)
- Spec B8 wording about `run` printing rows does not match the code since sprint 152; consider correcting it.
