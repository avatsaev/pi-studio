# Task 005 summary — provider-started-turns

Built (in the recorder, with task-004): a `turn_started` outside a client run opens a provider turn: claim at once or after `AgentManager.whenUnclaimed` (new; resolves when no claim holds the agent), `running` announced before the rows, `idle`/`error` and release at the terminal event; `hasTurn` covers both; a send meanwhile is `busy`; interrupt works; crash → `turn_failed` + `error`; archive/delete settles it. P6 chaining covered by a gated-save test.

TODO(verify): the P6 ack and `agent_start` arriving in one stdout chunk look like the client's own run (residual race); check on the live probe.

Commands (scoped): `npm run build:server` ok; `npm run build:cli` ok; `npx vitest run packages/server/src/agent packages/server/src/daemon packages/protocol packages/cli` — 136 files, 2254 tests pass (run twice); `npx oxlint` and `npx oxfmt` on the changed files clean.

Acceptance criteria: met for the part named above.

TODO(verify): live check by the orchestrator (dev daemon / real Pi probe).
