# Task 002 — SDK selectors and notify timestamp; mock recipes

- **Sprint:** sprints/sprint-171-extension-surfaces
- **Status:** done (server part done; other halves pending)
- **Type:** feature
- **Area:** packages/client, packages/server (mock provider)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The SDK hands a client sorted status and widget entries per agent and a placeable `notify` effect; the dev
daemon can raise status, widgets and long notifications.

## Context / why
The reducer keeps surfaces but exposes them only as raw entries; the `notify` effect carries no time, so it
cannot be placed in the transcript (D7).

## Scope references
- `swe/features/extension-surfaces.md` § SDK, § Acceptance criteria (mock recipes)
- `packages/client/src/agent-ui-state.ts` (`AgentUiEffect` `:125-127`, `surfacesForAgent` `:413`, the
  transient-effect builder), `agent-ui-controller.ts`, `src/index.ts`
- `packages/server/src/agent/providers/mock/ui-script.ts` (grammar, `#ui help`), `mock-provider.ts`

## What to build
- `notify` effect gains `createdAt` (the request's).
- `statusSurfaces(state, agentId)`: `{surfaceKey, text}` sorted by `statusKey`; `widgetSurfaces(state, agentId,
  placement)`: `{surfaceKey, lines}` sorted by `widgetKey`, placement `aboveEditor` by default and for an
  unknown value. Exported.
- Mock `#ui status [text]` (set; `#ui status:clear`), `#ui widget`, `#ui widget:below`, `#ui widget:long`
  (40 lines), `#ui widget:clear`, `#ui notify:long` (a 20-line report); help text updated.

## Out of scope
Rendering (tasks 003–004).

## Acceptance criteria
- [ ] `agent-ui-state.test.ts`: `createdAt` on the effect, including replayed transients; selector sorting,
      placement default, removal.
- [ ] `ui-script.test.ts`: the new recipes.

## Test / verification plan
- `npx vitest run packages/client packages/server/src/agent/providers/mock`; `npm run build:client`,
  `npm run build:server`; lint/format.

## Notes
Can run beside task-001.
