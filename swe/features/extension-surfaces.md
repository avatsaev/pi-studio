# Feature — Extension surfaces: status, widgets, notifications

> **Status: built (sprint 171), live-checked against a real Pi on 2026-12-08** (`packages/server/docs/extension-activity-live-results.md`).
> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [extension-ui-rpc.md](extension-ui-rpc.md) (the `agent_ui_*` family and its retained
> surfaces), [extension-ui-client-sdk.md](extension-ui-client-sdk.md) (reducer, controller, effects),
> [timeline-rendering.md](timeline-rendering.md) (row placement), [daemon-performance.md](daemon-performance.md)
> (idle close drops retained UI).
> Source: [../notes/extension-compat-survey.md](../notes/extension-compat-survey.md) (`Dn`, `Pn`).
> Siblings: [extension-activity-timeline.md](extension-activity-timeline.md) (provides `stripAnsi` and the
> held-events rule), [extension-tool-calls.md](extension-tool-calls.md).

## Purpose

The `agent_ui_*` bridge carries every fire-and-forget extension UI call, and the SDK keeps the retained
ones, but the workbench renders only dialogs, `notify` (as a toast) and `set_editor_text`. Four gaps
remain, ordered by how many surveyed extensions they touch:

1. **`notify` (61 of 76) is a toast that disappears.** Pi's TUI writes it into the scrollback. About 10%
   of call sites, in 33 extensions, send a multi-line report that a 4-second toast loses.
2. **`setStatus` (29) is kept and never shown.** The TUI shows it in the footer.
3. **`setWidget` with lines (at least 4 literal, 14 more unclassified) is kept and never shown.** The TUI
   shows it above or below the editor.
4. **Styled text arrives raw and early calls are lost.** Pi's `theme.fg()` emits ANSI escape sequences
   in RPC mode too (P8), and nothing strips them. Calls made from `session_start` handlers reach the
   daemon before it subscribes to the session's UI channel and are dropped (P8, P9).

**Out of scope:** `setTitle` (3 extensions; the session title belongs to the user), `ctx.ui.custom()`,
component-factory widgets, header and footer factories (Pi drops them before the host sees anything), and
a dialog an extension aborts through its `AbortSignal` (Pi tells the host nothing; it needs an upstream
Pi change).

## Public contract

No wire change. `agent_ui_request` payloads keep their shape; their text is cleaned before it is sent.

### Daemon (Pi adapter, `providers/pi/agent.ts`)

| Rule | Detail |
|---|---|
| ANSI removed (D8) | Every string in an `extension_ui_request` payload, at any depth, goes through `stripAnsi` (`@av-pi-studio/protocol`) before it reaches `AgentUiService` |
| `select` answers mapped back | A `select` option that changed when cleaned is remembered per Pi request id; an answer `value` equal to a cleaned option is sent to Pi as the original option. Without it, an extension comparing the answer to its own styled option string would see an unknown value |
| Early calls held | `onUiRequest(cb)`: requests emitted before the first subscriber are held (at most 256, oldest dropped with one `warn`) and delivered to it first, in order. Same rule as `subscribe` in [extension-activity-timeline.md](extension-activity-timeline.md) |

### SDK (`@av-pi-studio/client`)

