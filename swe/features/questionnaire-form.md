# Feature — Questionnaire form for `ask_user_question`

> **Status: built (sprint 172), owner decisions 2026-12-08; live-checked against a real Pi 1.8.0 with rpiv-ask-user-question 2.16.0 on 2026-12-08** (`packages/server/docs/questionnaire-form-live-results.md`).
> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [extension-ui-rpc.md](extension-ui-rpc.md) (the `agent_ui_*` family),
> [extension-ui-client-sdk.md](extension-ui-client-sdk.md) (reducer, controller, `respond`),
> [extension-tool-calls.md](extension-tool-calls.md) (the `tool` kind, argument trimming),
> [extension-surfaces.md](extension-surfaces.md) (ANSI removed from dialog payloads),
> [timeline-rendering.md](timeline-rendering.md) (row placement), [timeline-row-folding.md](timeline-row-folding.md)
> (the fold rule).
> Mirrors: `@juicesharp/rpiv-ask-user-question` 2.16.0 (`rpc-fallback.ts`, `tool/types.ts`,
> `tool/response-envelope.ts`), part of the curated `core` pack (unpinned).

## Purpose

`ask_user_question` (rpiv-ask-user-question, in the `core` pack) asks the user 1–4 multiple-choice questions.
In Pi's terminal it is one tabbed dialog with a Submit review. In RPC mode, which is how the daemon runs Pi,
the extension falls back to `rpc-fallback.ts`: **one native dialog per question, in order**, through the
generic `agent_ui_*` bridge. In the workbench that means:

1. **No going back.** Each answer goes to the extension at once and the walker moves on; an earlier answer
   cannot be changed.
2. **Earlier answers are not readable.** A resolved card shows the dialog type (`select`, `input`), not the
   question; an `input` answer shows only "answered" (typed values are never echoed, `outcome-line.ts`).
3. **More cards than questions.** "Type something." on a single-select question opens a second `input`
   dialog; a multi-select question is a text field taking `1,3; own text`.

This feature makes the workbench recognise the questionnaire and show it as **one form**: all questions as
tabs, real radio buttons and checkboxes, previews beside the options, an own-answer field, Back/Next, and a
Review step. **Nothing reaches the extension until Submit**; the workbench then answers the extension's
dialogs one after another itself. Once the tool finishes, the call is shown as **one answered group**: each
question with its answer. Separately, every dialog card (from any extension) shows its question
instead of its method.

**Out of scope:** notes (per-question and global; the RPC walker has no field for them), answering through
rpiv's `rpiv:ask-user:answer` event (in-process only, and refused for RPC hosts with `unsupported_host`),
keeping an unsent draft across a reload or sharing it between windows, other extensions' multi-dialog flows.

## Decisions (owner, 2026-12-08)

| # | Decision |
|---|---|
| Q1 | The answers of a finished call come from the tool result's structured `details`, which the daemon now forwards for every `tool`-kind call (generic, trimmed like the arguments). The workbench never parses the tool's text output. This reverses sprint 170's "result `details` (opaque, no consumer)" |
| Q2 | Tabs, one per question, plus a Review tab, for every questionnaire (1–4 questions) |
| Q3 | Inside a recognised questionnaire, typed answers are shown (form, Review, answered group). Outside one, `input`/`editor` values stay hidden as today. The same text is already in the tool output in the transcript |
| Q4 | Recognition fails closed: anything that does not match the mirrored walker exactly (arguments, dialog titles, options, order) leaves today's dialog cards in place, with their titles |
| Q5 | A drafted answer is local to the window until Submit. A reload loses it; two windows hold two drafts; the first Submit wins |
| Q6 | No version floor. A daemon without `details` gives a finished call the generic tool card (as today) instead of the answered group |
| Q7 | Mockups at the end of this file are the approved layout |

## Public contract

### Wire (protocol, additive)

The `tool` variant of `ToolCallDetail` gains two optional fields:

| Field | Type | Meaning |
|---|---|---|
| `details` | `unknown` (JSON) | The tool result's `details` as the tool returned it, trimmed by the same rule as `arguments` (strings over 8 KiB cut at a whole character, whole value at most 64 KiB of compact JSON, still valid JSON) |
| `detailsCut` | `ArgumentsCut[]` | What the trimming removed, same shape as `argumentsCut` (JSON Pointer `path`, `omittedBytes` or `omittedItems`) |

- Present only once the tool has a result: on the completed/error `tool_call` event and on a hydrated tool
  result. Never on a start or `partial: true` event. Absent when the result has no `details` or `details` is
  not JSON-serialisable.
