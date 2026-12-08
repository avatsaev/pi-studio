# Feature — Copy actions on code blocks, tables and messages

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [timeline-rendering.md](timeline-rendering.md)
> Status: built 2026-12-08 (browser-checked on Chromium against the mock provider; desktop webview, a non-secure LAN origin and a spreadsheet paste not run).

## Purpose

Copying out of the transcript means selecting text by hand, which loses Markdown and breaks on long
code blocks. Add explicit copy actions. Client-only.

## Public contract

| Surface | Action | Copied content |
|---|---|---|
| Fenced code block (`CodeFrame` in `timeline/CopyButton.tsx`) | Header bar: language label + copy icon | The block's source (`code`), no fences |
| Mermaid / SVG blocks | Same header | The diagram source |
| GFM table | One copy icon above the table's right edge opening a menu: **Copy as Markdown** / **Copy as CSV** | The table from the Markdown AST (not the DOM) |
| Assistant row | Hover copy icon | That row's Markdown text |
| User row | Hover copy icon, next to the existing Fork action (`UserRow.tsx`) | The prompt text |

All copies go through `host.clipboard.writeText` (`HostClipboard`, `host/types.ts`; the browser host's
`browser-clipboard.ts` has the non-secure-context fallback).
Design (owner, 2026-12-08, after the first build): every copy control is an icon-only `IconButton`, the same
chromeless button as Fork, with no visible label (the tooltip and `aria-label` carry the name). Feedback: the icon turns
into a check in the success colour for 1.5 s; failure shows a cross in the danger colour (no toast).

Pure helpers (unit tested):

```
tableToMarkdown(tableNode): string     // GFM pipe table, escaped pipes, alignment row kept
tableToCsv(tableNode): string          // RFC 4180 quoting; cell text with inline formatting stripped
```

## Behavior

- Code header is always visible (not hover-only) so it works on touch; it does not scroll with the code horizontally.
- A block still streaming (plain-text form) shows the header but Copy copies what exists so far.
- Row actions appear on hover and on keyboard focus within the row; reachable with Tab; `aria-label`s:
  `Copy code`, `Copy table`, `Copy message`.
- A "turn" copy is the last assistant row's Copy; no separate turn action.

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| Clipboard API refused (insecure context, permission) | `Copy failed` on the button |
| Code block without language | Label `text` |
| Table cell with `|` or newline | Escaped in Markdown; quoted in CSV |
| Table inside a list or blockquote | Same actions |
| Very large code block | Copy whole source; no truncation |
| Assistant row with tool calls between texts | Each text row copies only itself |

## Acceptance criteria

- [x] Copy on a fenced TypeScript block puts exactly the source on the clipboard.
- [x] A table with alignment and an escaped pipe round-trips through Copy as Markdown; Copy as CSV opens correctly in a spreadsheet. *(Markdown and CSV text verified; spreadsheet paste not run)*
- [x] Assistant and user rows copy their own Markdown; the user row shows Copy beside Fork.
- [ ] All actions work by keyboard and show the `Copied` state. *(not checked: keyboard reach and hover reveal (headless Chromium has no hover); the Copied state was seen)*
- [ ] Works in the browser build and the desktop webview. *(not checked: desktop webview)*
- [x] Unit tests for `tableToMarkdown` / `tableToCsv`. *(19 tests)*

## TODO(verify)

- Resolved at planning (2026-12-08): `WorkbenchHost.clipboard` exists and both hosts implement it.
- How the table's hast node reaches react-markdown's `table` component (`node` prop) — confirm in the first task.
