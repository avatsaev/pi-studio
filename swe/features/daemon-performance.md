# Feature — Daemon performance: idle Pi processes, stream subscriptions, lazy history

> **Status: built 2026-12-07 (sprints 165–167).** Checked live on Linux with a real Pi: Parts A, B and C, each with its
> results file below. Not checked: the desktop window (no display; `cargo xtask ci` passed), macOS, Windows. From a performance audit of
> the daemon on 2026-12-07 (measurements below). O1–O4 were chosen by the owner on 2026-12-07; every
> other rule is proposed in this document and marked **Choice** where the owner has not reviewed it.
> **Compatibility is not a concern** (owner, 2026-11-22 and again for this work): the wire changes in
> Part B are breaking, with no version gate and no compatibility path.
>
> **Part A (idle Pi processes): built in sprint 165 and live-checked on 2026-12-07** with a real Pi; numbers in
> [`packages/server/docs/idle-processes-live-results.md`](../../packages/server/docs/idle-processes-live-results.md).
>
> **Part B (stream subscriptions): built in sprint 166 and live-checked on 2026-12-07** with a real Pi; numbers in
> [`packages/server/docs/stream-subscriptions-live-results.md`](../../packages/server/docs/stream-subscriptions-live-results.md).

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [timeline-streaming.md](timeline-streaming.md) (the timeline store, pages, `agent_stream`;
> amended here), [agent-sessions.md](agent-sessions.md) (create, send, the turn),
> [../architecture/agent-lifecycle.md](../architecture/agent-lifecycle.md) (states, archive, recovery),
> [../architecture/websocket-protocol.md](../architecture/websocket-protocol.md) (`hello`, session
> subscriptions), [agent-todos.md](agent-todos.md) (the todo reads),
> [desktop-client-protocol-followups-2.md](desktop-client-protocol-followups-2.md) (`hello.agentStreams`,
> replaced here), [../architecture/external-client-fixtures.md](../architecture/external-client-fixtures.md),
> [single-binary-daemon.md](single-binary-daemon.md) (worker files in the compiled binary)
> Related: [../architecture/agent-timeline-persistence.md](../architecture/agent-timeline-persistence.md)
> (not adopted; its objection to idle eviction is answered in C3),
> the daemon audit (findings A5, A6)

## Purpose

Three costs grow with the number of conversations, not with what the user is doing:

1. Every agent that ran one prompt keeps a `pi --mode rpc` process for the daemon's lifetime.
2. Every `agent_stream` frame of every agent goes to every connected client, one frame per token.
3. Every client fetches every agent's whole history at connect and again at every reconnect, and the
   daemon reads each Pi session file synchronously on its event loop to answer.

This feature closes idle Pi processes (Part A), sends an agent's stream only to the clients watching it
and in fewer frames (Part B), and loads history only for an open chat tab, newest page first, with the
session file read off the event loop (Part C).

Out of scope: a daemon-owned timeline file (not adopted, 2026-11-25); native ciphers for the relay
channel; `page()` cost (measured below, not a problem); the terminal's headless grid.

## Measurements (planning, 2026-12-07)

Throwaway benchmarks on the owner's machine (Node 24.22, Pi 1.4.0), against the owner's real Pi session
files and the repository's own modules. The scripts were deleted; sprint live checks repeat what matters.

