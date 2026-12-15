# Task 005 — Hydration: `pi-studio-shake` marker becomes a divider row

- **Sprint:** sprints/sprint-191-manual-shake
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** server / Pi provider
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** task-001

## Goal
After a daemon restart, every shake (manual or automatic) shows as its divider row in the timeline.

## Scope references
- `swe/features/context-shake.md` § Timeline and UI (divider survives a restart), D3
- `packages/server/src/agent/providers/pi/session-hydration.ts` (~l.85-125: compaction mapping; custom
  entries currently ignored)

## What to build
- Map each `pi-studio-shake` custom entry to a `compaction` row (`method: "shake"`, `reason:
  "threshold"` when `auto`, else manual, tokens and regions from the entry). `context_edit` entries
  stay ignored, so original messages remain visible (D3).

## Acceptance criteria
- [ ] Hydration test: a session with messages, edits and a marker yields the original messages plus one
      shake divider at the marker's position; a marker with `auto: true` maps to `reason: "threshold"`.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/pi/session-hydration.test.ts`; `npm run build:server`.
