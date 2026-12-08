# Feature — Extension activity in the timeline

> **Status: built (sprint 169), live-checked against a real Pi on 2026-12-08** (`packages/server/docs/extension-activity-live-results.md`).
> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [timeline-streaming.md](timeline-streaming.md) (timeline store, projection, hydration),
> [daemon-performance.md](daemon-performance.md) (stream subscriptions, idle sweep, delta batching),
> [agent-sessions.md](agent-sessions.md) (turn acceptance, `busy`), [context-compaction.md](context-compaction.md)
> (the compaction handler's own subscription), [agent-providers.md](agent-providers.md) (provider contract),
> [../architecture/external-client-fixtures.md](../architecture/external-client-fixtures.md).
> Source: [../notes/extension-compat-survey.md](../notes/extension-compat-survey.md). `Dn` and `Pn` cite
> its decisions and probe results.
> Siblings: [extension-tool-calls.md](extension-tool-calls.md), [extension-surfaces.md](extension-surfaces.md).

## Purpose

Pi extensions add to a conversation in three ways the daemon does not carry today, all seen live (P1–P6):

1. **Custom messages.** `pi.sendMessage({customType, content, display})` puts a message in the
   conversation; 27 of the 76 surveyed extensions call it. Pi emits it as `message_start`/`message_end`
   with `role: "custom"` and writes a `custom_message` session entry. The event mapper and the session
   hydration both drop it, so a client sees the assistant answer a message it never saw (P1).
2. **Injected user messages.** `pi.sendUserMessage(text)` (25 extensions) adds a user message. Pi emits
   `message_start`/`message_end` with `role: "user"`; the mapper drops those frames, so live clients see
   an answer to an invisible prompt (P3). A reload shows it, because hydration maps user messages.
3. **Turns Pi starts on its own.** A `sendUserMessage` from a timer, an event handler or a command
   handler starts a run with no client prompt. The daemon subscribes to a session only while a client's
   turn runs, so such a run reaches no client at all: no rows, no status change (P5, P6). Custom
   messages sent while idle are lost the same way (P4).

This feature records **everything a session emits, whenever it emits it**, adds a `custom_message`
stream event, maps Pi's user messages to user rows, and gives a turn Pi starts on its own the same
lifecycle as a client's (D1).

**Out of scope:** extension tool cards ([extension-tool-calls.md](extension-tool-calls.md)), status,
widget and notify surfaces ([extension-surfaces.md](extension-surfaces.md)), custom message renderers
(`registerMessageRenderer` never runs in RPC mode), and attributing an injected user message to its
extension (D2).

## Public contract

### Wire: one new `AgentStreamEvent` kind (`packages/protocol/src/messages.ts`)

| Field | Type | Notes |
|---|---|---|
| `kind` | `"custom_message"` | |
| `customType` | `string` | The extension's own type name, verbatim |
| `text` | `string?` | The message's text blocks joined, ANSI escape sequences removed; markdown |
| `images` | `ImageAttachment[]?` | The message's image blocks (`{mimeType, data}`) |

- A message with `display: false` never produces this event (D3). Its `details` is carried since sprint 174 (D4 reversed, `features/custom-message-rows.md`).
- It is a persisted row (it has a `seq`, it is on fetched pages and in the subscribe snapshot), like
  `user_message`.
- No feature flag: a client that does not know the kind ignores it (`docs/agent-stream-events.md`).
- Additive fixture `packages/protocol/fixtures/external-clients/agent_stream.custom_message.json`
  (`since` the release that ships it); no `formatVersion` change.

### Behaviour changes on existing messages (no schema change)

| Message | Change |
|---|---|
| `agent_stream` `user_message` | Also sent for a user message an extension injected, during a turn or as the first row of a turn Pi started. Plain row, no marker (D2). Its `messageId` is daemon-minted |
| `agent_stream` `turn_*` | Also sent for a turn Pi started on its own |
| `agent_update` `status` | `running` when Pi starts a turn on its own, then exactly one `idle` or `error` when it settles, as for a client's turn |
| `send_agent_prompt` | Refused `busy` while a turn Pi started is running, as while a client's turn runs |
| `interrupt_agent` | Interrupts a turn Pi started; its `turn_canceled` and `idle` come from the turn |
| Rows outside any turn | A custom message sent while idle is recorded and sent as its own row; the status does not change |

### Provider contract (`packages/server/src/agent/provider-contract.ts`)

No new member. Two existing ones gain a rule:

- `subscribe(cb)`: events a session emits before its first subscriber are held (at most 256; when more
  arrive the oldest are dropped and one `warn` is logged) and delivered to the first subscriber, in
  order, before anything else. A session can emit before the daemon attaches to it (Pi runs
  `session_start` handlers at process start).
- A provider emits a turn's `turn_started` and its one terminal event (`turn_completed`, `turn_failed`,
  `turn_canceled`) for **every** run, whoever started it, and emits `turn_failed` with the exit reason
  when its process dies while any run is active.

