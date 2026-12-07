# Timeline & Streaming Sync — Clean Room Scope

> Part of: [MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Related scopes: [agent-sessions.md](agent-sessions.md),
> [../architecture/websocket-protocol.md](../architecture/websocket-protocol.md),
> [../architecture/client-app-runtime.md](../architecture/client-app-runtime.md)

## Purpose

Every agent has an **append-only timeline** of projected items (user messages, assistant messages,
reasoning, tool-call lifecycles, errors, turn markers). Delivery has two paths: a **live stream** for
immediacy and an **authoritative paged history** for correctness. The invariant: if the daemon has
committed timeline rows, any client that opens/resumes that agent eventually displays every row
through the daemon's current tail.

## Public Contract

### Delivery paths
| Path | Message | Guarantee |
|------|---------|-----------|
| Live stream | `agent_stream` | Immediacy; may be delta-shaped lifecycle updates. Sent only to the sessions subscribed to the agent (`agent_stream_subscribe_request`, sprint 166); a session that never subscribes gets none and reads history. A text/reasoning frame may carry several provider deltas (joined for 40 ms before they are recorded), and a `final` frame may carry text |
| Authoritative history | `fetch_agent_timeline_request` → response | Full projected items, never deltas |

### Fetch request/response (shape)
- Request: agent id, a cursor and `direction: "before" | "after"`, page limit.
- Response carries: projected items, `seqStart`, `seqEnd`, `sourceSeqRanges`, `collapsed`,
  `hasNewer` (and an `endCursor`/`startCursor` to advance).

### Timeline model
- **Epochs:** each run starts a new epoch; timeline is append-only across epochs.
- **Sequence numbers:** source rows carry monotonic sequence numbers for client-side dedup.
- **Projected items:** a tool-call lifecycle is one projected item even if it spans many source
  sequence numbers; assistant/reasoning chunks are merged before counting toward the page limit.
- **Timestamps:** row `timestamp` values are canonical, daemon-owned. Providers may supply original
  replay timestamps, but clients must not apply local-clock trust heuristics or hide time UI.
- Default fetch page = ~200 projected items.
- **`queue_update` is not a projected/persisted timeline item.** It's an ephemeral live-stream-only
  signal reflecting the pending steer/follow-up queues (see
  [agent-sessions.md § Steering & follow-up](agent-sessions.md)); it never appears in
  `fetch_agent_timeline_request` history and carries no sequence number.

## Behavior & Algorithms

### Server
```
on agent event:
    append projected row(s) to the timeline store (epoch, seq)
    persist alongside the agent record
    send agent_stream to the sessions subscribed to the agent (serialised once; nothing when there is none);
    text/reasoning deltas of a turn are batched for 40 ms first: one event, one seq, one frame per batch
    (the timeline is appended to regardless; history stays fetchable)

on fetch_agent_timeline_request:
    return a bounded page of FULL projected items in the requested direction
    include seqStart/seqEnd/sourceSeqRanges/collapsed/hasNewer + cursor
```

### Client sync planning
```
# connect (the workbench)
list_agents_request only; each agent gets an unloaded window and its `hasHistory`

# a chat tab mounts or opens again
agent_stream_subscribe_request { limit: 100, known: { timelineId, seqEnd } of the window it holds }
    page      -> replaces the window (rows, timelineId, seqStart, seqEnd, hasOlder)
    unchanged -> keeps the window as it is
# the daemon registers the session for the agent's frames in the same step: no gap, no repeat

# older history is user-driven via upward scroll
near the top of a window with hasOlder: fetch direction="before", cursor=seqStart, limit=100, one at a time
a page of another timelineId is dropped and the tab subscribes again

# reconnect or agent_timeline_reset (the SDK, not the workbench)
subscribe again for every watched agent with the remembered `known` (reset: without `known`)
never fetch a whole timeline again

# live
apply agent_stream rows with seq above the window's seqEnd; drop the others
```

- **A window is the newest rows, not the whole history.** A tab that was behind a long background run
  takes the newest page instead of paging forward from its old cursor; the rows in between are read by
  scrolling up. Bounded pages avoid exceeding relay frame limits. The cursor advances by sequence ranges
  so clients can skip delta rows without rendering them.
- **Presence is not delivery.** Client heartbeat (device type, app visibility, focused agent, last
  activity) is for notification routing only and must never gate live-stream delivery or hide rows.

## Data & Persistence
- The timeline is **not persisted by the daemon**. It lives in memory as one row per message (chunks of
  a streamed message merge on append; every event the daemon records takes its own sequence number, and a
  batch of provider deltas is one event), is evicted on archive and delete and after 10 minutes in which
  the agent had no live session, no subscriber and no read, and is rebuilt from Pi's own session file
  (read in a worker thread, seeded before the first append) after a restart or an eviction. The store
  assigns epochs + sequence numbers and has an id that changes whenever its rows are renumbered (a rebuild,
  a fork); numbering after a rebuild restarts, so a client that holds the old id is answered with a page. See
  [../architecture/agent-timeline-persistence.md](../architecture/agent-timeline-persistence.md) (a file design, not adopted).

## Error Handling & Edge Cases
| Condition | Expected behavior |
|-----------|-------------------|
| Response too large for relay frame | Use bounded paging |
| `hasOlder: true` | The client fetches the next older page only when the user scrolls near the top |
| Duplicate live + fetched row | Deduped by source sequence number |
| Stale focus heartbeat | Affects notifications only; rows still delivered |
| Long background run + later open | The subscribe answers with the newest page (or `unchanged`); earlier rows load on scroll |
| Multi-source tool-call lifecycle | Collapsed into one projected item |

## Dependencies
- Internal: agent manager, timeline store, session forwarding, app sync planner + stream reducers.
- External: WebSocket transport.

## Acceptance Criteria
- [x] A first load fetches no timeline for an agent with no open tab; an open tab loads a bounded newest page. (Live, sprint 167)
- [x] After a reconnect with nothing new the subscribe answers `unchanged` and no whole timeline is fetched. (Live, sprint 167)
- [ ] A tool-call spanning many source sequences appears as exactly one projected item.
- [ ] Live and authoritative paths converge on identical content (dedup by sequence).
- [ ] Row timestamps are daemon-owned regardless of provider replay timestamps.
- [ ] A stale heartbeat never removes rows from the live stream.

## TODO(verify)
- [ ] Exact `fetch_agent_timeline_request`/response field names and cursor encoding.
- [ ] Page-limit constant and how merge counting is applied.
