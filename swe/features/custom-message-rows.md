# Feature (UI) — Custom message rows: summaries, details, stacks

> **Status: specified 2026-12-08 (owner decisions below, presentation revised the same day); **built (sprint 174), checked in a browser on 2026-12-08; not yet against a real Pi extension** (`packages/server/docs/custom-message-rows-live-results.md`).
> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [extension-activity-timeline.md](extension-activity-timeline.md) (the `custom_message` event,
> its mapping, hydration and the workbench `custom` row), [extension-tool-calls.md](extension-tool-calls.md)
> (`trimJson`, `ArgumentsCut`, the arguments field list), [timeline-row-folding.md](timeline-row-folding.md)
> (the fold rule this feature extends), [timeline-rendering.md](timeline-rendering.md) (row catalogue),
> [../architecture/external-client-fixtures.md](../architecture/external-client-fixtures.md).
> Siblings: [extension-surfaces.md](extension-surfaces.md) (notice rows, which break a stack),
> [questionnaire-form.md](questionnaire-form.md) (did the same for tool-result `details`).
> Mockup: [../notes/custom-message-rows-mockup.html](../notes/custom-message-rows-mockup.html) (a background-job
> extension's monitor events and task notification, today and with this feature; the spec wins where they differ).

## Purpose

An extension's `pi.sendMessage({customType, content, display: true, details})` becomes a `custom` row in the
timeline (sprint 169): a `[customType]` caption and the text as markdown. Three problems show up with real
extensions, seen with `pi-patty-bg-tasks` on 2026-12-08:

1. **Machine-oriented text is shown raw.** Many extensions write text for the model, not for a reader. A
   background-job extension sends a Claude Code style `<task-notification>` XML block; it renders as one
   paragraph of tags.
2. **Structured data is dropped.** The same message carries `details` (`{jobId, status, summary,
   outputFile}`), which is what Pi's TUI renders through the extension's own `registerMessageRenderer`. RPC
   mode never runs message renderers, and the daemon drops `details` (decision D4 of
   [../notes/extension-compat-survey.md](../notes/extension-compat-survey.md)).
3. **Streams flood the timeline.** A monitor that sends one message per output line adds one full row per
   line, each with its own caption.

This feature fixes all three **without any code that knows an extension**: every rule below reads the shape of
a message (its text, whether `details` is present, its neighbours) and the shape of a value (a sentence, one
word, a path, an id), never the value of `customType` or the meaning of a field name.

**Out of scope:** renderers for named extensions or `customType`s; a convention extensions could follow to
get a styled row; running or approximating `registerMessageRenderer`; summaries built from `details` (only the
text is summarised; `details` is shown as sent); changing `display: false` messages (still never sent); the
CLI's `[customType] text` output; injected user messages.

## Decisions (owner, 2026-12-08)

| # | Decision |
|---|---|
| C1 | Generic only. No rule matches a `customType` value or gives a field name a meaning. The shape of a value may decide how it is shown; the only fixed vocabulary is the two English word lists of C7 and C8. Pi Studio ships no extension-specific rendering code |
| C2 | The daemon carries a custom message's `details`, trimmed by the rule tool-call `details` use (`trimJson`), live and from the session file. This reverses D4 |
| C3 | A custom message whose whole text is markup (an XML element or a JSON object or array) folds by the tool-call rule of [timeline-row-folding.md](timeline-row-folding.md): open while newest, folded once anything is rendered below it, a click wins, nothing folds while the reader is scrolled up |
| C4 | Consecutive custom messages of the same `customType` stack into one item: closed, one line with the newest message and a count; open, a compact log. Text every member starts with is shown once. Opening a stack by hand keeps it open while members join (a click wins) |
| C5 | A custom message whose text is prose never folds |
| C6 | Custom rows are quiet: a readable label instead of the `[customType]` caption, on the same line as a one-line message and its time; no separate meta line. The rail and disc are unchanged |
| C7 | A one-word value is a chip. Its colour comes from a fixed list of English status words (success / error / in progress); any other word is a neutral chip |
| C8 | Labels are humanised (`output_file`, `outputFile` → "Output file"); a fixed list of acronyms is upper-cased ("Task ID", "BG monitor event") |
| C9 | Details is not deduplicated against the text: it is always available, behind a quiet footer link, exactly as the extension sent it |

## Public contract

### Wire: two optional fields on `custom_message` (`packages/protocol/src/messages.ts`)

| Field | Type | Notes |
|---|---|---|
| `details` | `unknown` (JSON) | The message's `details` as the extension sent it, trimmed by `trimJson` (strings over 8 KiB cut at a whole character, the whole value at most 64 KiB of compact JSON, still valid JSON). Absent when the message has no `details` or `JSON.stringify` gives `undefined` for it |
| `detailsCut` | `ArgumentsCut[]` | What trimming removed (JSON Pointer `path`, `omittedBytes` or `omittedItems`), the `argumentsCut` shape. Absent when nothing was cut |

- Same schemas as `tool_call`'s `tool` kind: `details: z.unknown().optional()`, `detailsCut:
  z.array(argumentsCutSchema).optional()`. Additive; no feature flag (a client that does not know the fields
  ignores them).
- Strings inside `details` are not ANSI-stripped, as for tool `details`: they are only ever shown in the Details
  field list and copied as JSON. The text (from which summaries are built) is stripped, as today.
- Additive external fixture `packages/protocol/fixtures/external-clients/agent_stream.custom_message.details.json`
  (`since` the release that ships it, no `formatVersion` bump), recorded from the mock's `#ext details`; the
  manifest signature is regenerated with `npm run fixtures:update -w @av-pi-studio/protocol`.
- `docs/agent-stream-events.md`: document both fields under `custom_message`.
- `details` is never written to a daemon log, at any level (as today for tool `details`).

### Daemon (`packages/server/src/agent/providers/pi/`)

| Site | Change |
|---|---|
| `message-content.ts` `customMessageEvent(customType, content, details?)` | New third parameter. When `details !== undefined` and `JSON.stringify(details) !== undefined`, set `details`/`detailsCut` from `trimJson(details)` (`tool-arguments.ts`) |
| `event-mapper.ts` `message_end` with `role: "custom"`, `display: true` | Passes `message.details` |
| `session-hydration.ts` `mapEntry` for `custom_message` entries | Passes `entry.details`, so a hydrated row equals the live one |

Pi 1.8.0 copies `details` into both the in-memory message (`agent-session.js`, `sendCustomMessage`, and the
`nextTurn` path) and the `custom_message` session entry (`session-manager.js`, `appendCustomMessageEntry`).

### Mock provider (`providers/mock/ext-script.ts`)

New `#ext` recipes (added to `EXT_SCRIPT_RECIPES` and the help text); `#ext custom` is unchanged so the
existing fixture stays as recorded.

| Recipe | Emits, inside one turn |
|---|---|
| `#ext details` | One custom message (`customType` `probe-status`) whose text is flat XML `<probe-status><job_id>j1a2b3</job_id><state>completed</state><log_file>/tmp/probe/j1.log</log_file><summary>Probe run finished &amp; cleaned up</summary></probe-status>` and whose `details` is a small object |
| `#ext details:big` | One custom message with `details` over 64 KiB (a long string and a long array), so `detailsCut` is set |
| `#ext markup` | Five custom messages of different types: a flat JSON object with a nested value, nested XML, a JSON array of objects, `{}`, and prose that contains a tag (`Use <b> for bold`) |
| `#ext stack` | Five custom messages of type `probe-tick` (`Probe stream: tick 1` … `tick 4`, then `Probe stream: done`), one of type `probe-other`, then two more `probe-tick` (`tick 6`, `tick 7`) |

### Workbench

| Module | Change |
|---|---|
| `timeline/row-model.ts` `CustomRow` | `details?: unknown`, `detailsCut?: ArgumentsCut[]` |
| `timeline/reducer.ts` `onCustomMessage` | Copies both fields |
| `timeline/custom-markup.ts` (new, pure) | `markupView(text): MarkupView` (below) |
| `timeline/custom-summary.ts` (new, pure) | `summarizeFields(fields): FieldSummary`, `classifyValue`, `statusTone`, `humanizeLabel` (below) |
| `timeline/custom-stacks.ts` (new, pure) | `stackCustomRows(composed)`, `sharedPrefix(rows)` and the stack open-state rule (below) |
| `timeline/format-meta-time.ts` | `formatMetaTimeSeconds(timestamp)`: the meta time with seconds |
| `timeline/row-folding.ts` | `FoldInput.kind` gains `"custom"`; `defaultOpen` returns `isNewest` for it in its own branch, before the tool-status fallthrough (a custom input has no `status`) |
| `features/chat/Timeline.tsx` | A `custom-stack` composed item; `foldInputs` includes markup custom rows; a timeline-owned stack open-state map beside `foldState` |
| `features/chat/rows/CustomMessageRow.tsx` | Renders one custom message (line, card, Details); used alone and inside a stack |
| `features/chat/rows/CustomStack.tsx` (new) | The stack item |

```ts
type MarkupView =
  | { kind: "prose" }                                                      // markdown body
  | { kind: "fields"; source: "xml" | "json"; root?: string; fields: Record<string, unknown> }
  | { kind: "code"; language: "xml" | "json"; root?: string; lineCount: number };

type ValueKind = "sentence" | "word" | "path" | "id" | "other";
type Tone = "success" | "error" | "warning" | "muted";          // StatusBadge variants

interface FieldSummary {
  title?: { name: string; text: string };                      // first sentence field
  chips: { name: string; text: string; tone: Tone }[];         // word and boolean fields, document order
  properties: { name: string; label: string; kind: ValueKind | "chip"; value: unknown }[];
}
```

## Behavior & algorithms

### Markup detection (`markupView`)

```
markupView(text):
    t = trim(text)
    if t == "" or byteLength(t) > 64 KiB: return prose
    if t starts with "{" or "[":
        v = JSON.parse(t) or return prose                    # not valid JSON: prose
        if v is a plain object with at least one key: return fields(json, fields = v)
        return code(json)                                    # {}, [], any array
    if t starts with "<" and not "<!" and not "<?":
        root = name of the first tag; t must end with "</" + root + ">", else return prose
        if flatXml(t, root) succeeds with fields F: return fields(xml, root, fields = F)
        if t is balanced (every start tag closed in order): return code(xml, root)
        return prose
    return prose
```

- **Flat XML**: one root element, no attributes on it, whose content is only whitespace and child elements
  `<name>text</name>` or `<name/>`; a child has no attributes and its text holds no `<`. Names match
  `[A-Za-z_][A-Za-z0-9_.:-]*`. Entities `&lt; &gt; &amp; &quot; &apos;` and numeric references are decoded;
  anything else (CDATA, comments, processing instructions, mixed text, nesting) makes it not flat. The result
  holds the fields in document order; a name that repeats becomes an array of its texts; `<name/>` is `""`. It
  is built as a null-prototype object (`Object.create(null)`, entries defined, never assigned), so a field named
  `__proto__` or `constructor` is an ordinary field.
- **Balanced** (for `code`): a linear scan, no DOM parser: the module runs in tests without a browser and never
  builds a document from extension text.
- Prose that merely contains tags or code (any text before or after the element) is prose: the whole trimmed
  text must be the element or the JSON value.
- Memoised per row (text is immutable once recorded).

### Field summary (`summarizeFields`)

Every top-level field is classified by its value only (`classifyValue`):

| Kind | Value |
|---|---|
| `sentence` | A string holding whitespace between two non-space characters (after trim) |
| `path` | A string with no whitespace that starts with `/`, `~/` or a drive letter and `:\` |
| `word` | A string matching `^[A-Za-z][A-Za-z_-]{0,23}$`, or a boolean |
| `id` | A string of 6+ characters with no whitespace that holds at least one letter and one digit |
| `other` | Anything else: an empty string, a number, `null`, an object, an array, a string none of the rows above match |

Rows are tried in table order; the first that matches wins.

- **Title**: the first `sentence` field. Not repeated among the properties.
- **Chips**: every `word` field, in document order, with `tone = statusTone(text)`.
- **Properties** (the open card's list), grouped then in document order: chips, paths, `sentence` and `other`
  fields, ids last.
- `statusTone(word)` (C7) compares the lower-cased word with three fixed lists; anything else (and every
  boolean) is `muted`:
  - `success`: ok, done, complete, completed, success, succeeded, passed, finished
  - `error`: failed, failure, error, errored, crashed, aborted, timeout
  - `warning`: running, pending, queued, waiting, started, retrying, in_progress, in-progress
- `humanizeLabel(name)` (C8): split on `_`, `-`, `.`, `:`, whitespace and lower-to-upper camelCase boundaries;
  lower-case every word; upper-case the words id, url, uri, api, ui, pid, bg, cpu, gpu, json, xml, sha; capitalise
  the first word; join with spaces. A name that yields no word is shown verbatim. The verbatim name is the label's
  `title` tooltip. Used for property labels and for the row's label (`customType`).

### One custom message (`CustomMessageRow`)

Every row starts with one **line**: the disc, then (for a foldable view) a chevron, the label
(`humanizeLabel(customType)`, muted, semibold), the content, and the time at the right edge. There is no meta line.

| View | Line content | Below the line |
|---|---|---|
| `prose`, one line | The text (one paragraph of at most 200 characters, no newline, no images), rendered as inline markdown on the line, wrapping under it when longer than the line | Nothing; a `Details` link at the line's end when the row has `details` |
| `prose`, otherwise | Nothing beyond the label | The markdown body (`--pi-font-size-sm`, as today), images, then the footer when the row has `details` |
| `fields`, folded | The title (ellipsised), then up to three chips; with no title, `argumentPreview` of the fields that are not ids | — |
| `fields`, open | Nothing beyond the label (the time with seconds) | The **card** |
| `code`, folded | `<root>` or `JSON`, ` · N lines` (muted) | — |
| `code`, open | Same as folded | The text highlighted by `highlightToHtml(text, "xml" \| "json")` (no markdown fence, so backticks in the text cannot end it), then the footer |

- **Card** (`fields`, open): `surface` background, base radius. The title as the first line (normal foreground,
  `--pi-font-size-sm`); then the properties as a two-column list: label (muted) and value: a chip as a
  `StatusBadge` with its tone; a path as a link that opens it through `openFileTab` with
  `resolveFileOpenTarget` (as `ToolCard` does); an id in mono; a string as text (one line, ellipsised, full text
  in a tooltip); an object or array as `ToolArguments` renders that field. Then the footer.
- **Footer**: a hairline, then text buttons `Details` (only when the row has `details`), `Raw text` (`fields` view
  only) and, at the right, `Copy` (the message text verbatim, host clipboard).
  - `Details` opens, under the footer, `ToolArguments` with `details` and `detailsCut` (cut notes as for
    arguments) and `CopyArgumentsButton`.
  - `Raw text` opens the verbatim text in a mono block.
  - Both are local to the component (they last while it is mounted, like a tool card's sections) and report
    `aria-expanded`.
- The line of a foldable view follows the ToolCard / ReasoningRow header pattern: `role="button"`,
  `aria-expanded`, Enter and Space toggle, no box, flush with the content column so the card, code block or log under it shares its edges (as `ReasoningRow`); hovering brightens the chevron, label and time.
- Images render under the body (or the card) in every view.
- Sizes (C6): label and time `--pi-font-size-2xs` (the ReasoningRow header's size); line content and card
  `--pi-font-size-sm`. Chips use `StatusBadge`. No new tokens, no `RowShell` variant.

### Fold rule (C3)

`foldInputs` adds `{ id, kind: "custom", isNewest }` for every custom row whose view is `fields` or `code`,
whether alone or inside a stack. `defaultOpen` for `custom` is `isNewest`; `applyFolds` (pinned / not pinned,
click override) is unchanged. A member of a stack is newest when the stack is the composed list's last item and
the member is its last, so the older markup members of an opened stack show folded.

### Stacks (C4)

```
stackCustomRows(composed):                 # after placeTimedItems, before folds and virtualisation
    out = []
    for item in composed:
        prev = last(out)
        if isCustom(item) and prev is custom-run with same customType:
            prev.members.push(item.row)
        else:
            out.push(isCustom(item) ? run([item.row]) : item)
    return out.map(run -> members.length >= 2 ? custom-stack(members) : row(members[0]))

isCustom(item) = item.kind == "row" and item.row.kind == "custom"
```

- Any other composed item between two custom rows ends a run: another row kind, a custom row of another
  `customType`, a dialog card, an "ask more" row, a notice.
- **Shared prefix** (`sharedPrefix(members)`): applies only when every member is a one-line prose message (as
  defined above). Let `L` be the longest common prefix of the texts and `P` the part of `L` before its last
  whitespace. A member's remainder is its text after `P`, with leading whitespace and separators (`: - — · | ,`)
  removed; the header is `P` with trailing whitespace and separators removed. It applies when the header is at
  least 8 characters, every remainder is non-empty, and `P` has balanced inline markup (an even number of each of
  `` ` ``, `*`, `_`, `~`, and no `[` without its `]`). Otherwise there is no prefix and every member shows its
  whole text. Example: `Probe stream: tick 1` … `Probe stream: done` → header `Probe stream`, remainders
  `tick 1` … `done`; `tick 6`, `tick 7` → no prefix (`tick` is under 8 characters).
