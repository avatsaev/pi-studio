# Idle Pi processes — live results

What the live checks of idle closing proved on Linux with a real bundled Pi and a real model. Spec:
`swe/features/daemon-performance.md` § Part A, § Acceptance criteria and § TODO(verify) (items 2–5); sprint 165
(`swe/sprints/sprint-165-idle-pi-processes/`). Each run is dated; the newest is first. macOS and Windows were not run.

## 2026-12-07 — idle closing on a real Pi (sprint-165/task-003)

**Verdict.** Idle closing works end to end. Two idle agents lost their Pi process between 97 and 99 s after their turn
ended (period 1 minute, sweep every 60 s) with their status `idle` and no `agent_update` sent; the next prompt resumed
each from its session file (`turn_started` 224 ms after the request, 260 ms for a 10.6 MB session) and the model answered
from the old history. An agent with a pending dialog was kept for 6 min 30 s, an agent in a 292 s turn was kept to its
end, and both closed within two minutes of becoming idle. A `sleep 600 &` started through Pi's bash tool is **not** a
child of Pi once the tool call ends, so its agent closed after 1 minute, and the job **survived** the close of Pi and a
restart of the daemon. The workbench shows a closed agent exactly as it shows an agent after a daemon restart: no context
or token figures (`—`, `--`, `--`), the raw model id, a thinking menu with no current level. **Two findings for the
owner** (below): the thinking level stays unshown after a resume, and every poll of a closed agent's stats writes a `warn`
line.

### Setup

- Repository at `3697b51b`, the tree's `dist` as already built, daemon version 0.0.141,
  Node 24.22.2, bundled Pi 1.4.0, host Linux 7.0.14 x64. Models: `litellm.anthropic/global.anthropic.claude-sonnet-5-5`
  (the cheapest in the copied config; it also has `litellm.responses/azure_ai/gpt-6.1-sol` and opus).
- Throwaway `PI_STUDIO_HOME` and `PI_STUDIO_PI_HOME` under `mktemp -d`. Of the owner's Pi home only the `litellm` entry of
  `auth.json` and `models.json` (it holds only the two `litellm.*` providers, with their key) were copied; no
  `settings.json`, no sessions, no extensions. The key was never printed. Everything was deleted at the end.
- Production daemon, loopback only, nothing of the owner's daemon (`:6767`), `~/.pi-studio` or `~/.pi` touched:

  ```
  PI_STUDIO_HOME=$T/psh PI_STUDIO_PI_HOME=$T/pihome PI_STUDIO_LISTEN=127.0.0.1:17100 \
  PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES=1 PI_STUDIO_DEV_ALLOWED_ORIGINS=http://127.0.0.1:17101 \
  PI_STUDIO_UPDATE_AUTOCHECK=false node packages/server/dist/daemon/main.js
  ```

  The baseline extension sync ran at start (`rpiv-todo`, `pi-web-access`, `rpiv-ask-user-question`, 3 of 3 in 3.3 s), so
  the Pi processes carried the `core` pack. Ports 17100–17102 only.
- Drivers: 40-line Node scripts on `@av-pi-studio/client` (`createAgent`, `agent(id).send/waitForIdle/timeline.subscribe/
  timeline.fetch/sessionStats`, `listAgentUi`, `respondToUi`, `onAgentUpdate`) and `ps -eo pid,ppid,rss,args` for the
  daemon's descendants. Step 5: `npm run dev` of `packages/web-client` (vite on 17101, `/daemon-ws` proxy to 17100) in
  omp's headless browser. **That browser is WebKit, not Chromium.**

### Results

| # | Item | Result |
|---|---|---|
| 1 | Two agents, a turn each; processes and RSS; again after the period | **pass**: 2 processes → 0, statuses `idle`, no `agent_update` |
| 2 | Prompt to a closed agent: time to the first stream row; history intact | **pass**: first row (`user_message`) 1 ms, `turn_started` 224 ms (small) / 260 ms (10.6 MB), history intact |
| 3 | Background job (`sleep 600 &`) | not a child of Pi after the tool call; agent closed; **job survived** |
| 4 | Pending dialog; a turn in progress | **pass**: neither closed while pending / running; both closed after |
| 5 | Workbench: status bar, thinking menu of a closed agent | **observed**: same as after a daemon restart (finding 1) |
| 6 | Extra: `pgrep` missing from `PATH` | **pass**: never closed, one `warn` |
| 7 | Extra: `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES=0` | **pass**: nothing closed |

### 1 — Two agents, closed after the period

Two agents (`proj1`, `proj2`), each `createAgent` with an initial prompt "Reply with exactly the word: pongN" and
`waitForIdle` (turns 3.3 s and 1.5 s, both answered).

| Moment | Pi processes | RSS (MiB) |
|---|---|---|
| after both turns (t+0) | 2 | 451.2 and 147.8 (the 451.2 was transient) |
| t+4 s | 2 | 165.5 and 148.9 |
| later, idle (other samples in the run) | 2 | 126–131 each |
| after the period | **0** | — |

