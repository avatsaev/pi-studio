# Questionnaire form — live results

What the live check of sprint 172 proved with a real bundled Pi (1.8.0) and the real rpiv-ask-user-question 2.16.0 on
Linux. Spec: `swe/features/questionnaire-form.md`; the method follows `extension-activity-live-results.md`.
Screenshots: `docs/screenshots/questionnaire-form/` (`172-*-real-pi.webp`; removed from the repository on
2026-12-09, in git history). macOS and Windows were not run.

## 2026-12-08 — the form against a real Pi

**Verdict.** The form works against the real tool. The owner's three questions were answered through the workbench
(a multi-select, a single-select with previews, an own answer), one answer changed through Back, and Submit made
rpiv's own walker produce a tool output **byte-identical** to the one rpiv's own code builds for the same answers
(three runs, below), `details` included. A typed `2` and a typed text with `;` stayed text. The answered group shows
after completion, after a reload, in a second window and after a daemon restart; Decline and Esc twice end the call
"Declined". The three `TODO(verify)` items are answered (below). One finding is open: a call whose Pi process died
mid-questionnaire hydrates as a `running` row forever and defeats the form for the rest of that session (finding 1).

### Setup

- Branch `feat/questionnaire-form` at `c1a2b2e1` plus the uncommitted sprint work, daemon 0.0.143 (`npm run build:server`
  before the run), Node 24.22, **bundled Pi 1.8.0** (`@earendil-works/pi-coding-agent`), Linux 7.0 x64.