- **Closed (default)**: one line: chevron `›`, label, then the prefix (muted) ` — ` and the newest member's
  remainder (or, with no prefix, the newest member's one-line text, or its folded summary for a markup member), a
  count badge (`N`), and the newest member's time. When the newest member is neither one-line prose nor markup,
  the line ends after the count and the newest member's body renders under it.
- **Open**: chevron `⌄`, label, count, time; under it a **log** (`surface` background, base radius): the prefix
  once as its header (muted), then one entry per member in order: its time (`formatMetaTimeSeconds` when two
  members share a minute, else `formatMetaTime`; mono, muted) and its remainder, or its whole body (a markup
  member with its own line and fold, a multi-line member as markdown). At most the last 50 members are rendered,
  with "Show 50 more" at the top (DOM bound for long streams).
- **Open state** lives in a timeline-owned map (beside `foldState`, so a virtualised stack that unmounts and
  mounts again keeps it), keyed by **member row id**: a stack is open when any of its members is marked.
  Opening marks every current member; closing clears them. A member that joins later does not change the
  state.
- **Composed key** of a stack: its first member's row id. It is stable while members join at the end; when an
  older page adds members at the start the key changes and the item mounts again, and the open state survives
  because it is keyed by member.
- A stack's members keep their own rows in the store; stacking is display only (fetch, replay and the CLI see
  separate messages).

