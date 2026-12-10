import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

import type { AgentStreamEvent } from "@av-pi-studio/protocol";

/**
 * Scripted `show_figure` trigger for the mock provider (sprint-179/task-005). Typing a `#figure ...`
 * prompt writes a snapshot into a temporary figures folder and emits a running, then completed,
 * `tool_call` of the generic `tool` kind named `show_figure` whose `details.figure` has the shape the
 * built-in extension produces, so the workbench's figure rows can be built with no Pi and no credentials.
 * Same shape as `#tool` / `#ask`: a pure parser, a `help` recipe, unknown input showing help.
 *
 * Grammar (also echoed verbatim by `#figure help`):
 *
 *   #figure          one SVG line chart: title, caption, script with saved copy, data path
 *   #figure live     the same with `script` and no `scriptSnapshot`
 *   #figure png      one PNG generated in code, no caption, no script
 *   #figure many     three figures, three calls
 *   #figure wide     a 4:1 figure and a 1:3 figure
 *   #figure missing  a valid `details.figure` whose snapshot file does not exist
 *   #figure bad      `details.figure` with `version: 2`
 *   #figure help     this list
 *
 * A bare `#figure` runs the default recipe; an unrecognised recipe shows help.
 */

export const FIGURE_SCRIPT_RECIPES = [
  "default",
  "live",
  "png",
  "many",
  "wide",
  "missing",
  "bad",
  "help",
] as const;

export type FigureScriptRecipe = (typeof FIGURE_SCRIPT_RECIPES)[number];

const RECIPE_SET: ReadonlySet<string> = new Set(FIGURE_SCRIPT_RECIPES);

const HELP_TEXT = `#figure script recipes:
  #figure          one SVG line chart: title, caption, script with saved copy, data path
  #figure live     the same with a script and no saved copy
  #figure png      one PNG generated in code, no caption, no script
  #figure many     three figures, three calls
  #figure wide     a 4:1 figure and a 1:3 figure
  #figure missing  a figure whose snapshot file does not exist
  #figure bad      a figure with version 2 (recognition must fail closed)
  #figure help     this list`;

export function getFigureScriptHelpText(): string {
  return HELP_TEXT;
}

/** Parses a `#figure ...` prompt into the recipe it names. Returns `null` when `prompt` is not a
 *  script. A bare `#figure` is the `default` recipe; an unrecognised recipe returns `"help"`. */
