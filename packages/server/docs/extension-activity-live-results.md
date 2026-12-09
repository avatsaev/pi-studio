# Extension compatibility — live results

What the live checks of sprints 168–171 proved with a real bundled Pi (1.4.0) on Linux. Specs:
`swe/features/extension-activity-timeline.md`, `extension-tool-calls.md`, `extension-surfaces.md`,
`timeline-row-folding.md`; survey and probe design in `swe/notes/extension-compat-survey.md` (P1–P9, D1–D8).
Screenshots: `docs/screenshots/extension-compat/` (removed from the repository on 2026-12-09, in git history).
macOS and Windows were not run.

## 2026-12-08 — all four sprints against a real Pi

**Verdict.** Every behaviour the probe found missing (P1–P9) is now seen working in the workbench against a real Pi:
extension messages appear live and after a daemon restart, a turn an extension starts on its own shows as running and
is refused with `busy`, an extension tool shows name, arguments, output and image, status text and notifications from
`session_start` arrive without escape codes, and a styled `select` answer reaches the extension as its own string.
Three findings are listed at the end.

### Setup

- Branch `specs/extension-compat-and-row-folding`, daemon 0.0.143, Node 24, bundled Pi 1.4.0, Linux 7.0 x64.
- Production daemon on `127.0.0.1:6799` with throwaway `PI_STUDIO_HOME` and `PI_STUDIO_PI_HOME` (nothing of the owner's
  daemon on `:6767`, `~/.pi-studio` or `~/.pi` touched), `PI_STUDIO_EXTENSIONS_AUTOSYNC=false`. The model is a local stub
  OpenAI-compatible server on `:6798` (no credential): it answers `use tool please` with a `probe_lookup` call,
  `use quiet tool please` with a `probe_quiet` call, and echoes anything else (a 5 s delay after a tool result and
  4 s for `extension prompt while idle` so a run stays open long enough to look at).
- The probe extension is the appendix of the survey note plus `probe_quiet` (text-only tool), `/probe-run`
  (`sendUserMessage` from a command handler) and `/probe-select` (a `select` whose options go through `theme.fg`, then
  a `notify` of the answer the extension received). `session_start` calls `setStatus` with a styled string and
  `notify` with a three-line text.
- Drivers: small Node scripts on the daemon's test client (frames with receive times), and the workbench in a headless
  WebKit browser (`vite` on `:5191`, `/daemon-ws` proxied to `:6799`, the daemon started with
  `PI_STUDIO_DEV_ALLOWED_ORIGINS`). The mock-only recipes (`#tool ext`, `#stream reasoning`, `#ui …`) ran on the dev
  daemon (`npm run dev:daemon` on `:6797`) behind `vite` on `:5173`.
- Everything under `/tmp` was deleted afterwards.

### Results

| Probe | Seen | Evidence |
|---|---|---|
| P1 `sendMessage` (`display: true`) during a turn | A `custom_message` row `[probe-in-turn]` with the markdown rendered, between the tool card and the reply; the same row after a daemon restart (hydrated from the session file) | `169-custom-injected-tool-real-pi.png`; fetch after restart |
| P2 `display: false` | No row, no frame; the model still received the text (the stub echoed it) | frames |
| P3 `sendUserMessage` in a turn | A plain user row `injected in-turn follow-up` (D2) once Pi delivered it, with a `queue_update` before | same screenshot |
| P4 `sendMessage` while idle | The `[probe-idle]` row appeared with no client request; `agent_update` was `idle` at the time | `169-extension-started-turn-*.png` |
| P5 turn an extension starts | `agent_update running` + `turn_started` + the user row + reply + `turn_completed` + `idle`; the sidebar showed `running` and the composer the Stop button throughout (polled: `idle → running +stop → idle`). A prompt sent meanwhile was refused: `busy: agent <id> is running`; `interrupt_agent` ended it (`idle`) | `169-extension-started-turn-running-real-pi.png`, `…-settled-…png` |
| P6 `sendUserMessage` from a command handler | One user row for the command, then the extension's prompt as a second turn: `update:running, user:/probe-run, update:idle, update:running, turn_started, user:<prompt>, turn_completed, update:idle` (below, finding 1) | timing probe |
| P7 extension tool call | `{kind:"tool", name:"probe_lookup", arguments:{city,days}, output, images:[png]}`; the card shows `TOOL`, the name, `city: Paris · days: 3`, labelled sections and the image; after a restart the arguments come from the `running` event and the end event adds output and image | `170-generic-tool-card-*.png`; `168-tool-*-real-pi.png` for `probe_quiet` |
| P8 `setStatus` with `theme.fg` | The chip `styled status` (plain text) in the status bar; `agent_ui_list` right after create is empty (Pi starts with the first prompt), the held `session_start` request arrived with it | status bar of any `*-real-pi.png` |
| P9 `notify` from `session_start` | A three-line notice row at the top of the chat, line breaks kept | `171-*-real-pi.png`, `168-tool-*-real-pi.png` |
| Styled `select` | The options show as `Alpha`/`Beta`; choosing `Alpha` made the extension report `extension received: "\u001b[38;5;5mAlpha\u001b[39m" (original option: true)`, i.e. its own styled string | `171-styled-select-*-real-pi.png` |
| Steering an extension command (spec TODO) | `steer_agent_request` of `/probe-run` during a running turn: ok, one optimistic `user_message` row `/probe-run`, **the command did not run** (Pi refuses extension commands in the steering queue) and no echo followed | `steer` probe |

Mock-only: `#ui status|widget|widget:below|notify:long` (`171-surfaces-status-widgets-notice-mock.png`: the chip, the
widget above and below the composer, a 20-line notice cut at 12 lines with "Show all"), thinking rows
(`168-thinking-*.png`, light theme in `170-generic-tool-card-and-thinking-light.png`), a tool card open while it is the
newest item and folded after the reply (`168-tool-*-real-pi.png`, taken on the real Pi).

### Findings

1. **P6 is two turns, not one.** Between the command's own turn and the turn it starts the agent is `idle` for 1–2 ms
   (`update:idle` then `update:running`, 2.67 s / 7.51 s in two runs). Pi acknowledges the command (`handled`) before
   it starts the run, so the client turn ends first; the provider turn claims the agent as soon as it is free. A
   client sees a one-frame idle between them. Not changed: chaining would need to guess whether a run follows.
2. **A steered extension command leaves a row for something that did not run.** The row is the optimistic echo
   `handleSteer` has always appended; the command was dropped by Pi. The recorder's expected-echo entry stays until
   the next matching message or the agent ends. Pre-existing behaviour, not caused by this work.
3. **Late `session_start` UI calls only reach a client that is subscribed or lists afterwards.** They are now held
   (up to 256) and delivered; a client that connects before the first prompt sees them once the agent starts.