- Production daemon (`dist/daemon/main.js`) on `127.0.0.1:6793` with throwaway `PI_STUDIO_HOME` and `PI_STUDIO_PI_HOME`
  (nothing of the owner's daemon on `:6767`, `~/.pi-studio` or `~/.pi` touched), `PI_STUDIO_EXTENSIONS_AUTOSYNC=false`,
  `PI_STUDIO_UPDATE_AUTOCHECK=false`, `PI_STUDIO_DEV_ALLOWED_ORIGINS` for the Vite origin. The daemon spawns
  `pi --mode rpc` (`providers/pi/agent.ts`, `PI_RPC_ARGS`).
- **rpiv-ask-user-question 2.16.0** installed with the repo's bundled Pi into the throwaway Pi home:
  `PI_CODING_AGENT_DIR=<pi home>/agent node_modules/.bin/pi install npm:@juicesharp/rpiv-ask-user-question@2.16.0`
  (the registry was reachable; the cached local copy was not used). `settings.json` then lists the package pinned to
  2.16.0, and `agent/npm/node_modules/@juicesharp/rpiv-ask-user-question/package.json` says `2.16.0`; the daemon's own
  core pack spec stays the unpinned `npm:@juicesharp/rpiv-ask-user-question`.
- **Pi runs in RPC mode and offers the tool.** The model stub's request log shows the tool list
  `read, bash, edit, write, ask_user_question` on every request, and the questions arrive as `select`/`input`
  `agent_ui_request`s with rpiv's titles (`[Multi 4 opts] …\n\n1. bash — Run shell commands …`, the `N. Type
  something.` sentinel): that is `rpc-fallback.ts`, the path rpiv takes only for an RPC host.
- **Model.** A local OpenAI-compatible stub (no credential) declared in the Pi home's `models.json`. A user message
  containing `ask me please` returns one `ask_user_question` call with the arguments of the mock's `#ask` default
  (`askScriptCalls("default")`, the owner's three questions); `ask me twice please` returns two calls in one assistant
  message (`#ask two`'s sets); `ask me cut please` / `ask me big please` the `#ask cut` / `#ask big` sets. After a tool
  result it answers `TOOL RESULT:` plus the tool message text, and logs every request, so the exact text the model
  received is on file. Tool call ids are unique per request.
- **Reference.** rpiv's own code, not the workbench's mirror: a `bun` script imports the installed package's
  `rpc-fallback.ts` (`runRpcQuestionnaire`) and `tool/response-envelope.ts` (`buildQuestionnaireResponse`), feeds the
  walker a scripted "person" (picks the offered option line, the sentinel then the follow-up text, `1,3; text` for a
  multi-select) and prints the text and `details` rpiv builds. The text is compared byte for byte with the tool
  message the stub logged.
- **Workbench.** Vite on `:5191` (`/daemon-ws` proxied to the daemon), headless WebKit (omp's browser), 1280×900 and a
  second 1000×800 window. A passive `WebSocket.send` wrapper logged what the page sent; a `MutationObserver` in the
  second window logged what it showed. Frames were also read with the daemon's test client
  (`dist/test-support/daemon-test-client.js`).
- Everything under `/tmp` was deleted afterwards.

### Results

| Acceptance item | Seen | Evidence |
|---|---|---|
| `details` on the completed `tool_call` frame | Yes: `{"answers":[…],"cancelled":false}` on the frame with `status: "completed"` (the start and `running` frames have none); `detailsCut` absent when nothing was cut | test client frames, `run2` |
| `details` on a hydrated row after a daemon restart | Yes: the hydrated row is a `running` event (with `arguments`) and a `completed` event with `details` and `output`; same `details` as live | `fetch`/subscribe after restart; `172-answered-group-after-daemon-restart-real-pi.webp` |
| First dialog arrives after the tool row | Yes: frame order is `tool_call started`, `tool_call running` (both with arguments), then `agent_ui_request`; the row is stamped 2 ms before the dialog's `createdAt` (both runs); the form was there at the first look (≥ 0.5 s later), a sub-frame flash is not ruled out | frame log; `172-form-first-dialog-real-pi.webp` |
| `#ask` shape: one form, three tabs and Review, no ask cards, nothing sent | Yes: `[role=group]` = the card and its option group only; no `agent_ui_respond_request` left the page before Submit | page script; same screenshot |
| Back keeps and allows changing an answer; Review lists all with Change | Yes: Q1 `bash, grep`, Q2 `Go`, Back to Q1, `bash` off and `read` on: tab chip `grep, read`, Q2 still `Go` | `172-form-back-changed-real-pi.webp`, `172-form-preview-pane-real-pi.webp`, `172-form-review-real-pi.webp` |
| Submit sends the walker's answers and the call completes | Yes, run A. The page sent `{"value":"2,3"}`, `{"value":"2. Go — Go snippet"}`, `{"value":"5. Type something."}`, `{"value":"calm-ish"}` in that order within 24 ms | sent-frame log |
| **Tool output equals rpiv's own walker's** | **Yes, three runs, byte-identical text** (and run A's `details` JSON identical): A `grep, read` / `Go` + preview / typed `calm-ish`; B own text `2` only on the multi-select, `Python`, typed `2`; C `bash` + own `a; b`, `TypeScript`, typed `x; y` | stub request log vs the reference script, `cmp` |
| Typed `2` stays text | Yes: multi-select own text alone was sent as `"; 2"`, the single-select's as sentinel then `"2"`; the model got `="2"` for both; the group shows `“2” typed` twice | run B; `172-typed-number-kept-as-text-real-pi.webp` |
| Typed text with `;` stays text | Yes: multi-select `1; a; b` → `bash, a; b` (rpiv splits at the first `;` only), single-select `x; y` → `x; y` | run C; `172-answered-group-after-daemon-restart-real-pi.webp` |
| Group after completion, after reload, in a second window | Yes, all three: `✓ 3 answered`, `grep, read`, `Go preview ▸` (opens the Go snippet), `“calm-ish” typed`; "Arguments & raw output" folded behind a toggle | `172-answered-group-real-pi.webp`, `…-after-reload-…`, `…-second-window-…` |
| Reload before Submit | Yes: form back at question 1, nothing checked (`edit` was ticked before), chip "still waiting" | `172-form-after-reload-real-pi.webp` |
| Two windows, one submits | Yes, observed from the second window's DOM: its own draft (`read` ticked) was kept until the first Submit, then "Being answered in another window" with all 5 inputs disabled and the first two tabs `Sent`, then (about 50 ms later) the form was gone and the group shown | observer log |
| Decline and Esc twice | Yes: Decline after ticking `grep`, and Esc (armed text "Esc again to decline all questions", focus on Decline) then Esc, both give the group "Declined"; the model got `User declined to answer questions`; `details` `{"answers":[],"cancelled":true}` | `172-declined-group-real-pi.webp`, `172-esc-armed-real-pi.webp` |
| `ask me cut` (previews over 8 KiB) | Yes: running frame `argumentsCut` on `/questions/0/options/{0,1}/preview` only; the form recognises it and ends the preview with "… preview shortened"; the completed frame has `detailsCut` `/answers/0/preview` (1808 bytes); the model-facing output is the whole 10 154 characters (the cut is wire-only); the group's opened preview is 8 192 characters plus the marker | `172-form-cut-preview-real-pi.webp`, `172-answered-group-cut-preview-real-pi.webp` |
| `ask me big` (arguments over 64 KiB) | Yes: running frame `argumentsCut` `{path:"/questions", omittedItems:1}`; no form, an ordinary tool card and an ordinary `select` card | page script |
| Two `ask_user_question` calls of one message | See TODO 3: Pi runs them in parallel; workbench shows ordinary tool cards and ordinary ask cards for both; once one ends the other becomes a form and the ended one an answered group | `172-two-calls-parallel-real-pi.webp`, `172-two-calls-first-answered-real-pi.webp` |
| A resolved ask card shows its title | Yes, for a real rpiv dialog: after the `Type something.` row of the first of two calls, the resolved card reads "Which environment should we deploy to?" with the outcome `3. Type something.` | `172-resolved-card-title-real-pi.webp` |
| A collapsed pending card shows its title | Not seen | |
| Stopped states ("The extension stopped asking.", a failed respond), disconnected state | Not seen (unit tests only) | |
| "Sending answers… (k of n)" line, "Answers sent" announcement | Not seen: the four answers leave the page within about 25 ms | |
| Enter = Next / Submit, Space on a checkbox | Not seen (mouse and Esc only in this run) | |
| Reload during Submit ("Sent" chips on reopen) | Not seen | |
| Localised rpiv (`rpiv-i18n`) | Not seen (English only) | |

### The three TODO(verify) answers

1. **Does Pi's `tool_execution_end` carry `result.details` for an extension tool in RPC mode?** Yes. The daemon's completed
   `tool_call` frame carries rpiv's `QuestionnaireResult` as `details` (`answers[]` with `questionIndex`, `question`,
   `kind`, `answer`, `selected`, `preview`; `cancelled`), identical to what rpiv's own envelope builder returns. A
   multi-select without own text has `answer: null` and `selected: [...]`. The completed frame has **no** `arguments`
   (they come from the running frame, merged by `callId`), as in the earlier live checks. A hydrated row after a restart
   carries the same `details`.
2. **Does the running `tool_call` with arguments always reach the client before the first dialog?** Yes, in every run:
   `started` and `running` frames precede the `agent_ui_request` (same millisecond on the wire), and in the two runs
   where both stamps were read the daemon stamped the row 2 ms before the dialog's `createdAt`. The binding's
   `START_SKEW_MS` was therefore not exercised against the real Pi; it is left as a tolerance.
3. **Does Pi run two `ask_user_question` calls of one assistant message in parallel?** Yes. Both calls are `running`
   at once, both dialogs are raised within the same millisecond (a `select` for the first, an `input` for the second)
   and stay pending side by side; they can be answered in either order and each call ends when its own walk ends. The
   binding's "two running calls: unrecognised" rule fires, so the workbench shows today's cards; after one ends, the
   other becomes a form and the ended one an answered group (its dialog is now owned by a finished call, so no ASK row
   stays under it).

### Findings

1. **A call whose Pi process died stays `running` forever and breaks the form in that session.** After a daemon restart
   with a questionnaire pending, the hydrated row is `running` with no result and no dialog; the session is `idle`
   (`172-orphan-running-call-after-restart-real-pi.webp`). The workbench shows a form stuck on "Waiting for the
   extension…" with a disabled Decline, and when the user sends the next prompt and a new `ask_user_question` runs, the
   two running calls make both `unrecognised`: the new questionnaire renders as an ordinary tool card plus an ordinary
   `select` card, not a form (seen). An ordinary tool card of such a row stays `running` too (the orphaned call's
   card kept its spinner after the next prompt); the form makes it more visible. **Fixed afterwards in the
   workbench (not re-checked live, unit tests only):** `bindQuestionnaires` treats a running call with no dialog
   as an orphan when the agent is idle or a row that is not a running tool call follows it, so it renders as an
   ordinary tool card and does not count against the next call, whose form then appears. The stale row itself
   stays `running` in the timeline (a steering message can legitimately follow a running call, so the row is not
   closed by guessing). The failure was closed: today's cards, no wrong answer.
2. **A model reusing a tool call id merges rows.** The first version of the stub used `call_1` in every turn and the
   second run's call replaced the first run's row (a declined group appeared in place of an answered one). Tool call
   ids are the provider's to keep unique (real providers do); the stub now numbers them.
3. **A cancelled dialog resolves with reason `answered`** in `agent_ui_resolved` (the decline path is `{cancelled: true}`
   through the same respond call). Unchanged; the group reads "Declined" from `details.cancelled`, not from the dialog.
