# Extension compatibility — screenshots

Taken 2026-12-08 in the workbench (headless WebKit, 1440×900) while checking sprints 168–171
(`packages/server/docs/extension-activity-live-results.md`). Names ending `-real-pi` were taken against a real
bundled Pi 1.4.0 running a probe extension with a local stub model; `-mock` against the dev daemon's mock provider.

| File | Shows |
|---|---|
| `168-thinking-folded.png`, `168-thinking-open.png` | Thinking as a muted disclosure line; opened, the body sits on the `surface2` tint |
| `168-tool-open-while-newest-real-pi.png`, `168-tool-folded-after-reply-real-pi.png` | A finished tool call stays open while it is the newest item, folds once the reply appears |
| `169-custom-injected-tool-real-pi.png` | `[probe-in-turn]` custom row with markdown, an injected user message, the generic tool card (strip with image count) |
| `169-extension-started-turn-running-real-pi.png`, `…-settled-real-pi.png` | A turn the extension started: sidebar `running`, Stop button; then settled |
| `170-generic-tool-card-expanded.png`, `170-generic-tool-card-and-thinking-light.png` | Extension tool: header preview, labelled Arguments field list, Output, Images; light theme |
| `171-styled-select-dialog-real-pi.png`, `171-styled-select-answered-real-pi.png` | A `theme.fg`-styled select shown plain, answered; the extension's reply notice |
| `171-surfaces-status-widgets-notice-mock.png` | Status chip, widgets above and below the composer, a long notice cut with "Show all" |
| `tool-card-states-dark.png`, `tool-card-states-light.png` | Tool card states after the border change (mock): completed is plain, failed has a red header wash and `✕`, running an accent wash; the border is the same for all |
| `tool-card-failed-open-dark.png` | A failed card open (it stays open by the fold rule): red header over a neutral body |
