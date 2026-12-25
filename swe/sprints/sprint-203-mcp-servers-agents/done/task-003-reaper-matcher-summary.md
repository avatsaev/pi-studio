# Task 003 — summary: the reaper ignores the agent's own stdio MCP servers

Built 2026-12-26. `hasChildProcesses` is gone: the provider contract member is now
`hasBlockingChildProcesses?(): Promise<boolean>` (clean cutover, no alias), and the Pi provider's
answer ignores the direct children that are the session's own enabled stdio MCP servers
(`swe/features/mcp-servers.md` § Reaper, D16/D26; `swe/features/daemon-performance.md` § A3/A4).

- **`providers/pi/child-processes.ts`** (rewritten): `directChildren` with argv — Linux
  `pgrep -P <pid>` for the pids + `/proc/<child>/cmdline` (NUL-split) for the argv; macOS
  `ps -A -o pid=,ppid=,args=` filtered by ppid, argv split on spaces; Windows answers `true`; any
  read failure (no `pgrep`/`ps`, other exit status, unreadable argv, unreadable entries) answers
  `true` with the same one-warn-per-daemon as before. Pure `matchesMcpEntry(argv, entry, home)`
  implements the D26 argv-tail rule (`~/` expansion; empty `args` → `basename(argv[0]) ==
  basename(command)`; else the argv ends with the args and an earlier element's basename starts with
  the command's basename; on macOS the tail is also compared as space-joined strings). One
  documented accommodation: `uvx mcp-x` execs into `python3 /…/mcp-x`, where no trace of `uvx`
  remains in the argv — that shape matches through the entry's first arg (basename of the running
  script) **plus** a Python-interpreter guard on the element before it, so `bash -c …` and `tail -f …`
  children still need the command guard (see the deviation note in the task result).
  `createBlockingChildProcessCheck` keeps the old boolean rule whenever no entries exist.
- **Injection**: `PiClientDeps.enabledStdioEntries` / `ProviderClientDeps.enabledStdioEntries`; the
  production `bootstrap.ts` passes `() => enabledStdioEntries(mcpConfigPath)` (the same
  `<agentDir>/mcp.json` the reload tracker reads, cached by fingerprint in `mcp/mcp-config.ts`).
  `agent/` never imports `mcp/` — the entries are consumed structurally (`StdioEntryLike`).
- **Reaper** (`idle-session-reaper.ts`) asks `hasBlockingChildProcesses`; mock provider answers
  `false`. `swe/features/daemon-performance.md` § A3/A4 updated: the planned-change note replaced by
  the built rule.
- **Pi source facts** recorded in `packages/server/docs/mcp-servers-live-results.md` (§ "Reaper
  matcher — source facts"): `dist/extensions/mcp/runtime.js` spawns each enabled stdio entry as a
  direct child with `expandHome(command)` + expanded args, so the matcher's expansion mirrors Pi's.
  The live matcher check (T3) stays with sprint-205/task-002.

Tests: `child-processes.test.ts` (26 — every matcher pair of the task's criteria, Linux/macOS
parsers, real-process checks, the session-level member), `idle-session-reaper.test.ts` (20 — only
matching children → closed, one extra child → kept, unreadable argv → kept, wired through the real
check).
