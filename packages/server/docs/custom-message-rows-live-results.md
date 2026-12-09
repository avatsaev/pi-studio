# Custom message rows — live results (sprint 174, 2026-12-08)

Method: as `svg-diagrams-live-results.md` (dev daemon on 6790, Vite on 5173, headless WebKit). Screenshots:
`docs/screenshots/custom-message-rows/` (dark `01`–`08`, light `09`–`10`; removed from the repository on
2026-12-09, in git history).

| Check | Result |
|---|---|
| `#ext details`: folded line (label, sentence title, green `completed` chip) once the reply follows | Seen (`01`) |
| Open card: title, State chip, Log file, Job ID in mono; Details and Raw text footer; Details shows the `details` object | Seen (`02`, `03`) |
| `#ext stack`: closed stack "Probe stream — done" with count 5; a `Probe other` row; a stack of 2; open log with header and five entries | Seen (`04`, `05`) |
| `#ext markup`: JSON object card with a nested value, XML and array and `{}` as code views, prose never folds | Seen (`06`, `07`, `08`) |
| Light theme | Seen (`09`, `10`) |
| Keyboard (Enter and Space), scrolled-up behaviour, a stack staying open across a second `#ext stack`, `#ext details:big` cut notes | **Not seen live** |
| 2 000-member stack smoothness (TODO(verify)) | **Not measured**; the 50-member window is unit-tested |
| Real Pi with `pi-patty-bg-tasks`; is `details` on RPC `message_end` | **Not run** (TODO(verify) stays open) |

Findings:
- The second stack of `#ext stack` reads "Probe stream: tick — 7": when every member shares the last whole word, the
  spec's prefix rule keeps that word in the header (a test pins it). A rule that also drops the shared last word
  would read "Probe stream — tick 7"; left for the owner.
- A click on a folded row is held in the row, so a virtualised row that unmounts loses it (same as tool cards).
