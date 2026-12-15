# Task 004 — Built-in Pi extension `maintenance.ts`: auto shake, summary, threshold governance

- **Sprint:** sprints/sprint-192-auto-maintenance-settings
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** server / Pi built-in extensions
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-003, sprint-190/task-003, sprint-190/task-004, sprint-190/task-005

## Goal
Every agent session runs automatic maintenance per the Context settings: shake at the turn that crosses
the trigger, summarize if shake does not reach the recovery band, and hold back Pi's threshold
compaction when Pi Studio's trigger is not met or Auto-Compact is off.

## Scope references
- `swe/features/context-shake.md` D8, D11, § Automatic maintenance (pseudocode and rules), § Ground
  truth P2 (mid-run threshold checks) and task-001's P3–P5, § Limits
- `packages/server/src/agent/providers/pi/builtin-extensions/figures.ts` (pattern), `paths.ts`
- `packages/server/src/agent/providers/pi/agent.ts` (`-e` loading ~l.812, spawn env), `agent/figure-store.ts`
  (env pattern), `scripts/build-binary.mjs`

## What to build
- `maintenance.ts` (self-contained, imports only `node:`, Pi, and `./shake/*`):
  - Settings from `PI_STUDIO_CONTEXT_SETTINGS`, re-read on mtime change; missing → defaults; unreadable
    → keep last good, log once.
  - `trigger` = token limit, else percent × window, else window − Pi reserve; `recoveryBand = 0.8 × trigger`.
  - `turn_end` (completed): over the trigger and shake in the order → `planShake(AUTO_PRESET, target
    recoveryBand)`; saving ≥ 4,000 → write the spill (`PI_STUDIO_SHAKE_DIR`) then return the drafts
    plus a `pi-studio-shake` marker (`auto: true`); still over the band → summarize per task-001's
    answer (Pi's own threshold compaction, or `ctx.compact()` at `agent_settled`).
  - `session_before_compact`: cancel `threshold` when disabled or under Pi Studio's trigger; never
    touch `overflow` or `manual`.
  - Spill cap hit → skip, log once per process.
- Load it with `-e` beside `figures.js` (not in the model-list process); pass `PI_STUDIO_SHAKE_DIR` and
  `PI_STUDIO_CONTEXT_SETTINGS`; binary build copies `maintenance.js`.

## Acceptance criteria
- [ ] Unit tests of the trigger math (Default / percent / token limit precedence; limit above the
      window never triggers) and the cancel decision.
- [ ] Harness-style integration test (fake provider, real Pi): over the trigger → edits + marker and no
      Pi compaction when under the band; still over → exactly one summary; Auto-Compact off → nothing,
      overflow still recovers; "Summarize only" → no shake; trigger below Pi's point → shake earlier;
      above → Pi's threshold compaction held back until Pi Studio's trigger.
- [ ] A settings change applies at the next turn of a running process.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/pi/builtin-extensions`
- `npm run build:server`; `npm run build:binary` + `npm run test:binary` (host target).
