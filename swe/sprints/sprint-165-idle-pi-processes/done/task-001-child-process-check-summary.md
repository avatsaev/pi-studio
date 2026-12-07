# Task 001 — A provider session can say whether it has child processes — Summary

- **Sprint:** sprints/sprint-165-idle-pi-processes
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
- `PiRpcTransport.pid?: number` (the spawned process; `undefined` when the spawn failed or for a fake).
- `AgentSession.hasChildProcesses?(): Promise<boolean>` on the provider contract (documented per spec § A3).
- `providers/pi/child-processes.ts`: `createChildProcessCheck({ run, platform, logger, warned })`. `pgrep -P <pid>`
  through `execFile`: exit 0 → `true`, exit 1 → `false`; any other status, a runner that cannot start, no pid
  or `win32` → `true`, with one warn line per daemon (`{ reason }`) through a shared `WarnOnce` flag.
- `PiAgentClient` builds the check (`PiClientDeps.pgrep` injects the runner) and hands it to every
  `PiAgentSession`; `PiAgentSession.hasChildProcesses()` asks about `transport.pid`.
- Mock session: `hasChildProcesses()` answers `false`.

## Probe (acceptance 1): child processes of an idle Pi
Throwaway dirs under `mktemp -d` (`PI_CODING_AGENT_DIR` / `PI_CODING_AGENT_SESSION_DIR` inside it; the owner's
`~/.pi` and `~/.pi-studio` untouched). Packs installed with the bundled CLI
(`node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js`, 1.4.0) `install <source>` for each curated
source; then `cli.js --mode rpc` spawned from a Node script, `get_state` + `get_commands` answered, 20 s idle,
`pgrep -P <pid> -l`:

| Pack | Installed sources | Extension commands loaded | Child processes of idle Pi | RSS |
|---|---|---|---|---|
| `core` | rpiv-todo, pi-web-access, rpiv-ask-user-question | 7 | **none** (`pgrep` exit 1) | 112 MB |
| `science` (core + pi-molagent) | the three above + `git:github.com/avatsaev/pi-molagent` | 13 | **none** (`pgrep` exit 1) | 147 MB |

O2 closes idle agents with the curated packs; the sprint stands.

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/agent/providers/pi/child-processes.ts` | created |
| `packages/server/src/agent/providers/pi/child-processes.test.ts` | created |
| `packages/server/src/agent/providers/pi/rpc-transport.ts` | `pid` on the interface and the process transport |
| `packages/server/src/agent/providers/pi/agent.ts` | `PiClientDeps.pgrep`, `PiAgentSession.hasChildProcesses` |
| `packages/server/src/agent/provider-contract.ts` | `AgentSession.hasChildProcesses?` |
| `packages/server/src/agent/providers/mock/mock-provider.ts` | `hasChildProcesses()` → `false` |

## How it satisfies the scope
Spec § A3, A4. Deviation: `pid` is optional (`pid?: number`) rather than a required `number | undefined`, so the
many existing fake transports in tests keep compiling and answer `true` (never closed) as the task notes.

## Build & test results
```
$ npx vitest run packages/server/src/agent/providers
Test Files  14 passed (14) / Tests  267 passed (267)
$ npx oxlint <changed files>; npx oxfmt <changed files>   # clean
$ npm run build:server
only errors: packages/server/src/daemon/relay-sessions.ts(125) and ws/ws-server.ts(212): 'agentStreams' no longer in
the protocol hello (sprint 166's in-flight protocol change, files not owned here); none in this task's files.
```

## Acceptance criteria
- [x] Summary states `core` and `science` idle children: none for both (table above).
- [x] Runner exit 0/1/2/fails → true/false/true/true; "cannot check" logs once (`child-processes.test.ts`).
- [x] Real process that started `sleep`: `true`, then `false` after the child exits (Linux; `child-processes.test.ts`).

## Follow-ups / TODO(verify)
- The warn-once flag is module-level, so it is once per daemon process, not per `PiAgentClient`.
