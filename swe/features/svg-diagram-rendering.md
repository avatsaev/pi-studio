# SVG Diagram Rendering (Chat Timeline) — Scope

> **Status: built (sprint 173), owner decision 2026-12-08: `<img>` + theme substitution; checked in a headless WebKit browser, not yet in Chromium or the desktop webview** (`packages/server/docs/svg-diagrams-live-results.md`).
> Part of: [MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Sibling of: [mermaid-diagram-rendering.md](mermaid-diagram-rendering.md) (same two halves, same
> capability mechanism), [inline-image-rendering.md](inline-image-rendering.md).
> Related: [timeline-rendering.md](timeline-rendering.md), [questionnaire-form.md](questionnaire-form.md)
> (its appendix mockups are this feature's first real inputs).

> **Render stack:** DOM clients only (the browser workbench and the desktop app's webview, which render the
> same `@av-pi-studio/workbench`). No new RPC message, HTTP route or binary opcode; one added client
> capability string.

## Purpose

Mermaid covers flows, sequences, states and dependencies. It cannot draw a layout: a UI mockup, an
annotated figure, a geometry sketch, a chart with custom marks. An agent asked for one today can only
write ASCII art or an SVG the user has to save and open. This feature renders a fenced ` ```svg ` block in
chat as an image, themed to the reader's current appearance, and tells the agent it may use one, only when
the client can show it.

Two halves, independent, exactly as for mermaid:

- **Render half (workbench only).** A finalized ` ```svg ` fenced block becomes an `<img>` whose source is
  the agent's SVG with the theme's colours substituted in, plus a toggle to show the source.
- **Instruction half (protocol + daemon).** The client advertises `svg_diagram_markdown`; the daemon
  appends a short instruction to the session's system prompt at spawn time.

**Out of scope:** `![](diagram.svg)` file images (already handled by inline-image rendering as an ordinary
image, untouched), editing or exporting the SVG, interactive or animated SVG, SVG inside the CLI.

## Decisions (owner, 2026-12-08)

| # | Decision |
|---|---|
| S1 | Render through `<img src="data:image/svg+xml,…">`, never as inline DOM: the browser shows an SVG image in its static mode (no script, no external loads, no access to the page) |
| S2 | The page's theme reaches the image by **substitution**: before encoding, the client replaces the documented theme variables and `currentColor` with the current resolved colours. An image cannot inherit the page's CSS, so this is the only way |
| S3 | A fixed, documented palette of variable names (§ Palette) is the contract with the agent; the instruction names it |
| S4 | Re-substitute when the theme changes (unlike mermaid, which keeps its mount-time colours): substitution is a cheap string pass, so the accepted mermaid gap is not repeated here |

## Public Contract

### Capability flag

| Flag | Direction | Meaning |
|---|---|---|
| `svg_diagram_markdown` | client → daemon | This client renders ` ```svg ` fenced code blocks as a themed image |

Added to `CLIENT_CAPS` (`packages/protocol/src/client-capabilities.ts`); read only through `supports()`.
Additive: a client that omits it gets no instruction. Advertised unconditionally by the workbench's
`connection-store.ts` (so by the browser and the desktop app). Not advertised by the CLI.
No external fixture changes: the `hello` fixtures carry their own capability sets.

### Agent instruction

`SVG_DIAGRAM_INSTRUCTIONS` (`packages/server/src/agent/svg-diagram-instructions.ts`), composed through
`compose-system-prompt.ts`'s `CAPABILITY_INSTRUCTIONS` **after** mermaid (order: image, file-link, mermaid,
SVG). Same mechanics as the siblings: appended, never replacing a caller's prompt, persisted in the agent
record's config, fixed at spawn.

Content requirements (wording not contractual; these properties are):

- A ` ```svg ` fenced block renders as an image.
- Prefer Mermaid for flows, sequences, state machines and dependencies; use SVG only for what Mermaid cannot
  draw (layouts, mockups, geometry, annotated figures, custom charts). Never draw the same content twice.
- Size: a `viewBox` is required; 1 unit ≈ 1 px, at most 1000 wide; font-size 14 ≈ body text.
- Colours only through `currentColor` and the palette names of § Palette; never paint a background.
- Static and self-contained: no `<script>`, event attributes, animation, `<foreignObject>`, external
  `href`/images/fonts; generic font families (`sans-serif`, `monospace`, `system-ui`).
- Short: at most ~10 lines (it rides on every turn).

### Palette

The names an agent may use as `var(--name)` (with or without a fallback), and the workbench token each
resolves to:

| Name | Workbench CSS custom property |
|---|---|
| `--fg` | `--pi-color-foreground` |
| `--muted` | `--pi-color-foregroundMuted` |
| `--border` | `--pi-color-border` |
| `--surface` | `--pi-color-surface2` |
| `--accent` | `--pi-color-accent` |
| `--success` | `--pi-color-statusSuccess` |
| `--warning` | `--pi-color-statusWarning` |
| `--error` | `--pi-color-statusDanger` |
| `--c1` … `--c6` (series) | `--pi-color-accent`, `--pi-color-statusInfo`, `--pi-color-statusSuccess`, `--pi-color-statusWarning`, `--pi-color-statusMerged`, `--pi-color-statusDanger` |

Any `--pi-color-<key>` is also accepted and resolves to itself (not advertised to the agent).
`currentColor` resolves to `--fg`.

## Behavior & Algorithms

### Render dispatch

`markdown.tsx`'s `CodeRenderer` gains one branch beside mermaid:

```
language-mermaid -> MermaidBlock
language-svg     -> SvgBlock          (this feature)
other            -> CodeBlock (Shiki)
```

Unconditional on the client (as mermaid): the flag gates only the instruction. While a row streams, the lean
renderer (`PlainCodeRenderer`) shows the block as plain code; it becomes an image once the fence closes.
Every surface that uses `Markdown` (assistant, reasoning, custom-message rows, the Markdown file viewer) gets
the branch.

### Substitution (`timeline/svg-image.ts`, pure)

```
prepareSvgImage(source, colors):            # colors: { [cssVarName]: resolvedValue } read from the page
    if utf8Length(source) > 256 KiB:  return { error: "too_large" }
    root = first match of /<svg\b[^>]*>/i in source (after an optional XML prolog, comments, doctype)
    if none:                           return { error: "not_svg" }
    out = replace every  var(--NAME)  or  var(--NAME, FALLBACK)  in source:
            NAME in palette           -> colors[palette[NAME]]
            NAME starts with pi-color- -> colors["--" + NAME]
            else                      -> FALLBACK (itself substituted once) if present, else colors[--fg]
          (an empty or missing resolved value is treated as unknown)
    root tag edits (on the first <svg …> only, never duplicating an attribute already present):
        xmlns="http://www.w3.org/2000/svg"                      if missing   (agents often omit it; an
                                                                             <img> refuses an SVG without it)
        xmlns:xlink="http://www.w3.org/1999/xlink"              if "xlink:" is used and it is missing
        color="<fg>"                                            if missing   (so currentColor resolves)
        width / height from the viewBox's 3rd / 4th numbers      if both missing and the viewBox parses
    alt = trimmed text of the first <title> element, else "Diagram"
    return { src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(out), alt, width?, height? }
```

The function never parses or executes markup beyond these regexes: what the browser does with the result is
governed by the image context (S1), so the substitution needs no sanitiser.

### `SvgBlock` (`timeline/SvgBlock.tsx`)

- Reads the palette's CSS custom properties from `getComputedStyle(document.documentElement)` and calls
  `prepareSvgImage`; recomputed when `useResolvedTheme()` changes (S4) or the source changes.
- Renders a figure: the `<img>` (`alt`, `loading="lazy"`, `max-width: 100%`, `height: auto`; a wide SVG
  scales down to the column, never scrolls), and a small **Source** toggle (a button with `aria-pressed`)
  that swaps the image for the ordinary Shiki `CodeBlock` with language `xml` (its copy button included).
- `error: "too_large"` or `"not_svg"`: the code block with a muted line above it ("SVG too large to preview" /
  "Not an SVG image").
- `<img>` `onError` (malformed XML, which the browser refuses): the code block with "Could not render SVG".
- No background is painted behind the image: the row's surface shows through, as the palette expects.

## Security

The agent's SVG is untrusted markup. It never enters the DOM as markup: the browser loads it as an image
from a `data:` URL, where SVG runs in its secure static mode (standard browser behaviour, checked live in
task 004 rather than assumed): scripts and event attributes do not run, external resources (images, fonts,
stylesheets, `<use href>` to other files) are not fetched, links are not clickable, and the image's CSS
cannot reach the page. `<foreignObject>` content does not render as interactive HTML. The cost is that the
image cannot use the page's CSS, which is why § Substitution exists.

Content Security Policy: the desktop webview allows `img-src 'self' data: blob:` (`tauri.conf.json`); the
web-client serves no CSP header. Neither needs a change.

Residual risk accepted: a pathological SVG (huge filter chains, deep nesting) can be slow to paint; the
256 KiB cap bounds the input, not the paint cost.

## Data & Persistence

Nothing new. The image lives in component state; no timeline field, no daemon state beyond the composed
system prompt already persisted for the sibling instructions.

## Error Handling & Edge Cases

| Condition | Expected behavior |
|---|---|
| SVG without `xmlns` | Added; renders |
| No `viewBox` and no width/height | Rendered at the browser's default image size, scaled to the column; the instruction asks for a `viewBox` |
| Unknown `var(--x)` without fallback | Foreground colour |
| Literal colours (`#ff0000`, `black`) | Kept as written; they will not follow the theme (the instruction discourages them) |
| Malformed XML | "Could not render SVG" and the source |
| Over 256 KiB | "SVG too large to preview" and the source |
| `<script>`, `onload`, external `href`, `<foreignObject>` | Inert (image context); the rest of the drawing renders |
| Web font named in `font-family` | Not loaded by an image; the generic family or the system default is used |
| Theme switch after render | The image re-substitutes and recolours (S4) |
| Block still streaming | Plain code until the fence closes |
| Client without the flag (CLI) | No instruction; a ` ```svg ` block a model writes anyway is shown as text by that client |

## Known Limitations (accepted)

- **Instruction fixed at spawn**, same asymmetry as the siblings (a CLI-created session opened in the
  workbench has no SVG instruction).
- **No page fonts in the image**: text uses system fonts; text widths may differ slightly from the
  workbench's UI font.
- **Text overflow is the agent's problem**: the client does not measure or wrap SVG text.

## Dependencies

- Internal: `markdown.tsx`'s `CodeRenderer` and `CodeBlock`; `useResolvedTheme` from
  `@av-pi-studio/ui-library` (the workbench renders inside `ThemeBoundary`); the capability registry,
  `compose-system-prompt.ts`, the agent config's system-prompt field.
- External: none new.

## Acceptance Criteria

- [ ] `CLIENT_CAPS.svg_diagram_markdown` exists; `compose-system-prompt` composes it after mermaid (alone and
      with the others, with and without a caller prompt); the hello → create chain composes it end to end.
- [ ] The workbench advertises the flag in every `hello`.
- [ ] `prepareSvgImage` unit tests: each palette name, `--pi-color-*`, fallback, unknown name, `currentColor`,
      `xmlns`/`xmlns:xlink` insertion, width/height from `viewBox`, existing attributes untouched, `<title>`
      alt, size cap, not-an-SVG, prolog/comment before the root.
- [ ] A ` ```svg ` block renders as a themed image in the chat timeline, light and dark, and recolours on a
      theme switch without a reload.
- [ ] Source toggle shows the highlighted source and back.
- [ ] Malformed, oversized and hostile SVGs (script, `onload`, external image, `<foreignObject>`, `<use>` of an
      external file) degrade as § Error Handling says; no network request is made for an external reference
      (seen in the browser's network log).
- [ ] The four mockups in [questionnaire-form.md](questionnaire-form.md)'s appendix render in the workbench.
- [ ] Same in the desktop app's webview (Linux).

## TODO(verify)

- Browsers block every external fetch and script in an SVG loaded as a `data:` image, in Chromium (desktop
  webview on Linux is WebKitGTK, check both) — task 004.
- An `<img>` refuses an SVG without `xmlns` in WebKitGTK as in Chromium (expected; the substitution adds it
  either way).
- Every `Markdown` call site renders inside `ThemeBoundary` (so `useResolvedTheme` does not throw) — task 003.
