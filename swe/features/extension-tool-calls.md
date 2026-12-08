# Feature — Extension tool calls

> **Status: built (sprint 170), live-checked against a real Pi on 2026-12-08** (`packages/server/docs/extension-activity-live-results.md`).
> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [tool-output-streaming.md](tool-output-streaming.md) (partial output, coalescer),
> [timeline-rendering.md](timeline-rendering.md) (tool card), [timeline-streaming.md](timeline-streaming.md)
> (hydration), [../architecture/external-client-fixtures.md](../architecture/external-client-fixtures.md)
> (breaking-change procedure).
> Source: [../notes/extension-compat-survey.md](../notes/extension-compat-survey.md) (`Dn`, `Pn`).
> Siblings: [extension-activity-timeline.md](extension-activity-timeline.md) (provides `stripAnsi`),
> [extension-surfaces.md](extension-surfaces.md).

## Purpose

54 of the 76 surveyed extensions register tools. Their calls reach a client as a card that names the
tool and shows its text output, nothing else (P7): `mapToolCall` turns every name it does not know into
`{kind: "task", description: <name>, output}`, dropping the call's arguments and every image block of
its result. A browser extension's screenshot, an MCP tool's parameters or a subagent's task never
appear. The name table also claims names that are not Pi tools (`subagent`, `task`, `agent`, `search`,
`fetch`, `run`, `cat`, …), so an extension tool with one of those names loses its arguments too.

This feature adds a generic tool kind that carries the tool's name, its arguments, its text output and
its images, and narrows the built-in kinds to the tools Pi itself ships (D5).

