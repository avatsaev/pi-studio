# Task 003 — Live check of idle closing, and the documents — Summary

- **Sprint:** sprints/sprint-165-idle-pi-processes
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
A live run of the production daemon with a real bundled Pi (1.4.0) and a real model (`litellm.anthropic/
global.anthropic.claude-sonnet-5-5`) on a throwaway `PI_STUDIO_HOME` / `PI_STUDIO_PI_HOME` (only the `litellm` `auth.json`
entry and `models.json` copied, loopback ports 17100–17103, period 1 minute), driven by `@av-pi-studio/client` scripts and the
workbench (`packages/web-client` vite, headless WebKit). Results with numbers and commands:
`packages/server/docs/idle-processes-live-results.md`. No code changed. Documents and spec Part A updated.

Headline numbers:

| Item | Result |
|---|---|
| 2 agents, a turn each; Pi processes after the period | 2 (126–165 MiB each idle) → **0**, closed 97.2 s and 98.7 s after the turns, status `idle`, **0** `agent_update` pushes |
| Prompt to a closed agent | `user_message` row 1 ms; `turn_started` **224 ms** (37 KB session), **260 ms** (10.6 MB / 6010 entries), 4 ms warm; history intact |
| `sleep 600 &` through the bash tool | job reparented to `systemd --user` (PPid 317, own session), **not** a child of Pi; agent closed after 61.6 s; **job survived** the close and a daemon restart |
| Pending dialog; long turn | dialog pending **6 min 30 s**, 292 s turn: neither closed; closed 91 s / 73 s after they went idle |
| Workbench, closed agent | status bar `—`/`--`/`--`, raw model id, thinking button `Thinking`, 7 levels, none marked: identical to an agent after a daemon restart |
| No `pgrep` on `PATH` | nothing closed in 165 s, one `warn` |
| `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES=0` | nothing closed in 190 s |

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/docs/idle-processes-live-results.md` | created (dated 2026-12-07) |
| `swe/features/daemon-performance.md` | Part A status note; Part A criteria ticked with the live numbers; TODO(verify) items 2–5 answered |
| `README.md`, `fern/pages/configuration/daemon.mdx` | config row (`PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES`, default 20) and a paragraph: closing rule, what is lost, closed = restart |
| `AGENTS.md` | "Idle Pi processes" paragraph in § Agent provider model (the config-table row existed) |
| `packages/server/AGENTS.md`, `packages/server/README.md` | live findings (bash-tool job, no `pgrep`, closed agent's RPCs), env var, sweep granularity, what is lost |
| `swe/architecture/agent-lifecycle.md` | `idle` meaning and an "Idle closing" bullet |
| `swe/architecture/config.md` | `agents.idleTimeoutMinutes` in the config shape (task 002 follow-up) |

## How it satisfies the scope
Spec § Part A and § TODO(verify) items 2–5; `gateNotes.liveChecks` (ports, no owner state). Deviations: the browser of this
environment is headless **WebKit**, not Chromium. Two checks added beyond the task: no `pgrep`, and period 0. Large-session
resume used a session file grown to 10.6 MB with 3000 synthetic message pairs and a `compaction` entry (the owner's
real files could not be copied); the resumed Pi read all of it (`totalMessages 6010`).

## Build & test results
```
No code changed; no build or test run (live checks only). Throwaway dirs deleted, every started process stopped
(ps | grep live165 → empty).
```

## Acceptance criteria
- [x] The results file holds the observations of steps 1–5 with numbers (plus 6, 7).
- [x] Every document in the list names the key, the variable and the default 20 (root `README.md`, root `AGENTS.md`,
      `packages/server/AGENTS.md`, `packages/server/README.md`, the Fern daemon page, `agent-lifecycle.md`).
- [x] The spec's Part A criteria are ticked, with the live evidence and where only tests cover a part (compacting, a real
      Pi child process; the config-file `0`).

## Follow-ups / TODO(verify)
Findings for the owner (details in the results file):
1. After a resume (idle or restart) the workbench never shows the agent's thinking level: label `Thinking`, no menu entry
   marked, although the session is live again. Same after a daemon restart today; idle closing makes it routine.
2. A closed agent's active tab polls `agent_session_stats_request` (every ~12 s) and `agent_thinking_levels_request`; each
   is answered `rpc_error` ("has no live session") and logged at `warn` (`rpc handler error`): 14 lines in 6 minutes for one tab.
3. Not run: macOS, Windows, an extension that keeps a child process on an idle agent, the single binary (a host without
   `pgrep` — probably the binary's `debian:bookworm-slim` test container — would close nothing).
`swe/features/daemon-performance.md`'s top status line still says "specified, not built" (orchestrator-owned).
