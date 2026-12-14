# Task 003 — Mock provider: scripted shake

- **Sprint:** sprints/sprint-191-manual-shake
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** server / mock provider
- **Priority:** P2
- **Estimated size:** XS
- **Depends on:** task-002

## Goal
The dev daemon (mock provider) answers shake, so the UI can be exercised without credentials.

## Scope references
- `swe/features/context-shake.md` § Provider contract (mock implements a scripted shake)
- `packages/server/src/agent/providers/mock/mock-provider.ts` (`forkSession` mock, `#stream` recipes)

## What to build
- `shakeSession` on the mock: after a `#stream long` session returns `shaken` with plausible numbers
  (tokens before/after, regions); a fresh agent returns `nothing_to_shake`. Resumed timeline unchanged.

## Acceptance criteria
- [ ] Mock tests cover both outcomes.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/mock`; `npm run build:server`.