## Data & persistence touchpoints

- Daemon timeline store: custom rows hold `details` in memory (at most 64 KiB of JSON each, after trimming).
  Nothing new on disk: Pi's session file already holds `details`.
- Workbench: fold state, stack open state and the Details / Raw text toggles are view state, never stored.

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| Message has no `details` | No Details link; daemon sends neither field |
| `details` is a string, number or array | Details shows it as one unnamed field / list (`argumentsLayout` already does) |
| `details` contains a value `JSON.stringify` cannot encode (function, BigInt) | `trimJson`'s handling as for tool details; a top-level `undefined` result sends no `details` |
| `details` over 64 KiB | Trimmed; `detailsCut` set; Details shows the cut notes |
| Old daemon (no `details`) | Rows render without Details; summaries, folding and stacks still work |
| Text is invalid JSON starting with `{` | Prose |
| `{}`, `[]`, a JSON array | `code` view (`[]` and `{}`: ` · 1 line`), still folds |
| XML with attributes, nesting, CDATA or comments | `code` view, still folds |
| Text that is an element followed by prose | Prose |
| Text over 64 KiB that is markup | Prose (no parse) |
| Fields with no sentence | No title; the folded line shows chips and `argumentPreview` of the non-id fields |
| Fields with no word value | No chips |
| A field named `__proto__` in flat XML | An ordinary field |
| Backticks inside a `code` view | Shown as text; the highlighted block never ends early |
| A word not in the C7 lists (`skipped`) | Neutral chip |
| A path that does not exist on the daemon host | The file tab shows its usual not-found state |
| Empty text with images | One line with the label, images under it; never folds |
| A notice or dialog card lands between two same-type messages | Two stacks / rows |
| Stack members with no shared prefix, or prefix under 8 characters | Every log entry shows the whole text |
| Stack whose members are not all one-line prose | No prefix; the log shows each member's whole body |
| Reader scrolled up while new members join a stack | The stack's open state does not change; the newest member's fold follows the pinned rule |
| Stack with 2 000 members, opened | Last 50 rendered; "Show 50 more" adds 50 |
| Agent reload | Stacks rebuild from the rows; only the newest markup row is open; every stack closed |
| CLI `agent attach` / `logs` | Unchanged: one `[customType] text` line per message |

