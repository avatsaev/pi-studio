# SVG Diagram Rendering (Chat Timeline) — Scope

> **Status: built (sprint 173), owner decision 2026-12-08: `<img>` + theme substitution; checked in a headless WebKit browser, not yet in Chromium or the desktop webview** (`packages/server/docs/svg-diagrams-live-results.md`).
> **Live rendering while the block is written (§ Live rendering, S5–S7) built 2026-12-08**, checked in the same two WebKit browsers.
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

- **Render half (workbench only).** A ` ```svg ` fenced block becomes an `<img>` whose source is the
  agent's SVG with the theme's colours substituted in, plus a toggle to show the source. While the agent is
  still writing the block, the image shows what has arrived so far and new elements fade in (§ Live rendering).
- **Instruction half (protocol + daemon).** The client advertises `svg_diagram_markdown`; the daemon
  appends a short instruction to the session's system prompt at spawn time.

**Out of scope:** `![](diagram.svg)` file images (already handled by inline-image rendering as an ordinary
image, untouched), editing or exporting the SVG, interactive SVG, animation written by the agent (the
instruction forbids it; the only animation is the fade the client adds while a block streams), SVG inside the CLI.

## Decisions (owner, 2026-12-08)

| # | Decision |
|---|---|
| S1 | Render through `<img src="data:image/svg+xml,…">`, never as inline DOM: the browser shows an SVG image in its static mode (no script, no external loads, no access to the page) |
| S2 | The page's theme reaches the image by **substitution**: before encoding, the client replaces the documented theme variables and `currentColor` with the current resolved colours. An image cannot inherit the page's CSS, so this is the only way |
| S3 | A fixed, documented palette of variable names (§ Palette) is the contract with the agent; the instruction names it |
| S4 | Re-substitute when the theme changes (unlike mermaid, which keeps its mount-time colours): substitution is a cheap string pass, so the accepted mermaid gap is not repeated here |
| S5 | A block still being written is drawn live: the image shows the source so far, completed into well-formed SVG, instead of the code. The image only, with the same Source toggle; the code is not shown beside it |
| S6 | Elements that are new since the previous frame fade in (200 ms). Frames are at least 300 ms apart, so a frame never cuts a fade short |
| S7 | With `prefers-reduced-motion: reduce` the live rendering stays and the fade is dropped |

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
renderer (`PlainCodeRenderer`) shows every other block as plain code and dispatches `language-svg` to
`StreamingSvgBlock` (§ Live rendering); the block becomes an `SvgBlock` once the fence closes.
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
- Draws `completePartialSvg(source)` (§ Live rendering, no fade marks), which for a whole SVG is the source
  itself. A block cut short (the turn was stopped or failed inside it) therefore keeps the drawing it had.
- Renders a figure: the `<img>` (`alt`, `decoding="sync"`, `max-width: 100%`, `height: auto`; a wide SVG
  scales down to the column, never scrolls), and a small **Source** toggle (a button with `aria-pressed`)
  that swaps the image for the ordinary Shiki `CodeBlock` with language `xml` (its copy button included).
- `error: "too_large"` or `"not_svg"`: the code block with a muted line above it ("SVG too large to preview" /
  "Not an SVG image").
- `<img>` `onError` (malformed XML, which the browser refuses): the code block with "Could not render SVG".
- No background is painted behind the image: the row's surface shows through, as the palette expects.

### Live rendering (`timeline/svg-partial.ts`, pure; `StreamingSvgBlock`)

An `<img>` refuses SVG that is not well-formed, and a block being written is cut mid-tag. The client
completes it:

```
completePartialSvg(source, fadeFrom?):       # fadeFrom: the previous frame's `end`; 0 for the first frame
    if length(source) > 256 KiB or the root <svg …> start tag is not whole:  return nothing
    scan from the root tag, keeping a stack of open elements:
        comment, CDATA section, processing instruction   -> kept when whole
        end tag                                           -> pops the stack; the scan ends when the root closes
        start tag (its `>` outside every quoted value)    -> pushed unless self-closing
        anything half-written                             -> the scan stops before it
        trailing text                                     -> kept, up to a half-written entity (`&am`)
    end = where the scan stopped, without trailing whitespace
    svg = source[0 .. end] + an end tag for every element still open, innermost first
    with fadeFrom: every element that starts at or after fadeFrom gets  data-pi-new=""  and one <style>
        ( @keyframes from opacity 0; [data-pi-new] { animation … 200ms ease-out } ) goes right after the
        root start tag. Not marked: the root, anything inside an element marked in the same frame (a new
        group fades once, as a whole), and defs, style, title, desc, metadata, gradients, clipPath, mask,
        marker, pattern, symbol, filter with everything inside them
    return { svg, end }
