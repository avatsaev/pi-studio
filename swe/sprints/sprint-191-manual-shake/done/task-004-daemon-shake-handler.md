# Task 004 — Daemon: `agent_shake_request` handler

- **Sprint:** sprints/sprint-191-manual-shake
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** server / agent
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-002

## Goal
Shake an idle agent on request: claim it, close its Pi process and wait for the exit, run
`shakeSession`, publish the divider, answer.

## Scope references
- `swe/features/context-shake.md` D2, § Manual shake (daemon), § Error handling and edge cases,
  § Limits, § Protocol (refusals)
- `packages/server/src/agent/slash-command-operations.ts` (`agent_compact_request` registration ~l.72,
  busy guards ~l.145-190)
- `packages/server/src/agent/agent-manager.ts` (`runExclusive`, `closeIdleSession` ~l.360-395)
- `packages/server/src/agent/agent-service.ts` (`appendStreamEvent`), `session-recorder.ts`
- `packages/server/src/daemon/bootstrap.ts`, `dev-bootstrap.ts` (handler registration, `contextShake`
  in `server_info.features`)

## What to build
- Register `agent_shake_request` in both bootstraps; advertise `contextShake` when the provider has
  `shakeSession`.
- Refuse `busy` while running/compacting or with a pending `agent_ui` dialog; `not_found`,
  `unsupported`, `not_shakeable`, `cap_exceeded` per the spec.
- Under the agent's exclusive claim: if a Pi process is attached, detach and close it and **await** its
  exit (not the background close the idle reaper uses), saving the resume handle; call
  `shakeSession`; on `shaken` append one `compaction` row (`method: "shake"`, `phase` started then
  completed, `tokensBefore`, estimated after, `regions`), status as during compaction (composer
  read-only, "Shaking context…"); on failure a `failed` row.
- The next prompt resumes lazily (`switch_session`), unchanged.

## Acceptance criteria
- [ ] Server test with the Pi provider over a fake transport: shaking an idle agent with a live process
      closes it before the file is written, answers `shaken`, and the next prompt resumes the same file.
- [ ] Running / compacting / pending dialog → `busy`, nothing written.
- [ ] `nothing_to_shake` writes no row.
- [ ] Dev daemon (mock) answers both outcomes end to end.

## Test / verification plan
- `npx vitest run packages/server/src/agent` (shake handler tests beside `compact-handler.test.ts`)
- `npm run build:server`; lint/fmt on changed files.
