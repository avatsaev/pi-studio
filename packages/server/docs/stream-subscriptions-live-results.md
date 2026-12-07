# Stream subscriptions — live results

What the live check of sprint 166 (per-agent `agent_stream` subscriptions, 40 ms delta batching, the SDK and CLI on
subscriptions) measured on Linux with a real bundled Pi. Spec: `swe/features/daemon-performance.md` § B and its
Part B acceptance criteria. Each run is dated; the newest is first.

## 2026-12-07 — frames and bytes before and after, relay, mid-answer subscribe, dropped sockets, workbench, CLI (sprint-166/task-008)

**Verdict.** The gain is measured: one client watching the streaming agent receives about **8× fewer
`agent_stream` frames and about 5× fewer bytes** for the same kind of answer, the client watching the other agent receives
**no** `agent_stream` frame (the baseline sends it every one), and through a relay the relay forwards **42 frames instead of 762**
(18×) and 15 316 instead of 175 892 bytes. A client that subscribes in the middle of an answer holds the same text as the
first client in all 7 such runs; sockets dropped in the middle of an answer lose nothing and repeat nothing; the workbench in
headless Chromium (streamed answer, tool call with partial output, steer, fork seen from two windows) and the CLI behave as
before. No defect in the sprint's code was found. One gap shorter than 40 ms between two text frames was seen in 2 of 10 runs
(see the note under § 1 and 2).

### Setup

- Tree under test: `3697b51b` (HEAD of `perf/daemon-idle-streams-lazy-history`, daemon/CLI/relay/client `0.0.141`; the
  working tree differed from HEAD in documents only when the runs were made). Baseline: `c94b37e1` (the commit before sprint 165, daemon `0.0.137`) in a
  `git worktree` at `/tmp/s166-base`, `node_modules` copied (its `@av-pi-studio/*` links are relative, so they point into the
  worktree), `npm run build:protocol|relay|server|client|cli` there. The worktree was removed afterwards.
- Node v24.22.2, bundled Pi 1.4.0, host Linux 7.0.14 x64. Model `litellm.anthropic/global.anthropic.claude-sonnet-5-5`, thinking
  off, through the owner's LiteLLM gateway.
- Credential: a throwaway Pi home per daemon (`/tmp/s166/{base,new,bad}/pihome`) holding only the `litellm` entry of
  `auth.json` and a `models.json` reduced to that one model, plus a `settings.json` naming it. A third home (`bad`) carried a
  made-up key for the failed-turn check. Throwaway `PI_STUDIO_HOME` next to each. `PI_STUDIO_EXTENSIONS_AUTOSYNC=false`,
  `PI_STUDIO_UPDATE_AUTOCHECK=false`, loopback only, ports 17200–17290. The owner's daemon, `~/.pi-studio` and `~/.pi` were
  not touched (`~/.pi/agent/auth.json` and `models.json` were read to copy the `litellm` entry and its model). All
  processes were stopped and `/tmp/s166*` deleted afterwards.
- Daemon: `PI_STUDIO_HOME=… PI_STUDIO_PI_HOME=… PI_STUDIO_LISTEN=127.0.0.1:<port> node packages/server/dist/daemon/main.js`.
- Counting: `scenario.mjs`, a plain `ws` script (not the SDK) with two raw connections that send `hello` and count every text
  frame by message type and bytes (`Buffer.byteLength` of the frame as received), with arrival times. Agents were created with the
  CLI (`pi-studio --json run "Reply with the single word ok."`, twice: agent A and agent B), then
  `pi-studio send A "<prompt>"` drove the long answer. Prompt: `Reference <nonce>. Write a numbered list from 1 to 150. One line
  per number, formatted exactly 'N. <a short sentence about the number N>'. No other text.` The nonce keeps the gateway from
  answering from its cache (a repeat of the same prompt returned the same 305 frames in 0.4 s; that run is not counted below).
- Relay: `PI_STUDIO_RELAY_LISTEN=127.0.0.1:17220 node --import count-relay.mjs packages/relay/dist/relay-main.js`; the preload
  wraps `ws`'s `send` and counts binary frames the relay sends, by the role of the receiving socket (client or daemon). The
  daemon dialed it with `PI_STUDIO_RELAY_ENABLED=true PI_STUDIO_RELAY_ENDPOINT=127.0.0.1:17220`; two SDK clients
  (`DaemonClient` + `createRelayTransport`, pairing offer = the daemon's public key) connected through it.
- Not run: macOS, Windows, the desktop app's window and `cargo xtask ci` (not part of this task; the gate belongs to the
  wave).