### Shared helper, workbench, CLI

- `@av-pi-studio/protocol` exports `stripAnsi(text: string): string` (`src/ansi.ts`; removes CSI and OSC
  escape sequences; pure, no dependencies). It lives in `protocol` because the daemon applies it and
  `server` does not depend on `client`. The sibling specs reuse it for tool output and surface text.
- Workbench timeline: a `custom` row kind rendering `customType` as a muted label and `text` as markdown
  (the shared timeline markdown renderer), with images through `InlineImage`, mirroring Pi's TUI default
  (`[customType]` above the content).
- CLI (`agent-commands.ts`): prints a custom message as `[<customType>] <text>`.

## Behavior & algorithms

### One recorder per attached session (`AgentService`)

Today each client turn subscribes to its session for the length of `run()`, and the compaction handler
subscribes for the length of `compact()`. Both windows go away. `AgentService.attach(agentId, session)`,
composed into `onSessionAttached` in both bootstraps next to the UI and todos bridges, subscribes once
for the session's life; that subscription is the only path from a session's events to the timeline.

```
attach(agentId, session):
    state = recorders[agentId] = { session, batcher: createStreamDeltaBatcher(deliver), queue: resolved,
                                   expectedEchoes: [], providerTurn: none }
    state.unsubscribe = session.subscribe(event => enqueue(agentId, event))
    # the session's held events (see Provider contract) arrive first, through the same path

enqueue(agentId, event):                       # keeps order across the async seed
    state.queue = state.queue.then(() => record(agentId, event)).catch(log)

record(agentId, event):
    if agent gone or archived: return          # timelineFor refuses; the event is dropped
    timeline = await timelineFor(agentId)      # seeds from history first after a restart
    if event.kind == "user_message":
        if consumeEcho(state, event.text): return     # the client's own prompt or steer, already recorded
        event = { ...event, messageId: randomUUID() } # injected (D2)
    if event.kind == "turn_started": onTurnStarted(agentId, timeline)
    state.batcher.accept(event)                # deliver = appendStreamEvent(agentId, timeline, …)
    if isTurnEnd(event):
        state.batcher.flush()
        state.expectedEchoes = []
        onTurnEnded(agentId, event)

detach(agentId):                               # the session is replaced, closed, archived or deleted
    state.batcher.flush(); state.unsubscribe(); settle a provider turn still open as for an exit
```

The client turn path keeps its own responsibilities and loses its subscription:

```
beginTurn(turn):        as today (status running, the user's row), then
                        state.expectedEchoes.push(turn.prompt)
executeTurn(turn):      await session.run(prompt); await recorder queue drained;
                        settle as today from the timeline's last row
handleSteer / follow-up: as today (optimistic row), then on success push the message text to
                        state.expectedEchoes
handleCompact:          no subscription; still appends the `failed` row when compact() throws after a
                        `started` row with no terminal row (it reads the recorder's last compaction row)
```

### Echo matching (`consumeEcho`)

Pi echoes every user message it adds, including the client's own prompt, steers and follow-ups, which
the daemon already recorded when it accepted them. Pi expands a prompt template or skill command
(`/name …`) before echoing it, so the echo of a `/…` message is not the text the client sent.