**Out of scope:** an extension's `renderCall`/`renderResult` (TUI only, never run in RPC mode), its
result `details` (now carried: features/questionnaire-form.md § Wire), tool labels (Pi's events carry only the name).

## Public contract

### `ToolCallDetail` (`packages/protocol/src/messages.ts`) — breaking

| Kind | Fields | Change |
|---|---|---|
| `shell` | `command?`, `output?` | unchanged |
| `read` | `path?`, `output?` | unchanged |
| `edit` | `path?`, `diff?`, `output?` | unchanged |
| `write` | `path?`, `output?` | unchanged |
| `search` | `query?`, `output?` | unchanged |
| `tool` | `name: string`, `arguments?: unknown`, `argumentsCut?: ArgumentsCut[]`, `output?: string`, `images?: ImageAttachment[]`, `imagesOmitted?: number` | **new** |
| `fetch` | | **removed**: no Pi tool maps to it (D5) |
| `task` | | **removed**: the old fallback, replaced by `tool` |

- `arguments` is the call's arguments as a JSON value (normally an object), trimmed by the daemon so it
  stays at or under 64 KiB of compact JSON (D6) **and stays a valid value**, so the client can always lay
  it out field by field:
  1. every string over 8 KiB (UTF-8) is cut to 8 KiB, at a whole character;
  2. if the whole value is still over 64 KiB, the longest array loses items from its end, repeatedly,
     until it fits;
  3. if it is still over (an object with very many fields), fields past the budget are dropped, in order.
- `argumentsCut` says where the daemon trimmed: `{path: string, omittedBytes?: number, omittedItems?:
  number, omittedFields?: number}`, `path` a JSON Pointer (RFC 6901) to the trimmed string, array or
  object. Absent when nothing was trimmed.
- `images` holds the result's image blocks, in order, at most 4, each at most 1 MiB of base64 data;
  every block left out (over the count or the size) adds one to `imagesOmitted`.
- `output` is the result's text blocks joined, ANSI escape sequences removed (`stripAnsi`).
- Removing `fetch` and `task` is a breaking change: one dated `CHANGELOG.md` entry, `formatVersion` 3 → 4
  in the fixtures `manifest.json`, a new fixture `agent_stream.tool_call.tool.json`. Nothing persisted
  holds the removed kinds: timelines are rebuilt from Pi's session files, and the mock provider does not
  emit them.

### Name mapping (`mapToolCall`, `providers/pi/event-mapper.ts`)

Only Pi 1.4.0's built-in tool names map to a built-in kind; the match is exact and case-sensitive.

| Pi tool | Kind | Fields from the arguments |
|---|---|---|
| `bash`, `powershell` | `shell` | `command` |
| `read` | `read` | `path` |
| `edit` | `edit` | `path`, `diff` from the result's `details.patch` / `details.diff` (as today) |
| `write` | `write` | `path` |
| `grep`, `find` | `search` | `query` ← `pattern` |
| anything else, including `ls` | `tool` | `name`, `arguments`, `images` |

An extension that registers a tool under a built-in name (overriding Pi's tool) keeps the built-in
card: Pi's events do not say which implementation ran.

### Workbench

- `tool-mapping.ts`: icon `Wrench`, badge `{label: "TOOL", token: "foregroundMuted"}`. The `fetch`/`task`
  table entries are removed; the fallback for an unknown kind becomes `tool`'s treatment.
- **Header:** the tool `name`, then a muted one-line **argument preview**: the first top-level fields
  whose values are text, numbers, true/false or `null`, as `key: value` joined by ` · `, each text value
  on one line (line breaks become spaces), the whole cut with "…" at the header's width. No preview when
  the arguments have no such field. `toolInlineDetail` is the name plus the same preview.
- **Collapsed strip:** `output · N lines`, plus ` · N image(s)` when there are images.
- **Body**, in order, each section under a small caps label (**ARGUMENTS**, **OUTPUT**, **IMAGES**). Every
  tool kind gets labels, so a shell command and its output are told apart too; a built-in kind's input section
  is labelled by what it holds (`COMMAND`, `PATH`, `DIFF`, `QUERY`).
  - **Arguments** as a labelled field list (rules below), with a **Copy as JSON** action at the label's
    right that copies `arguments` as received (pretty-printed).
  - **Output** as today.
  - **Images** as thumbnails through `InlineImage`; a click opens one full size, as user images do. A
    dashed placeholder "+N not shown" when `imagesOmitted`.
- The card expands and collapses by the existing rule (expanded until it completes successfully).

#### Arguments field list (`tool-arguments.ts`, pure, plus `ToolArguments.tsx`)

Field names are shown exactly as the tool declared them (no "humanising": it can mislead, and the
readers are developers). Values by type:

| Value | Shown as |
|---|---|
| Text, one line | Plain text, cut with "…" at the column width, full text in the tooltip |
| Text with line breaks | A block with breaks kept; the first 8 lines, then "Show all (N lines)" |
| Number, `true`/`false` | Inline as is |
| `null` | `null`, muted |
| Array of text, numbers or booleans | Comma-separated; past 8 items "and N more", which expands the rest |
| Object, or array of objects | An indented sub-list, two levels below the top; deeper values on one line as compact JSON, cut with "…" |
| Empty object or array | `{}` / `[]`, muted |

- Arguments that are not an object (a bare string, number or array) show as one unnamed value by the
  same rules. No arguments, or an empty object: no Arguments section.
- A field `argumentsCut` points at gets an inline warning-coloured note after its value: "shortened, N KB
  not shown" (`omittedBytes`), "N more items not received" (`omittedItems`), or "N more fields not
  received" (`omittedFields`, on the object).

### CLI

`agent-commands.ts` prints a `tool` call as `[tool <status>] <name>`; `--json` output carries the
detail as received.

## Behavior & algorithms

```
mapToolCall(raw):                          # start, update and end events, and hydrated blocks
    name   = raw.name ?? raw.toolName      # verbatim; no lowercasing
    input  = raw.args ?? raw.arguments ?? raw.input
    output = stripAnsi(joined text blocks of raw.result.content ?? raw.partialResult.content)
    switch name:
        built-ins as in the table
        default:
            detail = { kind: "tool", name }
            if input present: detail.arguments, detail.argumentsCut = trimArguments(input)
            if output: detail.output = output
            if raw.result present:                       # end events and hydrated results only
                detail.images, detail.imagesOmitted = pickImages(raw.result.content, 4, 1 MiB)
            return detail

trimArguments(value):                       # STRING_CAP 8 KiB, TOTAL_CAP 64 KiB
    cuts = []
    value = map every string leaf s over STRING_CAP: cut at a whole character; cuts += {path, omittedBytes}
    while size(value) > TOTAL_CAP and some array has items:
        a = the longest array (bytes), first in document order on a tie
        drop items from a's end until size fits or a is empty; merge {path, omittedItems} into cuts
    if size(value) > TOTAL_CAP:
        keep object fields in document order while within budget; cuts += {path, omittedFields} per object
    return value, cuts or absent             # size = byte length of compact JSON
```

- `tool_execution_end` carries no `args` (Pi sends them on start only). The workbench's `mergeTool`
  keeps a field the incoming event leaves out, so the start's `arguments` survive the end's update. The
  daemon's projection keeps every event of a call (`sourceSeqStart..End`), so a fetched page carries the
  start's arguments too.
- Partial updates (`tool_execution_update`) carry text output only, never images; the coalescer's 64 KiB
  tail cap is unchanged.
- Hydration builds the call from the assistant's `toolCall` block (`arguments`) and the `toolResult`
  message (`content` with its image blocks) through the same `mapToolCall`, so a reload shows the same
  card as the live view.
- A call whose `start` named a built-in kind never changes kind: Pi names the tool on every event.

## Data & persistence touchpoints

None on disk. Timeline rows carry the larger `tool` detail; the subscribe snapshot and fetched pages
carry it as recorded. The image caps bound a call's weight at about 4 MiB of base64 plus 64 KiB of
arguments.

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| Arguments not JSON-serialisable (Pi always sends JSON, so not expected) | `arguments` absent |
| One string argument of 200 KiB | Cut to 8 KiB; the field shows "shortened, 192 KB not shown" |
| An array argument of 10,000 items over 64 KiB | First items kept; "N more items not received" after the list |
| Arguments that are a bare string | One unnamed value, same rules |
| Result with only images | Card with Images, no Output section |
| Fifth image, or an image over 1 MiB | Not carried; `imagesOmitted` counts it |
| Image block without `data` or `mimeType` | Skipped, not counted |
| Tool output with ANSI styling | Escape sequences removed |
| Tool named `Bash` (capital) | Generic `tool` card (exact match) |
| An old client given a `tool` kind | Schema rejection is acceptable: the owner's no-compatibility rule; the fixture bump documents it |

## Dependencies on other specs

- [extension-activity-timeline.md](extension-activity-timeline.md): `stripAnsi` in `@av-pi-studio/protocol`.
  If this feature ships first, it introduces the helper itself.
- [tool-output-streaming.md](tool-output-streaming.md): partial output rules stay as they are.

## Acceptance criteria

- [ ] Given an extension tool called with `{city: "Paris", days: 3}` that returns text and a PNG, then
      the live card's header reads `probe_lookup  city: Paris · days: 3`, the body shows ARGUMENTS as a
      two-field list, OUTPUT and IMAGES with the image, and a fetch after a daemon restart returns the
      same card.
- [ ] Given a tool named `subagent`, `task`, `search` or `fetch`, then it gets the `tool` kind with its
      arguments.
- [ ] Given `bash`, `read`, `edit`, `write`, `grep`, `find`, then the cards are as today; `ls` gets the
      `tool` kind.
- [ ] Given a string argument of 100 KiB, then it arrives as 8 KiB, `argumentsCut` names its path, and
      the field shows the shortened note; given an array argument over 64 KiB, then the value arrives
      under 64 KiB with `omittedItems`; in both cases `arguments` is valid JSON.
- [ ] Copy as JSON puts the received `arguments` on the clipboard, pretty-printed.
- [ ] Built-in tool cards show the section labels; nothing else about them changes.
- [ ] Given six images, or one of 2 MiB, then at most four within the cap are carried and
      `imagesOmitted` counts the rest.
- [ ] `fetch` and `task` are gone from the schema, the workbench tables and the CLI; the fixtures carry
      `formatVersion` 4 and a dated changelog entry; Layer A and B fixture tests pass.
- [ ] Live check with the probe extension's `probe_lookup` tool (P7) against a real Pi, recorded in
      `packages/server/docs/extension-activity-live-results.md`.

## Test plan

- `event-mapper.test.ts`: every built-in name; generic mapping; `trimArguments` (a multi-byte character
  at the 8 KiB boundary, array trimming order and tie-break, field dropping, JSON Pointer escaping of `/`
  and `~` in keys); image picking and counting; ANSI in output.
- `session-hydration.test.ts`: a generic call with arguments and images rebuilds the same detail.
- Workbench: `tool-arguments.test.ts` (each value rule, depth limit, cut notes from `argumentsCut`,
  header preview: field choice, line breaks, no preview), `tool-mapping.test.ts` (badge, icon, sections
  and labels, strip text) and `reducer.test.ts` (arguments kept across the end event).
- Protocol: schema tests; `external-fixtures.test.ts` after `npm run fixtures:update`.
