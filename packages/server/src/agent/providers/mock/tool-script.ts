import { crc32, deflateSync } from "node:zlib";

import type { AgentStreamEvent } from "@av-pi-studio/protocol";

/**
 * Scripted tool-call trigger for the mock provider (sprint-058/task-004). Typing a `#tool ...`
 * prompt makes the mock run a shell tool call that streams ephemeral `partial: true` snapshots, so
 * the whole live-tool-output path (broadcast without `seq`, no timeline append, no history replay,
 * client live tail) is exercisable with no Pi and no credentials. Mirrors `#ui` / `#todo`
 * (`ui-script.ts`, `todo-script.ts`): a pure, cheap-prefix-checked parser, a `help` recipe, and
 * recognised-but-unknown input falling back to help rather than an ordinary echo.
 *
 * Grammar (also echoed verbatim by `#tool help`):
 *
 *   #tool shell   start row, 3 growing partial snapshots, completed row with the full output
 *   #tool empty   same, but the completed row carries an EMPTY output (terminal-authority edge)
 *   #tool fail    same, but the terminal row is an `error` with a failing output
 *   #tool slow    the `shell` events, one per step (the provider spaces them), so the call stays
 *                 `running` long enough to look at
 *   #tool burst   eight quick calls, a few tens of milliseconds apart (the provider spaces them), each
 *                 starting and completing at once: how a model that reads many files looks
 *   #tool ext     a tool that is not a Pi built-in (the generic `tool` kind): nested arguments on
 *                 the start row, then a completed row with its text output and one image
 *   #tool help    this list
 *
 * A bare `#tool` runs the `shell` recipe; an unrecognised recipe shows help.
 */

export const TOOL_SCRIPT_RECIPES = [
  "shell",
  "empty",
  "fail",
  "slow",
  "burst",
  "ext",
  "help",
] as const;

export type ToolScriptRecipe = (typeof TOOL_SCRIPT_RECIPES)[number];

const RECIPE_SET: ReadonlySet<string> = new Set(TOOL_SCRIPT_RECIPES);

const HELP_TEXT = `#tool script recipes:
  #tool shell   a shell tool call streaming 3 growing output snapshots, then completing
  #tool empty   the same, but the completed call carries an empty final output
  #tool fail    the same, but the call ends in an error
  #tool slow    the shell call, one event at a time, so it can be seen running
  #tool burst   eight quick calls in a row, each completing at once
  #tool ext     an extension tool (generic kind): nested arguments, then text output and one image
  #tool help    this list`;

export function getToolScriptHelpText(): string {
  return HELP_TEXT;
}

/** Parses a `#tool ...` prompt into the recipe it names. Returns `null` when `prompt` is not a
 *  script. A bare `#tool` is the `shell` recipe; an unrecognised recipe returns `"help"`. */
export function parseToolScript(prompt: string): ToolScriptRecipe | null {
  const trimmed = prompt.trim();
  if (!/^#tool(\s|$)/i.test(trimmed)) return null;

  const rest = trimmed.slice("#tool".length).trim();
  if (rest === "") return "shell";
  return RECIPE_SET.has(rest) ? (rest as ToolScriptRecipe) : "help";
}

const SHELL_COMMAND = "npm test";

const EXT_TOOL_NAME = "probe_lookup";
const EXT_TOOL_OUTPUT = "forecast for Paris";

/** The arguments of the `ext` recipe's call: two plain fields, then a nested object and an array. */
const EXT_TOOL_ARGUMENTS = {
  city: "Paris",
  days: 3,
  options: { units: "metric", hours: [6, 12, 18], include: { wind: true, uv: false } },
};

/** A small gradient PNG, base64: the result image of the `ext` recipe (built once, on first use). */
let extToolImage: string | undefined;

/** One PNG chunk: length, type, data, CRC. */
function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, crc]);
}

