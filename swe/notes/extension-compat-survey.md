# Extension compatibility: survey and live probe (2026-12-08)

> Evidence and owner decisions behind three specs:
> [features/extension-activity-timeline.md](../features/extension-activity-timeline.md),
> [features/extension-tool-calls.md](../features/extension-tool-calls.md) and
> [features/extension-surfaces.md](../features/extension-surfaces.md). Those specs cite the decisions
> below as `Dn` and the probe results as `Pn`.

## Question

How much of what popular Pi extensions do in the chat reaches a Pi-Studio client, and what would close
the gap generically, without adapting to single extensions?

## Survey of published extensions

**Sample.** The 134 most-downloaded npm packages with the `pi-package` keyword (monthly downloads from
the npm search API; all 50 names on the first extension page of `pi.dev/packages` are in it). 76 of
them ship an extension. **Method.** A regex scan of the shipped sources for `ui.<method>(` calls and
for the extension API names. A receiver not named `ui`, or an API object not named `pi`, is missed,
so the counts are lower bounds; call-site counts double where a package ships both `src` and `dist`,
package counts do not.

| `ctx.ui` method | Packages (of 76) | Pi in RPC mode (1.4.0) |
|---|---|---|
| `notify` | 61 | forwarded |
| `custom` | 34 | returns `undefined` |
| `setStatus` | 29 | forwarded |
| `select` | 28 | forwarded |
| `setWidget` | 25 | string arrays forwarded, component factories dropped |
| `confirm` | 23 | forwarded |
| `input` | 21 | forwarded |
| `onTerminalInput` | 15 | no-op |
| `editor` | 12 | forwarded |
| `getEditorText` | 10 | returns `""` |
| `setEditorText` | 6 | forwarded |
| `setHeader` / `setFooter` | 5 / 4 | no-op |
| `setTitle` | 3 | forwarded |

| Extension API | Packages (of 76) |
|---|---|
| `registerCommand` | 62 |
| `registerTool` | 54 |
| `renderResult` / `renderCall` (TUI only) | 38 / 35 |
| `getArgumentCompletions` (no RPC path) | 28 |
| `pi.sendMessage` (custom messages) | 27 |
| `sendUserMessage` | 25 |
| `registerShortcut` (no RPC path) | 18 |
| `registerMessageRenderer` (TUI only) | 13 |

Other figures:

- 38 packages call at least one dialog method (`select`, `confirm`, `input`, `editor`).
- `setWidget`: 4 packages pass a literal string array, 16 a component factory, 14 a variable the scan
  cannot classify.
- `custom()`: 20 of its 34 users open it as an overlay; 24 guard on TUI mode; 25 also call a dialog
  method.
- `notify`: about 10% of the 2,465 call sites, in 33 packages, pass text that looks multi-line (a
  joined list, a report, a stack).

## Live probe

**Setup.** A production-bootstrap daemon built from `f1863d5e`, on `127.0.0.1:6799`, with its own
`PI_STUDIO_HOME` and `PI_STUDIO_PI_HOME`, extension sync and update checks off. Pi 1.4.0. The model
is a local OpenAI-compatible stub (appendix), declared in the Pi home's `models.json`, so no
credential is used. One probe extension (appendix) sits in the Pi home's `extensions/`. The client is
`connectTestClient` from `packages/server/dist/test-support/daemon-test-client.js`: it creates a `pi`
agent, subscribes to its stream, sends prompts and prints every `agent_stream`, `agent_update` and
`agent_ui_request` frame. The raw Pi frames were captured separately from `pi --mode rpc` with the
same Pi home.

| # | What the extension did | What Pi emitted | What the client received |
|---|---|---|---|
| P1 | `pi.sendMessage({display: true})` during a tool call | `message_start`/`message_end`, `role: "custom"`, after the tool result; the model then answered it (it is delivered as a steering message) | No row for the message; the assistant's answer to it appears with nothing before it |
| P2 | `pi.sendMessage({display: false})` during a tool call | the same frames with `display: false` | No row (correct), and the assistant's answer to it appears |
| P3 | `pi.sendUserMessage(text, {deliverAs: "followUp"})` during a tool call | `queue_update`, then `message_start`/`message_end` `role: "user"`, then the answer | `queue_update` and the answer; no user row |
| P4 | `pi.sendMessage({display: true})` from a timer while idle | `message_start`/`message_end` `role: "custom"`, outside any run | Nothing |
| P5 | `pi.sendUserMessage(text)` from a timer while idle | `agent_start` … `agent_settled`, a complete run | Nothing: no stream frame, no `agent_update`; `list_agents` says `idle` throughout. Pi's session file holds the user message and the answer |
| P6 | `pi.sendUserMessage(text)` inside a command handler | `response` to the prompt with `disposition: "handled"` first, then `agent_start` … `agent_settled` | The turn settles to `idle` at `handled`; the run that follows is lost like P5 |
| P7 | A registered tool called with `{city: "Paris", days: 3}`, returning text, an image block and `details` | `tool_execution_start` with `args`, `tool_execution_end` with the three parts | `tool: {kind: "task", description: "probe_lookup", output: "forecast for Paris"}`: no arguments, no image |
| P8 | `ctx.ui.setStatus("probe", ctx.ui.theme.fg("accent", "styled status"))` in `session_start` | `statusText: "\u001b[38;5;5mstyled status\u001b[39m"` | No `agent_ui_request`; `agent_ui_list_request` answers no surfaces |
| P9 | `ctx.ui.notify("probe report\nline two\nline three")` in `session_start` | a `notify` request | Nothing |

