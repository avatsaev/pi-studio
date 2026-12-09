# SVG diagrams — live results (sprint 173, 2026-12-08)

Method: dev daemon (mock provider) on 127.0.0.1:6790 and the web client's Vite dev server (port 5173, proxied to
the dev daemon; the owner's daemon on 6767 untouched), driven in omp's headless WebKit browser. The mock echoes the
prompt, so a ` ```svg ` block in a prompt comes back as the assistant's markdown. A local HTTP server on
127.0.0.1:9911 logged every request. Screenshots: `docs/screenshots/svg-diagrams/` (this folder and the two
others named below were removed from the repository on 2026-12-09; they are in git history).

| Check | Result |
|---|---|
| Themed render (light) | Seen: a login mockup in the light palette (`01-mockup-light.png`) |
| Theme switch recolours without a reload | Seen: light to dark in Settings → Appearance (`02-theme-switched-dark-no-reload.png`) |
| Source toggle | Seen: shows the XML in a highlighted block (`03-source-toggle-dark.png`) |
| Hostile SVG (`onload`, `<script>`, `<image href>`, `<use href>`, `@import`, CSS `url()`, `onclick`, `<a href>`, `<foreignObject>` form) | Seen: **no request reached the local server**, including after clicking the image area; the page title stayed unchanged. The `<foreignObject>` form was drawn but inert (`04-hostile-svg-dark.png`) |
| Dark render | Seen |
| 300 KiB SVG, malformed XML, SVG without `xmlns`, the four questionnaire mockups | **Not seen live**; covered by `svg-image.test.ts` (over-cap, not-svg, `xmlns` added) |
| Chromium, WebKitGTK (desktop webview) | **Not run**: only headless WebKit |
| Real Pi session has the instruction in its persisted `systemPrompt` | **Not seen live**; covered by `create-run.test.ts` and `bootstrap.test.ts` |

TODO(verify) answers: a `data:` SVG image blocked scripts and external fetches in WebKit only. Every `Markdown`
call site is under `ThemeBoundary` (code reading). The recolour depends on the appearance store applying CSS
variables before React's deferred re-render (comment in `SvgBlock.tsx`); it worked in the check.

## Theme switch, SVG and Mermaid (2026-12-08, same method)

A user reported unreadable text in Mermaid diagrams. Reproduced first: a Mermaid diagram rendered in Dark and then
shown after a switch to Light kept its light text colours (the sequence messages "Hello Bob" and "Hi", the pie
title and legend labels were invisible on the white page); `docs/screenshots/mermaid-theme-bug/`. Cause:
`MermaidBlock`'s effect depended on `[id, code]` only. Fix: it also depends on `useResolvedTheme()`.

After the fix, one chat with an SVG block, a Mermaid sequence diagram and a Mermaid pie chart, rendered under one
theme and then switched to every other theme without a reload (`docs/screenshots/theme-switch/`):

| Start | Switched to | Result |
|---|---|---|
| Dark | Light, Zinc, Midnight, Claude, Ghostty | Seen: SVG, sequence and pie text readable on every target (`dark-start-to-<theme>.png`) |
| Light | Dark, Zinc, Midnight, Claude, Ghostty | Seen: same (`light-start-to-<theme>.png`) |
| Light, then Dark and Zinc in quick succession | Zinc | Seen: ends on Zinc colours; both Mermaid scratch ids are unique per render (`rapid-switch-Light-Dark-Zinc.png`) |

Not checked: "Match the system" with an OS flip; Chromium and the desktop webview; the pie chart's low-contrast
slices and legend swatches in some themes (text is readable; a separate polish item).

## Live rendering while the block is written (2026-12-08, same method)

Dev daemon (mock provider) on 6790, Vite on 5173; the page's WebSocket origin was rewritten by a throwaway TCP
proxy (the headless browser's own origin is not on the dev daemon's allow-list), removed afterwards. Prompt
`#stream svg`: one 12-character delta every 40 ms. Headless WebKit on Linux, 1365×768, a requestAnimationFrame
sampler recording every change of the live figure. Screenshots: `docs/screenshots/svg-diagrams/05-08`.

| Check | Result |
|---|---|
| The image replaces the streaming code | Seen: the figure appears at about 0.7 s, the first drawing 3 deltas after the root tag; no code is shown beside it (`05-live-early.png`, `06-live-mid.png`) |
| Frames | Seen: about 3 a second (every 300 ms, 20 frames for a 1.7 KB SVG), each with 0–2 elements marked new; every frame decoded (`naturalWidth > 0` in all of them) |
| Fixed size | Seen: the figure is 360 px tall from the first frame to the last; the block's height does not change at any step |
| Handoff when the fence closes | Seen: same figure height and block height before and after, the `pre` has no animation and no caret at any step, and the figure is never missing from the DOM. The sampler (rAF) cannot see a single painted frame, so a one-frame blink is not excluded |
| CSS animation inside an `<img>` | Seen in a separate probe: an element with `animation: … 8000ms` was half transparent 1.5 s in, an element with 1 ms was opaque (`headless WebKit`) |
| A partial frame the browser refuses | Not seen: no frame failed to decode |
| Turn stopped inside the block (Stop pressed mid-block) | Seen: one frame (`ok:false`) in the same tick as the swap to the finished block, then the drawing as it was (`08-live-stopped.png`), no "Could not render SVG" or "Not an SVG image" |
| `prefers-reduced-motion: reduce` | Seen (`matchMedia` overridden in the page): 20 frames, none with a mark, no `<style>` added |
| Source toggle after the block finished | Seen: the highlighted XML (the toggle while the block grows shows plain text; not looked at live) |
| Chromium, the desktop webview, a real Pi turn | **Not run** |

The one `ok:false` sample (`complete` false) lasts one rAF tick and is followed at once by `ok:true`; [INFERENCE] it is
the `<img>` loading the final `src`, not a refused image (the sampler cannot tell the two apart).