function gradientPng(width: number, height: number): string {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB, no interlace
  const rows = Buffer.alloc((1 + width * 3) * height); // each row: filter byte 0, then RGB pixels
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      rows.set(
        [Math.round((255 * x) / (width - 1)), Math.round((255 * y) / (height - 1)), 160],
        y * (1 + width * 3) + 1 + x * 3,
      );
    }
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return png.toString("base64");
}

/** Calls of the `burst` recipe. */
const BURST_CALLS = 8;
/** Spacing of the `burst` recipe's events: a call every other step, as a model reading files. */
const BURST_STEP_MS = 40;

/** How far apart the provider emits a recipe's events, in ms: `slow` one per `slowStepMs`, `burst`
 *  a few tens of milliseconds, every other recipe all at once (`0`). */
export function toolScriptStepMs(recipe: ToolScriptRecipe, slowStepMs: number): number {
  if (recipe === "slow") return slowStepMs;
  return recipe === "burst" ? BURST_STEP_MS : 0;
}

const OUTPUT_LINES = ["> running suite A", "> running suite B", "> running suite C"];

/** The `tool_call` events for a non-`help` recipe, in emission order: start row, 3 partial
 *  snapshots whose output ACCUMULATES (each contains all prior text, like bash's replace-semantics
 *  snapshots), then the terminal row. */
export function toolScriptEvents(
  recipe: Exclude<ToolScriptRecipe, "help">,
  callId: string,
): AgentStreamEvent[] {
  if (recipe === "burst") {
    return Array.from({ length: BURST_CALLS }).flatMap((_, i) => {
      const command = `cat src/file-${i + 1}.ts`;
      const output = Array.from(
        { length: 6 + i },
        (_l, line) => `line ${line + 1} of file ${i + 1}`,
      );
      return [
        {
          kind: "tool_call",
          callId: `${callId}-${i}`,
          status: "running",
          tool: { kind: "shell", command },
        },
        {
          kind: "tool_call",
          callId: `${callId}-${i}`,
          status: "completed",
          tool: { kind: "shell", command, output: output.join("\n") },
        },
      ] satisfies AgentStreamEvent[];
    });
  }
  if (recipe === "ext") {
    extToolImage ??= gradientPng(96, 64);
    return [
      {
        kind: "tool_call",
        callId,
        status: "running",
        // The start row already shows the text: a tool that answers at once has nothing to wait for.
        tool: {
          kind: "tool",
          name: EXT_TOOL_NAME,
          arguments: EXT_TOOL_ARGUMENTS,
          output: EXT_TOOL_OUTPUT,
        },
      },
      {
        // Like Pi's end event: no arguments, the result's text and image blocks.
        kind: "tool_call",
        callId,
        status: "completed",
        tool: {
          kind: "tool",
          name: EXT_TOOL_NAME,
          output: EXT_TOOL_OUTPUT,
          images: [{ mimeType: "image/png", data: extToolImage }],
          details: { city: "Paris", forecast: "sunny" },
        },
      },
    ];
  }
  const events: AgentStreamEvent[] = [
    {
      kind: "tool_call",
      callId,
      status: "running",
      tool: { kind: "shell", command: SHELL_COMMAND },
    },
  ];
  for (let i = 1; i <= OUTPUT_LINES.length; i++) {
    events.push({
      kind: "tool_call",
      callId,
      status: "running",
      partial: true,
      tool: { kind: "shell", command: SHELL_COMMAND, output: OUTPUT_LINES.slice(0, i).join("\n") },
    });
  }
  const failed = recipe === "fail";
  const lastLine = failed ? "1 failed\nexit code 1" : "all passed";
  events.push({
    kind: "tool_call",
    callId,
    status: failed ? "error" : "completed",
    tool: {
      kind: "shell",
      command: SHELL_COMMAND,
      output: recipe === "empty" ? "" : `${OUTPUT_LINES.join("\n")}\n${lastLine}`,
    },
  });
  return events;
}