```
consumeEcho(state, text):
    i = first index in state.expectedEchoes with entry == text
    if none: i = first index with entry starting with "/"   # an expanded template or skill
    if none: return false                                   # injected by an extension
    remove entry i; return true
```

The list is cleared at every turn end, so a steer Pi never delivered (an abort) cannot swallow a later
injected message with the same text.

### A turn Pi starts on its own (D1)

```
onTurnStarted(agentId, timeline):
    if a client turn is in run():                  return    # its own run
    timeline.startEpoch()
    state.providerTurn = { pending: true }
    takeClaim():
        if manager.isClaimed(agentId):              # a client turn still settling (P6: Pi answers the
            after service.turnSettled(agentId):     # command `handled`, then starts the run), or a
                if state.providerTurn still open: takeClaim()   # compaction or session operation
            return
        release = manager.claim(agentId, "turn")
        state.providerTurn = { release }
        setStatus(agentId, "running"); broadcast agent_update { status: "running" } to every session

onTurnEnded(agentId, event):
    if no state.providerTurn: return               # a client turn settles itself
    wait for the claim if it is still pending, then
    status = event is turn_failed, or the last row is turn_failed or error ? "error" : "idle"
    setStatus(agentId, status); broadcast agent_update { status }; release(); providerTurn = none
```

- `hasTurn(agentId)` is true while a provider turn is open, so `interrupt_agent` sends Pi's `abort` and
  does not force the status itself.
- The idle sweep already skips an agent whose claim is held.
- `lastUserMessageAt` is not stamped: an agent with a live session already has a persistence handle, so
  `hasHistory` is already true.
- No title generation for a turn Pi started.

### Pi adapter (`providers/pi/`)

```
event-mapper.map(raw):
    message_end, message.role == "user"   -> user_message { text: textOf(content), images: imagesOf(content) }
    message_end, message.role == "custom" -> display == true ? custom_message { customType,
                                               text: stripAnsi(textOf(content)), images } : nothing
    message_start (any role)              -> nothing   # message_end carries the same complete message
    (system, assistant and toolResult messages: unchanged)

PiAgentSession:
    runActive: set on agent_start, cleared on agent_settled      # replaces turnRunning for exits
    handleProcessExit(reason): if runActive or a run() is pending: emit turn_failed { error: reason }
```

`textOf` and `imagesOf` are the helpers `session-hydration.ts` already uses for user messages; a string
`content` is its own text.

### Hydration (`session-hydration.ts`)