- `AgentUiEffect` `notify` gains `createdAt: number | string` (the request's), so a client can place it.
- New selector export `statusSurfaces(state, agentId)` and `widgetSurfaces(state, agentId, placement)`
  over `surfacesForAgent`: status entries `{surfaceKey, text}` sorted by `statusKey` (as Pi's TUI footer
  sorts them), widget entries `{surfaceKey, lines}` sorted by `widgetKey`, `placement` `aboveEditor`
  (default, also for an unknown value) or `belowEditor`. Routing stays by wire predicate; these read
  `method` the way the transient-effect builder already does.

### Workbench

| Surface | Rendering |
|---|---|
| Notification (D7) | A **notice row** in the agent's transcript at its `createdAt`, placed by the same two-list merge as dialog cards (`ask-placement.ts`, generalised to any timed item). Level styles: info muted, warning and error with their status token rail. Text keeps line breaks; over 12 lines it is cut with a "Show all" toggle. Notices live in memory per agent (at most 100, oldest dropped), are not fetched and are gone after a reload. A toast is shown only when the agent's chat is not visible in any pane (`isTabVisible`), with today's copy, variants and durations. The screen-reader announcement is unchanged |
| Status | Chips at the end of the status bar for the active session's agent: one line (line breaks become spaces), ellipsised at 24 characters, full text in `title`. At most 4; more become a `+N` chip whose `title` lists the rest |
| Widget | A block per widget, in key order: `aboveEditor` between the todo panel and the composer, `belowEditor` under the composer. Monospace, `white-space: pre`, horizontal scroll, first 10 lines (Pi's TUI limit) then "Show N more lines". An empty `lines` array renders nothing |

- `agent-ui-store.ts` exposes `useAgentUiStatus(agentId)` and `useAgentUiWidgets(agentId, placement)`
  (stable-reference cached like `stableList`), replacing the header note that surfaces are not exposed.
- A new `notice-store.ts` (zustand) owns notices; `dispatchEffects`' `notify` branch appends to it and
  decides the toast.

## Behavior & algorithms

```
PiAgentSession on extension_ui_request rec:
    originals = {}
    cleaned = deepMapStrings(rec minus envelope, s => stripAnsi(s))
    if rec.method == "select":
        for each option o in rec.options: if stripAnsi(o) != o: originals[stripAnsi(o)] = o
        if originals not empty: selectOriginals[rec.id] = originals
    deliver translateUiRequest(cleaned) to subscribers, or hold it if there are none yet

PiAgentSession.respondToUi(id, response):
    originals = selectOriginals.take(id)
    if originals and typeof response.value == "string" and response.value in originals:
        response = { ...response, value: originals[response.value] }
    write { ...response, id } as today (envelope fields last)
    # selectOriginals entries left by a dialog Pi resolved itself (timeout, abort) are dropped on close

notifyEffect(effect):                                # workbench
    noticeStore.add(effect.agentId, { level, message, createdAt })
    if no pane shows effect.agentId's chat: toast as today
    speak(announcement) as today
```

- Status and widget surfaces follow the SDK state: an update replaces, a removal deletes, a resync
  replaces all. When the idle sweep closes an agent's process, its retained UI is dropped (existing
  `releaseUi`); the extension sets it again from `session_start` when the next prompt resumes it.
- A notice for an agent whose chat is not open still lands in its notice list, so opening the chat later
  shows it in place.

## Data & persistence touchpoints

None on disk. The daemon's retained surfaces are unchanged; notices are client memory only (D7).

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| Status text with ANSI | Shown without escape codes (cleaned by the daemon) |
| `select` with styled options, user picks one | Pi receives the original styled string |
| Two styled options that clean to the same text | The first one wins the mapping; accepted (indistinguishable on screen too) |
| Status text with line breaks | One line, breaks become spaces |
| Widget of 500 lines | 10 shown, "Show 490 more lines" |
| Widget placement missing or unknown | `aboveEditor` |
| 150 notifications in one agent | The newest 100 are kept |
| Notification while the agent's chat is visible | Notice row, no toast |
| Notification while it is not visible | Notice row in that agent's list, and a toast naming the session |
| `setStatus`/`notify` from `session_start` (P8, P9) | Held until the daemon subscribes, then delivered |
| Reconnect | Status and widgets come back through the `agent_ui_list` snapshot; notices are not replayed |

## Dependencies on other specs

- [extension-activity-timeline.md](extension-activity-timeline.md): `stripAnsi` and the held-events rule.
  If this feature ships first, it introduces both.
- [extension-ui-rpc.md](extension-ui-rpc.md): its "Open questions" item on early traffic is answered by
  P8/P9 and closed by the held-requests rule here.

## Acceptance criteria

- [ ] Given an extension calls `setStatus` from `session_start` with a themed string, then the status bar
      shows a chip with the plain text, and `agent_ui_list_request` lists the surface.
- [ ] Given a styled `select` option is chosen, then the extension receives its own original string.
- [ ] Given `setWidget(key, lines)` with `aboveEditor` and `belowEditor`, then the blocks render in those
      places, 10 lines then a toggle; clearing the widget removes the block.
- [ ] Given a multi-line `notify` while the chat is visible, then a notice row appears in place with its
      line breaks and no toast; while it is not visible, the row is in that chat and a toast shows.
- [ ] After a reload the notices are gone and status and widgets are back.
- [ ] Live check with the probe extension's `session_start` calls (P8, P9) against a real Pi, recorded in
      `packages/server/docs/extension-activity-live-results.md`; browser check of chips, widgets and
      notice rows against the dev daemon's `#ui` recipes, extended with `#ui status`, `#ui widget[:below|:long]`
      and `#ui notify:long`.

## Test plan

- `pi/agent.test.ts`: payload cleaning at depth; select mapping both ways; held requests (bound, order).
- `agent-ui-state.test.ts`: notify effect `createdAt`; status and widget selectors (sorting, placement
  default, removal).
- Workbench: `notice-store.test.ts` (cap, per agent), placement test for notice rows, toast decision
  (`notify-effect.test.ts`), widget line cut.
- `ui-script.test.ts` for the new mock recipes.
