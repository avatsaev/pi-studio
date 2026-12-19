# Task 003 — Reaper ignores the agent's own stdio MCP servers

- **Sprint:** sprints/sprint-203-mcp-servers-agents
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (agent, reaper)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-002, sprint-202/task-001

## Goal
An idle Pi process whose only children are its enabled stdio MCP servers is closed by the idle reaper; any other child
still keeps it (D16, D26, P5).

## Context / why
Pi starts every enabled stdio server in every Pi process; with today's `pgrep -P` rule one global stdio server keeps
every idle agent alive forever. npx/uvx/shebang servers show up as `node …/npx-cli.js …` or `python3 /path …`, hence
the argv-tail rule. Depends on task-001 and task-002 only because they edit the same files (`provider-contract.ts`,
`providers/pi/agent.ts`, `daemon/bootstrap.ts`).

## Scope references
- `swe/features/mcp-servers.md` § Reaper (pseudocode), § Error handling (reaper rows), D16, D26, P5
- `swe/features/daemon-performance.md` § A3/A4 (planned-change note)
- `packages/server/src/agent/provider-contract.ts:329` (`hasChildProcesses`)
- `packages/server/src/agent/idle-session-reaper.ts:87-88` (+ `.test.ts`)
- `packages/server/src/agent/providers/pi/child-processes.ts` (+ `.test.ts`), `providers/pi/agent.ts:101,601`
- `packages/server/src/agent/providers/mock/mock-provider.ts`
- `packages/server/src/mcp/mcp-config.ts` (`enabledStdioEntries`)

## What to build
- Clean cutover: `hasChildProcesses` → `hasBlockingChildProcesses` in the contract, reaper, Pi and mock providers,
  tests (no alias).
- `child-processes.ts`: direct children with argv — Linux `pgrep -P <pid>` + `/proc/<child>/cmdline` (NUL-split);
  macOS `ps -A -o pid=,ppid=,args=` filtered by ppid, argv split on spaces; Windows answers `true`. Any read failure →
  `true`.
- Pure `matchesMcpEntry(argv, entry, home)` per spec (`~/` expansion; empty `args` → basename of `argv[0]` equals
  basename of `command`; else argv ends with `args` and an earlier element's basename starts with the command's
  basename; macOS compares space-joined strings).
- The Pi provider receives `enabledStdioEntries` through an injected getter (provider options from `bootstrap.ts`);
  `agent/` never imports `mcp/`.
- Update `daemon-performance.md` § A4: replace the planned-change note with the built rule.

## Acceptance criteria
- [ ] Matcher tests: `npx -y @scope/server --flag` vs `node /…/npx-cli.js -y @scope/server --flag`; `uvx mcp-x` vs
      `/…/python3 /…/mcp-x`; `docker run -i img` vs `docker run -i img`; shebang script; empty args; a bash child
      (`bash -c …`) and a different server do not match.
- [ ] Reaper tests: only matching children → closed; one extra child → kept; argv unreadable → kept.
- [ ] `grep -rn "hasChildProcesses" packages/server/src` finds nothing.

## Test / verification plan
- `npx tsc -b packages/server`, `npx vitest run packages/server/src/agent/idle-session-reaper.test.ts packages/server/src/agent/providers/pi/child-processes.test.ts`.
  The live check on real servers (T3) is s205/t002.