- The other `ToolCallDetail` kinds do not change (`edit` keeps reading `details.patch`/`details.diff`).
- New external fixture `agent_stream.tool_call.tool.details.json` (additive, `since` the release that ships
  it, no `formatVersion` bump), recorded from the mock's `#tool ext` end event, which gains `details`.
- `docs/agent-stream-events.md` and `packages/protocol/AGENTS.md` describe the two fields.

### Daemon

| Site | Change |
|---|---|
| `providers/pi/event-mapper.ts` `mapToolCall` | For the `tool` kind, `result.details` (already read for `edit`) is trimmed with the arguments' trimming helper and set as `details` / `detailsCut` |
| `providers/pi/session-hydration.ts` | Unchanged call site: it already passes `{details, content}` of a `toolResult` to `mapToolCall`, so hydrated calls carry `details` too |
| `providers/pi/tool-arguments.ts` | The trimming helper is used for both values (rename to a value-neutral name, e.g. `trimJson`, with all callers moved; no alias) |

### Mock provider (`#ask` recipes)

A new `#ask` script (pure parser plus help, like `#ui`/`#tool`/`#ext`) emits a running
`tool_call {kind:"tool", name:"ask_user_question", arguments}` and then runs the **same dialog walk as
`rpc-fallback.ts`** (titles, option lines, sentinel, multi-select input, the answer parsing), awaiting each
answer through the mock's existing dialog path, and ends the call with rpiv's text envelope as `output` and
the `QuestionnaireResult` as `details`. A dismissal ends it with `User declined to answer questions` and
`details: {answers, cancelled: true}`.

| Recipe | Questions |
|---|---|
| `#ask` | The three of the owner's screenshot: multi-select of 4 (`Multi 4 opts`), single-select with code previews (`Preview code`), single-select for an own answer (`Custom text`) |
| `#ask one` | One single-select question, no header |
| `#ask cut` | Previews over 8 KiB (the arguments arrive with `argumentsCut` on preview paths only) |
| `#ask big` | Arguments over 64 KiB, so a whole question is cut (`argumentsCut` `{path:"/questions", omittedItems:1}`; recognition must fail closed). `#ask cut`'s end `details` can itself carry `detailsCut` (`/answers/0/preview`) |
| `#ask two` | Two `ask_user_question` calls running at once (recognition must fail closed) |
| `#ask help` | This list |

### Workbench

| Unit | Responsibility |
|---|---|
| `features/questionnaire/rpiv-walker.ts` | **The mirror** (pure): `parseQuestionnaire(tool)`, the expected dialog for a question and step (method, title prefix, option lines, sentinel index), the response for a drafted answer at a step, `answersFromDetails(details, questions)`. Header comment names rpiv-ask-user-question 2.16.0 and the source files it mirrors |
| `features/questionnaire/binding.ts` | (pure) `bindQuestionnaires(rows, pending, resolved)`: which dialog belongs to which `ask_user_question` row, the form state of each row, and the set of owned request ids the ask list drops |
| `features/questionnaire/submit.ts` | (pure state machine + thin runner) the Submit sequence: the response to send for the next owned dialog, or a stop with a reason |
| `features/questionnaire/draft-store.ts` | zustand, page lifetime: per tool `callId`, the draft (per question: chosen option, checked options, own text), the active tab, and the submit state. Kept outside components because the virtualiser unmounts off-screen rows |
| `features/questionnaire/QuestionnaireCard.tsx` (+ `.module.css`) | Renders a recognised call in place of `ToolCard`: the pending form, the submitting state, the answered group |
| `features/agent-ui/AskCard.tsx` | Resolved and collapsed-pending cards show the dialog's title instead of its method (all extensions) |
| `features/agent-ui/announce.ts` | Announcements for owned dialogs follow § Announcements |
| `features/chat/Timeline.tsx` | Calls `bindQuestionnaires`; drops owned dialogs from the ask layout; renders `QuestionnaireCard` for bound rows |

## Behavior & algorithms

### The mirror (`rpiv-walker.ts`)

