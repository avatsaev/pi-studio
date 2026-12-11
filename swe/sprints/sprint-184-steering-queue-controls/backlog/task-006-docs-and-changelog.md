# Task 006 — Documents and changelog fragment

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Status:** backlog
- **Type:** docs
- **Area:** AGENTS.md files, docs, swe/features, changes
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** task-004, task-005

## Goal
Every document that describes steering says what the code now does.

## Scope references
- `swe/features/steering-queue-controls.md` § Public contract, § Known limits
- Root `AGENTS.md` (protocol RPC families table; push families paragraph if needed)
- `packages/protocol/AGENTS.md` (stream event union row ~81, steering schema rows ~108)
- `packages/client/AGENTS.md` (agent handle table ~334), `packages/server/AGENTS.md` (session-operations line ~351,
  "Not claimed: steer/follow-up" ~1296, the steer-row notes ~224/262), `packages/workbench/AGENTS.md`
- `docs/agent-stream-events.md` (`queue_update` row ~55, reducer mapping ~199/213)
- `swe/features/agent-sessions.md` § Steering & follow-up, `swe/features/composer-ui.md` § Steering

## What to build
- A root `AGENTS.md` RPC family row for `steer_retract_*` / `steer_force_*` (`steeringControls`; gotchas: one queue
  change at a time per agent, `queue_update` held during a sequence, extension notes dropped, 30 s cancel bound,
  a force without `messageId` takes the oldest queued message).
- Package docs: new schemas, SDK methods, the queue copy module, the stored retraction event, the reaper rule.
- `docs/agent-stream-events.md`: `queue_update` ids, `user_message_retracted`.
- `changes/steering-edit-and-send-now.md`: `type: added`, `products: desktop, daemon`, one or two sentences for users
  (Edit, Send now, Send all now).

## Acceptance criteria
- [ ] No document still says steering is fire-and-forget, or that the chip follows texts only.
- [ ] The fragment passes the `Changelog` check.

## Test / verification plan
- `grep -rn "fire-and-forget" packages/*/AGENTS.md docs swe/features/agent-sessions.md` reviewed for steering.
- `node scripts/release/changelog.mjs check --base origin/main` accepts the fragment.
