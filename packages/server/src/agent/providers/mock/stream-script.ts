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
 *   #stream think       a long thought (a heading, then 40 lines of prose) written one line per step, then
 *                       the usual echo and `turn_completed`: how a client follows and folds a long
 *                       thinking block
 *   #stream fail        `turn_failed` instead of `turn_completed` (agent status becomes `error`)
 *   #stream error       an `error` event, then `turn_failed`
 *   #stream long        a long history in one turn: 600 rounds of an assistant message of varying
 *                       length and a shell tool call (1200 timeline items), then `turn_completed`
 *   #stream svg         an assistant message written in small deltas (prose, a ```svg block, prose),
 *                       one delta per step, so a client's live rendering of the block can be watched
 *   #stream help        this list
 *
 * A bare `#stream` shows help.
 */

export const STREAM_SCRIPT_RECIPES = [
  "reasoning",
  "think",
  "fail",
  "error",
  "long",
  "svg",
  "help",
] as const;

export type StreamScriptRecipe = (typeof STREAM_SCRIPT_RECIPES)[number];

const RECIPE_SET: ReadonlySet<string> = new Set(STREAM_SCRIPT_RECIPES);

/** The recipes the provider emits one event per step, so the text grows as a model writes it. */
export const STEPPED_STREAM_RECIPES: ReadonlySet<StreamScriptRecipe> = new Set(["svg", "think"]);

const HELP_TEXT = `#stream script recipes:
  #stream reasoning   a reasoning block, then the echo and turn_completed
  #stream think       a long reasoning block written one line per step, then the echo and turn_completed
  #stream fail        turn_failed instead of turn_completed (agent status becomes error)
  #stream error       an error event, then turn_failed
  #stream long        600 rounds of an assistant message and a shell tool call (1200 items), then turn_completed
  #stream svg         an assistant message with an svg block, written in small deltas, then turn_completed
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

/** What `#stream svg` writes: a mockup that uses the SVG palette, a marker, a comment and an entity. */
export const SVG_STREAM_TEXT = `Here is the sign-in screen:

\`\`\`svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" font-family="system-ui, sans-serif" font-size="14">
  <title>Sign-in mockup</title>
  <defs>
    <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto">
      <path d="M0 0L8 4L0 8z" fill="var(--muted)"/>
    </marker>
  </defs>
  <!-- the card -->
  <rect x="20" y="20" width="360" height="320" rx="10" fill="var(--surface)" stroke="var(--border)"/>
  <text x="44" y="64" font-size="20" font-weight="600" fill="var(--fg)">Sign in</text>
  <g>
    <text x="44" y="104" fill="var(--muted)">Email</text>
    <rect x="44" y="114" width="312" height="36" rx="6" fill="none" stroke="var(--muted)"/>
    <text x="56" y="137" fill="var(--fg)">ada@example.com</text>
  </g>
  <g>
    <text x="44" y="184" fill="var(--muted)">Password</text>
    <rect x="44" y="194" width="312" height="36" rx="6" fill="none" stroke="var(--accent)" stroke-width="2"/>
    <text x="56" y="217" fill="var(--fg)">correct horse battery</text>
  </g>
  <rect x="44" y="254" width="312" height="40" rx="6" fill="var(--accent)"/>
  <text x="200" y="279" text-anchor="middle" font-weight="600" fill="var(--surface)">Continue</text>
  <text x="200" y="322" text-anchor="middle" font-size="12" fill="var(--muted)">Terms &amp; privacy</text>
  <line x1="470" y1="212" x2="366" y2="212" stroke="var(--muted)" marker-end="url(#arrow)"/>
  <text x="478" y="208" fill="var(--warning)">Focused field</text>
  <text x="478" y="226" font-size="12" fill="var(--muted)">accent border</text>
  <circle cx="560" cy="80" r="28" fill="none" stroke="var(--c2)" stroke-width="2"/>
  <path d="M546 80l10 10l18-20" fill="none" stroke="var(--success)" stroke-width="3" stroke-linecap="round"/>
</svg>
\`\`\`

The password field is the focused one.`;

/** What `#stream think` writes: a heading, then lines of plain prose, so the folded preview has words to show. */
export const THINK_STREAM_LINES: readonly string[] = [
  "**Working out how to fold the row**",
  ...Array.from(
    { length: 40 },
    (_, i) =>
      `Step ${i + 1}: the row has to shrink without the rows below it jumping, so I weigh how the height changes between frames and where the view is anchored.`,
  ),
];

/** One delta of `#stream svg`: 12 characters, about a model's two or three tokens. */
const SVG_STREAM_DELTA = /[\s\S]{1,12}/g;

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
    case "think":
      return [
        ...THINK_STREAM_LINES.map(
          (line, i): AgentStreamEvent => ({
            kind: "reasoning",
            text: i === 0 ? line : `\n${line}`,
          }),
        ),
        { kind: "reasoning", final: true },
        { kind: "assistant_message", messageId, text: "echo: #stream think", final: true },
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
    case "svg":
      return [
        ...(SVG_STREAM_TEXT.match(SVG_STREAM_DELTA) ?? []).map(
          (text): AgentStreamEvent => ({ kind: "assistant_message", messageId, text }),
        ),
        { kind: "assistant_message", messageId, final: true },
        { kind: "turn_completed", turnId },
      ];
  }
}
