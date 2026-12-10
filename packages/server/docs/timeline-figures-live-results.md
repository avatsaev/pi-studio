# Timeline figures — live results

What the live check of sprints 179–180 proved with a real bundled Pi (1.8.0) and a real vision model on Linux. Spec:
`swe/features/timeline-figures.md`. macOS, Windows and the desktop webview were not run.

## 2026-12-10 — `show_figure` against a real Pi

**Verdict.** The tool works end to end. A real model wrote a Matplotlib script, ran it with the managed Python
(`$PI_STUDIO_PYTHON`), showed the figure, described what it saw (the look works), restyled it and showed it again; the
first row kept the first image. Six figures in one reply gave exactly three looks. Rows rebuild after a daemon restart.
The compiled binary loads the tool and looks. Deleting the agent removes its folder; an orphan folder goes at the next
start. One bug was found and fixed during the check: SVG and WebP snapshots were sent as
`application/octet-stream`, which a browser does not decode as an image (finding 1).

### Setup

- Branch `feat/figures-and-managed-python` at `5915179d97`, daemon 0.3.22 built with `npm run build`, bundled Pi 1.8.0,
  Linux 7.0 x64, headless Chromium through the workbench (Vite, `packages/web-client`).
- Production daemon (`dist/daemon/main.js`) on `127.0.0.1:6791` with a throwaway `PI_STUDIO_HOME` and Pi home, the
  `science` pack selected in `config.json`, `devAllowedOrigins` for the Vite origin. Nothing of the owner's daemon on
  `:6767` or `~/.pi-studio` was touched.
- Model: Claude Sonnet 5.5 through the owner's litellm API key (copied into the throwaway Pi home). The first attempt
  used a copied Anthropic OAuth entry; its token refresh was refused (`invalid_grant`), nothing was rotated, and the
  copy was then reduced to the API-key entry. Do not copy OAuth credentials into a throwaway Pi home: a successful
  refresh rotates the owner's token.
- Mock checks: the dev daemon (`dev-main.js`) on `127.0.0.1:6790`, `#figure` recipes.

### Results

| Spec criterion | Seen | Evidence |
|---|---|---|
| Tool in a daemon-started session; not in the model-list process | yes / unit | The model called `show_figure` unprompted by name; the model-list process is covered by `pi-adapter.test.ts`. |
| PNG snapshot `figures/<agentId>/<sha256>.png`, `details.figure`, card with title, caption, links | yes | `figures/de9cd61b…/29f9e1b3….png` and `750f0649….png`; card "Damped sine" with caption, "Saved with the figure: Script plot.py", "Current files: Script, Data, Source". |
| Source overwritten and shown again: first row keeps the first image | yes | Restyle to a red dashed line with a grid: the second card is red, the first stays blue (both `naturalWidth` 1050). |
| `script` snapshotted under `figures/<agentId>/` | yes | Two `.py` snapshots (`9dee0e56….py`, `a24dcb50….py`), one per version. |
| `script` of 2 MiB not copied; `data` never opened | unit | `builtin-extensions/figures.test.ts`. |
| Look: vision model gets one bounded image | yes | The model described the plot correctly both times ("amplitude decays … to nearly zero by t=10"; "red dashed"). |
| Look: text-only model, `look: false`, SVG, > 40 MP | unit | No text-only model in the configured providers; tests cover all four. |
| No image in client frames | unit | `event-mapper.test.ts`, `session-hydration.test.ts`. |
| Missing file, 21 MiB, PDF fail with the cause | unit | `figures.test.ts`. |
| Daemon restart: rows and images back | yes | After `restart`, all eight figure rows rendered with their images (first one blue). |
| Agent deleted: folder gone; orphan swept at start | yes | Compiled binary: `agent delete` → `figures/` empty; a planted `figures/orphan-x` was gone after `daemon restart`. |
| `#figure`, `png`, `many`, `wide` render; light surface in dark theme | yes | Screenshots in the PR description; SVG and PNG on the light well, 4:1 and 1:3 sized by aspect. |
| `#figure missing` failed state; `#figure bad` ordinary tool card | yes | "This figure's image is no longer on the daemon." with Retry; `bad` shows the `TOOL show_figure` card. |
| Figure row never folded among tool calls | yes | The shell call before it folds; the figure row stays a card. |
| Inline image updated after a rewrite | unit | `inline-image-cache.test.ts` (one stat, one download); not driven live. |
| Single binary: tool present and a look works | yes | `pi-studio __pi --mode rpc -e <version folder>/builtin-extensions/figures.js`; the model described "a red dashed sine wave … amplitude decays". |
| 40 calls run one after another | unit | `figures.test.ts`; live, six parallel calls completed in order. |
| Three looks per message | yes (6 calls) | Results 1–3 plain, 4–6 end with "Not looked at: three looks per reply." |
| 600 MiB of images keeps the folder under 500 MiB | unit | Lowered limit in `figures.test.ts`. |
| Extension that throws on load | unit | `figures.test.ts` registers nothing; session start covered by `pi-adapter.test.ts`. |
| 200 figure rows scrolled: ≤ 2 downloads at once, cancels sent | partly | 201 mock rows, reloaded and scrolled: 5 `file_download_request`, 2 `file_download_cancel_request` frames (counted over CDP); concurrency itself is from `inline-image-cache.test.ts`. |
| Missing snapshot mounted ten times: one request | unit | `inline-image-cache.test.ts` (failure memory, 5 minutes). |
| 100 tool calls not touching an inline image: no re-download | unit | `inline-image-cache.test.ts`. |
| No process started by a figure turn | partly | After the figure turns no Python process from the managed environment was running; the Pi process count was not compared before and after. |
| Desktop webview (Linux) | no | Not run in this pass. |

### Findings

1. **SVG and WebP downloads had no image MIME type (fixed).** `mimeHintForFile` (`files/file-explorer.ts`) knew
   png/jpg/gif only, so `Begin` carried `application/octet-stream`; Chromium will not render an SVG blob without
   `image/svg+xml`, and the mock SVG figure showed as a broken image. Fixed with both types and a regression test in
   `file-transfer.test.ts`.

### TODO(verify) answers

- `-e <file>` in the compiled binary: works (sprint 179 probe and this run).
- `executionMode: "sequential"` and `turn_start` order: read from Pi 1.8.0's `agent-loop.js` (sprint 179); live, six
  parallel calls in one message completed in order (the reset for the next message is unit-tested only).
- `file_download_request` with `length: 0`: was refused (`invalid_range`), now accepted (sprint 180 task 004).
