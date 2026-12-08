# Task 001 — Pi adapter: clean UI text, map select answers back, hold early requests

- **Sprint:** sprints/sprint-171-extension-surfaces
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (Pi provider)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** sprint-169/task-001

## Goal
Extension UI requests leave the daemon without ANSI codes, a styled `select` answer still reaches the
extension as its own string, and requests made before the daemon subscribes are delivered.

## Context / why
P8: `setStatus` text arrives as `\u001b[38;5;5m…`; P8/P9: `setStatus` and `notify` from `session_start` are
lost because `AgentUiService` subscribes after Pi emitted them. D8: strip, do not map to colours.

## Scope references
- `swe/features/extension-surfaces.md` § Daemon, § Behavior & algorithms, § Error handling
- `packages/server/src/agent/providers/pi/agent.ts` (`translateUiRequest` `:150-175`, the UI branch of
  `onEvent` `:225-231`, `onUiRequest` `:444`, `respondToUi`)
- `packages/server/src/agent/agent-ui/agent-ui-service.ts` (`attach`, no change expected)
- `swe/features/extension-ui-rpc.md` § Envelope-stamping rule (keep it)

## What to build
- Deep-map every string in the request payload through `stripAnsi` before `translateUiRequest`.
- For `select`: remember `cleaned → original` per Pi request id when any option changed; `respondToUi` maps a
  matching `value` back, then stamps the envelope last as today; forget the entry on respond and on close.
- `onUiRequest`: hold requests emitted before the first subscriber (at most 256, oldest dropped with one
  `warn`), deliver them to it first, in order.

## Out of scope
Client rendering (tasks 002–005).

## Acceptance criteria
- [ ] Nested payload strings are cleaned; non-string values untouched.
- [ ] A styled option chosen by a client reaches Pi as the original string; an unstyled select is unchanged;
      a `cancelled` response is unchanged.
- [ ] A `setStatus` emitted before `onUiRequest` reaches the service and is listed by `agent_ui_list_request`.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/pi packages/server/src/agent/agent-ui`;
  `npm run build:server`; lint/format.