```

Without `fadeFrom` nothing is marked and no style is added, so a frame whose root has closed is the source
text itself, byte for byte.

The fade lives inside the SVG because the image is replaced whole on every frame: the page's CSS cannot see
what is new in it. CSS animation runs in an SVG loaded as an image; script still does not.

`StreamingSvgBlock`:

- Advances to a new frame at most once per 300 ms (`SVG_FRAME_INTERVAL_MS`), and only when `end` moved:
  a half-written tag or indentation alone is no new frame. Each frame is completed with the previous
  frame's `end` as `fadeFrom`, or with none under `prefers-reduced-motion: reduce` (S7).
- The frame goes through `prepareSvgImage` like a finished block (theme substitution, `xmlns`, size from
  the `viewBox`). The `viewBox` is in the root tag, so the figure has its final size from the first frame
  and the row does not grow while elements appear.
- Each frame is loaded off-screen first and shown once the browser accepted it; a frame the browser
  refuses leaves the last good one up. Changing `src` on the same `<img>` keeps the old picture until the
  new one is ready.
- Until there is a first frame (the root tag has not arrived, the text is not SVG, the source is over the
  cap) it shows the plain code, as any other streaming block.
- The Source toggle shows the plain text so far (no Shiki while the block grows).
- `markdown.module.css` turns off, for a block that holds an SVG figure, the fade every new streaming
  block gets and the streaming caret: the finished block replaces the live one in place when the fence
  closes, and fading the whole block in again would blink it.

## Security

The agent's SVG is untrusted markup. It never enters the DOM as markup: the browser loads it as an image
from a `data:` URL, where SVG runs in its secure image mode (standard browser behaviour, checked live in
task 004 rather than assumed): scripts and event attributes do not run, external resources (images, fonts,
stylesheets, `<use href>` to other files) are not fetched, links are not clickable, and the image's CSS
cannot reach the page. `<foreignObject>` content does not render as interactive HTML. The cost is that the
image cannot use the page's CSS, which is why § Substitution exists.

Live rendering changes none of this: a partial frame takes the same path (text edits, then an `<img>`), and
what the client adds to it is one attribute name and one fixed `<style>` element. Declarative animation
(CSS, SMIL) does run in an image, so an agent that ignores the instruction can make its drawing move; it
still cannot run script or reach the page.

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
| Block still streaming | The image of what has arrived, new elements fading in (§ Live rendering) |
| Streaming, before the root start tag is whole, or the text is not SVG | Plain code, as any streaming block |
| Streaming, a tag, attribute value, entity, comment or CDATA section half-written | Left out of the frame until it is whole |
| Streaming, a frame the browser refuses (malformed beyond an unfinished tail) | The last good frame stays; the finished block then shows "Could not render SVG" |
| Turn stopped or failed inside the block | The drawing it had stays (the finished block completes it the same way); Source shows the text as written |
| Reader prefers reduced motion | Live rendering without the fade |
| Client without the flag (CLI) | No instruction; a ` ```svg ` block a model writes anyway is shown as text by that client |

## Known Limitations (accepted)

- **Instruction fixed at spawn**, same asymmetry as the siblings (a CLI-created session opened in the
  workbench has no SVG instruction).
- **No page fonts in the image**: text uses system fonts; text widths may differ slightly from the
  workbench's UI font.
- **Text overflow is the agent's problem**: the client does not measure or wrap SVG text.
- **About three frames a second while streaming** (S6): elements appear in small batches, not one per token.
- **The last elements may arrive unfaded**: when the fence closes less than a frame after the final
  elements, they first appear with the finished image.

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
- [ ] `completePartialSvg` unit tests: nothing before the root tag, open elements closed in order, half-written
      tag / attribute value with `>` / entity / comment / CDATA / processing instruction left out, a whole
      SVG returned as written, fade marks only on what is new (not the root, not inside a new group, not in
      definitions), and a character-by-character stream where every frame is whole and each element fades once.
- [ ] A streaming ` ```svg ` block renders live in the chat timeline at a fixed size, hands over to the
      finished block without a blink or a change of height, and keeps its drawing when the turn is stopped
      inside the block (mock `#stream svg`).

## TODO(verify)

- Browsers block every external fetch and script in an SVG loaded as a `data:` image, in Chromium (desktop
  webview on Linux is WebKitGTK, check both) — task 004.
- An `<img>` refuses an SVG without `xmlns` in WebKitGTK as in Chromium (expected; the substitution adds it
  either way).
- Every `Markdown` call site renders inside `ThemeBoundary` (so `useResolvedTheme` does not throw) — task 003.
- CSS animation inside an SVG `<img>` runs in Chromium and in the desktop webview (seen in WebKit on macOS
  and in headless WebKit on Linux; where it does not run, new elements appear without the fade).
