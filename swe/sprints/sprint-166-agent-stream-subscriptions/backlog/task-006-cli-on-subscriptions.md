# Task 006 — CLI: `run`, `send`, `attach` and `wait` on subscriptions

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Status:** backlog
- **Type:** feature
- **Area:** packages/cli
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-005

## Goal
The agent commands print and decide exactly what they did before, with the stream coming from a
subscription.

## Context / why
`agent-commands.ts` reads `agent_stream` frames straight from `onSessionMessage` in two places:
`trackTurnFailures` (`:168`, the reason of any agent's latest `turn_failed`) and `attachAgent` (`:503`).
Neither receives anything once frames go to subscribers only. `run` learns the agent id from the create
answer, after the daemon may already have recorded the turn's first rows.

## Scope references
- `swe/features/daemon-performance.md` § B8
- `packages/cli/src/agent-commands.ts` (`trackTurnFailures` and its three users `:285`, `:352`, `:372`;
  `attachAgent`; the `run`, `send`, `attach`, `wait`, `logs` commands)
- `packages/cli/AGENTS.md`, `packages/cli/README.md`

## What to build
- `attachAgent` uses `timeline.subscribe`; a refusal (`not_found`) is a non-zero exit with a one-line
  error. Called from `run`, it asks for a snapshot and prints the current turn from its first row (the
  rows from the last `user_message` on), then the live rows.
- `send` subscribes before it sends when it prints the stream.
- The reason of a failed turn: when the turn settles in `error`, read it from the timeline's newest rows
  (`timeline.fetch({ direction: "before", limit })`, the latest `turn_failed`). `trackTurnFailures` goes.
- `--json` output and exit codes are unchanged.

## Out of scope
New flags. `logs` (it pages history through `timeline.fetch` already; confirm, do not change).

## Acceptance criteria
- [ ] `agent run "<prompt>"` against a dev daemon prints the turn's rows from the first one, once each,
      and exits 0; with a prompt the mock fails (`#stream fail`) it exits non-zero and names the reason.
- [ ] `agent send`, `agent wait` and `agent attach --until-idle` behave as their existing tests describe.
- [ ] `agent attach <unknown id>` exits non-zero with an error line.
- [ ] `rg -n '"agent_stream"' packages/cli/src` finds no production code.

## Test / verification plan
- `npx vitest run packages/cli`
- `npm run build:cli`

## Notes
A turn can fail between the create answer and the subscription; that is why the reason comes from the
timeline and not from frames seen.