A `custom_message` session entry with `display: true` maps to the same `custom_message` event (text
stripped of ANSI, images kept); one with `display: false` maps to nothing. The entry's position in the
active branch is its position in the timeline, which is where the live row landed (P1: after the tool
result, before the assistant's answer).

### Mock provider

A `#ext` prompt recipe (`providers/mock/ext-script.ts`, echoed by `#ext help`), so the dev daemon and
daemon tests exercise every path with no Pi process:

| Recipe | Emits |
|---|---|
| `#ext custom` | a `custom_message` (with markdown) inside the turn |
| `#ext inject` | inside the turn, a `user_message` with no `messageId` and the assistant's answer |
| `#ext idle` | the turn ends; 1 s later a `custom_message` outside any turn; 2 s later a whole turn (`turn_started`, a `user_message`, an answer, `turn_completed`) with no `run()` |
| `#ext early` | on the next session the mock creates, a `custom_message` emitted before any subscriber |

## Data & persistence touchpoints

- Timeline store: new rows only; `custom_message` is an `other` item in the projection (no collapsing).
- Pi's session file is the durable history and already holds custom messages and injected user messages;
  nothing new is written by the daemon. The agent record changes only through `setStatus`.

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| Custom message with `display: false` | Nothing on the wire, live or hydrated (D3) |
| Custom message with empty content | A row with `customType` and no `text` |
| Custom message text with ANSI styling | Escape sequences removed before it leaves the daemon |
| Extension injects a user message with the same text as a pending client steer | Treated as that steer's echo; the steer's row stands for both. Accepted: indistinguishable on Pi's wire |
| A client turn's `/template` prompt | Its expanded echo is consumed, no second row (live); a reload shows the expanded text, as today |
| Pi starts a run while a client turn is still settling (P6) | Rows are recorded at once; the claim and `running` follow when the client turn's claim is released |
| Pi starts a run while a compaction or session operation holds the claim | Same: recorded at once, claimed after |
| A client sends while a provider turn runs | `busy`, as for a client turn |
| Pi's process exits during a provider turn | `turn_failed` with the reason, status `error`, claim released |
| Agent archived or deleted during a provider turn | Its rows are dropped (the timeline refuses); the claim is released when the recorder detaches; no `agent_update` |
| Events before the daemon attaches (Pi `session_start` handlers) | Held and delivered to the recorder first, up to 256 |
| An event arrives while the store is seeding after a restart | Queued behind the seed; order preserved |
| A custom message while idle and nobody subscribed | Recorded; not serialised (as any row) |

## Dependencies on other specs

- [timeline-streaming.md](timeline-streaming.md): `appendStreamEvent`, epochs, projection, hydration.
- [daemon-performance.md](daemon-performance.md): the batcher and the idle sweep's claim rule.
- [extension-surfaces.md](extension-surfaces.md) reuses `stripAnsi` and the held-events rule for the UI
  channel.

## Acceptance criteria

- [ ] Given an extension calls `pi.sendMessage({display: true})` during a tool call, then a subscribed
      client receives a `custom_message` row between the tool's row and the assistant's answer, and a
      fetch after a daemon restart returns it in the same place.
- [ ] Given `display: false`, then no frame or fetched row carries it.
- [ ] Given an extension injects a user message during a turn, then exactly one `user_message` row
      appears for it, and the client's own prompt still has exactly one row.
- [ ] Given a client steers twice during a turn, then the timeline has exactly one row per steer.
- [ ] Given a `/skill:x` prompt that Pi expands, then the live timeline has one user row for it.
- [ ] Given an extension starts a run from a timer while the agent is idle, then clients receive
      `agent_update running`, the run's rows in order (`turn_started` first) and exactly one
      `agent_update idle`; a `send_agent_prompt` during it is refused `busy`.
- [ ] Given a command handler starts a run (P6), then the command's turn settles `idle`, and the run
      that follows is recorded and settles as a provider turn.
- [ ] Given `interrupt_agent` during a provider turn, then the turn ends `turn_canceled` and `idle`.
- [ ] Given Pi's process is killed during a provider turn, then a `turn_failed` row and `error` follow.
- [ ] Given a custom message sent while idle, then one row is recorded and the status stays `idle`.
- [ ] Given an extension sends a custom message from `session_start`, then it is in the timeline.
- [ ] A manual compaction still records exactly one `started` and one terminal row.
- [ ] The workbench renders a custom row with its `[customType]` label and markdown body; the CLI
      prints it.
- [ ] Live check against a real Pi with the probe extension (`notes/extension-compat-survey.md`
      appendix): P1, P3, P4, P5 and P6 show the rows above; results recorded in
      `packages/server/docs/extension-activity-live-results.md`.

## Test plan

- `event-mapper.test.ts`: user and custom `message_end` mapping; `display: false`; ANSI removed;
  `message_start` ignored.
- `session-hydration.test.ts`: `custom_message` entries, both `display` values.
- A daemon test per recipe of `#ext`, through the dev daemon and `connectTestClient`: rows, statuses,
  `busy`, interrupt, echo matching with steers and a `/` prompt.
- `pi/agent.test.ts`: held events before the first subscriber (bound and order); `turn_failed` on exit
  during a run nobody started with `run()`.
- Compaction handler test still passing unchanged in its assertions.
- Protocol: schema test and the fixture's Layer A/B tests.

## TODO(verify)

- ~~Whether Pi echoes a steer of an extension command.~~ Answered live (2026-12-08): the steer is accepted, the
  daemon's optimistic user row `/probe-run` appears, Pi drops the command (it never runs) and no echo follows; the
  stale expected-echo entry lives until the next matching message. See the live-results file, finding 2.
