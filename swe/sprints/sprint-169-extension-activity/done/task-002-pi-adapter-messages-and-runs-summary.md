# Task 002 summary — pi-adapter-messages-and-runs

Built: Pi `message_end` mapping (`user` → `user_message`, `custom` with `display` → `custom_message`, `message_start` ignored) with `providers/pi/message-content.ts` shared with hydration; `custom_message` session entries hydrate by their own `display`; `agent/held-events.ts` (`HeldEvents`, 256, one overflow warn) applied in `PiAgentSession.fanOut`/`subscribe`; `runActive` flag (raw `agent_start` … `agent_settled`) so a process exit during any run emits `turn_failed`; provider-contract comments.

Files: agent/held-events.ts, providers/pi/{message-content,event-mapper,session-hydration,agent}.ts, provider-contract.ts; tests providers/pi/extension-messages.test.ts (new), session-hydration.test.ts, pi-adapter.test.ts.

Commands (scoped): `npm run build:server` ok; `npm run build:cli` ok; `npx vitest run packages/server/src/agent packages/server/src/daemon packages/protocol packages/cli` — 136 files, 2254 tests pass (run twice); `npx oxlint` and `npx oxfmt` on the changed files clean.

Acceptance criteria: met for the part named above.

TODO(verify): live check by the orchestrator (dev daemon / real Pi probe).
