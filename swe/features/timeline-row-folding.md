# Feature (UI) — Timeline row folding: tool calls and thinking

> **Status: built (sprint 168), live-checked against a real Pi on 2026-12-08** (`packages/server/docs/extension-activity-live-results.md`).
> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [timeline-rendering.md](timeline-rendering.md) (row catalogue, tool card),
> [tool-output-streaming.md](tool-output-streaming.md) (live output in the card).
> Related: [extension-tool-calls.md](extension-tool-calls.md) (adds section labels and the `tool` kind to
> the same card; independent of this spec), [extension-surfaces.md](extension-surfaces.md) (notice rows,
> which count as rows below for this rule).
> Workbench only: no protocol, daemon, SDK or CLI change.

## Purpose

Two changes to how the chat timeline folds rows, decided by the owner on 2026-12-08.

1. **A finished tool call folds too early.** Today a card folds the moment its call completes, so a
   reader who looks a second later sees only `output · N lines`. It should stay open while it is the
   newest thing in the timeline, and fold once anything appears below it (rule A, chosen over "until the
   turn ends" and "until the user's next message", which leave long turns as a wall of open cards).
2. **Thinking reads like faded prose and never folds.** Today a reasoning row is always-open italic text,
   dimmer than muted, with a "Reasoning · time" meta line and a `final` chip. It should be a quiet
   disclosure line that opens onto a faintly tinted body, and fold by the same rule (owner's pick:
   option 1, the disclosure line, with option 3's tint).

## Public contract

### Fold rule (`timeline/row-folding.ts`, pure)

```ts
type FoldInput = {
  kind: "tool" | "reasoning" | "custom";   // custom (sprint 174): markup custom rows, open exactly while newest
  status?: "running" | "completed" | "error" | "canceled";  // tool rows
  streaming?: boolean;                                        // reasoning rows
  isNewest: boolean;   // no composed item is rendered after this one
};
function defaultOpen(row: FoldInput): boolean;
```

| Row | Open by default when |
|---|---|
| Tool call | running, or failed, or canceled, or it is the newest item |
| Thinking | streaming, or it is the newest item |

- **Newest item** = the last item the timeline renders: any row kind (user, assistant, thinking, tool,
  error, system, compaction, and the custom-message and notice rows of the extension specs) and dialog
  cards. A `turn_completed` adds no row, so a turn that ends on a tool call leaves that call open.
- **A click wins**: the reader's own open or close of a tool call, thinking block, answered
  questionnaire or markup custom row overrides the default. The timeline keeps it
  (`features/chat/use-row-folds.ts`, the `overrides` of `row-folding.ts`'s `FoldState`), not the row,
  so it survives the virtualiser unmounting the row when it scrolls far away.
- **No fold under the reader's eyes**: while the reader has scrolled away from the bottom
  (`useBottomAnchor().pinned === false`), a row that stops being newest keeps its current state; the
  fold is applied when the timeline is pinned again (jump to latest, scrolling back down, sending a
  message). A row that newly became open (a new running call) opens at once either way.
- The rule depends only on a row's status and position, so a reload or a fetched page shows the same
  result: in loaded history only the newest row is open, plus every failed or canceled call.

### Thinking row (`features/chat/rows/ReasoningRow.tsx`)

| Part | Treatment |
|---|---|
| Rail | Unchanged: the muted disc with the `Brain` icon |
| Header | A disclosure line in `foregroundMuted`, no box, no badge: chevron (`›` folded, `⌄` open), `Thinking` (`Thinking…` while streaming), ` · N lines`, ` · HH:MM`. A `role="button"` with `aria-expanded`, toggled by click, Enter or Space, the tool card's header pattern |
| Body (open) | Markdown as today, in `foregroundMuted`, **not italic**, normal body size; on a faint background (an existing surface token, `surface2`; no new token, no border), small radius, inner padding |
| Removed | The "Reasoning · time" meta line and the `final` chip (the fold state shows it is finished) |

`N lines` counts the source text's lines with the rule `toolOutputLineCount` uses (a trailing newline is
not a line). While streaming the count updates live and the body follows the stream as today.

### Tool card (`features/chat/rows/ToolCard.tsx`)

Only the default changes: `expanded = userExpanded ?? defaultOpen(...)`. Header, live tail, output strip,
diff preview and body are unchanged.

### Motion, dwell and the thinking preview (timeline motion work, 2026-12-10)

Owner-approved additions on top of rule A; the fold rule above is unchanged.

- **Animated fold** (`rows/Collapse.tsx`): the live tail, diff preview and body of a tool card, and the
  preview and body of a thinking row, open and close by transitioning a grid row between `0fr` and `1fr`
  (180 ms, ease-out, content fades; `interpolate-size` is not used, WebKit lacks it). A row that mounts
  already open does not animate; `prefers-reduced-motion: reduce` snaps. The virtualiser runs with
  `directDomUpdates` so rows below an animating card follow it frame by frame.
- **Dwell** (`row-folding.ts` `syncFolds`, run by `use-row-folds.ts`): a tool call that appears at the
  tail is held to its header until no new call has appeared for 250 ms, so a burst of quick calls shows
  as header lines and only the call the agent stops on opens. The rows a conversation loads with (its
  snapshot) are never held, and a click still opens a held card.
- **Thinking preview** (`rows/reasoning-preview.ts`): a folded thinking row shows the start of the
  thought as plain text (markdown syntax stripped, line breaks folded, the first 600 characters) under the
  header, clamped to three lines with an ellipsis, inside the same click target. A thought that fits the
  clamp is shown whole with no chevron, unless it is longer than those 600 characters.
- **Streaming cap**: an open thinking body nobody opened by hand (streaming, or the newest row) is capped
  to its last `LIVE_TAIL_LINES` = 12 lines, follows its end while it streams, and fades its first line; a
  click opens the whole thought.

## Behavior & algorithms

```
Timeline render:
    composed = rows with dialog cards (and notices) placed
    newestId = id of composed's last item
    for each tool or reasoning item:
        isNewest = item.id == newestId
        if pinned: foldState[item.id] = defaultOpen(item, isNewest)
        else:      foldState[item.id] = defaultOpen(item, isNewest) if it would OPEN the row,
                                        else keep foldState[item.id] (its last applied value)
    when pinned turns true: recompute every foldState from defaultOpen
    the dwell holds a tool call appended at the tail to its header (see above)
    a row shows: the reader's own choice, else closed while held, else foldState[item.id]
```

`foldState`, the dwell's held set and the reader's choices are one value (`FoldState` in
`timeline/row-folding.ts`), held by the timeline (`features/chat/use-row-folds.ts`), not by the rows, so
a virtualised row that unmounts and mounts again comes back as it was. The virtualiser re-measures on
toggle as today (`measureElement`); the bottom anchor keeps the view pinned through the height change.

## Data & persistence touchpoints

None. Fold state is view state, not stored.

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| Agent runs 10 tool calls in a row | Each opens while running and stays open until the next starts; only the newest is open |
| Turn ends on a tool call (no prose after it) | That call stays open |
| A tool call fails, more rows follow | It stays open (as today) |
| Thinking followed at once by prose | The thinking row folds when the prose row appears (when pinned) |
| Reader scrolled up reading an open card when a new row arrives | The card stays open; it folds when the reader returns to the bottom |
| Reader opened a folded card by hand, then a new row arrives | It stays open (the click override wins) |
| A dialog card appears below a finished call | The call folds: the card is a newer item |
| Empty thinking text | Header shows `Thinking · 0 lines`; nothing to open (chevron hidden, not focusable), like a bodiless tool card |
| Reload | Only the newest row open, plus failed and canceled calls |

## Dependencies on other specs

- [timeline-rendering.md](timeline-rendering.md): its "Reasoning (web-client)" and "Web-client tool card"
  notes describe today's treatment; update both when this ships, with
  `packages/workbench/AGENTS.md`'s ToolCard and ReasoningRow entries.

## Acceptance criteria

- [ ] Given a tool call completes and nothing follows it, then its card stays open; when the next row
      appears while the timeline is pinned, then it folds.
- [ ] Given a failed or canceled call, then it stays open whatever follows.
- [ ] Given the reader scrolled up, then no row folds until the timeline is pinned again, and then the
      rule applies to all rows at once.
- [ ] Given the reader opened or closed a row by hand, then new rows do not change it.
- [ ] Thinking rows render as the disclosure line; open, the body is muted, not italic, on the
      `surface2` tint; the meta line and `final` chip are gone; keyboard toggling works.
- [ ] A streaming thinking row is open and its header reads `Thinking…` with a live line count.
- [ ] After a reload, only the newest row is open, plus failed and canceled calls.
- [ ] Browser check against the dev daemon (`#tool` recipes for calls, `#stream reasoning` for thinking)
      in light and dark themes; `web-client` otherwise looks unchanged.

## Test plan

- `row-folding.test.ts`: every row of the open-by-default table; newest vs not newest.
- A pure test of the pinned/unpinned application (`foldState` updates: deferred fold, immediate open,
  recompute on re-pin), kept in `row-folding.ts` beside `defaultOpen`.
- Line-count helper reused from `tool-mapping.ts` (existing tests cover it).