The daemon logged `closed the idle agent's pi process` for both at 22:00:46.98 and .987: **98.7 s** and **97.2 s** after
their turns ended (21:59:08.27 and 21:59:09.78). That is the period (60 s) plus the wait for the next 60 s sweep (the
sweeps ran at xx:46.98; the one at 21:59:46 found 39 s of idleness). `idleMinutes` in the line is the rounded idle time
(`2`). `list_agents` afterwards: both `idle`, titles intact. A client connected through the whole wait
(`onAgentUpdate`) received **no** `agent_update` push (a second run, 28 s, one agent closing: 0 pushes, statuses `idle`).

Every later cycle of the run closed at the next sweep after the period, 61–115 s after the turn.

### 2 — Prompt to a closed agent

`timeline.fetch` on the closed agent answered from the daemon's stored timeline (4 items) and started **no** process.
Then a subscribed `send`, timed from the request (`performance.now()` after `subscribe().ready`):

| Agent | Session file | Request ack | First stream row (`user_message`) | `turn_started` | first assistant row | turn done |
|---|---|---|---|---|---|---|
| 1, cold (closed) | 37 KB, 4 messages | 1 ms | 1 ms | **224 ms** | 1856 ms | 1860 ms |
| 2, cold (closed) | **10.6 MB**, 6010 entries | 1 ms | 1 ms | **260 ms** | 1883 ms | 1888 ms |
| 2, warm (same process) | — | 1 ms | 1 ms | 4 ms | 1700 ms | 1702 ms |

- The first stream row is the daemon's own `user_message`, recorded before the process exists, so it says nothing about
  the resume; the resume shows in `turn_started` (Pi spawned, session loaded, `prompt` accepted): ~220–260 ms cold against
  4 ms warm. The model's first token (1.7–1.9 s) is the same cold and warm.
- Large session: the file of agent 2 was grown while it was closed to 10 625 933 bytes / 6010 lines (3000 synthetic
  user/assistant pairs of ~2 KB, then a `compaction` entry so the model context stays small; the owner's real file in the
  planning measurement was 14.7 MB / 6016 entries). The resumed Pi read all of it: `sessionStats` answered
  `userMessages 3004, assistantMessages 3004, totalMessages 6010`, context 14 347 tokens, and its RSS was 186.6 MiB against
  156.5 MiB for the small one. The extra resume cost of a 10.6 MB file is about 35 ms.
- History intact: the turn on agent 1 answered "What single word did you reply with to my first message?" with `pong1`;
  the timeline after three turns held 12 items in order (seq 0–11) under the same `timelineId`, and the session file got
  the new messages chained to the old tail.

### 3 — A background job started through the bash tool

Agent `proj3`: "Use your bash tool to run exactly this command and nothing else: `sleep 600 &`", then reply `started`
(the shell call `completed`, the turn finished in 3.3 s).

- Once the tool call ended, `ps` showed the job as `sleep 600` with **PPid 317** (`systemd --user`), its own session and
  process group (`pgid = sid = 704781`), cwd the project. It was **not a child of Pi**: the daemon's descendants were the
  Pi processes only (4 s after the turn, and every 4 s after). Pi's bash tool starts its shell detached; the shell exits and
  the job is reparented.
- So `pgrep -P <pi>` finds nothing and the agent was **closed** like any idle agent, 1 minute after its turn
  (22:02:46.99, `idleMinutes: 1`).
