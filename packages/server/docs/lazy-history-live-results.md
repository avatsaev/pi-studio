# Lazy history — live results

What the live checks of lazy history proved on Linux with a real bundled Pi, five real agents and a 13 MB
conversation, measured against the code from before sprint 165. Spec: `swe/features/daemon-performance.md`
§ Measurements, § Part C, § Acceptance criteria (Part C) and § TODO(verify); sprint 167
(`swe/sprints/sprint-167-lazy-history/`). Each run is dated; the newest is first. macOS and Windows were not run.

## 2026-12-07 — connect, open, scroll, memory and the binary, before and after (sprint-167/task-006)

**Verdict.** The three optimisations hold together on a real Pi. **Connecting** a workbench to a daemon with five
conversations (one of 13.2 MB) went from 68 requests (50 of them timeline fetches) and 12.39 MB received to 22
requests (none a fetch) and 26 KB; the sidebar was complete in 23–28 ms instead of 277–293 ms. **The daemon's event
loop** stopped for at most 19.2 ms in every step that reads the big session file (35.5 ms at connect before, 31.5 ms
at the open, 30.1 ms at the end of a turn); the criterion is 25 ms. **Opening** the big conversation loads 100 items
(127 KB) in 165 ms; reaching its first message takes 90 more page requests and 4.6 s (instant before, because
everything was already loaded). **Memory** with all five conversations open is the same (234.7 MiB resident for both
daemons, plus five Pi processes); after the tabs close, the new daemon closes the five Pi processes after about a
minute, evicts the five timelines 11 minutes after its Pi sessions closed (heap 55.3 → 42.1 MB, back to its startup
size) and rests at 157.7 MiB; the old daemon keeps five Pi processes (115–135 MiB each) and 53 MB of timelines for as
long as it runs. The single binary opens the same conversation from its session file in 207 ms. `cargo xtask ci`
passed. **Three things worse than planned or than before, below:** the first read after a daemon start (or 30 s
without work) pays about 300 ms for the worker's start, so the first conversation of a connect is visible about 55 ms
*later* than before (665 ms vs 610 ms); the idle daemon's resident memory rests 25 MiB above the old daemon's; and a
failed session whose tab was never opened has no reason line in the sidebar. The desktop window was not run (no
display).

### Setup

- Repository at `3697b51b` plus uncommitted documentation edits, version 0.0.141 in all
  eight lockstep packages, Node 24.22.2, bundled Pi 1.4.0, host Linux 7.0.14 x64. The baseline is commit
  `c94b37e1` (before sprint 165, version 0.0.137) in `git worktree add --detach /tmp/s167-base c94b37e1` with
  `npm run build:protocol && build:relay && build:server && build:client` run there (`node_modules` copied from
  the main checkout; its `@av-pi-studio/*` links are relative, so they point at the worktree). Both workbenches
  ran from source under `vite` (the `npm run dev` of `packages/web-client`, `/daemon-ws` proxy), in omp's headless
  browser. **That browser is WebKit, not Chromium, and the dev build runs React StrictMode**, which is why the
  new connect shows `subscribe, unsubscribe, subscribe` for its one open tab (2 subscribe requests, 3 messages).
