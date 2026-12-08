# Feature — Agent status line above the composer

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [composer-ui.md](composer-ui.md), [context-compaction.md](context-compaction.md),
> [tool-output-streaming.md](tool-output-streaming.md), [extension-ui-rpc.md](extension-ui-rpc.md)
> Status: built 2026-12-08 (browser-checked on Chromium against the mock provider; desktop webview, reduced motion and a narrow pane not run).

## Purpose

While an agent works, the only sign today is the 2 px `TurnProgressBar` sweep
(`packages/workbench/src/features/chat/TurnProgressBar.tsx`) and, during a compaction, a line under the
composer card (`Composer.tsx`, `.compactStatus`). Neither says *what* the agent is doing or for how long.
The status line is one line, directly above the composer card (between the timeline and the input,
placement "A" of the mockups), that names the current activity, shows the elapsed time and how to stop.
It is the single busy-status slot of a chat: compaction status moves into it, and the sweep is removed.

Client-only: no protocol or daemon change.

## Public contract

UI only. One pure module decides the line; the component renders it.

```
type StatusLine =
  | { kind: "hidden" }
  | { kind: "working"; phrase: string; detail?: string; startedAt: number; stopArmed: boolean }
  | { kind: "compacting"; startedAt: number; stopArmed: boolean }
  | { kind: "waiting"; dialogCount: number }          // a pending agent_ui dialog

deriveStatusLine(input: {
  status: AgentStatus;            // session status from the session store
  compacting: boolean;
  pendingDialogs: number;         // agent-ui store, this agent
  rows: TimelineRow[];            // loaded timeline (newest last)
  turnStartedAt?: number;
  stopArmedUntil?: number; now: number;
}): StatusLine
```

| Phrase | Source (newest running row of the current turn) |
|---|---|
| `Thinking` | reasoning row streaming, or no row yet in the turn |
| `Running <cmd>` | shell tool call; `<cmd>` = first line of the command, ellipsized |
| `Editing <file>` / `Writing <file>` | edit / write tool call; file basename |
| `Reading <file>` | read tool call |
| `Searching` | grep / find / glob / ls style calls |
| `Using <name>` | any other tool (`kind: "tool"`) |
| `Writing` | assistant text streaming |
| `Compacting context` | compaction in progress (manual or automatic) |

Rendered text: `<phrase> · <m:ss>` then, right aligned, `Esc Esc to stop` (or `Press Esc again to stop`
while armed). No model name. Waiting state: amber `Waiting for your answer above` with a **Show** button
that scrolls the pending dialog into view and focuses it.

## Behavior

```
on every store change / 1 s tick while visible:
    line = deriveStatusLine(...)
    hidden when status is not running and not compacting and no pending dialog
    waiting wins over working (a dialog blocks the turn)
    compacting wins over working

Esc in the composer (not compacting-only path, menu closed):
    if line is working/compacting and not armed: arm for 3 s, show "Press Esc again to stop"
    if armed: stop (interrupt the turn, or cancel the compaction), disarm
    armed state expires after 3 s without a second Esc
```

- The timer counts from the turn's start (`turn_started` row time, else the moment `running` was seen),
  and for a compaction from its `started` event.
- The existing compaction behaviour (Escape cancels immediately while compacting) changes to the
  same double-Esc rule. The compaction popover's Cancel button stays.
- Shimmer on the phrase is disabled under `prefers-reduced-motion`.
- Screen readers: the line is `aria-live="polite"`, updating on phrase changes only (never on the timer).
- Removes `TurnProgressBar.tsx` / `.module.css` and its mount in `ChatPanel.tsx`. `tab-attention.ts`
  only names it in a comment (no import, no signal); the comment is updated.

## Excluded (owner decision)

- Provider retry state (`auto_retry_start`/`auto_retry_end`, dropped at `event-mapper.ts`).
- A fading "Worked for …" line at the end of a turn.

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| Turn running, timeline not loaded (no subscription) | `Thinking · m:ss`, timer from first `running` seen |
| Tool call ends, next not started | Phrase falls back to `Thinking` |
| Two tool calls running in parallel | Newest started wins |
| Very long shell command | First line only, ellipsized with CSS |
| Agent goes `idle`/`error` | Line hides at once; armed state cleared |
| Esc while the `/` command menu is open | Closes the menu only (existing rule), does not arm |
| Pending dialog in another agent | Not shown here (per-agent line) |
| Narrow pane | Hint text drops first, then the timer; the phrase ellipsizes |

## Acceptance criteria

- [x] With the mock provider `#tool shell`, the line shows `Running <cmd> · 0:0x` above the card and counts up. *(checked with `#tool slow`)*
- [ ] `#stream reasoning` shows `Thinking`; assistant text shows `Writing`. *(not checked: `#stream reasoning` and the plain-text Writing phrase were not run live; unit-tested)*
- [x] Esc once shows `Press Esc again to stop`; a second Esc within 3 s interrupts the turn; after 3 s a single Esc only re-arms.
- [x] `/compact` shows `Compacting context` in the same line; nothing renders under the card; double Esc cancels it.
- [x] `#ask` shows the amber waiting line; Show scrolls to and focuses the dialog. *(Show focused a button inside the card)*
- [x] The 2 px sweep no longer renders anywhere.
- [ ] Reduced motion: no shimmer. Font sizes and colours come from tokens only. *(not checked: reduced motion; tokens-only is enforced by the design-token test)*
- [x] `deriveStatusLine` has unit tests for every row in the phrase table and every precedence rule. *(27 tests)*

## TODO(verify)

- Resolved at planning (2026-12-08): `tab-attention.ts` has no dependency on `TurnProgressBar`, only a comment.