- The job **survived the close of Pi**: still the same pid (704782) at 22:04, 22:09 (7 min 5 s old), and after the daemon
  was stopped with SIGTERM and started again at 22:09:59. It was gone at 22:15 (its 600 s had run out at 22:11:44).
  The audit's claim that a background job dies with its Pi process is not what happens here: a job that is no longer a
  child of Pi (what Pi's bash tool makes of `cmd &`) outlives it. A job that stays a child of Pi (an extension that spawns
  and keeps a helper, an MCP server) makes `pgrep -P` answer 0 and the agent is kept (task 001's real-process test).
  Not run: an extension that keeps such a child on an idle agent.
- Not tested here: whether such a job survives a process-group kill of Pi (the daemon's `close()` signals Pi only).

### 4 — A pending dialog, and a turn in progress

`proj4`: "Use the ask_user_question tool …" (rpiv-ask-user-question); `proj5`: "Write a numbered list from 1 to 1000 …"
(the model split it into tool calls and file writes). Both started at 22:01:42, the period is 1 minute.

- The dialog (`listAgentUi`: one pending `select`, created 22:01:44.329) stayed pending until it was answered at
  22:08:14 (**6 min 30 s**, 6 sweeps). The agent's status stayed `running` and its Pi process (126.7 MiB) alive the
  whole time. The agent closed **91 s after the answer** (22:09:46.99, `idleMinutes: 2`).
- The long turn lasted **292 s** (`turn finished`, `durationMs 292013`; the 4 sweeps inside it found a claim and a
  `running` status). It was closed at the sweep 73 s after it finished (22:07:46).
- Both rules were tested through the status (`running`): the dialog-specific rule (a pending dialog on an agent whose
  status is `idle`) could not be made on a real extension in this run; it has unit tests (`idle-session-reaper.test.ts`).

### 5 — The workbench with a closed agent (headless WebKit)

Closed agents `proj3`, `proj5`, compared with a live agent (`proj5` while its turn ran):

| | Live agent | Closed agent |
|---|---|---|
| status bar, right | context bar `9%`, `105.2k` tokens, `$0.0000` | `—`, `--`, `--` (an empty bar) |
| model picker | `Claude Sonnet 5.5 (Bedrock Molagent) (globa…)` | the raw id `litellm.anthropic/global.anthropic.claude-sonnet-5-5` |
| thinking button | `medium` | `Thinking` (no level) |
| thinking menu | `off, minimal, low, medium, high` with a check on `medium` | all seven `off … max`, no check |
| composer | steer / stop (running) | normal send |

- Opening a closed agent's tab started **no** process (daemon descendants unchanged).
- The same screen after stopping and starting the daemon (the agent has no process after a restart): identical — `—`,
  `--`, `--`, raw model id, `Thinking`, seven levels, no check. **A closed agent looks like an agent after a restart.**
- A prompt typed in the composer of the closed agent resumed it: the answer arrived, the bar filled (`11%`, `285.6k`,
  `$0.0000`) and the model picker showed the model's name. The thinking button stayed `Thinking` with the menu now at the
  model's five levels and no check (finding 1).
- Why: `list_agents` takes the model and level from the live session (`session.getRuntimeInfo()`) and falls back to the
  record's config (`bootstrap.ts:552`); a closed agent has no session, and `agent_thinking_levels_request` and
  `agent_session_stats_request` answer `rpc_error` ("agent … has no live session"), for which the menu falls back to the
  full ladder (`thinking-level-source.ts`).

### 6 — Extra: no `pgrep`

A second daemon (`PATH` holding only `node` and `bash`, port 17102, extension sync off), one agent, turn done 22:12:31:
at the first sweep after the period the daemon logged once `cannot tell whether a pi process has child processes; such
processes are never closed for idleness` (`reason: "pgrep could not run: spawn pgrep ENOENT"`); 165 s after the turn the
Pi process was still there (124.6 MiB) and **nothing** had been closed. The `debian:bookworm-slim` image of
`docker/daemon.Dockerfile` installs `procps`; a bare Linux host or container without it behaves like this run.

### 7 — Extra: period 0

A fresh throwaway daemon (port 17103, same recipe, `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES=0`, extension sync off), one agent,
turn done 22:18:30. 190 s later (3 sweeps would have closed it with period 1) its Pi process was still there,
`sessionStats` answered, and the log held no `closed the idle` line. The `config.json` key `agents.idleTimeoutMinutes: 0`
is covered by `daemon-config.test.ts` and `idle-sessions-e2e.test.ts`, not run live.

### Findings

1. **After a resume the thinking level is not shown (owner).** The agent's record has no level (the session file holds
   `thinking_level_change: medium`), and after the resume the label stays `Thinking` with no menu entry checked even
   though the session is live again and the menu lists the model's levels. [INFERENCE: the workbench takes the level from
   `list_agents` / `agent_update`, and no update that carries it follows the resume.] The same holds after a daemon
   restart today, so it is not a regression of this sprint, but idle closing makes it routine: every agent idle for 20
   minutes shows it. Fix idea: announce the level when a session is resumed, or persist it in the record.
2. **A closed agent's open tab writes a `warn` per poll (owner).** The status bar polls `agent_session_stats_request`
   every ~12 s and the thinking menu asks `agent_thinking_levels_request`; both are answered `rpc_error` and logged by
   the daemon as `rpc handler error` at `warn` (14 lines in the 6 minutes one tab was open). Same after a restart today. A
   closed agent being a normal state, the answer wants to be quiet (or not logged), and the status bar could show the
   figures it had.
3. The closing line's `idleMinutes` is rounded (`2` for 97 s, `1` for 61 s); a process closes between the period and
   the period plus one minute. Both as specified (A1/A2, 60 s sweep); noted so the number in the log is not read as exact.

### Not run

macOS, Windows (the check answers "cannot tell" and never closes there; `pgrep -P` exists on macOS: read, not run).
An extension that keeps a child process on an idle agent. The single binary. [INFERENCE: the container of the binary checks (`debian:bookworm-slim`, no `ps`) has no `pgrep`
either, so a binary there would not close, as in item 6.] The config-file key set to `0` (unit and e2e tests cover it).
