import type { AgentStreamEvent } from "@av-pi-studio/protocol";

/**
 * Scripted stream-event trigger for the mock provider (sprint-083/task-002). The normal mock turn
 * only ever emits `turn_started` / `assistant_message` / `turn_completed`; typing a `#stream ...`
 * prompt makes the mock emit the event kinds it otherwise never produces, so the whole wire family
 * is exercisable (and fixturable) with no Pi and no credentials. Mirrors `#ui` / `#todo` / `#tool`:
 * a pure, cheap-prefix-checked parser, a `help` recipe, and recognised-but-unknown input falling
 * back to help rather than an ordinary echo.
 *
 * Grammar (also echoed verbatim by `#stream help`):
 *
 *   #stream reasoning   a `reasoning` block, then the usual echo and `turn_completed`
 *   #stream fail        `turn_failed` instead of `turn_completed` (agent status becomes `error`)
 *   #stream error       an `error` event, then `turn_failed`
 *   #stream long        a long history in one turn: 600 rounds of an assistant message of varying
 *                       length and a shell tool call (1200 timeline items), then `turn_completed`
 *   #stream help        this list
 *
 * A bare `#stream` shows help.
 */

export const STREAM_SCRIPT_RECIPES = ["reasoning", "fail", "error", "long", "help"] as const;

export type StreamScriptRecipe = (typeof STREAM_SCRIPT_RECIPES)[number];

const RECIPE_SET: ReadonlySet<string> = new Set(STREAM_SCRIPT_RECIPES);

const HELP_TEXT = `#stream script recipes:
  #stream reasoning   a reasoning block, then the echo and turn_completed
  #stream fail        turn_failed instead of turn_completed (agent status becomes error)
  #stream error       an error event, then turn_failed
  #stream long        600 rounds of an assistant message and a shell tool call (1200 items), then turn_completed
  #stream help        this list`;

export function getStreamScriptHelpText(): string {
  return HELP_TEXT;
}

/** Parses a `#stream ...` prompt into the recipe it names. Returns `null` when `prompt` is not a
 *  script. A bare `#stream` or an unrecognised recipe returns `"help"`. */
export function parseStreamScript(prompt: string): StreamScriptRecipe | null {
  const trimmed = prompt.trim();
  if (!/^#stream(\s|$)/i.test(trimmed)) return null;

  const rest = trimmed.slice("#stream".length).trim();
  return RECIPE_SET.has(rest) ? (rest as StreamScriptRecipe) : "help";
}

/** Rounds of `#stream long`: an assistant message and a tool call each, so twice as many items. */
export const LONG_HISTORY_ROUNDS = 600;

/** One round of `#stream long`: prose of 1–9 sentences (rows of varying height, as a real
 *  conversation's are) and a completed shell call. */
function longHistoryRound(round: number, messageId: string): AgentStreamEvent[] {
  const sentences = 1 + ((round * 7) % 9);
  const text = Array.from(
    { length: sentences },
    (_, i) => `Round ${round}, sentence ${i + 1}: the quick brown fox jumps over the lazy dog.`,
  ).join(" ");
  const callId = `${messageId}-call-${round}`;
  return [
    { kind: "assistant_message", messageId: `${messageId}-${round}`, text, final: true },
    {
      kind: "tool_call",
      callId,
      tool: { kind: "shell", command: `echo round ${round}` },
      status: "running",
    },
    {
      kind: "tool_call",
      callId,
      tool: { kind: "shell", output: `round ${round}\n` },
      status: "completed",
    },
  ];
}

/** The events a non-`help` recipe emits after `turn_started`, in emission order. Every recipe ends
 *  on a terminal turn event so `AgentSession.run` resolves. */
export function streamScriptEvents(
  recipe: Exclude<StreamScriptRecipe, "help">,
  turnId: string,
  messageId: string,
): AgentStreamEvent[] {
  switch (recipe) {
    case "reasoning":
      return [
        { kind: "reasoning", text: "mock reasoning" },
        { kind: "reasoning", final: true },
        { kind: "assistant_message", messageId, text: "echo: #stream reasoning", final: true },
        { kind: "turn_completed", turnId },
      ];
    case "fail":
      return [{ kind: "turn_failed", turnId, error: "mock turn failure" }];
    case "error":
      return [
        { kind: "error", message: "mock stream error" },
        { kind: "turn_failed", turnId, error: "mock stream error" },
      ];
    case "long":
      return [
        ...Array.from({ length: LONG_HISTORY_ROUNDS }, (_, round) =>
          longHistoryRound(round, messageId),
        ).flat(),
        { kind: "turn_completed", turnId },
      ];
  }
}