```
normalize(s) = s with "\r\n" -> "\n" and lone "\r" removed        # rpiv normalises at tool entry (#192)

parseQuestionnaire(tool):
    if tool.kind != "tool" or tool.name != "ask_user_question": return null
    q = tool.arguments.questions
    require 1 <= len(q) <= 4; each: question, header strings; options array of 2..4 {label, description: strings, preview?: string};
            multiSelect absent or boolean                                     # otherwise null
    for cut in tool.argumentsCut: require cut.path matches ^/questions/\d+/options/\d+/preview$   # otherwise null
    return questions (all text normalised), with previewCut[qi][oi] = true where a preview was cut

optionLine(o, i)      = (i+1) + ". " + o.label + " — " + o.description
prefix(q)             = (q.header ? "[" + q.header + "] " : "") + q.question
listBlock(q)          = prefix(q) + "\n\n" + join(optionLines(q), "\n")

expectedDialog(q, step):
    multi:   { method: "input",  titleStartsWith: listBlock(q) + "\n\n" }
    single, step "choose": { method: "select", titleStartsWith: prefix(q),
                             options: optionLines(q) followed by exactly one more line (the sentinel, any text: it is localised) }
    single, step "own":    { method: "input",  titleStartsWith: listBlock(q) + "\n\n" }

    # A select title is prefix(q) alone or prefix(q) + "\n\n" + preview blocks; matching is on the prefix
    # plus the option lines, so a cut or localised remainder does not matter.

response(draft, q, dialog, step):
    multi:              value = encodeMulti(draft.checked, draft.own)
    single option i:    { value: dialog.options[i] }                     # the offered line, verbatim
    single own text:    step "choose": { value: dialog.options[last] }   # the sentinel
                        step "own":    { value: draft.own }

encodeMulti(checked, own):                                # rpiv parses "<numbers>; <text>"
    nums = join(sorted(checked) + 1, ",")
    if own is blank: return nums                          # "" commits an empty selection
    return nums + "; " + own                              # "; text" when nothing is checked, so a text like "2"
                                                          # is never read as option 2

answersFromDetails(details, questions):                   # Q1
    require details.answers array, details.cancelled boolean     # otherwise null (generic card)
    if details.cancelled: return { declined: true }
    per answer by questionIndex:
        option -> { label: answer, preview }        custom -> { text: answer }
        multi  -> { labels: selected, text: answer } # either may be empty
```

Own text is always sent through the sentinel and the follow-up `input` (never as a free-form `select`
value), because rpiv reads a reply that equals an option label or a bare number as that option.

### Recognition and binding (`binding.ts`)

```
bindQuestionnaires(rows, pending, resolved):
    calls = rows where parseQuestionnaire(row.tool) != null, in row order
    owned = {}
    for each dialog d in pending ∪ resolved, by createdAt:
        c = the newest call in calls whose timestamp <= d.createdAt + START_SKEW_MS (250 ms; the daemon stamps a
            dialog on arrival and a tool row after an async hop) and some question/step of which
            expectedDialog matches d (method, title prefix, options)
        if c: owned[d.requestId] = (c.callId, questionIndex, step)
    for each call c:
        if c is an orphan (running, owns no dialog, and the agent is idle or a row that is not a running tool call
                           follows it; its Pi process died): state = "generic"; not counted as running
        else if c.status == "running":
            if another non-orphan parsed call is also running: state = "unrecognised"; release its dialogs from owned
            else if c's owned pending dialogs are not in question order: state = "unrecognised"; release them
            else state = "open" with current = first question whose dialog is pending (or awaited)
        else state = answered group if answersFromDetails(c.tool.details, c.tool.detailsCut) != null, else "generic"
                     (generic and unrecognised calls release their dialogs; so does a call whose Submit stopped here)
    return { byCallId: state per call, owned: set of owned request ids }
```

