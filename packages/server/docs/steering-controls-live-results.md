# Steering queue controls — live results

What the live check of sprint 184 (Edit, Send now, Send all now on queued messages) proved on Linux with a real bundled
Pi (1.8.0) and a real model, in two browser windows. Spec: `swe/features/steering-queue-controls.md`; sprint
`swe/sprints/sprint-184-steering-queue-controls/`. The desktop window, macOS, Windows and Chromium were not run (below).

## 2026-12-11 — real Pi, two windows

**Verdict.** All ten acceptance criteria were seen. Edit took a queued message back into the composer of the window
that asked (text first, blank line, earlier draft; images added after the attached one) and the row left both windows;
the model never received it. Send now and Send all now canceled a turn inside a `sleep 60` call in **6–11 ms**
(five different tool commands, including one that ignores `INT`, `TERM` and `HUP`), the forced message became a new row
after "(canceled)", and the other queued messages reached the model in the order written, each once, with their images.
Finding 3 is real: on the pre-sprint daemon a message still queued after Stop was recorded as **two rows**; with the
sprint it is **one**. Pi's `queue_update` for a steer is written before Pi's answer to that steer (raw RPC order seen).
No bug was found in the sprint's code. Two observations for the owner are at the end.

### Setup

- Working tree on top of `ac20df81` with the sprint's changes uncommitted; `dist` as built by the gates; daemon 0.3.22,
  Node 24.22.2, bundled Pi 1.8.0, Linux 7.0 x64. Model `litellm.anthropic/global.anthropic.claude-sonnet-5-5`.
- Production daemon (`packages/server/dist/daemon/main.js`), loopback only, ports 6797 (daemon), 16797 (a pausable TCP
  proxy, below) and 5197 (Vite dev server of `packages/web-client`, `/daemon-ws` proxied; `devAllowedOrigins` for the
  origin). `PI_STUDIO_HOME`, `PI_STUDIO_PI_HOME` and `HOME` were set per command to a `mktemp`-style directory; nothing of
  the owner's daemon, `~/.pi-studio` or `~/.pi` was touched. Of the owner's Pi home only the `litellm` **api_key** entry
  of `auth.json` and `models.json` (the two `litellm.*` providers) were copied, plus a two-key `settings.json` (default
  model; later `compaction.keepRecentTokens: 100` for the compaction check). No OAuth entry, no sessions, extension
  autosync off. The key was never printed in the report; everything was deleted at the end.
- Three throwaway Pi extensions in the throwaway Pi home: an `input` hook that consumes text starting with `HANDLEME`
  (disposition `handled`); one that turns `XQ <text>` into an extension-owned steering message
  (`pi.sendUserMessage(…, {deliverAs: "steer"})`); one that registers a plain command `/qcmd`. A throwaway skill
  `s184-probe` for `/skill:`.
- "Before" runs: `git archive HEAD` of `protocol`, `relay` and `server` built into a temporary directory with
  `tsc -b`, run on the same port against the same Pi home (no `steeringControls` flag, steers as notifications).
- Drivers: Node scripts on `@av-pi-studio/client` (`createAgent`, `agent(id).steer/forceSteer/retractSteer/interrupt/
  timeline.subscribe`), each stream event stamped in ms; Pi's own session file read for what the model received.
  Browser: omp's headless **WebKit**, two tabs (windows A and B) at 1440×900 on the same agent, driven through the
  page's buttons and composer (no script wrote page state).
- Screenshots (30, named below) were taken during the run and kept out of the repository.

### Results