| Measurement | Result |
|---|---|
| `SessionManager.open().getBranch()` on a 14.7 MB session (6016 entries), on the event loop | 56 ms |
| `hydrateTimelineFromSessionFile` on the same file (7781 rows), on the event loop | 63 ms |
| The same in a worker thread: longest stall of the main thread (the rows arriving) | 8 ms |
| Serialising that history for the wire | 14.1 MB, 42 ms |
| An idle `pi --mode rpc`, empty agent directory (no extension, no history) | 113 MiB resident, first answer after 155 ms, no child process |
| The daemon itself (the owner's, single binary) | 98 MB resident |
| Sealing one 200-byte relay frame (tweetnacl) | 2.1 µs |
| `AgentTimelineStore.page()` to completion, 50 000 rows | 186 ms in 250 pages |

## Decisions

### Chosen by the owner (2026-12-07)

| # | Decision |
|---|----------|
| O1 | Three sprints: idle Pi processes; stream subscriptions; lazy history |
| O2 | Idle Pi processes are closed by default. An agent whose Pi process has child processes is never closed for idleness |
| O3 | The idle period is 20 minutes |
| O4 | A chat tab loads the newest page of its history when it opens and older pages when the user scrolls up |

### Proposed here

| # | Decision |
|---|----------|
| P1 | The idle period is a config key and an environment variable; `0` turns the closing off (A1) |
| P2 | When the child-process check cannot run (no `pgrep`, Windows), the agent is not closed (A4) |
| P3 | `hello.agentStreams` and the `agentStreamsMode` feature are removed. A connection that subscribes to nothing receives no `agent_stream` frame, which is what `"none"` meant (B1) |
| P4 | No feature flag for subscriptions: no client would read it. A client on an older daemon gets `unknown_message_type` |
| P5 | Subscribing answers with the newest page and registers the subscriber in one step, so attaching has no gap and no repeat (B2) |
| P6 | A timeline has an id that changes whenever its rows are renumbered (rebuilt from Pi's file, replaced by a fork). A client says which timeline it holds; a different one gets a fresh page (B4) |
| P7 | A reconnect sends, per watched agent, the timeline id and last sequence number the client holds; an unchanged timeline answers with no rows (B2) |
| P8 | Text and reasoning deltas are batched for 40 ms before they are recorded and sent (B6) |
| P9 | The Pi session file is read in one worker thread that ends after 30 s without work (C1) |
| P10 | A timeline nobody watches, of an agent with no process, leaves memory after 10 minutes (C3) |
| P11 | **Choice.** `hasHistory` is true for a record that accepted a prompt (`lastUserMessageAt`) or has a persistence handle. A record written before `lastUserMessageAt` existed therefore counts as having history once it was ever spawned: the client never discards it as an empty draft (C2) |
| P12 | After a reconnect or a reset, a tab's loaded window is replaced by the newest page; older pages it had loaded are fetched again on scroll (C6) |

## Public contract

### Part A — Idle Pi processes

**A1. Configuration.**

| Where | Name | Default | Meaning |
|---|---|---|---|
| `config.json` | `agents.idleTimeoutMinutes` | `20` | Minutes without activity after which an agent's Pi process is closed. A number ≥ 0; `0` never closes |
| environment | `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES` | _(unset)_ | Wins over the file. A value that is not a number ≥ 0 is ignored |

**A2. Activity.** An agent's idle clock restarts when a session is attached, when a claim (turn,
compaction, session operation) is taken or released, and when `ensureSession` hands out the attached
session. Requests that only read the live session (`agent_session_stats_request`,
`agent_thinking_levels_request`, a model or thinking change) do not restart it and never start a process.

**A3. Provider contract** (`packages/server/src/agent/provider-contract.ts`).

```ts
interface AgentSession {
  /** Whether the session's runtime has child processes other than its own enabled stdio MCP
   *  servers (mcp-servers.md § Reaper, D16/D26). Absent: the session is never closed for idleness. */
  hasBlockingChildProcesses?(): Promise<boolean>;
}
```

**A4. Pi.** The transport exposes its process id. `hasBlockingChildProcesses`
(`providers/pi/child-processes.ts`, built 2026-12-26 per [mcp-servers.md](mcp-servers.md) § Reaper,
D16/D26 — this replaces the old `hasChildProcesses` `pgrep`-only rule) lists the direct children with
their argv — Linux: `pgrep -P <pid>` for the pids and `/proc/<child>/cmdline` (NUL-split) for the argv;
macOS: `ps -A -o pid=,ppid=,args=` filtered by ppid, argv split on spaces — and answers `true` when any
child matches none of the enabled stdio MCP entries (the argv-tail matcher `matchesMcpEntry`, with
the pure npm 11 `npx-process-title.ts` mirror for an npx process's rewritten `npm exec …` title
and interpreter/shebang handling; the entries reach the provider through an injected getter
reading `<agentDir>/mcp.json`, cached by fingerprint). Anything the check cannot tell (no pid, Windows, no `pgrep`/`ps`, an exit status other
than 0 or 1, an unreadable argv, an unreadable entries getter) is `true` and is logged once per daemon.
The mock provider answers `false`.

### Part B — Stream subscriptions

**B1. Removed.** `hello.agentStreams`; `server_info.features.agentStreamsMode`; the `agentStreams` member
of a `daemon_status` client entry; `Session.agentStreams`; `DaemonClientOptions.agentStreams`; the fixture
`hello.agentStreams.json`.

**B2. Wire** (`packages/protocol/src/messages.ts`; flat messages, real `sessionMessageSchema` members).

| Message | Fields |
|---|---|
| `agent_stream_subscribe_request` | `agentId`; `limit?` integer 0–500, default 0; `known?: { timelineId: string, seqEnd: number \| null }` |
| `agent_stream_subscribe_response` (page) | `ok: true`, `agentId`, `timelineId`, `items` (the newest `limit` projected items, oldest first), `seqStart`, `seqEnd: number \| null` (the timeline's last sequence number; `null` when it has no row), `hasOlder` |
| `agent_stream_subscribe_response` (unchanged) | `ok: true`, `agentId`, `timelineId`, `seqEnd`, `unchanged: true`; no `items` |
| `agent_stream_subscribe_response` (refused) | `ok: false`, `error: "not_found" \| "too_many_subscriptions"` |
| `agent_stream_unsubscribe_request` | `agentId` |
| `agent_stream_unsubscribe_response` | `ok: true` (also when there was no subscription) |
| `agent_stream` | unchanged shape; sent only to the sessions subscribed to its `agentId` |
| `fetch_agent_timeline_response` | gains `timelineId` and `hasOlder` |

A refusal is a domain answer, never an `rpc_error`. `not_found`: no record, or an archived agent (its
history stays available through `fetch_agent_timeline_request`). `too_many_subscriptions`: the session
already holds 64. `unchanged` is answered only when `known.timelineId` is the timeline's id and
`known.seqEnd` is its last sequence number. A repeat subscribe for an agent the session already watches
is a refresh: it answers again and leaves one subscription.

`agent_update`, `agent_todos_update`, `agent_ui_*`, `agent_archived` and
`agent_deleted` are still sent to every session.

**B3. SDK** (`packages/client/src/pistudio-client.ts`).

```ts
interface AgentStreamSnapshot {
  timelineId: string;
  items: unknown[];            // projected items, oldest first
  seqStart: number;
  seqEnd: number | null;
  hasOlder: boolean;
}
interface AgentStreamSubscription {
  /** Settles when the daemon answered the first request; rejects on a refusal (`AgentStreamError`) or an RPC error. */
  ready: Promise<void>;
  unsubscribe(): void;
}
timeline.subscribe(
  handler: PiStudioAgentStreamHandler,
  opts?: {
    limit?: number;                                        // rows wanted in snapshots; default 0
    known?: { timelineId: string; seqEnd: number | null }; // what the caller already holds
    onSnapshot?: (snapshot: AgentStreamSnapshot) => void;
  },
): AgentStreamSubscription;
```

`timeline.fetch` returns `timelineId` and `hasOlder` with each page.

**B4. Timeline id.** `AgentTimelineStore.id`: a random id per store, replaced when `replaceRows` installs
new rows. Sequence numbers are comparable only within one id.

### Part C — Lazy history

**C1. Provider contract.** `AgentClient.hydrateTimeline?(handle): Promise<TimelineRow[]>`,
`AgentClient.readTodos?(handle): Promise<AgentTodoList>`, `AgentSession.readTodos?(): Promise<AgentTodoList>`.
Their results and failure rules are unchanged: rows are `[]` for a missing or damaged file, a todo read
rejects for an unreadable one.

**C2. Wire.** `list_agents_response.agents[].hasHistory: boolean` (P11). The agent record's
`lastUserMessageAt` (declared in `entity-schemas.ts`, never written until now) is written when a prompt is
accepted.

## Behavior & algorithms

### Part A

```
every 60 s (timer unref'd; stopped by the shutdown runner):
    for each agent with a live session:
        skip unless eligible(agent)
        if await session.hasBlockingChildProcesses(): continue # absent member: never eligible
        skip unless eligible(agent)                           # activity may have come meanwhile
        record.persistence = session.describePersistence(); save
        agent.session = null                                  # detached before the close
        sweep the agent's retained UI surfaces
        log info { agentId, idleMinutes }
        session.close() in the background; a failure is logged

eligible(agent):
    idle timeout > 0
    and now - lastActive(agent) >= idle timeout
    and no claim held and no spawn in flight
    and lastStatus is neither running nor initializing
    and the agent has no pending agent_ui dialog
```

A5. Nothing is broadcast and the status does not change: a closed agent is in the state every agent is in
after a daemon restart. The next prompt, or any `ensureSession` caller, resumes it from the handle.

A6. Production bootstrap only. The dev daemon's mock sessions are not closed.

### Part B

```
on agent_stream_subscribe_request(session, agentId, limit, known):
    agent missing or archived            -> { ok: false, error: "not_found" }
    session holds 64 and not this one    -> { ok: false, error: "too_many_subscriptions" }
    store = the agent's timeline, seeded from the provider's history first (existing or new store)
    # from here to the registration nothing yields to I/O
    if known matches (store.id, store's last seq): answer = unchanged
    else: answer = newest `limit` projected items, hasOlder, seqStart, seqEnd, store.id
    register session under SessionSubscriptions key "agent_stream:<agentId>"
    return answer                         # on the wire before any frame of this subscription

on a stream event of agentId (appendStreamEvent, the single rule site):
    persisted event: append to the store (as today)
    subscribers = sessions subscribed to agentId
    if none: return                       # nothing is serialised
    serialise once, send to each

on session close: SessionSubscriptions disposes every "agent_stream:*" entry
on archive or delete: the agent's subscriber set is dropped
```

B5. A fork does not touch the source's subscriptions: it creates a new agent and broadcasts no reset.

B6. Delta batching, one batcher per turn, in front of `appendStreamEvent`:

```
on event from the provider:
    if it continues the held batch (assistant_message of the same messageId, or reasoning, held not final):
        join its text to the held batch
        if event.final: flush
        else if no timer: start one for STREAM_BATCH_MS = 40
    else:
        flush                              # order is kept
        if event is a non-final assistant_message or reasoning chunk: hold it, start the timer
        else: pass it on
flush: one event (joined text, the last `final`) -> appendStreamEvent: one seq, one frame
turn end (run settled or rejected): flush before the turn is settled
```

The stored rows are unchanged (`mergeChunk` already merges chunks into one row); a message now uses fewer
sequence numbers. Partial tool output keeps its own 200 ms coalescer.

B7. SDK behaviour.

```
subscribe(handler, opts):
    first local subscriber of the agent, or opts.onSnapshot given: send agent_stream_subscribe_request
        (limit = the largest limit among the agent's local subscribers, known = opts.known)
    answer with a page -> every local onSnapshot of that agent, then frames with seq > snapshot.seqEnd
    the SDK remembers per agent { timelineId, seqEnd } from snapshots and frames
on the connection opening again (a new daemon session):
    for each agent with local subscribers: subscribe again with the remembered `known`
unsubscribe of the agent's last local subscriber: agent_stream_unsubscribe_request (best effort)
```

A frame that arrives before the answer cannot exist (the daemon registers at the answer). A frame whose
`seq` is not above the remembered `seqEnd` is dropped.

B8. CLI. `attach` subscribes (live rows only, `limit` 0) and prints them; a refusal is a non-zero exit.
`run`, `send` and `wait` subscribe to nothing: they print the agent id (sprint-152 contract) and follow
`agent_update`. The reason of a failed turn is read from the timeline's newest rows (back to the turn's
own start) when the turn settles in `error`, not from frames seen on the connection.

B9. Desktop transfer connection (`desktop/crates/transfer`). Its `hello` no longer carries `agentStreams`
and it no longer requires `agentStreamsMode`: a connection that never subscribes receives no stream.

### Part C

C1. Reading the session file.

```
SessionFileReader (one per daemon):
    readRows(file)  -> Promise<TimelineRow[]>      # hydrateTimelineFromSessionFile, in the worker
    readTodos(file) -> Promise<AgentTodoList>      # readTodosFromSessionFile, in the worker
    one worker thread, started on the first request, ended after 30 s without work and at shutdown
    requests for the same (kind, file) while one is in flight share its result
    a worker that dies rejects what was in flight; the next request starts a new one
```

`ensureTimelineSeeded` and `timelineFor` become asynchronous; one seed per agent at a time, and a prompt
accepted while a seed is in flight waits for it, so history is in the store before the turn's first row.
`AgentTodosService` reads asynchronously: a read's result is dropped when a newer list was published or a
newer read started after it began. In the single binary the worker file is an extra entry of the build,
like Pi's own worker files.

C2. `hasHistory` replaces the client's guess from a fetched timeline: the title fallback, the "empty"
presentation, `discardIfEmpty` and the composer's "has this agent ever run" test read it. It becomes true
locally when the client's first prompt is accepted.

C3. Idle eviction. Each minute, a store is dropped when its agent has no live session, no stream
subscriber, no seed or claim in flight, and the store was neither read nor appended to for 10 minutes. A
later subscribe or fetch rebuilds it from Pi's file, with a new id. Sprint 150 left idle eviction out
because a rebuild renumbers rows under an open tab; here a store with a subscriber is never dropped, and
a client that returns with the old id gets a fresh page (P6).

C4. Workbench restore. On the first open: `list_agents_request` only. Each agent becomes a session with
an unloaded timeline and its `hasHistory`. Nothing is fetched or subscribed for a session with no mounted
chat tab.

C5. A mounted chat tab subscribes with `limit = 100` and what it holds as `known`. A snapshot replaces
the session's window (rows, `timelineId`, `seqEnd`, `hasOlder`, loaded); `unchanged` keeps it. Until the
first snapshot an agent with history shows a loading state, not the empty-chat text.

C6. Older pages. When the user scrolls near the top of a loaded window with `hasOlder`, the tab fetches
`{ direction: "before", cursor: seqStart, limit: 100 }`, one request at a time. A page with another
`timelineId` is dropped and the tab subscribes again. Adding a page above gives exactly the rows a replay
of the whole range from scratch gives (a tool call that starts in the older page and ends in the window is
one card), and the first visible row stays where it is on screen.

C7. Reconnect and reset. The SDK subscribes again (B7); the whole-timeline refetch of
`use-session-resync.ts` and of `use-timeline-reset-watch.ts` goes. Statuses still come from
`list_agents_request`. A session with no mounted tab keeps its window and learns of a change at its next
mount, through `known`.

## Data & persistence touchpoints

- `config.json`: `agents.idleTimeoutMinutes`.
- Agent record: `lastUserMessageAt` is written at acceptance; `persistence` is saved again when an idle
  process is closed. No new file.
- `packages/protocol/fixtures/external-clients/`: `formatVersion` 3 (a removed fixture and a removed
  `hello` field are breaking), dated `CHANGELOG.md` entry, fixtures for the four subscribe messages and
  the two new fetch fields.
- Version floor and `MIN_CLI_VERSION`: raised with sprint 166 (the wire break) and with sprint 167
  (`hasHistory`).

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| A prompt arrives while an idle process is being closed | The agent has no session any more: the prompt resumes a new process. The old one exits in the background |
| The idle sweep and a prompt race during the child check | Eligibility is checked again after the check; the agent is not closed |
| A dialog is pending, or the agent is compacting | Not eligible |
| `pgrep`/`ps` is missing or the children/argv cannot be read | Never closed; one warn line per daemon |
| An extension keeps state in the Pi process only, with no child process | Lost when the process is closed, as at a daemon restart |
| Subscribe for an agent with no history and no process (a draft) | An empty page, `seqEnd: null`, a real `timelineId` |
| Subscribe twice for one agent | One subscription; the second answer is a fresh page (or `unchanged`) |
| The session closes | Its subscriptions are disposed; nothing is sent to it |
| No subscriber | The event is recorded and nothing is serialised |
| A turn ends 10 ms after a text delta | The held text is flushed before the turn's end row and before the status is settled |
| The agent is archived or deleted mid-turn | The batcher flushes into the store the turn holds; nothing is sent |
| The worker dies during a read | The read rejects: rows count as `[]` and are retried by the next request; a todo read is logged and changes nothing |
| A todo read finishes after a newer live list | Its result is dropped |
| A store is rebuilt while a client holds a window of the old one | `known` does not match: the client's window is replaced by the newest page |
| A `before` page arrives from another timeline | Dropped; the tab subscribes again |
| The user sends while the tab's first snapshot is pending | The optimistic row is kept above the snapshot only if the snapshot does not hold that message; otherwise the snapshot's row replaces it |
| A client built for this wire meets an older daemon | `unknown_message_type` on subscribe; no stream. Not handled (no version gate) |
| An older desktop app meets this daemon | Its transfer connection refuses (`agentStreamsMode` missing). The app's minimum daemon version is raised with the wire break |

## Dependencies on other specs

- `timeline-streaming.md` — the store, the page shape and the delivery rules are amended (B2, B4, B6, C3).
- `agent-lifecycle.md` — a new way for a live session to end (A).
- `websocket-protocol.md` — `hello` loses a field; a new subscription family (B).
- `agent-todos.md` — the reads become asynchronous (C1).
- `external-client-fixtures.md` — a breaking fixture change (B).
- `single-binary-daemon.md` — one more worker entry (C1).

## Acceptance criteria

Part A
- [x] Given an idle agent with a live session and no child process, when the idle period has passed, then
      its Pi process is gone, its status is unchanged and nothing was broadcast. (Live: 2 processes → 0 at 97 and
      99 s after their turns with a period of 1 minute; both `idle`; no `agent_update` push.)
- [x] Given that agent, when a prompt is sent, then the turn runs on a resumed process with its history. (Live:
      `turn_started` 224 ms after the request, 260 ms for a 10.6 MB session; the model answered from the old history.)
- [x] Given an agent that is running, compacting, has a pending dialog or whose Pi has a child process,
      then it is not closed. (Live: a pending dialog for 6 min 30 s and a 292 s turn, both kept, both closed once idle.
      Compacting and a Pi with a child process: by tests only, `idle-session-reaper.test.ts` and the real-process
      `child-processes.test.ts`; a bash-tool `cmd &` is not a child of Pi, so it does not keep the agent open.)
- [x] Given `agents.idleTimeoutMinutes: 0` or `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES=0`, then nothing is
      closed. (Live: the variable, 190 s with the process kept; the config key by `daemon-config.test.ts` and
      `idle-sessions-e2e.test.ts`.)
- [x] Given the active tab's stats poll every 12 s, then a closed agent is not started by it and an idle
      one is still closed. (Live: a closed agent's open tab polled and started no process; an agent resumed in that tab
      closed 1–2 minutes after its turn with the tab still polling.)

Part B
- [x] Given two clients where one watches agent X, when X streams, then only that client receives
      `agent_stream` frames, and both receive `agent_update`. (Live: client 2 received 0 `agent_stream` frames in 10 runs,
      client 1 38–48 against 283–346 on the baseline; both received `agent_update`.)
- [x] Given a client that subscribes while a turn is streaming, then the page plus the frames after it
      hold every recorded row exactly once. (Live: 7 of 7 mid-answer subscriptions equal the first client's text and the
      stored text; no frame at or below the page's `seqEnd`.)
- [x] Given a reconnect with nothing new, then the subscribe answer is `unchanged` and carries no row. (Live: the SDK's
      reconnect after a killed socket produced no snapshot and the frames went on with contiguous `seq`; the wire answer
      itself was not captured live, the daemon e2e test asserts it.)
- [x] Given a fork, then a subscribed client ends with the new timeline and a new `timelineId`. (Live: the second
      workbench window ended on the forked timeline and streamed the next turn; the `timelineId` itself is asserted by
      the daemon e2e test, not seen in the UI.)
- [x] Given a streamed answer, then text frames arrive at most every 40 ms, the stored row holds the whole
      text, and the turn's end row follows the last text. (Live: 38–48 frames for answers of 4 000–6 500 characters, the
      stored text equals the frames' text in 8 of 8 comparable runs. A gap shorter than 40 ms was seen in 2 of 10 runs
      (9 ms, 25 ms), not attributed; the four runs that recorded each gap's `final` flag show none. The end row's
      order after the last text is covered by the unit and turn tests, not checked live.)
- [x] `hello.agentStreams` and `agentStreamsMode` exist nowhere in the code, the fixtures or the documents
      that describe the current wire. (Checked with `rg` over `packages`, `desktop`, `docs` and `swe` after the
      documents of `swe/features/daemon-status-rpc.md` and `desktop-transfer-engine.md` were corrected; what remains
      is dated history: sprint records, grills, the changelog and the sprint-098 sections that say what replaced it.)
- [x] The CLI's `run`, `send`, `attach` and `wait` behave as before against a real daemon, including the
      reason of a failed turn. (Live: `run`, `send`, `attach --until-idle`, `agent wait`, `attach <unknown>`; a rejected key
      gave exit 1 with the gateway's 401 text on stderr and in `--json`.)

Part C
- [x] Given a daemon with N agents, when the workbench connects, then it sends one `list_agents_request`
      and no timeline request for an agent with no open tab. (Live, `packages/server/docs/lazy-history-live-results.md`:
      five agents, 22 requests, none a timeline fetch (68 and 50 before), 26 KB received (12.39 MB before); the one open
      tab sent `agent_stream_subscribe_request`, twice in the dev build's StrictMode.)
- [x] Given a conversation of several thousand rows, when its tab opens, then about 100 items are loaded
      and scrolling up loads the rest page by page with no jump. (Live: 13.2 MB / 9,013 items: 100 items, 127 KB, on
      screen 165 ms after the click; 90 older pages, 8,913 items, 4.6 s to the first message. "No jump": sprint 167 task 005,
      not repeated.)
- [x] Given a 10 MB session file, when its timeline or todo list is read, then the daemon's event loop is
      never blocked for more than 25 ms (63 ms before). (Live, 13.2 MB: at most 19.2 ms at the open, 4.5 ms at the end of
      a turn (the todo read), 5.1–5.8 ms at connect; 31.5–38.2 ms before.)
- [x] Given the compiled single binary, then a timeline is rebuilt from a Pi session file (the worker is
      in the binary). (Live, linux-x64: the 13.2 MB conversation opened in 207 ms; `npm run test:binary` step too.)
- [x] Given an agent that was closed for idleness and that nobody watches, then its timeline leaves memory
      after 10 minutes and is rebuilt when a tab opens. (Live: five timelines evicted 660 s after their Pi sessions
      closed, heap 55.3 → 42.1 MB; a tab opened afterwards rebuilt the 13 MB one in 333 ms.)
- [x] Given a restored session that was never opened, when its tab is closed, then the agent is not
      deleted. (Live: closing the tab of a restored conversation, and closing the page, left all five agents listed;
      the never-opened case is `use-agent-stream.test.ts` and `materialize.test.ts`.)
- [x] Given a reconnect, then no whole timeline is fetched again. (Live: 16 requests, 0 fetches, two `unchanged`
      answers, 7.3 KB; 63 requests, 50 fetches, 12.39 MB before.)

## TODO(verify)

- Whether an idle Pi with the `core` pack (and with `science`) has child processes. With none, the
  planning probe showed no child. If the curated packs leave one, O2 closes almost nothing and the owner
  decides again (s165/t001, probed before the rest is built). **Answered (s165/t001, and again live in
  s165/t003):** none, for both packs; idle Pi processes with the `core` pack had no child during the live run.
- Whether a background job the agent started through Pi's bash tool survives the close of its Pi process.
  The audit's first answer said it dies; that was not verified (s165/t003). **Answered (s165/t003):** it survives.
  Pi's bash tool starts its shell detached; once the tool call ends the job (`sleep 600 &`) is a child of the user's
  `systemd --user`, not of Pi, so `pgrep -P` finds nothing, the agent is closed, and the job outlived the close and a
  daemon restart.
- How long the resume of a large session takes at the next prompt (s165/t003). **Answered (s165/t003):** `turn_started`
  224 ms after the request for a 37 KB session, 260 ms for 10.6 MB / 6010 entries (a compacted history), against 4 ms
  warm; the model's first token follows at the same 1.7–1.9 s as warm.
- What the thinking-level menu and the status bar show for an agent with no process; today that state
  only follows a daemon restart (s165/t003). **Answered (s165/t003):** the status bar shows `—`, `--`, `--` and the model
  by its raw id; the thinking button reads `Thinking` and the menu lists all seven levels with none marked, exactly as
  after a daemon restart. After a resume the figures and the model name return but the thinking level stays unshown
  (finding in the results file, for the owner).
- `pgrep` on macOS from the single binary (s165/t003, read; macOS is not run). **Answered (s165/t003):** `pgrep -P` is
  in macOS's `pgrep` (BSD); not run. On Linux a host without `pgrep` closes nothing and warns once (run).
- Whether a worker thread started from the compiled binary loads the Pi SDK (s167/t001, proved before the
  rest of the task). **Answered (s167/t001, live in s167/t006):** yes, on linux-x64: the binary's worker opened a Pi
  session and the 13.2 MB conversation was read in it (207 ms cold); macOS and Windows not run.
- The cost of handing rows that hold base64 images from the worker to the main thread (s167/t001). **Answered
  (s167/t001):** a 31.6 MB file with about 28 MB of image data stalled the loop 7–8 ms, no more than the text-only one.
- Which workbench features read a session's whole local timeline. Found at planning:
  `use-fork-action.ts` (`collectConfirmedUserRows`), `session-presentation.ts`, the compaction-pending
  checks (s167/t003). **Answered (s167/t003):** fork correlation matches the window's tail (`messagesOfWindow`); the
  sidebar's "empty" reads `hasHistory`; the pending-compaction checks need only the window. One behaviour changed:
  `lastErrorReason` reads the window, so a failed session whose tab was never opened shows `turn failed` with no
  reason (confirmed live in s167/t006, finding for the owner).
- Whether a session with no mounted tab drops live events today and what brings it up to date when its
  tab opens (s167/t004). **Answered (s167/t004):** it dropped them (and since sprint 166 receives none); its window
  goes stale and the next mount's `known` brings it up to date (`unchanged` or the newest page).