## Dependencies on other specs

- [extension-activity-timeline.md](extension-activity-timeline.md): its wire table says `details` is never
  carried (D4). Amend that line and D4 in [../notes/extension-compat-survey.md](../notes/extension-compat-survey.md)
  when this ships.
- [timeline-row-folding.md](timeline-row-folding.md): `FoldInput` and its open-by-default table gain the
  `custom` kind; update its table when this ships.
- [timeline-rendering.md](timeline-rendering.md) and `packages/workbench/AGENTS.md`'s CustomMessageRow entry:
  describe the line, the card, Details and stacks when this ships.
- [extension-tool-calls.md](extension-tool-calls.md): `trimJson`, `argumentsLayout`, `argumentPreview`,
  `ToolArguments`, `CopyArgumentsButton` are reused unchanged.

## Acceptance criteria

- [ ] Given a custom message with `details`, then its live `custom_message` event and its hydrated row both
      carry `details` (and `detailsCut` when trimmed); without `details`, neither field is present.
- [ ] Given `#ext details:big`, then `detailsCut` lists the cuts and the value stays within 64 KiB.
- [ ] The new fixture validates in Layer A and matches a live dev daemon in Layer B; `#ext custom`'s fixture is
      unchanged.
- [ ] Given `#ext details`, then while newest the row shows a card titled "Probe run finished & cleaned up" with
      a green `completed` chip (State), Log file as a link that opens `/tmp/probe/j1.log` in a file tab, and Job ID
      `j1a2b3` in mono last; once a row follows (timeline pinned) it folds to one line "Probe status · Probe run
      finished & cleaned up · completed"; Details shows the `details` object with Copy as JSON; Raw text shows
      the XML.