P8 and P9 are lost because Pi runs `session_start` handlers while the daemon is still creating the
session, before `AgentUiService` subscribes to its UI channel. This answers the open question in
[features/extension-ui-rpc.md](../features/extension-ui-rpc.md): there is traffic in that window.

Read from code, not seen live:

- A dialog an extension aborts through its `AbortSignal` resolves inside Pi and Pi sends the host
  nothing (`createDialogPromise` in Pi's `rpc-mode.js`), so its card stays pending in clients.
- `renderCall`, `renderResult` and `registerMessageRenderer` never run in RPC mode; the tool result's
  content and the custom message's content are what a host gets.

## Decisions (owner, 2026-12-08)

| # | Decision |
|---|---|
| D1 | A turn Pi starts on its own behaves like a client's turn: the agent is `running`, a client's send is refused `busy`, the composer offers Steer, and the idle sweep leaves the process alone. |
| D2 | A user message an extension injects is a plain user row. Pi's session file does not record who sent a user message, so a marker would not survive a reload. |
| D3 | A custom message with `display: false` never goes on the wire. |
| D4 | ~~A custom message's `details` is not carried.~~ Reversed 2026-12-08 (sprint 174): `details`/`detailsCut` are carried, trimmed like a tool result's. |
| D5 | Only Pi's real built-in tool names map to the built-in card kinds; every other tool gets the generic kind. |
| D6 | A tool's arguments are capped at 64 KiB on the wire, with a truncation marker. Amended the same day: the daemon trims inside the value (strings at 8 KiB, then arrays, then fields) so it stays valid JSON, and reports each trim (`argumentsCut`); the client shows the arguments as a field list, not raw JSON. |
| D7 | A `notify` shown in the transcript is live-only, kept by the client. A toast is shown only when that session is not on screen. |
| D8 | ANSI escape sequences are stripped, not mapped to colours. |

Not in any of the three specs: `ctx.ui.custom()` and component-factory widgets, header and footer
(Pi drops them before the host sees anything), shortcuts and argument completions (no RPC path).

## Appendix: probe files

The model stub, an OpenAI-compatible chat-completions endpoint that answers a user message containing
`use tool` with one `probe_lookup` call and anything else with one line of text:

```js
import { createServer } from "node:http";
const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p.text ?? "").join("") : "");
createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const { messages = [] } = JSON.parse(body || "{}");
    const last = messages.at(-1) ?? {};
    const chunk = (delta, finish = null) =>
      res.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "probe-1", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (last.role === "user" && textOf(last.content).includes("use tool")) {
      chunk({ role: "assistant", tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "probe_lookup", arguments: JSON.stringify({ city: "Paris", days: 3 }) } }] });
      chunk({}, "tool_calls");
    } else {
      chunk({ role: "assistant", content: `reply to [${last.role}]: ${textOf(last.content).slice(0, 60)}` });
      chunk({}, "stop");
    }
    res.end("data: [DONE]\n\n");
  });
}).listen(6798, "127.0.0.1");
```

`<pi home>/agent/models.json` and `settings.json`:

```json
{"providers":{"probe":{"baseUrl":"http://127.0.0.1:6798/v1","api":"openai-completions","apiKey":"probe","models":[{"id":"probe-1"}]}}}
```

```json
{"defaultProvider":"probe","defaultModel":"probe-1"}
```

`<pi home>/agent/extensions/probe.ts` (`PNG` is any small base64 image):

```ts
import { Type } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  pi.on("session_start", (_e, ctx) => {
    ctx.ui.setStatus("probe", ctx.ui.theme.fg("accent", "styled status"));
    ctx.ui.notify("probe report\nline two\nline three", "info");
  });
  pi.registerTool({
    name: "probe_lookup",
    label: "Probe lookup",
    description: "Look something up",
    parameters: Type.Object({ city: Type.String(), days: Type.Number() }),
    async execute(_id, params) {
      pi.sendMessage({ customType: "probe-in-turn", content: "note raised **during** the turn", display: true });
      pi.sendMessage({ customType: "probe-hidden", content: "hidden context", display: false });
      pi.sendUserMessage("injected in-turn follow-up", { deliverAs: "followUp" });
      return {
        content: [
          { type: "text", text: `forecast for ${params.city}` },
          { type: "image", data: PNG, mimeType: "image/png" },
        ],
        details: { rows: 3 },
      };
    },
  });
  pi.registerCommand("probe-idle", {
    description: "schedule out-of-turn activity",
    handler: async () => {
      setTimeout(() => pi.sendMessage({ customType: "probe-idle", content: "note raised while idle", display: true }), 1500);
      setTimeout(() => pi.sendUserMessage("extension prompt while idle"), 3000);
    },
  });
  pi.registerCommand("probe-run", {
    description: "start a run from a command handler",
    handler: async () => {
      pi.sendUserMessage("prompt sent by a command handler");
    },
  });
}
```

Daemon environment: `PI_STUDIO_HOME=<dir> PI_STUDIO_PI_HOME=<pi home> PI_STUDIO_LISTEN=127.0.0.1:6799
PI_STUDIO_EXTENSIONS_AUTOSYNC=false PI_STUDIO_UPDATE_AUTOCHECK=false node packages/server/dist/daemon/main.js`.
Prompts sent: `use tool please` (P1, P2, P3, P7), `/probe-idle` (P4, P5), `/probe-run` (P6).
