# Steering queue controls: Edit, Send now and Send all now

> **Status:** built 2026-12-11 (sprint 184) and checked live on Linux against a real Pi in two browser windows
> (`packages/server/docs/steering-controls-live-results.md`). Not run: the desktop window (shared workbench, covered by
> the gate), Chromium, macOS, Windows.
> **Origin:** owner request 2026-12-11 ("ability to edit the steering message by putting it back in the composer;
> ability to force a steering message: cancel the current agent turn and send the steering message"). The three
> behaviour decisions (S2, S3, S1's merge) are the owner's, settled in conversation the same day; the rest are
> proposals taken as accepted with the plan. **Send all now** (S16) was added at the owner's request the same day:
> the oldest queued message becomes the prompt and the rest stay queued, shown as a bar above the composer.
> **Related:** [agent-sessions.md § Steering & follow-up](agent-sessions.md), [composer-ui.md § Steering](composer-ui.md),
> [extension-activity-timeline.md](extension-activity-timeline.md), `docs/agent-stream-events.md`.

## Problem

While a turn runs, the composer offers **Steer**: the message goes into Pi's steering queue and is delivered after
the current tool calls. Once steered, a message cannot be changed or hurried:

- a typo or a wrong instruction can only be corrected with another steer, and both reach the model;
- an urgent correction waits for the running tool (a long build, a test suite) to finish.

Pi's own terminal UI has both: a key that puts every queued message back in the editor, and Esc, which does that
and cancels the turn. Pi Studio exposes neither.

## What the user gets

On a queued message in the timeline, two buttons:

- **Edit** takes the message out of the queue and puts it back in the composer (text and images).
- **Send now** takes it out of the queue, stops the current turn, and sends it as a new prompt.

Other queued messages are left in the queue in both cases.

Above the composer, while two or more messages are queued, a bar "N queued" with **Send all now**: it stops the
current turn and sends the queued messages, oldest first.

## Decisions

| # | Decision |
|---|---|
| S1 | **Edit** removes the message from Pi's queue and from the timeline, and returns its text and images to the window that pressed Edit. They are **merged** into the composer: the pulled-back text first, a blank line, then whatever the composer held; the pulled-back images are added after the images already attached. An empty (blank) composer gets the text alone. *(owner)* |
| S2 | Pi's queue can only be emptied as a whole (`clear_queue`). Every other queued message, **extension-queued ones included**, is put back as it was: same queue (steering or follow-up), same order. Messages Pi Studio queued are put back from the daemon's own copy (text and images); an extension's come back as text only (`clear_queue` returns text). Extension *notes* (`pi.sendMessage` during a turn) sit in Pi's lower queue, invisible to RPC, and are **dropped** by `clear_queue`: accepted as a known limit, the same as Pi's own terminal UI. *(owner)* |
| S3 | **Send now** removes the message from the queue, cancels the running turn (if any) and sends the message as a new prompt. The other queued messages **stay queued**, in order, and are delivered during the new turn: the agent reads them after the forced message, even ones written before it. This order inversion is accepted. *(owner)* |
| S4 | The daemon keeps **its own copy of each agent's queue**: for every message it queued, `messageId`, kind (steer or follow-up), the text as typed, images, and the text as Pi holds it (S5). Pi's queue has no ids; this copy is what gives a queued message an identity. |
| S5 | `steer` and `follow_up` go to Pi as **requests**, not notifications, so the daemon learns the `disposition` and the text as Pi stored it (Pi expands `/skill:` commands and prompt templates before queuing). Pi's form is the last entry of the `queue_update` that precedes Pi's answer; when it cannot be learned the typed text stands in. A steer Pi answers `handled` (an input hook consumed it) queued nothing: its row is retracted (S7). *Seen with a real Pi (s184/t007): the `queue_update` is written before the answer for `steer` and `follow_up`, and a `handled` steer writes none.* |
| S6 | `queue_update` gains optional parallel arrays **`steeringIds` / `followUpIds`** (`string \| null` per entry; `null` = not queued by Pi Studio). Every window can then tell which timeline rows are queued and offer the buttons. A connection that subscribes to an agent's stream while its queue is not empty gets one `queue_update` right after the subscribe answer. |
| S7 | A new stream event **`user_message_retracted {messageId}`** removes a user row that never reached the model. It is stored on the timeline like any row (so a late page fetch replays it); Pi's session file never held the message, so hydration after a restart agrees. |
| S8 | Two requests behind one feature flag, **`steeringControls`**: `steer_retract_request` `{agentId, messageId}` and `steer_force_request` `{agentId, messageId?}` (without `messageId`: the oldest queued message, S16). Outcomes are answers with a closed `reason`, not `rpc_error` (§ Public contract). They work for follow-ups too (the daemon knows the kind); the workbench only ever queues steers. |
| S9 | Every change to an agent's queue (steer, follow-up, retract, force) runs **one at a time per agent**. While a retract or a force runs, Pi's `queue_update` events are held and replaced by one final `queue_update` when it ends, so no client ever sees the queue empty for a moment (which would read as "delivered"). |
| S10 | Force cancels with the existing interrupt and then waits for the agent's turn to settle (its claim released), **at most 30 s**. On timeout everything is put back, the forced message included, and the answer is `cancel_timeout`. *Seen with a real Pi: a turn inside a long bash call settles about 5 ms after the interrupt (6–11 ms to the answer), also when the command ignores `INT`, `TERM` and `HUP`; the timeout never fired.* |
| S11 | The forced message's old row is retracted and the prompt adds **a new row at the end**, after "(canceled)", where the agent actually reads it. |
| S12 | Echo bookkeeping: the daemon expects Pi to echo every message it recorded, but forgets those expectations at a turn's end. Messages **still queued** keep their expectation past a turn end (needed by Force, where queued messages outlive the canceled turn; the same gap may duplicate rows today after Stop then Send, § Review findings). |
| S13 | **No confirmation** before Send now or Send all now, like the composer's Stop button. |
| S14 | Send now and Send all now are refused while the agent is **compacting** (`compacting`); Edit is allowed then. |
| S15 | The idle-process reaper never closes a Pi process whose queue holds a message Pi Studio queued (after a Stop the agent is idle with a non-empty queue; closing it would lose the queue). *Seen with a 1-minute period: an idle agent with nothing queued closed at about 100 s, the one holding a queued message was still alive at 150 s and Send now on it worked.* |
| S16 | **Send all now** is Send now on the **oldest** message Pi Studio queued: `steer_force_request` without `messageId`. The turn is canceled, the oldest becomes the prompt, and the rest stay queued (S3), so the agent reads them in the order they were written and nothing is inverted. They are **not joined** into one prompt: each keeps its row, its images and Pi's expansion of `/skill:` commands and templates. Pi hands the remaining ones over one per step, unless the user's Pi settings say `steeringMode: "all"` (the daemon never sets it). *(owner)* *Seen with a real Pi: the forced prompt and the first remaining message reach the model in one request, the next one a step later.* |

## Behavior

### The daemon's queue copy (S4, S5, S6)

- **Steer / follow-up:** record the row (as today), send the Pi request, then add `{messageId, kind, text, images,
  piText}` to the copy. `handled` → no entry, retract the row. A rejected request (Pi refuses an extension command)
  stays as today: `rpc_error`, no entry.
- **Each `queue_update` from Pi** (not held, S9): the copy's entries of each kind must appear in Pi's list in order
  (compared by `piText`); an entry that is no longer there was delivered and leaves the copy. The forwarded event
  carries `steeringIds` / `followUpIds`: the matching entry's `messageId`, `null` for strings the copy does not own.
- **Session detached** (process closed, crashed, respawned, agent archived or deleted): the copy is dropped. If it
  held entries, one `queue_update` with empty lists and empty id arrays goes out.
- **Turn end:** entries still in the copy keep their echo expectation (S12).

### Edit (`steer_retract_request`)

1. Not in the copy → `{ok:false, reason:"not_queued"}`.
2. Hold Pi's `queue_update`s. `clear_queue` (request) → `{steering, followUp}`.
3. The message's `piText` is not in the returned list → Pi delivered it meanwhile: put everything back, answer
   `not_queued`.
4. Put back every other returned string, in order, into its own queue: Pi Studio's entries from the copy (text and
   images, same `messageId`, echo expected, no new row); others as text (S2). A put-back that Pi rejects is logged;
   for a Pi Studio entry its row is retracted.
5. Append `user_message_retracted {messageId}`, release the hold with one `queue_update`, answer
   `{ok:true, text, images}` (the text as typed, not Pi's expanded form).

### Send now (`steer_force_request`)

1. `messageId` given and not in the copy, or none given and the copy is empty → `not_queued`. The agent's claim is
   held by a compaction → `compacting`.
2. Hold, `clear_queue`. The target is the given message; without `messageId` it is the copy's oldest entry that is
   still in the returned lists (one delivered meanwhile is skipped). No target in the returned lists → put
   everything back, `not_queued`.
3. A turn is in flight → interrupt, then wait for its claim to be released (≤ 30 s, S10). Timeout → put everything
   back (the forced message first, where it was), `cancel_timeout`.
4. Accept the message as a prompt through the normal send path (claim, `running`, answer at acceptance). Refused
   `busy` (another client's prompt took the agent after the cancel) → the message is out of the queue: retract its row,
   put the others back into that turn, answer `{ok:false, reason:"busy", text, images}`.
5. Accepted → append `user_message_retracted` for the old row, then the turn's rows begin as for any prompt (a new
   user row, S11). Put the others back (as Edit step 4) once the run is accepted, release the hold, answer `{ok:true}`.

No turn in flight (the agent is idle with a leftover queue after a Stop): step 3 is skipped.

## Public contract

### Wire (append-only, `packages/protocol`)

```ts
// queue_update stream event: two new optional fields
{ kind: "queue_update", steering?: string[], followUp?: string[],
  steeringIds?: (string | null)[], followUpIds?: (string | null)[] }

// new stream event (stored)
{ kind: "user_message_retracted", messageId: string }

steer_retract_request  { requestId, agentId, messageId }
steer_retract_response { requestId, agentId, ok: true, text: string, images?: ImageAttachment[] }
                     | { requestId, agentId, ok: false, reason: "not_queued" }
steer_force_request    { requestId, agentId, messageId? }   // absent: the oldest queued message (S16)
steer_force_response   { requestId, agentId, ok: true }
                     | { requestId, agentId, ok: false, reason: "not_queued" | "compacting" | "cancel_timeout" }
                     | { requestId, agentId, ok: false, reason: "busy", text: string, images?: ImageAttachment[] }
```

- `server_info.features.steeringControls`. An unknown agent or an archived one is an `rpc_error` (as for a send).
- Both `reason` unions are closed; a client treats an unknown value like `not_queued`.
- Old clients ignore the new fields and the new event kind (the reducer's unknown-kind default); an old window
  keeps a retracted row until it reloads.

### Client SDK (`packages/client`)

`agent(id).retractSteer(messageId)` and `agent(id).forceSteer(messageId?)` return the typed answers.
`forceSteer` uses the Pi-command timeout (`PI_COMMAND_TIMEOUT_MS`): it can wait up to 30 s on the daemon.

### Workbench

| Where | What |
|---|---|
| Queued user row (`queued`, confirmed, not failed, feature flag present) | Two icon buttons beside the "queued" chip: **Edit** (pencil; "Edit: take back into the composer") and **Send now** ("Send now: stop the current turn and send this"). Hidden while the row's request runs; every row's buttons hidden while a Send now or Send all now runs for the agent. |
| Bar above the composer (feature flag present, two or more confirmed queued rows) | "N queued" and a **Send all now** button ("Send all now: stop the current turn and send the queued messages, oldest first"). N is the number of confirmed queued rows. The button is disabled while a Send now or Send all now runs for the agent. With one queued message the bar is absent: the row's Send now is the same action. |
| Edit `ok` | Merge into that session's composer (S1). |
| Send now `ok` | Nothing more: the rows follow the stream. |
| `not_queued` | Toast "This message was already sent." (Send all now: "The queued messages were already sent.") |
| `compacting` | Toast "Wait for the compaction to finish." |
| `cancel_timeout` | Toast "Couldn't stop the turn. Try again." |
| `busy` | Merge the returned message into the composer (for Send all now: the oldest one; the rest stay queued); toast "Another message started a turn first. Yours is back in the composer." |
| Request failed (socket closed, timeout) | Toast "Couldn't edit the message. Try again." / "Couldn't send the message now. Try again." / "Couldn't send the messages now. Try again." The rows stay as the stream says. |

- **Queued state from ids:** with `steeringIds` present, a confirmed user row is queued exactly when its
  `clientMessageId` is in `steeringIds ∪ followUpIds`. A row still pending (no `user_message` yet) keeps the flag it
  was inserted with. Without ids (old daemon) the current text rule stays.
- **Retraction:** `user_message_retracted` removes the user row with that `clientMessageId`, pending or not.
- **Composer images** move from `Composer.tsx` local state into the draft store (per session, not persisted), so a
  row action can write them. Restored images get their thumbnail URL from `mimeType` + `data`.
- **Merge helper** (pure): `mergeIntoDraft(draft, pulled)` → `pulled` when `draft` is blank, else
  `pulled + "\n\n" + draft`; images `[...current, ...pulled]`. It reads the draft when the answer arrives, so text
  typed while the request ran is kept.

### Mockups

Static drawings (fixed colors, `assets/steering-queue-controls/`), made 2026-12-11 after the timeline's user row and
the composer. They show labels, states, buttons and toasts, not the exact layout: the real rows use the ui-library
`IconButton` and the project's tokens.

**Queued messages with Edit and Send now, in every window, and the Send all now bar above the composer.**

![Queued rows with Edit and Send now](assets/steering-queue-controls/queued-rows.svg)

**Edit: the message leaves the timeline and merges into the composer before the draft (S1).**

![Edit flow](assets/steering-queue-controls/edit-flow.svg)

**Send now: the turn is canceled, the message becomes a new row at the end, the others stay queued (S3, S11).**

![Send now flow](assets/steering-queue-controls/send-now-flow.svg)

**Send all now: the bar above the composer; the oldest becomes the prompt and the rest follow in order (S16).**

![Send all now flow](assets/steering-queue-controls/send-all-now.svg)

**When it cannot be done.**

![Toasts for the refused cases](assets/steering-queue-controls/refusals.svg)

## Edge cases

| Case | Handling |
|---|---|
| Pi delivers the message just before the clear | `not_queued`; everything else put back; toast. |
| Two identical texts queued | The copy keeps order and `messageId`; Pi's list is matched in order. |
| `/skill:` or template text | Pi's form (S5) matches the queue; the composer gets the typed form. |
| A steer arrives during a retract or a force | Waits its turn (S9), so it cannot land between the clear and the put-back. |
| Agent idle with a leftover queue (after Stop) | Edit works; Send now skips the cancel. |
| Pi process gone (crash, idle close, respawn) | Copy dropped (§ Behavior); the request answers `not_queued`. |
| Images on another queued message | Kept: put back from the copy. |
| Extension-queued message | Put back as text, images lost (S2). |
| Extension note in Pi's lower queue | Dropped by the clear (S2, known limit). |
| Another window | Sees the row disappear (retraction) and the queued chips follow the ids; the text goes only to the window that asked. |
| Running tools (a bash command) | Canceled by Send now like by Stop; no question (S13). |
| Send all now, the oldest delivered just before the clear | The next oldest still queued becomes the prompt. |
| Send all now with extension-queued messages in Pi's queue | They are never the target; they are put back as text like the rest (S2). |
| Send all now with one message left (the bar is on screen in another window) | Works: it is Send now on that message. |

## Known limits

- Extension notes queued at that moment are lost (S2). Extension-queued user messages lose their images and pass
  through extensions' input hooks a second time.
- Order inversion on Send now (S3), not on Send all now (S16); the forced message and the first remaining queued
  message can reach the model in the same request.
- After Send all now the agent still gets the remaining messages one per step (S16), so it may answer the first
  before it has seen the last.
- Pi's form of a queued text is learned from event order (S5); if an extension queues at the same instant, the
  match can fail and that message then reads as not ours (no buttons on its row).
- An old window keeps a retracted row until reload.

## Non-goals

- Editing a message in place in the timeline (Edit goes through the composer).
- Sending a message now that is not queued yet (typing and forcing in one step).
- "Edit all": taking every queued message back into the composer at once.
- Joining the queued messages into one prompt (S16).
- CLI commands for retract or force (the SDK has them).
- Reordering the queue; follow-up controls in the workbench (the workbench does not queue follow-ups).
- Any per-device access rules for these requests: no per-request allow-list exists in the daemon today.

## Review findings (2026-12-11, against the code)

1. The "queued" chip exists only in the window that steered: `queue_update` carries texts, and other windows' rows
   are inserted confirmed, without the flag. S6 fixes this.
2. A steer Pi answers `handled` leaves a row for a message that never existed: steers are notifications today, so
   the disposition is never seen. S5 fixes this.
3. After Stop, a message still in Pi's queue is delivered with the next prompt; the recorder dropped its
   echo expectation at the turn end, so the echo was recorded as a second row (an "extension" row). **Observed with a
   real Pi** (s184/t007, pre-sprint daemon): two rows for the one message; S12 leaves one. It needs the message to be
   still queued after Stop, i.e. a Stop while the model is writing: a Stop inside a bash call leaves nothing queued,
   because Pi delivers the steering with the aborted tool's result.
4. Pi's `abort` keeps the queue, and a new run takes leftover steering at its start (read in `pi-agent-core`
   `agent-loop.js` `runLoop`). Force relies on both.

## Acceptance criteria

- [x] Edit on a queued message: the row disappears in every window, the composer of the window that asked holds the
      text first and the earlier draft after a blank line, the images are attached, and the model never receives it.
      *(seen: results file row 1)*
- [x] Edit with three queued messages, middle one: the other two are delivered, in order, each once, with images.
      *(seen, SDK with real Pi: row 2)*
- [x] Send now during a long tool call: the turn is canceled, a new user row appears after "(canceled)", the agent
      answers it; the other queued messages are delivered during that turn, each once. *(seen, browser and SDK: row 3)*
- [x] Send now on an idle agent with a leftover queue (after Stop): no cancel, the message runs as a prompt.
      *(seen through the SDK; not clicked in the browser: row 4)*
- [x] Send all now with three queued messages: the turn is canceled, the oldest appears as a new row after
      "(canceled)", the other two stay queued and are delivered in the order written, each once. The bar shows
      "3 queued" before and is absent with one message queued. *(seen, browser and SDK: row 5)*
- [x] A message delivered before the request lands: `not_queued`, toast, nothing lost or duplicated. *(seen for a
      request that arrives after the delivery, browser with a held stream and SDK; the race inside the daemon was not
      made by hand: row 6)*
- [x] A second window sees the queued chips and the buttons, and the rows disappear when the first window acts.
      *(seen: row 7)*
- [x] Stop, then Send, with a message still queued: one row for that message, not two (S12). *(seen: two rows before,
      one after, with a real Pi: row 8)*
- [x] A steer handled by an input hook leaves no row (S5). *(seen: row 9)*
- [x] Without `steeringControls` (old daemon) the buttons are absent and the chip follows texts as today.
      *(seen with the pre-sprint daemon: row 10)*

## TODO(verify)

- That Pi's `queue_update` for a steer reaches the daemon before Pi's answer to that steer request (S5; same stdout,
  event written first). Fallback in place: the typed text. **Answered (s184/t007):** yes. Raw `pi --mode rpc` stdout:
  `queue_update` then the `steer` response, likewise for a `/skill:` steer and for `follow_up`; a `handled` steer has no
  `queue_update`; `clear_queue` writes an empty `queue_update` and then its response. The daemon learned the expanded
  `/skill:` form every time, so the fallback never ran.
- Finding 3 (duplicate row after Stop then Send) with real Pi. **Answered (s184/t007):** it happens (two rows) on the
  pre-sprint daemon when the message is still queued after Stop (Stop while the model is writing), and does not with
  S12 (one row). Stop inside a bash call does not leave it queued.
- The 30 s bound (S10) against a real Pi canceling a turn inside a long bash call. **Answered (s184/t007):** the cancel
  takes about 5 ms (6–11 ms request to answer), also for a command that ignores `INT`, `TERM` and `HUP`; no
  `cancel_timeout` was provoked.
- Not asked in the spec, answered: Send all now with three queued messages reaches the model in the order written; the
  forced prompt and the first remaining message arrive in one request, the third one step later.
