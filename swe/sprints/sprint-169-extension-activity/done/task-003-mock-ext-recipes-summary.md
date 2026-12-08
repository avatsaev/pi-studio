# Task 003 summary — mock-ext-recipes

Built: `providers/mock/ext-script.ts` (`#ext custom|inject|idle|early|help`; bare/unknown → help), mock `startExtScriptTurn`, idle timers (`extDelayMs`, default 1000 ms; custom message at 1×, turn at 2×, completes 1× later), `earlyArmed` per client, held events in the mock, `close()`/`crash()` clear timers, dev option `mockExtDelayMs`. The `custom` recipe's message is the one `agent_stream.custom_message.json` shows (`probe-note`).

Files: providers/mock/{ext-script,mock-provider}.ts, daemon/dev-bootstrap.ts; tests ext-script.test.ts, ext-recipes.test.ts, mock-provider.test.ts (slash-command test: subscribe before the first compact).

Commands (scoped): `npm run build:server` ok; `npm run build:cli` ok; `npx vitest run packages/server/src/agent packages/server/src/daemon packages/protocol packages/cli` — 136 files, 2254 tests pass (run twice); `npx oxlint` and `npx oxfmt` on the changed files clean.

Acceptance criteria: met for the part named above.

TODO(verify): live check by the orchestrator (dev daemon / real Pi probe).