### Results

| # | Check | Seen |
|---|---|---|
| 1 | Baseline, two clients, two agents, one long answer on A | each client received **every** frame: 305 / 283 / 346 frames, 65 729 / 60 121 / 74 651 bytes (3 runs) |
| 2 | Same on the sprint tree, client 1 watches A, client 2 watches B | client 1: **38–48 frames, 11 825–16 284 bytes** (10 runs); client 2: **0 `agent_stream` frames** (10 runs); both received the two `agent_update` frames |
| 3 | Same through a local relay | baseline: relay sent **762 frames, 175 892 bytes** to the two clients; sprint tree: **42 frames, 15 316 bytes** |
| 4 | Subscribe in the middle of an answer | page + later frames equal the first client's text in 7 of 7 runs; no frame at or below the answer's `seqEnd` |
| 5 | Socket dropped and reopened in the middle of an answer (TCP proxy) | text whole, nothing twice, in 3 of 3 runs (page after a reconnect once the answer had moved on; no page when nothing was new) |
| 6 | Workbench, headless Chromium, two windows | streamed answer, tool call with partial output, steer, fork seen from the second window: all as before |
| 7 | CLI `run`, `send`, `attach`, `agent wait` | as before, including the reason of a failed turn |

### 1 and 2 — frames and bytes

Per client, `agent_stream` frames as received by a raw `ws` connection. "Chars" is the length of the answer text the frames carry.

| Tree | Run | Chars | Frames | Bytes | Frames per 1000 chars | Bytes per 1000 chars | Other client's frames |
|---|---|---|---|---|---|---|---|
| baseline | b1 | n/r | 305 | 65 729 | n/r | n/r | 305 |
| baseline | b3 | 4 161 | 283 | 60 121 | 68.0 | 14 449 | 283 |
| baseline | b4 | 6 280 | 346 | 74 651 | 55.1 | 11 887 | 346 |
| sprint | n1 | 5 248 | 42 | 13 811 | 8.0 | 2 632 | 0 |
| sprint | n2 | 4 046 | 38 | 11 825 | 9.4 | 2 923 | 0 |
| sprint | n3 | 6 480 | 48 | 16 219 | 7.4 | 2 503 | 0 |
| sprint | n4 | 6 232 | 47 | 15 775 | 7.5 | 2 531 | 0 |
| sprint | n5 | 4 916 | 40 | 13 093 | 8.1 | 2 663 | 0 |
| sprint | n6 | 6 545 | 48 | 16 284 | 7.3 | 2 488 | 0 |
| sprint | n7 | 4 713 | 39 | 12 688 | 8.3 | 2 692 | 0 |
| sprint | n8 | 6 262 | 47 | 15 805 | 7.5 | 2 524 | 0 |
| sprint | n9 | 5 436 | 41 | 13 803 | 7.5 | 2 539 | 0 |
| sprint | n10 | 6 216 | 38 | 13 995 | 6.1 | 2 251 | 0 |

(n/r: the run's text length was not recorded; the first harness version did not store it. b1 is the same prompt without a
nonce; its identical cached replay held 5 453 chars and gave the same 305 frames.)

- Frames per 1000 characters: baseline 55–68, sprint 6.1–9.4 (mean 7.7): about **8× fewer**. Bytes per 1000 characters:
  baseline 11.9–14.4 kB, sprint 2.3–2.9 kB (mean 2.6 kB): about **5× fewer**. A frame is larger (about 330 bytes against 216)
  because it carries joined text, but the per-frame envelope is paid 8× less often.
- Sequence numbers: baseline 283–346 per answer (one per chunk), sprint 38–48 (one per batch); `seq` strictly increasing on every run.
- Cadence of the text frames on the sprint tree: median gap 250–349 ms between consecutive text frames, largest 301–382 ms. The
  gateway delivers the answer in bursts about every 250 ms (the baseline shows the same bursts: median gap 0 ms because a
  burst is 8–9 chunks, largest gap 300–416 ms), so a 40 ms window joins a burst but never has more than one burst to join.
- **Note on the 40 ms bound.** Runs n3 and n4 recorded a smallest gap of 25 ms and 9 ms between two text frames; every other run
  recorded 47 ms or more. The first harness did not keep which frame it was; the later runs (n7–n10) record each short gap
  with its `final` flag and show none. A `final` frame is delivered at once by design (spec B6), so a short gap before the
  closing frame is expected; this was not confirmed for n3/n4. [INFERENCE]
