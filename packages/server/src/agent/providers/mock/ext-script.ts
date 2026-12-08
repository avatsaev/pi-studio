import type { AgentStreamEvent } from "@av-pi-studio/protocol";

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
 *   #ext inject   inside the turn, a user message an extension injected, then the answer to it
 *   #ext idle     the turn ends; a custom message follows outside any turn, then a whole turn
 *                 the session starts on its own (no prompt, no `run()`)
 *   #ext early    the next session the mock creates sends a custom message before anything subscribes
 *   #ext help     this list
 *
 * A bare `#ext` shows help.
 */

export const EXT_SCRIPT_RECIPES = ["custom", "inject", "idle", "early", "help"] as const;

export type ExtScriptRecipe = (typeof EXT_SCRIPT_RECIPES)[number];

const RECIPE_SET: ReadonlySet<string> = new Set(EXT_SCRIPT_RECIPES);

const HELP_TEXT = `#ext script recipes:
  #ext custom   a custom message with markdown inside the turn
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