| # | Spec criterion | Seen | Evidence |
|---|---|---|---|
| 1 | Edit: row gone in every window, composer merge, images, model never gets it | **yes** | Window A had the draft `my earlier draft` and a red image attached; Edit on the middle of three queued rows (a blue image on it): A's composer became `Q2: …\n\nmy earlier draft` with the red image then the blue one (`03-edit-merged-composer.png`); the row left window B at once and B's composer stayed empty (`04-edit-other-window.png`). The Pi session file of that turn holds `Q3`, `Q1` and no `Q2`. Re-steering the merged message later: the model answered "The first image is red and the second is blue" (both images arrived, in that order). SDK: `retractSteer` answered in 2 ms with the typed text; `SECRETTWO` appears nowhere in Pi's session file. |
| 2 | Edit with three queued, middle one: the other two delivered in order, once, with images | **yes** | SDK, `sleep 12`: Q1 (green image), Q2, Q3 (red image) queued, Q2 retracted; after the tool: "Green. ONE", then "Red. THREE"; Pi's file: Q1 then Q3, each once, each with `[image]`. |
| 3 | Send now during a long tool call: cancel, new row after "(canceled)", the agent answers, others delivered once | **yes** | Window B, Send now on the last of two queued rows inside `sleep 60`: "(canceled)" on screen 101 ms after the click (polled), the new row after it, the old row gone in A and B, the model answered "THREE ONE" (Q1 delivered during that turn) (`05-send-now.png`). SDK with three queued and an image on the forced one: answer 11 ms, `turn_canceled` then `user_message_retracted` then the new row (image kept) within 1 ms, the others put back (`queue_update` `[q1,q3]`), Pi's file: forced message and Q1 in one request, Q3 one step later, each once. |
| 4 | Send now on an idle agent with a leftover queue (after Stop): no cancel | **yes** (SDK) | Stop while the model was writing left both steers in Pi's queue (agent idle, `queue_update` kept both ids); `forceSteer(q2)`: answer 2 ms, **0** `turn_canceled` after the request, new row, `turn_started` 1 ms later; Pi's file: `Q2` then `Q1` in one request (S3 inversion). Not clicked in the browser. |
| 5 | Send all now, three queued: cancel, oldest = new row, rest delivered in order once; bar "3 queued", absent with one | **yes** | Windows A and B: bar absent with one queued (`02-one-queued-no-bar.png`), "2 queued" then "3 queued" in both windows (`01-three-queued-buttons-and-bar.png`); Send all now: "(canceled)" 84 ms after the click, `Q4` (oldest) as the new row, no bar afterwards (`06-send-all-now.png`). Pi's file: `Q4`, `Q2` in one request, `Q5` one step later; answers "FOUR / TWO…" then "FIVE"; each message once. SDK run: `Q1` prompt, `Q2` (blue image) same request, `Q3` the next step, 0.9 s later; answer 8 ms. |
| 6 | Delivered before the request lands: `not_queued`, toast, nothing lost or duplicated | **yes** (see note) | SDK: after delivery `retractSteer`, `forceSteer(id)` and `forceSteer()` all answered `{ok:false, reason:"not_queued"}`; no row retracted, no cancel, the message once in Pi's file. Browser: a TCP proxy held the daemon's frames while a `sleep 14` ended and two steers were delivered; the page still showed both rows queued with buttons; Edit on one and Send now on the other: two toasts "This message was already sent.", no "(canceled)", both answered once ("UNO", "DOS") (`07-toasts-not-queued.png`). **Note:** the race inside the daemon (Pi delivers between the request and `clear_queue`, so the copy still holds the entry) cannot be made by hand; only the "already delivered" side was exercised. |
| 7 | Second window sees chips and buttons; rows disappear when the first window acts | **yes** | Window B opened the session while three rows were queued: chips, both buttons on every row, "3 queued" bar (`10-second-window-queued-rows.png`). Edit in A: the Q2 row left B; Send now in B: A's rows followed (chip off on the delivered one, old row gone, new row after "(canceled)"). |
| 8 | Stop, then Send, message still queued: one row (S12) | **yes**, before/after | Stop landing while the model was writing (the queue survives): **before** (HEAD daemon) rows for `STEER-ALPHA`: **2** (`m-alpha` plus an extra row recorded 1 ms after `turn_started` of the next prompt); **after**: **1**. Browser, after: one `STEER-ALPHA` row, "(canceled)", the next prompt, "second ALPHA" (`09-stop-then-send-one-row.png`). Stop inside a bash call: Pi delivers the steer with the aborted tool result, so nothing stays queued and both builds show 1 row. |
| 9 | A steer handled by an input hook leaves no row (S5) | **yes** | `HANDLEME …` steered inside `sleep`: `user_message` then `user_message_retracted` 1 ms later, no `queue_update` entry, absent from Pi's session file; in the browser the composer emptied and no row stayed. |
| 10 | Without `steeringControls` (old daemon): no buttons, chip follows texts | **yes** | The new web client against the HEAD daemon: two queued rows with the chip, **0** Edit and **0** Send now buttons, no bar (`08-old-daemon-no-buttons.png`); after delivery the chips went off as before. |

### Other things seen

