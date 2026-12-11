# Task 002 — Providers: steer and follow-up as requests, `clearQueue`

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server/src/agent (provider contract, pi, mock)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The provider contract can tell the daemon what Pi did with a steer or follow-up, and can empty Pi's queue and
return what it held.

## Context / why
S2, S5. Today `steer`/`followUp` are notifications (`transport.notify`), so a `handled` disposition is never seen,
and nothing calls Pi's `clear_queue`. Pi answers `steer`/`follow_up` with `{disposition}` and `clear_queue` with
`{steering, followUp}` (`dist/modes/rpc/rpc-mode.js` ~342–356).

## Scope references
- `swe/features/steering-queue-controls.md` S2, S5
- `packages/server/src/agent/provider-contract.ts` (`steer?`/`followUp?` ~266–271, `SteerOptions` ~185)
- `packages/server/src/agent/providers/pi/agent.ts` (`steer`/`followUp` ~589–599, `toPiImages`)
- `packages/server/src/agent/providers/mock/mock-provider.ts` (`steer`/`followUp`/queues ~686–709)

## What to build
- Contract: `steer?` / `followUp?` resolve `{disposition: "queued" | "handled"}`; new optional
  `clearQueue?(): Promise<{steering: string[]; followUp: string[]}>`.
- Pi: `steer`/`followUp` via `transport.request`, reading `disposition` (anything but `handled` is `queued`);
  `clearQueue` via `transport.request("clear_queue")`, defaulting missing arrays to `[]`.
- Mock: same shapes; `clearQueue` empties both queues, emits one `queue_update` with empty lists and returns what
  they held. A message starting `#handled` answers `handled` and queues nothing (so daemon tests can reach S5).
- Callers of `steer`/`followUp` (today `session-operations.ts` `handleSteer`) keep compiling; they ignore the result
  until task 003.

## Acceptance criteria
- [ ] Pi provider: a steer sends a request, not a notification, and returns the disposition; `clearQueue` returns
      Pi's lists.
- [ ] Mock: `clearQueue` returns queued texts in order and leaves both queues empty; `#handled` answers `handled`.

## Test / verification plan
- The Pi provider tests with the fake transport (`providers/pi/*.test.ts`), the mock provider tests.
- `npx vitest run packages/server/src/agent/providers`; `npm run typecheck`; `npm run lint`; scoped `npx oxfmt`.

## Notes
- Pi itself is unchanged; mirror nothing beyond the RPC answer shapes.