- [ ] Given `#ext markup`, then the JSON object gives a card (its nested value as a field list), the nested XML, the
      array and `{}` give highlighted code blocks, and the prose with a tag renders as markdown and never folds.
- [ ] Given `#ext stack`, then the timeline shows a closed `Probe tick` stack line "Probe stream — done" with
      count 5, a `Probe other` row, and a stack of 2 with no prefix ("tick 7"); opening the first stack shows the
      header "Probe stream" and entries `tick 1` … `tick 4`, `done`, and it stays open when the reader sends
      another `#ext stack`.
- [ ] With the reader scrolled up, no markup row folds and no stack closes until the timeline is pinned again.
- [ ] Keyboard: every line, Details and Raw text toggle with Enter and Space and report `aria-expanded`.
- [ ] No source file in `packages/` compares a `customType` value or a `details` field name (review check); the
      only word lists are C7's and C8's.
- [ ] Browser check against the dev daemon in light and dark themes; live check against a real Pi with
      `pi-patty-bg-tasks` (`monitor`): monitor lines stack under one line with the shared text once, the
      task notification folds to its summary and a `completed` chip, its output file opens, Details shows
      `details`.

## Test plan

- Protocol: schema accepts both fields; fixture Layer A (after `npm run fixtures:update -w @av-pi-studio/protocol`).
- Server: `extension-messages.test.ts` (`details` trimmed, absent, non-JSON), `session-hydration.test.ts`
  (entry with and without `details`), `ext-recipes.test.ts`, fixture Layer B, an `extension-activity-e2e`
  case for `#ext details`.
- Workbench:
  - `custom-markup.test.ts`: flat XML incl. entities, repeats, `<x/>`, `__proto__`, attributes, nesting, CDATA,
    trailing prose, invalid JSON, `{}`, `[]`, an array, size cap.
  - `custom-summary.test.ts`: each value kind and the order of the classification rows, title choice, property
    grouping, every C7 list and a word outside them, `humanizeLabel` (snake, kebab, camel, acronyms, no words).
  - `custom-stacks.test.ts`: runs, breaks by kind / type / card / notice, keys, open state by member, upward
    growth, shared prefix (word cut, separators, 8-character minimum, empty remainder, unbalanced markup,
    non-one-line member).
  - `row-folding.test.ts` (`custom` kind, newest and not), `reducer.test.ts` (fields copied).

## TODO(verify)

- In RPC mode, Pi's `message_end` frame for a custom message carries `message.details` (Pi 1.8.0 source sets it
  on the message; not yet seen on the wire).
- Whether 50 rendered members per open stack keeps the virtualiser's re-measure smooth with markdown bodies;
  lower it if the browser check shows jank.