- A call is shown as the form only while it is `running` and recognised; the first owned pending dialog is
  what makes it answerable. Until that dialog arrives the card shows the form read-only ("Waiting for the
  extension…"); the tool row's start is earlier than its first dialog, so this is normally a few ms.
- Questions before `current` (their dialogs resolved before this window saw the form: a reload mid-submit,
  another window) show a locked **Sent** chip and no value.
- An owned dialog is never rendered as an ask card and does not count toward the "past four" limit.
- "unrecognised" and "generic" calls render exactly as today: `ToolCard` plus one ask card per dialog.

### The form

- Header: `ASK` badge (warning tone while waiting), "N questions", the tool name, and on the right "waiting
  for you" (or the recovered chip "still waiting" when the first owned dialog came from a snapshot).
- Tabs: one per question, labelled with its header (or "Question N" without one), then **Review**. A
  question with a valid draft shows ✓ and its answer, ellipsised. Every tab is clickable at any time.
- Question body: the question text; single-select as radio rows (`label` + `description` muted), multi-select
  as checkbox rows; under them an **own answer** field (single-select: choosing it clears the radio; typing
  selects it. Multi-select: added to the checked options).
- Preview: when any option of a single-select question has a `preview`, a pane beside the options shows the
  focused or chosen option's preview in monospace, scrolling; a cut preview ends with "… preview shortened".
  At narrow widths (below the workbench's compact breakpoint) the pane goes under the options.
- A question is **complete** when single-select has an option or a non-blank own text, and multi-select
  always (an empty selection is a valid answer, as in rpiv).
- Footer: **Decline** (left), the key hint, **Back** (disabled on the first tab), **Next** (on the last
  question it goes to Review). Review lists every question with its answer and a **Change** link to its tab;
  **Submit answers** is enabled when every question is complete.
- Keyboard: arrows move within the option group (native radio/checkbox behaviour), Space toggles a checkbox,
  Enter goes Next (in Review: Submit; in the own-answer field: Next), Esc arms Decline and a second Esc
  declines (the existing two-step pattern, warning text "Esc again to decline all questions"). The form
  takes initial focus under the same rule as the first pending card (active session, focused pane).

### Submit (`submit.ts`)

```
submit(callId):
    state = submitting; lock the form; show "Sending answers… (k of n)"
    for each remaining step (question order; "choose" then "own" for an own text):
        d = the owned pending dialog for (callId, question, step); wait up to 10 s for it to arrive
        if none: stop("The extension stopped asking.")
        ok = respondToUi(d.requestId, response(...))
        if !ok: stop("Answered in another window.")         # first answer wins
    state = sent                                           # the tool call completes; the group replaces the form

decline(callId):
    respondToUi(current owned pending dialog, { cancelled: true })   # rpiv cancels the whole questionnaire

stop(reason):
    state = stopped(reason); the call is treated as "unrecognised" from now on in this window, so its remaining
    dialogs render as ordinary ask cards; the form shows the reason in place of its footer
```

- A pending owned dialog that resolves without this window answering it, while this window is not
  submitting, means another window answered: the form shows "Being answered in another window" and locks.
- Dialogs carry no deadline from rpiv; a dialog that has one is never owned (recognition fails closed).
- A pending dialog with `timeoutMs`, a call row without a usable timestamp, and a dialog that matches two
  questions or steps are never owned. The view lists its owned pending dialogs as an ordered array `pending`
  of `{questionIndex, step, entry}`.

### The answered group

- Collapsed face of the finished call: `TOOL ask_user_question` and "✓ N answered" (or "Declined", muted).
  Body: one row per question with header (muted, monospace), question (muted) and answer: option labels in
  the foreground colour; own text in italics with quotes and a muted "typed"; a multi-select answer joins its
  labels and own text with ", "; an empty one is a muted "nothing selected". A chosen option with a preview
  has "preview ▸", which opens the preview inline.
- "▸ Arguments & raw output" opens today's generic tool card body (field list, output).
- The group is always open: the fold rule ([timeline-row-folding.md](timeline-row-folding.md)) folds only its
  "Arguments & raw output" part, never the answers.
- `detailsCut` that removes answer items (`/answers` array cut) gives the generic card; a cut string answer
  is shown cut, ending with "…".

### Dialog titles on cards (every extension)

- A resolved card and a collapsed pending card show the dialog payload's `title`: its first line, ellipsised
  to the card width, full title in the element's `title` attribute. No title: the method, as today.
- The outcome on the right is unchanged (`outcome-line.ts`): typed values of dialogs outside a recognised
  questionnaire stay hidden.

### Announcements

- The first owned dialog of a call announces as a pending question does today; the text names the count:
  "N questions waiting in <session>".
- While a call is submitting, its owned dialogs' arrivals and resolutions announce nothing. A finished submit
  announces "Answers sent"; a stop announces its reason. `computeAnnouncements` gets the set of request ids to
  skip from the draft store through its context.

## Data & persistence touchpoints

- Wire: `details`/`detailsCut` on `tool`-kind tool calls. The daemon's in-memory timeline holds them like the
  rest of the row (bounded at 64 KiB per call; idle timelines are evicted after 10 minutes,
  [daemon-performance.md](daemon-performance.md)). Nothing new on disk: Pi's session file already stores
  `details`.
- Workbench: drafts in memory only (Q5).

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| Model sends 5 questions, a reserved label or a duplicate | rpiv refuses before any dialog; the call completes with its error and no `answers`: generic card |
| Arguments cut on preview strings only | Recognised; the preview ends with "… preview shortened" |
| Arguments cut elsewhere (whole options or questions removed) | Unrecognised: today's cards |
| Two `ask_user_question` calls running at once | Both unrecognised while both run |
| Pending dialog title or options differ from the mirror (rpiv changed) | Unrecognised: today's cards, with titles |
| Localised rpiv (`rpiv-i18n`): sentinel and instructions translated | Recognised: only the prefix, option lines and sentinel position are matched |
| Own text that is a number, or equals an option label | Sent through the sentinel and the follow-up input, so rpiv keeps it as text |
| Multi-select, nothing checked, no text | Sent as `""`; the group shows "nothing selected" |
| Multi-select own text containing `;` | Sent after the first `"; "`; rpiv joins the rest, so the text is kept |
| Reload with no answer sent | The form opens at question 1 with an empty draft |
| Reload during Submit | The form opens at the first question still pending; earlier ones show **Sent** |
| Another window submits first | This window's form locks with "Being answered in another window", then shows the group |
| Next dialog does not arrive within 10 s | Stop "The extension stopped asking."; remaining dialogs (if any) as ordinary cards |
| A respond fails (lost race, disconnect) | Stop with the reason; the remaining dialogs as ordinary cards |
| Esc twice / Decline | The current dialog is cancelled; rpiv declines the questionnaire; group shows "Declined" |
| Disconnected while the form is open | Form inputs stay editable; Submit is disabled until the connection is back (the SDK marks entries non-answerable) |
| Agent interrupted while waiting | As today for dialogs (they stay pending until the extension resolves them); the form stays |
| Daemon without `details` | Finished call shows the generic tool card (Q6) |
| Call finished with an error and no `details` | Generic tool card |

## Dependencies on other specs

- [extension-tool-calls.md](extension-tool-calls.md): the `tool` kind and its trimming. Its "result `details`
  (opaque, no consumer)" non-goal is reversed by Q1; update that line when this ships.
- [extension-ui-rpc.md](extension-ui-rpc.md), [extension-ui-client-sdk.md](extension-ui-client-sdk.md): owned
  dialogs are ordinary `agent_ui_*` dialogs; nothing in the family changes.
- Root `AGENTS.md` § Pi dependency posture: the mirror becomes the sixth deliberate copy of something
  outside the repo, re-checked on an rpiv-ask-user-question bump (the `core` pack's source is unpinned, so it
  can change without a repo change; drift fails closed to today's cards).

## Acceptance criteria

- [ ] Given a completed `tool`-kind call whose result has `details`, then its `tool_call` event and its
      hydrated row both carry `details` (trimmed, with `detailsCut` when cut); start and partial events do not.
- [ ] Given `#ask`, when the first dialog arrives, then one form with three tabs and Review appears under the
      tool call, no ask cards show, and nothing has been sent to the extension.
- [ ] Given a drafted answer on question 1, when the user goes to question 2 and back, then the answer is still
      there and can be changed; Review lists all three with Change links.
- [ ] Given Submit, then the extension receives exactly the walker's answers (multi `1,2`, single option line,
      sentinel then own text), the tool completes, and the group shows the three answers from `details`.
- [ ] Given Decline or Esc twice, then the questionnaire is declined and the group shows "Declined".
- [ ] Given `#ask big` or `#ask two`, then today's cards render, each with its title.
- [ ] Given two windows on one agent, when one submits, then the other locks and shows the group when done.
- [ ] Given a reload before Submit, then the form returns empty at question 1; after the call finished, the
      group shows the answers.
- [ ] Given any extension's resolved or collapsed dialog, then its card shows its title's first line.
- [ ] Live check against a real Pi with rpiv-ask-user-question 2.16.0: the owner's three questions answered
      through the form, changed via Back, submitted; the tool output equals what rpiv's own walker produces for
      the same answers; recorded in `packages/server/docs/questionnaire-form-live-results.md`.

## Test plan

- Protocol: schema accepts `details`/`detailsCut`; external fixture Layer A and B.
- Server: `tool-mapping.test.ts` (details trimmed, absent on start), `session-hydration.test.ts`, the mock
  `ask-script.test.ts` (each recipe's dialog sequence and result).
- Workbench (pure, Vitest): `rpiv-walker.test.ts` (parse and cut rules, expected dialogs incl. header-less and
  localised sentinel, responses incl. number-like own text and `;`, `answersFromDetails`), `binding.test.ts`
  (ownership, two running calls, out-of-order dialogs, reload mid-submit), `submit.test.ts` (sequence, 10 s
  stop, failed respond, another window), `outcome`/title selection for cards, `announce.test.ts` (skipped ids,
  count text).
- Browser: dev daemon with `#ask` recipes; real Pi for the live check.

## TODO(verify)

- ~~Pi's `tool_execution_end` carries `result.details` for an extension tool in RPC mode.~~ **Yes** (live,
  2026-12-08): the completed frame carries rpiv's `QuestionnaireResult`; a hydrated row after a restart the same.
- ~~The running `tool_call` with arguments reaches the client before the first dialog.~~ **Yes** in every run (row
  stamped 2 ms earlier). `START_SKEW_MS` stays as a tolerance; it was not exercised against the real Pi.
- ~~Pi runs two `ask_user_question` calls of one message in parallel.~~ **Yes**: both dialogs are raised together
  and answerable in any order; both calls render as ordinary cards until one ends, then the survivor becomes a form.

## Appendix — approved mockups (2026-12-08)

The SVGs use the workbench's theme variables and render in the omp chat view; in other viewers read them as
layout sketches.

### Open questionnaire (question 2 of 3)

```svg
<svg viewBox="0 0 900 430" xmlns="http://www.w3.org/2000/svg" font-family="ui-sans-serif, system-ui, sans-serif" font-size="14">
  <line x1="22" y1="38" x2="22" y2="430" stroke="var(--border)" stroke-width="2"/>
  <circle cx="22" cy="24" r="11" fill="none" stroke="var(--warning)" stroke-width="1.5"/>
  <text x="22" y="29" text-anchor="middle" font-size="13" fill="var(--warning)">?</text>
  <rect x="48" y="8" width="840" height="410" rx="8" fill="var(--surface)" stroke="var(--warning)" stroke-opacity="0.6"/>
  <rect x="64" y="20" width="36" height="18" rx="3" fill="var(--warning)" fill-opacity="0.15"/>
  <text x="82" y="33" text-anchor="middle" font-size="11" font-weight="700" fill="var(--warning)" font-family="monospace">ASK</text>
  <text x="110" y="34" fill="var(--fg)">3 questions</text>
  <text x="196" y="34" fill="var(--muted)" font-family="monospace" font-size="13">ask_user_question</text>
  <text x="872" y="34" text-anchor="end" fill="var(--warning)" font-size="13">waiting for you</text>
  <line x1="48" y1="50" x2="888" y2="50" stroke="var(--border)"/>
  <rect x="64" y="62" width="212" height="28" rx="14" fill="none" stroke="var(--success)" stroke-opacity="0.7"/>
  <text x="78" y="81" font-size="13" fill="var(--success)">✓ Multi 4 opts</text>
  <text x="178" y="81" font-size="13" fill="var(--muted)">· bash, grep</text>
  <rect x="286" y="62" width="150" height="28" rx="14" fill="var(--accent)" fill-opacity="0.15" stroke="var(--accent)"/>
  <text x="361" y="81" font-size="13" text-anchor="middle" fill="var(--accent)" font-weight="600">2 · Preview code</text>
  <rect x="446" y="62" width="140" height="28" rx="14" fill="none" stroke="var(--border)"/>
  <text x="516" y="81" font-size="13" text-anchor="middle" fill="var(--muted)">3 · Custom text</text>
  <rect x="596" y="62" width="90" height="28" rx="14" fill="none" stroke="var(--border)" stroke-dasharray="3 3"/>
  <text x="641" y="81" font-size="13" text-anchor="middle" fill="var(--muted)">Review</text>
  <text x="64" y="124" font-size="16" font-weight="600" fill="var(--fg)">Which code style do you prefer?</text>
  <rect x="64" y="140" width="380" height="34" rx="6" fill="none" stroke="var(--border)"/>
  <circle cx="84" cy="157" r="7" fill="none" stroke="var(--muted)"/>
  <text x="100" y="162" fill="var(--fg)">Rust</text><text x="150" y="162" fill="var(--muted)">Rust snippet</text>
  <rect x="64" y="180" width="380" height="34" rx="6" fill="var(--accent)" fill-opacity="0.1" stroke="var(--accent)"/>
  <circle cx="84" cy="197" r="7" fill="none" stroke="var(--accent)"/><circle cx="84" cy="197" r="3.5" fill="var(--accent)"/>
  <text x="100" y="202" fill="var(--fg)" font-weight="600">Go</text><text x="150" y="202" fill="var(--muted)">Go snippet</text>
  <rect x="64" y="220" width="380" height="34" rx="6" fill="none" stroke="var(--border)"/>
  <circle cx="84" cy="237" r="7" fill="none" stroke="var(--muted)"/>
  <text x="100" y="242" fill="var(--fg)">Python</text><text x="160" y="242" fill="var(--muted)">Python snippet</text>
  <rect x="64" y="260" width="380" height="34" rx="6" fill="none" stroke="var(--border)"/>
  <circle cx="84" cy="277" r="7" fill="none" stroke="var(--muted)"/>
  <text x="100" y="282" fill="var(--fg)">TypeScript</text><text x="190" y="282" fill="var(--muted)">TS snippet</text>
  <rect x="64" y="300" width="380" height="34" rx="6" fill="none" stroke="var(--border)" stroke-dasharray="4 3"/>
  <text x="84" y="322" fill="var(--muted)">✎  Type your own answer…</text>
  <rect x="464" y="140" width="408" height="194" rx="6" fill="none" stroke="var(--border)"/>
  <text x="480" y="162" font-size="12" fill="var(--muted)">PREVIEW · Go</text>
  <line x1="464" y1="172" x2="872" y2="172" stroke="var(--border)"/>
  <g font-family="monospace" font-size="13" fill="var(--fg)">
    <text x="480" y="198">func main() {</text>
    <text x="480" y="218">    fmt.Println(&quot;hello&quot;)</text>
    <text x="480" y="238">}</text>
  </g>
  <line x1="48" y1="350" x2="888" y2="350" stroke="var(--border)"/>
  <rect x="64" y="364" width="84" height="32" rx="6" fill="none" stroke="var(--border)"/>
  <text x="106" y="385" text-anchor="middle" fill="var(--muted)">Decline</text>
  <text x="170" y="385" font-size="12" fill="var(--muted)">Enter next · Esc twice declines all</text>
  <rect x="660" y="364" width="94" height="32" rx="6" fill="none" stroke="var(--border)"/>
  <text x="707" y="385" text-anchor="middle" fill="var(--fg)">← Back</text>
  <rect x="764" y="364" width="108" height="32" rx="6" fill="var(--accent)" fill-opacity="0.2" stroke="var(--accent)"/>
  <text x="818" y="385" text-anchor="middle" fill="var(--accent)" font-weight="600">Next →</text>
</svg>
```

### Review

```svg
<svg viewBox="0 0 900 300" xmlns="http://www.w3.org/2000/svg" font-family="ui-sans-serif, system-ui, sans-serif" font-size="14">
  <line x1="22" y1="38" x2="22" y2="300" stroke="var(--border)" stroke-width="2"/>
  <circle cx="22" cy="24" r="11" fill="none" stroke="var(--warning)" stroke-width="1.5"/>
  <text x="22" y="29" text-anchor="middle" font-size="13" fill="var(--warning)">?</text>
  <rect x="48" y="8" width="840" height="284" rx="8" fill="var(--surface)" stroke="var(--warning)" stroke-opacity="0.6"/>
  <rect x="64" y="20" width="36" height="18" rx="3" fill="var(--warning)" fill-opacity="0.15"/>
  <text x="82" y="33" text-anchor="middle" font-size="11" font-weight="700" fill="var(--warning)" font-family="monospace">ASK</text>
  <text x="110" y="34" fill="var(--fg)">3 questions</text>
  <text x="196" y="34" fill="var(--muted)" font-family="monospace" font-size="13">ask_user_question</text>
  <text x="872" y="34" text-anchor="end" fill="var(--warning)" font-size="13">review before sending</text>
  <line x1="48" y1="50" x2="888" y2="50" stroke="var(--border)"/>
  <g font-size="11" fill="var(--muted)" font-family="monospace">
    <text x="64" y="76">MULTI 4 OPTS</text>
    <text x="64" y="134">PREVIEW CODE</text>
    <text x="64" y="192">CUSTOM TEXT</text>
  </g>
  <g fill="var(--fg)">
    <text x="64" y="96">Which of these tools should we test next?</text>
    <text x="64" y="154">Which code style do you prefer?</text>
    <text x="64" y="212">Which of these is closest to your mood?</text>
  </g>
  <g font-weight="600" fill="var(--fg)">
    <text x="500" y="96">bash, grep</text>
    <text x="500" y="154">Go</text>
  </g>
  <text x="500" y="212" fill="var(--fg)" font-style="italic">“sfdsfsfsdfsdfsdfs sfdf”</text>
  <text x="676" y="212" font-size="12" fill="var(--muted)">typed</text>
  <g fill="var(--accent)" font-size="13" text-anchor="end">
    <text x="872" y="96">Change</text><text x="872" y="154">Change</text><text x="872" y="212">Change</text>
  </g>
  <line x1="64" y1="114" x2="872" y2="114" stroke="var(--border)"/>
  <line x1="64" y1="172" x2="872" y2="172" stroke="var(--border)"/>
  <line x1="48" y1="234" x2="888" y2="234" stroke="var(--border)"/>
  <rect x="64" y="248" width="84" height="32" rx="6" fill="none" stroke="var(--border)"/>
  <text x="106" y="269" text-anchor="middle" fill="var(--muted)">Decline</text>
  <rect x="620" y="248" width="94" height="32" rx="6" fill="none" stroke="var(--border)"/>
  <text x="667" y="269" text-anchor="middle" fill="var(--fg)">← Back</text>
  <rect x="724" y="248" width="148" height="32" rx="6" fill="var(--accent)" fill-opacity="0.2" stroke="var(--accent)"/>
  <text x="798" y="269" text-anchor="middle" fill="var(--accent)" font-weight="600">Submit answers</text>
</svg>
```

### Answered group

```svg
<svg viewBox="0 0 900 240" xmlns="http://www.w3.org/2000/svg" font-family="ui-sans-serif, system-ui, sans-serif" font-size="14">
  <line x1="22" y1="38" x2="22" y2="200" stroke="var(--border)" stroke-width="2"/>
  <circle cx="22" cy="24" r="11" fill="none" stroke="var(--muted)" stroke-width="1.5"/>
  <text x="22" y="29" text-anchor="middle" font-size="13" fill="var(--muted)">?</text>
  <rect x="48" y="8" width="840" height="176" rx="8" fill="var(--surface)" stroke="var(--border)"/>
  <text x="64" y="34" fill="var(--muted)" font-size="12">⌄</text>
  <rect x="80" y="20" width="44" height="18" rx="3" fill="none" stroke="var(--border)"/>
  <text x="102" y="33" text-anchor="middle" font-size="11" font-weight="700" fill="var(--muted)" font-family="monospace">TOOL</text>
  <text x="134" y="34" fill="var(--fg)" font-family="monospace" font-size="13">ask_user_question</text>
  <text x="872" y="34" text-anchor="end" fill="var(--success)" font-size="13">✓ 3 answered</text>
  <line x1="48" y1="50" x2="888" y2="50" stroke="var(--border)"/>
  <g font-family="monospace" font-size="11" fill="var(--muted)">
    <text x="64" y="76">Multi 4 opts</text><text x="64" y="106">Preview code</text><text x="64" y="136">Custom text</text>
  </g>
  <g fill="var(--muted)" font-size="13">
    <text x="170" y="76">Which of these tools should we test next?</text>
    <text x="170" y="106">Which code style do you prefer?</text>
    <text x="170" y="136">Which of these is closest to your mood?</text>
  </g>
  <g fill="var(--fg)">
    <text x="540" y="76" font-weight="600">bash, grep</text>
    <text x="540" y="106" font-weight="600">Go</text>
    <text x="568" y="106" font-size="12" fill="var(--accent)">preview ▸</text>
    <text x="540" y="136" font-style="italic">“sfdsfsfsdfsdfsdfs sfdf”</text>
  </g>
  <line x1="64" y1="152" x2="872" y2="152" stroke="var(--border)"/>
  <text x="64" y="172" font-size="12" fill="var(--muted)">▸ Arguments &amp; raw output</text>
  <circle cx="22" cy="216" r="11" fill="none" stroke="var(--accent)" stroke-width="1.5"/>
  <text x="48" y="221" font-size="13" fill="var(--muted)">Assistant · Dec 8, 17:46</text>
</svg>
```

### Other extensions' dialogs (titles on cards)

```svg
<svg viewBox="0 0 900 110" xmlns="http://www.w3.org/2000/svg" font-family="ui-sans-serif, system-ui, sans-serif" font-size="14">
  <line x1="22" y1="12" x2="22" y2="110" stroke="var(--border)" stroke-width="2"/>
  <circle cx="22" cy="27" r="10" fill="none" stroke="var(--muted)" stroke-width="1.5"/>
  <text x="22" y="32" text-anchor="middle" font-size="12" fill="var(--muted)">?</text>
  <rect x="48" y="8" width="840" height="40" rx="8" fill="var(--surface)" stroke="var(--border)"/>
  <rect x="64" y="19" width="36" height="18" rx="3" fill="none" stroke="var(--border)"/>
  <text x="82" y="32" text-anchor="middle" font-size="11" font-weight="700" fill="var(--muted)" font-family="monospace">ASK</text>
  <text x="112" y="33" fill="var(--fg)">[Deploy] Which environment?</text>
  <text x="872" y="33" text-anchor="end" fill="var(--success)" font-size="13">✓ staging</text>
  <circle cx="22" cy="79" r="10" fill="none" stroke="var(--muted)" stroke-width="1.5"/>
  <text x="22" y="84" text-anchor="middle" font-size="12" fill="var(--muted)">?</text>
  <rect x="48" y="60" width="840" height="40" rx="8" fill="var(--surface)" stroke="var(--border)"/>
  <rect x="64" y="71" width="36" height="18" rx="3" fill="none" stroke="var(--border)"/>
  <text x="82" y="84" text-anchor="middle" font-size="11" font-weight="700" fill="var(--muted)" font-family="monospace">ASK</text>
  <text x="112" y="85" fill="var(--fg)">Paste the API key for staging</text>
  <text x="872" y="85" text-anchor="end" fill="var(--success)" font-size="13">✓ answered</text>
</svg>
```
