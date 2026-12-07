# Task 001 — A provider session can say whether it has child processes

- **Sprint:** sprints/sprint-165-idle-pi-processes
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (agent providers)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The daemon can ask a live agent session whether its runtime has child processes, and the Pi provider
answers from the operating system.

## Context / why
Owner decision O2: an agent whose Pi process has child processes (a stdio MCP server, a helper an
extension started) is never closed for idleness. The planning probe showed that an idle Pi with an empty
agent directory has no child. Whether that holds with the curated packs decides if the sprint is worth
building, so this task probes it first.

## Scope references
- `swe/features/daemon-performance.md` § A3, A4, § TODO(verify) first item
- `packages/server/src/agent/provider-contract.ts` (`AgentSession`)
- `packages/server/src/agent/providers/pi/rpc-transport.ts` (`PiRpcTransport`, `createProcessTransport`:
  the child is local to the factory, its pid is only logged)
- `packages/server/src/agent/providers/pi/agent.ts` (`PiAgentSession`)
- `packages/server/src/agent/providers/mock/mock-provider.ts`
- `packages/server/src/extensions/curated-packs.ts` (what `core` and `science` install)

## What to build
- **Probe first.** In a throwaway `PI_STUDIO_HOME` and Pi home (never the owner's), install the `core`
  pack, start the bundled `pi --mode rpc`, wait until it is idle and list its child processes
  (`pgrep -P <pid> -l`). Repeat with `science`. Record the result in the summary. If an idle Pi has a
  child with `core` alone, stop and move this task to `blocked/` with the finding: O2 would close nothing.
- `PiRpcTransport.pid: number | undefined` (the spawned process; `undefined` when the spawn failed).
- `AgentSession.hasChildProcesses?(): Promise<boolean>` on the contract, documented as in § A3.
- `PiAgentSession.hasChildProcesses()`: `pgrep -P <pid>` through `execFile`; exit 0 → `true`, exit 1 →
  `false`, anything else (no `pgrep`, another exit code, no pid, `win32`) → `true`, with one warn line per
  daemon process naming the reason. Injectable runner so tests need no real process.
- Mock provider: `hasChildProcesses()` answers `false`.

## Out of scope
The idle clock and the closing (task-002). Any other use of the pid.

## Acceptance criteria
- [ ] The summary states, for `core` and for `science`, which child processes an idle Pi has.
- [ ] Given a runner that exits 0, 1, 2 or fails to start, `hasChildProcesses` answers `true`, `false`,
      `true`, `true`, and the "cannot check" cases log once.
- [ ] Given a real process that started `sleep`, `hasChildProcesses` on a transport for it answers `true`,
      and `false` once the child has exited (Linux).

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers`
- `npm run build:server`
- `npx oxlint` and `npx oxfmt --check` on the changed files

## Notes
`tree-kill` (already a dependency) walks children with `pgrep -P` on macOS and `ps --ppid` on Linux;
`pgrep -P` exists on both, so one command is enough. Fake transports in tests have no pid: they answer
`true` and are therefore never closed, which is the safe default.