- Each client also received one `agent_stream_subscribe_response` (260 bytes) on the sprint tree. The stored row holds the
  whole text: the text rebuilt from client 1's frames equals the last assistant item of the fetched timeline in n3–n10 (8 of 8).
  In n1 and n2 (the first version of the script, which joined every assistant item of the fetch) the fetched text is the
  frames' text plus the earlier turn's 2-character `ok` (5 250 against 5 248, 4 048 against 4 046).
- The `agent_update` frames reach both clients in both trees (2 each per run); `agent_stream` is the only family that changed.

### 3 — through the relay

Two SDK clients through the relay, the daemon dialing it; client r1 subscribed to A, r2 to B on the sprint tree, both received
the stream on the baseline. One long answer on A (`send` by the CLI, direct to the daemon).

| Tree | Relay → clients | Of which `agent_stream` at the client | Relay → daemon |
|---|---|---|---|
| baseline `c94b37e1` | **762 frames, 175 892 bytes** | r1 379 frames (81 232 B), r2 379 frames | 0 |
| sprint `3697b51b` | **42 frames, 15 316 bytes** | r1 38 frames (14 128 B), r2 0 frames | 0 |

The relay's bytes are what it sent on its sockets (the sealed frames). The window opened after both
clients were connected and subscribed and closed 2.5 s after the turn. Answers 6 347 and 6 349 chars. 762 / 42 = **18×**
frames, 175 892 / 15 316 = **11.5×** bytes.

### 4 — subscribe in the middle of an answer

A third raw connection sent `agent_stream_subscribe_request { agentId: A, limit: 500 }` once the first client had received 15
`assistant_message` frames. In 7 runs (n3, n5–n10) the answer's page held the first part of the text and the frames that
followed held the rest:

| Run | Page `seqEnd` | Page text | Frames after | Equals client 1's text | Equals the fetched text | Frames at or below `seqEnd` |
|---|---|---|---|---|---|---|
| n3 | 8 | 234 | 43 | yes | yes | 0 |
| n5 | 21 | 1 987 | 22 | yes | yes | 0 |
| n6 | 21 | 2 102 | 30 | yes | yes | 0 |
| n7 | 21 | 1 887 | 21 | yes | yes | 0 |
| n8 | 21 | 2 040 | 29 | yes | yes | 0 |
| n9 | 21 | 2 180 | 23 | yes | yes | 0 |
| n10 | 21 | 2 438 | 20 | yes | yes | 0 |

In n1, n2 and n4 the subscription landed before the answer's first row (the page held only the earlier turn; the harness then waited a
fixed time instead of for 15 frames) and the frames carried the whole answer, equal to the stored text.

### 5 — sockets dropped in the middle of an answer

A TCP proxy in front of the daemon (`proxy.mjs`: `GET /kill` destroys every connection, `/block` refuses new ones,
`/unblock`), an SDK client (`DaemonClient` + `ReconnectionManager`, 300 ms first backoff, `timeline.subscribe` with `limit: 500` and
`onSnapshot`), a long answer started by the CLI. At 10 text frames in, the proxy killed both sockets with reconnects allowed;
later it blocked reconnects, killed the sockets again and unblocked 6 s later.

| Run | First kill | Reconnect | Second kill, blocked 6 s | After the unblock | Text |
|---|---|---|---|---|---|
| 1 | 13.9 s, 10 text frames | 14.3 s: **page** (`seqEnd` 17, 13 frames of the old connection before it) | 16.8 s; 4 attempts refused; the answer ended meanwhile | 26.6 s: **page** (`seqEnd` 49) | view 6 181 chars = stored 6 181 |
| 2 | 17.3 s | 17.5 s: no snapshot (nothing new) | 122.5 s (answer long over) | 132.0 s: no snapshot | frames seq 4–42 contiguous, 39 frames; text 6 394 = stored 6 394 |
| 3 | 4.3 s | 4.5 s: no snapshot (nothing new) | 7.5 s; 12 attempts refused | 16.4 s: **page** (`seqEnd` 55, text 6 486) | view 6 486 = stored 6 486 |

- In run 3 the text held before the second kill (frames seq 4–27, 2 780 chars, unique sequence numbers) is a prefix of the page's
  text; the page replaced it and nothing was added twice.
- "No snapshot" is what the SDK does with an `unchanged` answer (it calls `onSnapshot` only for a page). The wire answer itself
  was not captured in this check; the message is covered by the daemon's e2e test and by the SDK test of the reconnect.
