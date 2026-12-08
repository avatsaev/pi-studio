import type { AgentStreamEvent } from "@av-pi-studio/protocol";

import { customMessageEvent } from "../pi/message-content.js";

/**
 * Scripted extension-activity trigger for the mock provider (features/extension-activity-timeline.md
 * § Mock provider). Typing a `#ext ...` prompt makes the mock do what a Pi extension does to a
 * conversation (custom messages, injected user messages, a run it starts on its own, a message
 * sent before anything subscribed), so the dev daemon and daemon tests exercise every path with no
 * Pi process. Mirrors `#ui` / `#todo` / `#tool`: a pure, cheap-prefix-checked parser, a `help`
 * recipe, and recognised-but-unknown input falling back to help rather than an ordinary echo.
 *
 * Grammar (also echoed verbatim by `#ext help`):
 *
 *   #ext custom   a custom message (markdown) inside the turn
 *   #ext details  a custom message whose text is flat XML and that carries `details`
 *   #ext details:big  a custom message whose `details` is over the cap, so it arrives trimmed
 *   #ext markup   five custom messages: flat JSON, nested XML, a JSON array, `{}`, prose with a tag
 *   #ext stack    eight custom messages: a run of `probe-tick`, one `probe-other`, two more ticks
 *   #ext inject   inside the turn, a user message an extension injected, then the answer to it
 *   #ext idle     the turn ends; a custom message follows outside any turn, then a whole turn
 *                 the session starts on its own (no prompt, no `run()`)
 *   #ext early    the next session the mock creates sends a custom message before anything subscribes
 *   #ext help     this list
 *
 * A bare `#ext` shows help.
 */

export const EXT_SCRIPT_RECIPES = [
  "custom",
  "details",
  "details:big",
  "markup",
  "stack",
  "inject",
  "idle",
  "early",
  "help",
] as const;

export type ExtScriptRecipe = (typeof EXT_SCRIPT_RECIPES)[number];

const RECIPE_SET: ReadonlySet<string> = new Set(EXT_SCRIPT_RECIPES);

const HELP_TEXT = `#ext script recipes:
  #ext custom   a custom message with markdown inside the turn
  #ext details  a custom message with flat XML text and \`details\` inside the turn
  #ext details:big  a custom message whose \`details\` is over 64 KiB, so it arrives trimmed
  #ext markup   five custom messages inside the turn: flat JSON, nested XML, a JSON array, \`{}\`, prose with a tag
  #ext stack    eight custom messages inside the turn: five \`probe-tick\`, one \`probe-other\`, two more \`probe-tick\`
  #ext inject   inside the turn, a user message an extension injected, then the answer
  #ext idle     the turn ends; 1 s later a custom message outside any turn; 2 s later a whole turn the session starts itself (it runs for 1 s)
  #ext early    the next session created sends a custom message before anything subscribes
  #ext help     this list`;

export function getExtScriptHelpText(): string {
  return HELP_TEXT;
}

/** Parses a `#ext ...` prompt into the recipe it names. Returns `null` when `prompt` is not a
 *  script. A bare `#ext` or an unrecognised recipe returns `"help"`. */
export function parseExtScript(prompt: string): ExtScriptRecipe | null {
  const trimmed = prompt.trim();
  if (!/^#ext(\s|$)/i.test(trimmed)) return null;

  const rest = trimmed.slice("#ext".length).trim();
  return RECIPE_SET.has(rest) ? (rest as ExtScriptRecipe) : "help";
}

type CustomMessage = Extract<AgentStreamEvent, { kind: "custom_message" }>;

/** The custom message of `#ext custom`: markdown, so the renderer's body path is exercised. It is
 *  the message `agent_stream.custom_message.json` shows. */
export function extCustomMessage(): CustomMessage {
  return {
    kind: "custom_message",
    customType: "probe-note",
    text: "note raised **during** the turn",
  };
}

/** The recipes that emit custom messages inside the turn and nothing else. */
export type ExtMessagesRecipe = "details" | "details:big" | "markup" | "stack";

const PROBE_STATUS_XML =
  "<probe-status><job_id>j1a2b3</job_id><state>completed</state><log_file>/tmp/probe/j1.log</log_file><summary>Probe run finished &amp; cleaned up</summary></probe-status>";

/** Built through the daemon's own mapper, so `details` is trimmed and `detailsCut` set exactly as for a real Pi message. */
function extDetailsMessage(): CustomMessage {
  return customMessageEvent("probe-status", PROBE_STATUS_XML, {
    jobId: "j1a2b3",
    state: "completed",
    exitCode: 0,
    durationMs: 1840,
  });
}

/** `details` over the 64 KiB wire cap: one long string and one long array. */
function extBigDetailsMessage(): CustomMessage {
  return customMessageEvent("probe-status", PROBE_STATUS_XML, {
    log: "probe output line\n".repeat(5000),
    lines: Array.from({ length: 6000 }, (_, i) => `line ${i + 1}: probe step finished`),
  });
}

function extMarkupMessages(): CustomMessage[] {
  return [
    customMessageEvent(
      "probe-json",
      '{"title":"Probe run finished","state":"completed","result":{"passed":12,"failed":0}}',
    ),
    customMessageEvent(
      "probe-xml",
      "<probe-report><job><id>j1a2b3</id><state>completed</state></job><note>nothing to report</note></probe-report>",
    ),
    customMessageEvent("probe-list", '[{"name":"alpha","ok":true},{"name":"beta","ok":false}]'),
    customMessageEvent("probe-empty", "{}"),
    customMessageEvent("probe-prose", "Use <b> for bold"),
  ];
}

const tick = (text: string): CustomMessage => customMessageEvent("probe-tick", text);

function extStackMessages(): CustomMessage[] {
  return [
    tick("Probe stream: tick 1"),
    tick("Probe stream: tick 2"),
    tick("Probe stream: tick 3"),
    tick("Probe stream: tick 4"),
    tick("Probe stream: done"),
    customMessageEvent("probe-other", "Something else happened"),
    tick("Probe stream: tick 6"),
    tick("Probe stream: tick 7"),
  ];
}

/** The custom messages `recipe` emits inside its turn, in order. */
export function extRecipeMessages(recipe: ExtMessagesRecipe): CustomMessage[] {
  switch (recipe) {
    case "details":
      return [extDetailsMessage()];
    case "details:big":
      return [extBigDetailsMessage()];
    case "markup":
      return extMarkupMessages();
    case "stack":
      return extStackMessages();
  }
}

/** The message an extension injects during `#ext inject`: a user message with no `messageId`, as Pi's echo. */
export const EXT_INJECTED_TEXT = "injected by an extension";

export function extInjectedUserMessage(): AgentStreamEvent {
  return { kind: "user_message", text: EXT_INJECTED_TEXT };
}

/** The custom message `#ext idle` sends while no turn runs. */
export function extIdleMessage(): CustomMessage {
  return {
    kind: "custom_message",
    customType: "mock-idle",
    text: "note raised **while idle**",
  };
}

/** The message that starts the turn the session runs on its own in `#ext idle`. */
export const EXT_IDLE_PROMPT = "extension prompt while idle";

/** The message `#ext early` sends before the first subscriber. */
export function extEarlyMessage(): CustomMessage {
  return {
    kind: "custom_message",
    customType: "mock-early",
    text: "sent before anything subscribed",
  };
}