export function parseFigureScript(prompt: string): FigureScriptRecipe | null {
  const trimmed = prompt.trim();
  if (!/^#figure(\s|$)/i.test(trimmed)) return null;

  const rest = trimmed.slice("#figure".length).trim();
  if (rest === "") return "default";
  return rest !== "default" && RECIPE_SET.has(rest) ? (rest as FigureScriptRecipe) : "help";
}

/** Creates the temporary folder a mock agent's figure snapshots go into. */
export function createFiguresDir(): string {
  return mkdtempSync(join(tmpdir(), "pi-studio-mock-figures-"));
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A valid RGB gradient PNG. */
export function gradientPngBytes(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: RGB
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const row = y * stride; // filter byte 0 stays 0
    for (let x = 0; x < width; x++) {
      const at = row + 1 + x * 3;
      raw[at] = Math.round((x / Math.max(1, width - 1)) * 255);
      raw[at + 1] = Math.round((y / Math.max(1, height - 1)) * 255);
      raw[at + 2] = 160;
    }
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A small SVG line chart of the given pixel size. */
export function lineChartSvg(width: number, height: number, seed: number): string {
  const points: string[] = [];
  const steps = 12;
  for (let i = 0; i <= steps; i++) {
    const x = 30 + (i / steps) * (width - 50);
    const wave = Math.sin((i + seed) * 0.7) * 0.35 + 0.5;
    const y = 20 + (1 - wave) * (height - 50);
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" fill="#ffffff"/>` +
    `<path d="M30 20V${height - 30}H${width - 20}" fill="none" stroke="#333333" stroke-width="1"/>` +
    `<polyline points="${points.join(" ")}" fill="none" stroke="#2f6fed" stroke-width="2"/>` +
    `</svg>`
  );
}

interface FigureSpec {
  readonly title: string;
  readonly caption?: string;
  readonly image: "svg" | "png";
  readonly width: number;
  readonly height: number;
  readonly script?: "saved" | "live";
  readonly data?: boolean;
  readonly missing?: boolean;
  readonly version?: number;
}

const DEFAULT_SPEC: FigureSpec = {
  title: "Signal over time",
  caption: "Mock line chart written by the #figure recipe.",
  image: "svg",
  width: 480,
  height: 320,
  script: "saved",
  data: true,
};

function specsFor(recipe: Exclude<FigureScriptRecipe, "help">): FigureSpec[] {
  switch (recipe) {
    case "default":
      return [DEFAULT_SPEC];
    case "live":
      return [{ ...DEFAULT_SPEC, script: "live" }];
    case "png":
      return [{ title: "Gradient", image: "png", width: 240, height: 160 }];
    case "many":
      return [1, 2, 3].map((n) => ({ ...DEFAULT_SPEC, title: `Signal ${n} of 3` }));
    case "wide":
      return [
        { title: "Wide figure (4:1)", image: "svg", width: 800, height: 200 },
        { title: "Tall figure (1:3)", image: "svg", width: 200, height: 600 },
      ];
    case "missing":
      return [{ ...DEFAULT_SPEC, title: "Snapshot gone", missing: true }];
    case "bad":
      return [{ ...DEFAULT_SPEC, title: "Unknown version", version: 2 }];
  }
}

function writeSnapshot(dir: string, bytes: Buffer, ext: string): { path: string; sha256: string } {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const path = join(dir, `${sha256}.${ext}`);
  writeFileSync(path, bytes);
  return { path, sha256 };
}

const SCRIPT_TEXT =
  "import matplotlib.pyplot as plt\n\nplt.plot(range(10))\nplt.savefig('figure.svg')\n";

function buildFigure(dir: string, spec: FigureSpec, index: number): Record<string, unknown> {
  const isPng = spec.image === "png";
  const bytes = isPng
    ? gradientPngBytes(spec.width, spec.height)
    : Buffer.from(lineChartSvg(spec.width, spec.height, index), "utf8");
  const ext = isPng ? "png" : "svg";
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const snapshot = spec.missing
    ? join(dir, `${sha256}.${ext}`)
    : writeSnapshot(dir, bytes, ext).path;

  const figure: Record<string, unknown> = {
    version: spec.version ?? 1,
    snapshot,
    sha256,
    mimeType: isPng ? "image/png" : "image/svg+xml",
    bytes: bytes.length,
    width: spec.width,
    height: spec.height,
    title: spec.title,
    source: join(dir, `figure-${index + 1}.${ext}`),
  };
  if (spec.caption !== undefined) figure.caption = spec.caption;
  if (spec.script !== undefined) {
    figure.script = join(dir, `figure-${index + 1}.py`);
    if (spec.script === "saved") {
      figure.scriptSnapshot = writeSnapshot(dir, Buffer.from(SCRIPT_TEXT, "utf8"), "py").path;
    }
  }
  if (spec.data === true) figure.data = join(dir, "data.csv");
  return figure;
}

/** The `tool_call` events of a non-`help` recipe: for each figure a running row, then a completed
 *  row carrying `details.figure`. Writes the snapshots into `figuresDir` (created if absent). */
export function figureScriptEvents(
  recipe: Exclude<FigureScriptRecipe, "help">,
  figuresDir: string,
  newCallId: () => string,
): AgentStreamEvent[] {
  mkdirSync(figuresDir, { recursive: true });
  const events: AgentStreamEvent[] = [];
  specsFor(recipe).forEach((spec, index) => {
    const callId = newCallId();
    const figure = buildFigure(figuresDir, spec, index);
    const args = { path: figure.source, title: spec.title };
    events.push({
      kind: "tool_call",
      callId,
      status: "running",
      tool: { kind: "tool", name: "show_figure", arguments: args },
    });
    events.push({
      kind: "tool_call",
      callId,
      status: "completed",
      tool: {
        kind: "tool",
        name: "show_figure",
        output: `Showing figure: ${spec.title}`,
        details: { figure },
      },
    });
  });
  return events;
}