- The reconnects of runs 2 and 3 took 150–250 ms and found no new row; the gateway's bursts come every ~250 ms, which fits.
  [INFERENCE]
- The reconnect was the SDK's own (`known` = the remembered `{ timelineId, seqEnd }`); no code of the check re-subscribed.

### 6 — the workbench

Vite dev server of `packages/web-client` on 17260, proxying `/daemon-ws` to a daemon that allowed that origin
(`PI_STUDIO_DEV_ALLOWED_ORIGINS`), headless Chromium, two pages (windows), no pairing link. The tree is HEAD, so the workbench is
the one with sprint 167's lazy history; what this check covers is that it works on the subscription wire.

| Step | Seen |
|---|---|
| Streamed answer | typed a 60-line list prompt, Enter: the sidebar showed `running`, the text grew (7 139 characters on the page at 1 s, 9 410 at 6 s), the composer returned to `Ask anything…` and the row to `idle` after 6 s |
| Tool call with partial output | `for i in 1..8; do echo tick $i; sleep 2; done` through the bash tool: the shell card showed `running` with `tick 1`, `tick 2`, `tick 3` growing every 2 s (`output · 3 lines`), the composer read `Steer the running turn…`; the card ended `completed`, `output · 8 lines`, then the answer `finished` |
| Second window | a second page opened on the same daemon showed the same conversation (fetch + subscription) and streamed the steer turn and the turn after the fork in step with the first (tick counters equal at every 1 s sample) |
| Steer | in window 1, three ticks into a 12-tick tool call, a steer message was sent; it showed as `queued`, then as a normal user row, once, in **both** windows, and the answer was `STEERED` in both |
| Fork | in window 1, `Fork conversation from this message` on the second prompt, `Fork from here`: window 1 put the prompt in the composer; window 2 (subscribed, not the one that forked) ended on the forked timeline (the first prompt and answer kept, the second prompt, the steer and the later answers gone) with the composer empty. A new turn sent from window 1 afterwards streamed into window 2 (tick counters equal at every sample, answer `finished`): the subscription survived the fork |
| `web-client` looks unchanged | compared by eye on screenshots: the same tool-call turn on the baseline workbench (`c94b37e1`, daemon `0.0.137`, port 17290) showed the same user bubble, the same shell card with its `running` and `completed` states and `output · N lines` footer, and the same composer and footer. Differences seen: the baseline session list is shorter (10 agents against 17, so its `New session` row is visible) and the version label |

### 7 — the CLI

Against the same daemon as § 6 (sprint tree, port 17250), then a daemon with a rejected key (port 17270) for the failed turn:

| Command | Seen |
|---|---|
| `run "Reply with the single word pong…"` | prints the agent id, exit 0 after 2.0 s |
| `--json run …` | one line `{"agentId":"…","status":"idle"}` |
| `send --no-wait <id> "<40-line list>"` then `attach --until-idle <id>` | `send` prints the id; `attach` printed the rows, one line per received event, ended with `--- turn completed ---` and exit 0 after 6.5 s |
| `send <id> "Reply with the single word done…"` | prints the id, exit 0 after 1.4 s |
| `run` against a rejected key | exit 1 after 0.6 s, `error: 401 {"type":"error","error":{"type":"authentication_error","message":"Authentication Error, Invalid API key provided.",…}}` |
| `--json run` against it | one line `{"agentId":"…","status":"error","error":"401 {…}"}`, exit 1 |
| `send` to that errored agent, `agent wait <id>` | same reason, exit 1 both |
| `attach no-such-agent` | `error: agent no-such-agent not found`, exit 1 |

### Observations that are not defects of this sprint

- The daemon logs `rpc handler error … agent_session_stats_request … has no live session` every 12 s for the open tab of an agent
  with no live Pi process (here: agents recovered at daemon start, before their first prompt). The stats poll does this for any
  such agent (sprint 152 recorded it for drafts); it is not related to subscriptions.

### Reproducing

```
git worktree add /tmp/s166-base c94b37e1 && cp -a node_modules /tmp/s166-base/ && (cd /tmp/s166-base && npm run build:protocol && npm run build:relay && npm run build:server && npm run build:client && npm run build:cli)
# per tree: a daemon with its own homes (port 172xx), then
node scenario.mjs --mode base|new --port <p> --cli <that tree's packages/cli/dist/cli.js> --out out.json
```

`scenario.mjs`, `relay-scenario.mjs`, `count-relay.mjs`, `proxy.mjs` and `drop.mjs` were throwaway scripts in `/tmp/s166` and were
deleted with it.
