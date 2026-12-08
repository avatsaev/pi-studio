# SVG diagrams — live results (sprint 173, 2026-12-08)

Method: dev daemon (mock provider) on 127.0.0.1:6790 and the web client's Vite dev server (port 5173, proxied to
the dev daemon; the owner's daemon on 6767 untouched), driven in omp's headless WebKit browser. The mock echoes the
prompt, so a ` ```svg ` block in a prompt comes back as the assistant's markdown. A local HTTP server on
127.0.0.1:9911 logged every request. Screenshots: `docs/screenshots/svg-diagrams/`.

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