| Item | Result |
|---|---|
| `/skill:s184-probe …` steered (S5) | Pi's form is the expanded `<skill name="s184-probe" location="…">…` (292 chars) and the row got its id from it (`steeringIds: ["sk1"]`); Edit returned the **typed** `/skill:…` text; the re-steered one reached the model once, as the expansion (answer ends `SKILLPROBE-OK`). |
| Extension-owned message in Pi's queue (S2, S16) | `XQ hello` was consumed by the hook (row retracted) and Pi queued `EXT-QUEUED hello` (`steeringIds` `[q1, null, q2]`, no row, no buttons). Edit on `q1`: the other two put back in order (`[null, q2]`). Send all now: target `q2` (the extension's message never the target), its image kept, the extension message put back as text and delivered once, together with it. |
| Send now / Send all now while compacting (S14) | `compacting` for both; Edit allowed (`ok:true`, text back). Seen with a manual `compact()` (8.3 s) on a session whose queue survived a Stop. |
| Idle reaper (S15), 1-minute period | See below. |
| Cancel time in a tool call (S10) | `forceSteer` answers: 11 ms (S2), 8 ms (S3), and over five runs: 7, 7, 8 ms (`sleep 61–63`), 7 ms (`bash -c 'trap "" INT TERM HUP; sleep 125'`), 6 ms (`(sleep 126 &); sleep 127`); `turn_canceled` 4–6 ms after the request, the new row 6–7 ms. No `sleep 61–63/125–127` process was left afterwards. The 30 s bound was never approached. |
| Held stream (S9) | In every run the stream showed the queue go `[q1,q2,q3]` → `[q1,q3]` in one update (never an empty list in between) for Edit and Send now. |
| Daemon log | No sprint-related warning or error. The warnings were `agent_session_stats_request` for closed or foreign agents (existing), the `rpc_error` of the rejected steer below, and one "Nothing to compact (session too small)" from the first compaction attempt (a session too short; the second, with a small `keepRecentTokens`, compacted). |

### Idle reaper (S15)

`PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES=1` (the sweep runs every 60 s). Two agents were stopped or finished at the same
moment: the first held a queued steer after a Stop (stopped while the model was writing), the second held nothing. The
second agent's Pi process was closed at about **100 s** (between the 90 s and 100 s samples); the first one's was still
alive at **150 s**, and `forceSteer(q1)` on it then answered `ok` and the model answered "ONE". (Two earlier attempts
of the same script were killed by my own process-detection mistake; their agents, with and without a queue, behaved the
same way: the ones without a queue closed, the ones with a queue stayed.)

### TODO(verify) answers

1. **Pi's `queue_update` vs the answer to a steer.** The event is written first. Raw `pi --mode rpc` stdout, one process:
   `queue_update` (line 17) then `response steer` (18); same for a `/skill:` steer (19, 20) and `follow_up` (21, 22); a
   steer an input hook consumes has no `queue_update` and answers `{"disposition":"handled"}`; `clear_queue` writes an
   empty `queue_update` and then its response (24, 25). The daemon learned Pi's expanded `/skill:` form from it every time.
2. **Finding 3 with a real Pi: confirmed**, but only when the message is still in Pi's queue after Stop: Stop while the
   model is writing. Before the sprint: two rows (a second row with the same text, recorded when Pi echoed the message), the model
   got the text once. After: one row. Stop inside a bash call does not leave the message queued (Pi delivers the steering
   as the aborted tool's result lands).
3. **The 30 s bound (S10):** a real Pi cancels a turn inside a long bash call in about 5 ms (the tool process dies at the
   abort; 6–11 ms from request to answer end to end), also when the command ignores `INT`, `TERM` and `HUP`. A
   `cancel_timeout` was never provoked.

Also answered: **Send all now's order** is the order written (`Q4`, `Q2`, `Q5`; `Q1`, `Q2`, `Q3`). The prompt and the
first queued message reach the model in the **same request** (Pi hands the first queued message over at the start of the
run), then one more per step: three messages are two steps. `steeringMode` was not changed from Pi's default
(`one-at-a-time`).

### Not run

- The desktop window: the shared workbench was checked in two browser windows; the desktop app is covered by the gate
  (another agent owned it during this run).
- Chromium and WebKitGTK (headless WebKit only); macOS and Windows.
- Send now from the row on an idle agent in the browser (done through the SDK); `steeringMode: "all"` in the user's Pi
  settings; a Pi process that crashes or is replaced while queued; follow-up queueing (the workbench never queues one).
- The race inside the daemon described under criterion 6.

### Observations for the owner

1. **A steer Pi rejects leaves a row.** An extension command typed while a turn runs (`/cmd …`) is answered by Pi with
   an error ("Extension command … cannot be queued"); the daemon had already recorded the user row, so the row stays,
   plain (not queued, no buttons), although the message never reached the model; the SDK sees `rpc_error`. The spec
   keeps this ("stays as today"); the workbench's catch in `Composer.tsx` (`failUserMessage` touches only a pending row)
   shows nothing for it (read, not clicked). Retracting the row on a rejection would remove the ghost row.
2. **After Send now the old rows of the delivered messages stay above "(canceled)"** (S3 and S11 as written): the
   timeline reads Q2, Q5, "(canceled)", Q4 after Send all now. Seen as specified.