- Throwaway `PI_STUDIO_HOME` and `PI_STUDIO_PI_HOME` under `/tmp/s167-live/` (one copy of a seed per run, so a run
  never starts from another's state). Of the owner's Pi home only the `litellm` entry of `auth.json` and the
  `litellm.anthropic` provider of `models.json` with one model, `global.anthropic.claude-haiku-4-5-20251001-v1:0`
  (the cheapest in the copied config), were copied; the key was never printed. Packs and extension sync were off
  (`PI_STUDIO_EXTENSIONS_AUTOSYNC=false`), so a Pi process carries no extension. Loopback only, ports 17310–17325;
  nothing of the owner's daemon (`:6767`), `~/.pi-studio` or `~/.pi` was touched. Everything under `/tmp/s167-live/`
  and the worktree was deleted at the end.
- The seed: five real agents (`proj-1` … `proj-5`, one short real turn each, `proj-2` … `proj-5` three turns with a
  `bash` call), made through the CLI against a throwaway daemon. **The large conversation is synthetic:** `proj-1`'s
  real Pi session file was extended with 1,500 rounds (user message, reasoning, a `bash` tool call with a 40-line
  result, a 1.4 KB answer) through Pi's own `SessionManager.appendMessage`, then a compaction entry and one more
  exchange (so a real prompt on it still fits the model's context). Result: **13,220,144 bytes, 6,011 entries, 9,013
  projected items, 10,513 timeline rows** (the planning file: 14.7 MB, 6,016 entries). Building it by feeding Pi a
  large tool output would have cost real tokens and minutes; the file is what Pi writes, the model was not asked to
  produce it. Its first and last exchanges are real.
- Daemon: `node --expose-gc --import <probe> packages/server/dist/daemon/main.js` with
  `PI_STUDIO_LISTEN=127.0.0.1:<port>`, `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES=1` (new tree only; the old code has no
  such setting), `PI_STUDIO_DEV_ALLOWED_ORIGINS=http://127.0.0.1:<vite port>`, debug log level on the new tree.
  `<probe>` is a 20-line preload (not committed) that starts `monitorEventLoopDelay({ resolution: 1 })` and, on
  `SIGUSR2`, appends the histogram (max, p99), `process.memoryUsage()` before and after `gc()`, and resets. The max
  includes the 1 ms timer resolution. Resident sizes of the daemon and its Pi children come from `/proc/<pid>/status`.
- Page measurements: a 25-line init script that wraps `WebSocket` (frames, bytes and types in both directions, with
  `performance.now()`), watches the DOM for a text (`MutationObserver`) and a 10 ms heartbeat that records gaps over 60
  ms (the main thread's stalls). Times are from the `hello` the page sent. The browser's storage was cleared before each
  connect, so the workbench restores from the daemon only. Page-less runs use the SDK of each tree
  (`/tmp/s167-live/open-probe.mjs`, `bp/base-connect-probe.mjs`: not committed) with a tiny RPC every 2 ms to see a
  daemon stall as a round-trip.

### Results

| # | Item | Result |
|---|---|---|
| 1 | Connect: requests, bytes, time to a complete sidebar | **pass**: 22 requests (0 fetches) vs 68 (50), 26 KB vs 12.39 MB, sidebar 23–28 ms vs 277–293 ms; first conversation visible 665 ms vs 610 ms (worse, see 1) |
| 2 | Open the large conversation; scroll to its first message | **pass**: 100 items, first paint 165 ms; first message after 90 page requests, 4.6 s (before: 83 ms, 0 requests, everything loaded at connect) |
| 3 | Event-loop delay: open after a restart; end of a turn | **pass**: at most 19.2 ms (63 ms planned, before 31.5–38.2 ms); end of a turn 4.5 ms (before 30.1 ms) |
| 4 | Memory, five conversations opened once, then 10 idle minutes | **pass with a finding**: Pi processes 5 → 0 after about 1 min, timelines evicted 11 min after the Pi sessions closed (heap −13 MB); resident 234.7 → 157.7 MiB (old: 234.7 → 132.7 MiB, plus 5 Pi processes) |
| 5 | Reconnect | **pass**: 16 requests (0 fetches), 7.3 KB vs 63 requests (50 fetches), 12.39 MB |
| 6 | Single binary, the same open | **pass**: 207 ms, 100 items, all 9,013 reachable by paging in 254 ms |
| 7 | Desktop: `cargo xtask ci`; the window | CI **pass** (8 steps); window **not run** (no display, no Xvfb) |
| 8 | `web-client` looks unchanged | **pass**: 110 of 1,260,000 pixels differ, all in the header's version and port text; one visible difference, the loading row; one finding (failed-session reason) |

### 1 — Connect

Five agents, fresh browser storage, a daemon freshly started for each run (the worker's cold start is part of the
new numbers). Three runs each; the old workbench restores the newest conversation (`proj-5`) as its open tab and
fetches all five; the new one restores the same tab and loads only it.

| | Before (`c94b37e1`) | After | Planned |
|---|---|---|---|
| Requests sent at connect | 68 (50 × `fetch_agent_timeline_request`) | 22 (0 fetches; 2 × `agent_stream_subscribe_request` + 1 unsubscribe for the one open tab, a dev StrictMode pair) | one `list_agents_request` and no timeline request for an agent with no open tab |
| Bytes received | 12,393,154 (12.4 MB, 9,056 items, 12.38 MB of them timeline pages) | 26,141 (25,810 in one run), two subscribe answers of 3,481 bytes (the tab's 13 items, a StrictMode pair) | — |
| Sidebar complete (5 workspaces visible), from `hello` | 293 / 277 / 287 ms | 28 / 23 / 27 ms | — |
| Last timeline frame | 299 / 283 / 292 ms | 638 / 634 / 628 ms (the one subscribe answer) | — |
| First conversation's text on screen | 619 / 599 / 610 ms | 671 / 667 / 663 ms | — |
| Main thread: longest stall over 60 ms | 129 / 139 / 139 ms (parsing 12.4 MB) | none | — |
| Daemon event-loop max | 35.5 / 35.9 / 33.1 ms | 5.1 / 5.5 / 5.8 ms | ≤ 25 ms |

**Worse than before, as measured:** the first conversation appears about 55 ms later. The daemon's answer for the
restored tab arrives 630 ms after the `hello`, 300 ms of it the session-file worker's start (a Pi module load in a new
thread; `SessionFileReader` starts it on the first request and ends it after 30 s without work). With a warm worker a
small conversation is read in 2 ms and the 13 MB one in 51 ms (SDK probe, below). A connect after more than 30 s of
quiet, or the first open of an agent after a restart or an eviction, pays the 300 ms once. Recorded in the findings.

### 2 — Opening the large conversation

The tab opens from the sidebar (a click on the conversation of `proj-1`), the worker warm.

| | Before | After | Planned |
|---|---|---|---|
| Items loaded when the tab opens | 9,013 (all, at connect) | 100 (`hasOlder: true`, one frame of 127,028 bytes) | about 100 |
| Time from the click to the newest rows on screen | 83 ms | 180 / 165 / 164 / 166 ms | — |
| Scroll to the first message ("Reply with exactly: ready one") | 30 ms (one `scrollTop = 0`), 0 requests | 4,568 ms: 91 `scrollTop = 0` steps 30 ms apart, 90 × `fetch_agent_timeline_request` `{ direction: "before", cursor, limit: 100 }`, 8,913 items, 12,258,881 bytes | page by page with no jump |
| Main thread, longest stall over 60 ms | 92 ms (rendering the open) | 76 ms (open); 69 ms (during the 90 pages) | — |

The scroll was driven by a script setting `scrollTop = 0` every 30 ms (not a wheel), so the 4.6 s is the 90 requests
one at a time plus the 30 ms steps; the page loop itself (SDK, no browser) took 254 ms on the binary and 423 ms on
node. The first message at the top is "Reply with exactly: ready one" with its answer, then round 0 (screenshot
checked). "No jump" while prepending was measured in sprint 167 task 005 (same row under the pointer through 11
prepends, `dTop = 0`) and was not repeated here.

### 3 — Event-loop delay

`monitorEventLoopDelay` on the daemon (max in ms; p99 ≤ 2.1 ms in every run). The planning numbers were taken on the
owner's 14.7 MB file: `getBranch()` 56 ms, `hydrateTimelineFromSessionFile` 63 ms, 8 ms of stall in the worker.

| Moment | Before | After |
|---|---|---|
| Connect after a restart (browser, three runs) | 35.5 / 35.9 / 33.1 | 5.1 / 5.5 / 5.8 |
| Connect after a restart (SDK, five agents drained / big conversation opened, three runs) | 38.2 / 35.7 / 35.1 | 9.5 / 9.7 / 9.5 (open) |
| Open the big conversation from a connected page | 31.5 | 19.2 (first run), 14.1 / 13.8 / 15.1 (three more) |
| Page through the 90 older pages | — | 5.0 |
| End of a turn on the big conversation (the todo read of the 13 MB file; the turn's window) | 30.1 | 4.5 |
| Reopen after an eviction (rebuild) | — | 15.2 |
| SDK round-trip probe during the open (every 2 ms) | 35.2–37.4 (connect) | 0.4–2.7 (open; node and binary) |

Every step that reads the big file stalls the loop for at most 19.2 ms after the change, against the 25 ms the spec
asks for and 31.5–38.2 ms before. The remainder is the main thread receiving and seeding the rows the worker sends
(structured clone of about 10,500 rows) and projecting the page.

The turn on the big conversation (a real prompt to the model, `pongnew1`): resume 207 ms from "pi process spawned" to
"agent session resumed" (before: 238 ms), 1.3 s to the end; `agent_prompt_response` 5 ms after the send. This also
answers the spec's resume question for a 13 MB session: about 0.2 s.

### 4 — Memory

Five agents, each opened from the sidebar and given a real prompt (five Pi processes), then the page was closed
(socket and tabs gone). Sprint 165's period was shortened to 1 minute. Samples at 0 min and after the stated time
since the page closed; "resident" is `process.memoryUsage().rss` of the daemon (the `/proc` figure is 4–5 MiB higher),
heap is `heapUsed` after `gc()`; sizes in MiB. The Pi processes' sizes come from `/proc/<pid>/status`.

| Moment | Old daemon: resident (heap) | Old: Pi processes | New daemon: resident (heap) | New: Pi processes |
|---|---|---|---|---|
| Started, 3 s | 154.6 (42.0) | 0 | 158.1 (42.5) | 0 |
| Connected (old: five timelines fetched; new: one tab's page, worker alive) | 212.1 (54.7) | 0 | 243.2 (43.4) | 0 |
| Big conversation open | 230.7 (54.7) | 0 | 287.7 (56.7) | 0 |
| Scrolled to its first message (9,013 items) | — | — | 296.5 (54.3) | 0 |
| After a real turn on it | 234.3 (54.9) | 1 | 313.8 (54.6) | 1 |
| All five opened and prompted | 234.7 (54.3) | 5 × 133–135 | 234.7 (55.4) | 5 × 118–135 |
| Page closed, 0 min | 234.7 (54.2) | 5 × 133–135 | 234.7 (55.4) | 5 × 118–135 |
| 2.5 min (new) / 5 min (old) | 132.7 (53.0) | 5 × 115–135 | 157.8 (55.3) | **0** |
| 8.6 min (new) / 10 min (old) | 132.7 (53.0) | 5 × 115–135 | 157.4 (55.3) | 0 |
| 12 min (new, a second before the eviction) / 11 min (old) | 132.7 (53.0) | 5 × 115–135 | 157.4 (55.3) | 0 |
| 17 min (new, 5 min after the eviction) | — | — | 157.7 (**42.1**) | 0 |

- **Pi processes.** The new daemon closed the five Pi processes 62–69 s after the last turns ended (log:
  `closed the idle agent's pi process`, `idleMinutes` 1–2; the first sample at 2.5 min already found none); the old
  one keeps them. Together (daemon and Pi, `/proc` sizes): the old daemon ends at 136.3 + 597.5 = about 734 MiB, the
  new one at 162.5 MiB.
- **Timelines.** The five timelines left memory 660 s after the Pi sessions closed (10 idle minutes and the next
  sweep): five `idle timeline evicted` debug lines in the same millisecond, and the heap after `gc()` went from 55.3 to
  42.1 MB, the size of a daemon that just started. The old daemon's heap stays at 53 MB. A tab opened after the
  eviction rebuilt the big conversation in 333 ms (100 items, `seqEnd` 10,520: the rows of the two turns made
  meanwhile), the event loop stalled 15.2 ms, and the five agents were still listed (closing a conversation's tab
  never deleted its agent).
- **Finding: the resident size rests 25 MiB higher.** The new daemon's resident size stays at 157.7 MiB after the
  worker thread has ended and the timelines are gone; the old one's falls to 132.7 MiB once its transient garbage is
  returned. Heap is equal (42–55 MB both), so the difference is memory the process holds after the worker's isolate
  (it grew to 243 MiB resident while the worker was alive) and the 13 MB reads. Not investigated further.
- The idle old daemon's resident size fell from 234.7 to 132.7 MiB by itself (5 min), so the "after" gain is the Pi
  processes and the evicted heap, not the daemon's resident size.

### 5 — Reconnect

The workbench page open on the big conversation (all 9,013 items loaded by the scroll above, then a turn), its
daemon socket closed by the page's script; the app reconnected itself after 466–548 ms.

| | Before | After |
|---|---|---|
| Requests sent after the new `hello` | 63 (50 × `fetch_agent_timeline_request`) | 16 (2 × `agent_stream_subscribe_request`, one per tab the page had open) |
| Bytes received | 12,385,661 | 7,317 |
| Timeline frames | 50 pages, 9,069 items | 2 × `unchanged` (262 and 265 bytes), 0 items |
| Main thread stall over 60 ms | 175 ms | none |

### 6 — The single binary

`dist-binary/pi-studio-0.0.141-linux-x64/pi-studio` (built 21:41, before the live run; the only server source newer
than it is the mock provider's `#stream long` recipe), started in a throwaway home with `pi-studio --json -H
127.0.0.1:17314 daemon start` (`PI_STUDIO_HOME`, `PI_STUDIO_PI_HOME`, `HOME` set; `__daemon` process 93.3 MiB resident),
no Node, the same seed. The SDK probe subscribes with `limit: 100` and pages back (`before`, 100) to the first row.

| Run | Open (snapshot) | Pages to the first message | Total | Probe round-trip max |
|---|---|---|---|---|
| Cold (worker thread starts, reads 13.2 MB) | 207 ms, 100 items, `hasOlder` | 90, 9,013 items | 254 ms | 1.4 ms at the open, 8.6 ms over the pages |
| Again (store in memory) | 2 ms | 90 | 45 ms | 1.4–1.7 ms |

The worker started from the compiled binary, loaded the Pi SDK and returned 10,513 rows (this answers the spec's
TODO for the binary). The same open on node: 349 ms cold, 423 ms with all pages (probe max 9.7 ms). Resident size of
the binary's daemon (`ps` RSS): 93.3 MiB at start, 293.6 MiB right after the cold open and paging, **132.2 MiB 35 s later** (the
worker had ended). `npm run build:binary -- --target linux-x64` and `npm run test:binary` passed in the sprint's gate
(task 001: 4 steps ok, including the session-file step); not rebuilt here.

### 7 — The desktop app

- `cd desktop && cargo fmt --all && cargo xtask ci`: **all 8 steps passed** (fmt, web: 30 files / 411 tests, clippy,
  layers, test: 1,776 run, 1,776 passed, 3 skipped, panic_hunt, doctest, wasm). Run once on this tree, after the
  workbench changes of sprint 167. Floor and `MIN_CLI_VERSION` are 0.0.141 (`daemons::min_daemon_version()` is what the
  boot snapshot's `app.minDaemonVersion` carries; pinned by tests in `daemons.rs` and `page.rs`).
- The real window (restore, open a tab, scroll up) was **not run**: the machine has no display (`DISPLAY`,
  `WAYLAND_DISPLAY` empty, no `Xvfb`). The same workbench ran in the browser above. macOS and Windows were not run.

### 8 — `web-client` in the browser

Same state (fresh storage, the newest conversation open), screenshots of the old and the new workbench compared pixel
by pixel (sum of channel differences > 30): **110 of 1,260,000 pixels differ, all within y 16–25, x 130–327: the
header's version (`v0.0.137` / `v0.0.141`) and the port in the connection address.** The one visible difference is the
loading row: with the daemon stopped (`SIGSTOP`) after clicking another conversation the tab shows "Loading
conversation…" and never "No messages yet" (screenshot checked); with the daemon running again the conversation
appears.

**Finding (a difference that is not the loading row):** a session whose turn failed and whose tab is not open shows
`turn failed` without the reason in the sidebar (old workbench: `turn failed · 429 rate limit exceeded: try again in
30 s`), because nothing is fetched for it at connect. The reason appears as soon as the tab is open. Reproduced with a
failed session older than the others, fresh storage. Predicted by task 003.

### Findings and open points

1. **Cold worker start, about 300 ms** at the first read after a daemon start and after each 30 s without work. A
   workbench connected to an idle daemon sees its first conversation about 55 ms later than before. Options (not
   done): start the worker when the daemon starts or when the first `list_agents_request` arrives; keep it for
   longer.
2. **Resident memory at rest is 25 MiB above the old daemon's** (157.7 vs 132.7 MiB) after the worker ended and the
   timelines were evicted. Not investigated.
3. **A failed, never-opened session loses its reason line** in the sidebar until its tab opens. A fix needs the daemon
   to put the reason in the agent list (a wire change) or the workbench to read it elsewhere: an owner decision.
4. The eviction clock starts when the last holder (a live Pi session) leaves, so with Pi processes closed 1 minute
   after the last turn the timelines left 11 minutes after it; with the default 20 minutes [INFERENCE] they would
   leave about 31 minutes after the last turn.
5. Scrolling to the start of a 9,000-item conversation costs 90 requests and 12 MB in 4.6 s (the planning argument for
   paging, not a defect); a "jump to start" request is not planned.

### Planning numbers beside the new ones

| Planning measurement (owner's 14.7 MB file) | New measurement (this run's 13.2 MB file) |
|---|---|
| `getBranch()` on the event loop 56 ms; hydrate 63 ms | Not on the event loop any more: at most 19.2 ms of stall for the whole read (rows handed over, store seeded, page built) |
| The same in a worker: main thread stall 8 ms | 5.0–9.7 ms in the SDK runs (node), 8.6 ms on the binary (probe round-trip) |
| Serialising 14.1 MB of history for the wire 42 ms | Not sent at connect any more; the open is one 127,028-byte frame, the 90 older pages 12.26 MB over 4.6 s |
| Idle `pi --mode rpc`, no extension 113 MiB, first answer 155 ms | 118–135 MiB resident each; resumed 207 ms after the prompt (13 MB session) |
| The daemon itself 98 MB resident (single binary, idle) | 93.3 MiB (binary at start); 157.7 MiB (node, at rest after use); 132.2 MiB (binary, 35 s after the worker ended) |
| Event loop never blocked more than 25 ms (63 ms before) | 19.2 ms max (31.5–38.2 ms before) |

### Commands

```
git worktree add --detach /tmp/s167-base c94b37e1   # + cp -a node_modules, npm run build:{protocol,relay,server,client}
node --expose-gc --import elprobe.mjs packages/server/dist/daemon/main.js         # per tree, state under /tmp/s167-live
WEB_CLIENT_DEV_HOST=127.0.0.1 WEB_CLIENT_DEV_PORT=<p> PI_STUDIO_DAEMON_PORT=<d> npx vite   # in packages/web-client
node open-probe.mjs <port> <agentId> [nopage]     # SDK: subscribe limit 100 + older pages + round-trip probe
dist-binary/pi-studio-0.0.141-linux-x64/pi-studio --json -H 127.0.0.1:17314 daemon start
cd desktop && cargo fmt --all && cargo xtask ci
```
