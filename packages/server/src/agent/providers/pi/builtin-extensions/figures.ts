import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, stat, utimes } from "node:fs/promises";
import type { Stats } from "node:fs";
import { homedir } from "node:os";
import { extname, join, resolve } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  detectSupportedImageMimeTypeFromFile,
  resizeImage,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

/**
 * Built-in `show_figure` tool (swe/features/timeline-figures.md). Pi loads this file on its own, so it may
 * import only Node built-ins and what Pi supplies to extensions; it must never import workspace packages.
 */

const MIB = 1024 * 1024;
const RASTER_LIMIT_BYTES = 20 * MIB;
const SVG_LIMIT_BYTES = 5 * MIB;
const SCRIPT_LIMIT_BYTES = 1 * MIB;
/** Per-agent store limit (P12). */
export const FIGURE_STORE_LIMIT_BYTES = 500 * MIB;
const HEADER_BYTES = 64 * 1024;
const SVG_SNIFF_BYTES = 4096;
const MAX_LOOK_PIXELS = 40_000_000;
const MAX_LOOKS_PER_TURN = 3;
const LOOK_MAX_EDGE = 1024;
const LOOK_MAX_BYTES = 128 * 1024;
const TITLE_MAX = 200;
const CAPTION_MAX = 2000;
const TEMP_PREFIX = ".tmp-";

type RasterMime = "image/png" | "image/jpeg" | "image/webp" | "image/gif";
type FigureMime = RasterMime | "image/svg+xml";

const EXTENSIONS: Record<FigureMime, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
};

interface FigureParams {
  path: string;
  title?: string;
  caption?: string;
  script?: string;
  data?: string;
  look?: boolean;
}

interface Dimensions {
  width: number;
  height: number;
}

interface StoredFile {
  path: string;
  sha256: string;
  bytes: number;
  created: boolean;
}

interface FigureContentText {
  type: "text";
  text: string;
}

interface FigureContentImage {
  type: "image";
  data: string;
  mimeType: string;
}

interface FigureResult {
  content: Array<FigureContentText | FigureContentImage>;
  details: { figure: Record<string, unknown> };
}

export interface FiguresOptions {
  /** Store limit per agent in bytes; tests lower it. */
  storeLimitBytes?: number;
}

function resolvePath(raw: string, cwd: string): string {
  if (raw === "~") return homedir();
  if (raw.startsWith("~/")) return join(homedir(), raw.slice(2));
  return resolve(cwd, raw);
}

function formatSize(bytes: number): string {
  if (bytes >= MIB) return `${(bytes / MIB).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

async function readHead(file: string, length: number): Promise<Buffer> {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function pngSize(head: Buffer): Dimensions | undefined {
  if (head.length < 24) return undefined;
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

function gifSize(head: Buffer): Dimensions | undefined {
  if (head.length < 10) return undefined;
  return { width: head.readUInt16LE(6), height: head.readUInt16LE(8) };
}

function jpegSize(head: Buffer): Dimensions | undefined {
  let offset = 2;
  while (offset + 9 < head.length) {
    if (head[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = head[offset + 1] as number;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const length = head.readUInt16BE(offset + 2);
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame)
      return { height: head.readUInt16BE(offset + 5), width: head.readUInt16BE(offset + 7) };
    offset += 2 + length;
  }
  return undefined;
}

function webpSize(head: Buffer): Dimensions | undefined {
  if (head.length < 30) return undefined;
  const kind = head.toString("ascii", 12, 16);
  if (kind === "VP8X") {
    return { width: 1 + head.readUIntLE(24, 3), height: 1 + head.readUIntLE(27, 3) };
  }
  if (kind === "VP8L") {
    const bits = head.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (kind === "VP8 ") {
    return { width: head.readUInt16LE(26) & 0x3fff, height: head.readUInt16LE(28) & 0x3fff };
  }
  return undefined;
}

function svgNumber(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const match = /^\s*([0-9]*\.?[0-9]+)\s*(px)?\s*$/i.exec(text);
  return match ? Math.round(Number(match[1])) : undefined;
}

function svgSize(head: Buffer): Dimensions | undefined {
  const tag = /<svg\b[^>]*>/i.exec(head.toString("utf8"))?.[0];
  if (tag === undefined) return undefined;
  const attr = (name: string): string | undefined =>
    new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1];
  const width = svgNumber(attr("width"));
  const height = svgNumber(attr("height"));
  if (width !== undefined && height !== undefined && width > 0 && height > 0)
    return { width, height };
  const box = attr("viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (
    box?.length === 4 &&
    box.every(Number.isFinite) &&
    (box[2] as number) > 0 &&
    (box[3] as number) > 0
  ) {
    return { width: Math.round(box[2] as number), height: Math.round(box[3] as number) };
  }
  return undefined;
}

function rasterSize(mime: RasterMime, head: Buffer): Dimensions | undefined {
  const size =
    mime === "image/png"
      ? pngSize(head)
      : mime === "image/gif"
        ? gifSize(head)
        : mime === "image/jpeg"
          ? jpegSize(head)
          : webpSize(head);
  return size && size.width > 0 && size.height > 0 ? size : undefined;
}

function isRaster(mime: string | null): mime is RasterMime {
  return (
    mime === "image/png" || mime === "image/jpeg" || mime === "image/webp" || mime === "image/gif"
  );
}

function scriptExtension(file: string): string {
  const ext = extname(file);
  return /^\.[A-Za-z0-9]{1,10}$/.test(ext) ? ext : "";
}

async function statRegular(file: string): Promise<Stats | undefined> {
  try {
    const info = await stat(file);
    return info.isFile() ? info : undefined;
  } catch {
    return undefined;
  }
}

/** Streams `source` into a temporary file in `dir`, hashing as it goes. Removes the temporary file on error. */
async function copyToTemp(
  source: string,
  dir: string,
): Promise<{ temp: string; sha256: string; bytes: number }> {
  const temp = join(dir, `${TEMP_PREFIX}${randomBytes(8).toString("hex")}`);
  const hash = createHash("sha256");
  let bytes = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback): void {
      hash.update(chunk);
      bytes += chunk.length;
      callback(null, chunk);
    },
  });
  try {
    await pipeline(createReadStream(source), counter, createWriteStream(temp));
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  return { temp, sha256: hash.digest("hex"), bytes };
}

/** Moves a temporary copy to `<sha256><ext>`, or drops it and refreshes the existing file's time. */
async function commitCopy(
  copy: { temp: string; sha256: string; bytes: number },
  dir: string,
  ext: string,
): Promise<StoredFile> {
  const path = join(dir, `${copy.sha256}${ext}`);
  try {
    await stat(path);
    await rm(copy.temp, { force: true });
    const now = new Date();
    await utimes(path, now, now);
    return { path, sha256: copy.sha256, bytes: copy.bytes, created: false };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      await rm(copy.temp, { force: true });
      throw error;
    }
  }
  try {
    await rename(copy.temp, path);
  } catch (error) {
    await rm(copy.temp, { force: true });
    throw error;
  }
  return { path, sha256: copy.sha256, bytes: copy.bytes, created: true };
}

async function listStored(
  dir: string,
): Promise<Array<{ path: string; bytes: number; mtimeMs: number }>> {
  const entries: Array<{ path: string; bytes: number; mtimeMs: number }> = [];
  for (const name of await readdir(dir)) {
    if (name.startsWith(TEMP_PREFIX)) continue;
    const path = join(dir, name);
    const info = await statRegular(path);
    if (info) entries.push({ path, bytes: info.size, mtimeMs: info.mtimeMs });
  }
  return entries;
}

function clip(text: string | undefined, max: number): string | undefined {
  if (text === undefined || text === "") return undefined;
  return text.length > max ? text.slice(0, max) : text;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Builds the extension; the default export uses the production limit. */
export function createFiguresExtension(options: FiguresOptions = {}): (pi: ExtensionAPI) => void {
  const storeLimit = options.storeLimitBytes ?? FIGURE_STORE_LIMIT_BYTES;
  return (pi: ExtensionAPI): void => {
    try {
      const figuresDir = process.env["PI_STUDIO_FIGURES_DIR"];
      const agentId = process.env["PI_STUDIO_AGENT_ID"];
      if (!figuresDir || !agentId) return;
      const dir = join(figuresDir, agentId);
      let looks = 0;
      let storeTotal: number | undefined;

      async function enforceLimit(added: number, keep: ReadonlySet<string>): Promise<void> {
        if (storeTotal === undefined) {
          storeTotal = (await listStored(dir)).reduce((sum, file) => sum + file.bytes, 0);
        } else {
          storeTotal += added;
        }
        if (storeTotal <= storeLimit) return;
        const oldest = (await listStored(dir))
          .filter((file) => !keep.has(file.path))
          .toSorted((a, b) => a.mtimeMs - b.mtimeMs || a.path.localeCompare(b.path));
        for (const file of oldest) {
          if (storeTotal <= storeLimit) break;
          await rm(file.path, { force: true });
          storeTotal -= file.bytes;
        }
      }

      async function execute(params: FigureParams, ctx: ExtensionContext): Promise<FigureResult> {
        const file = resolvePath(params.path, ctx.cwd);
        const info = await statRegular(file);
        if (!info) {
          throw new Error(
            `"${params.path}" does not exist or is not a regular file. Save the figure first, then pass its path.`,
          );
        }
        let mime: FigureMime | null = null;
        const sniffed = await detectSupportedImageMimeTypeFromFile(file);
        if (isRaster(sniffed)) {
          mime = sniffed;
        } else if (sniffed === null && file.toLowerCase().endsWith(".svg")) {
          const head = await readHead(file, SVG_SNIFF_BYTES);
          if (/<svg[\s>]/i.test(head.toString("utf8"))) mime = "image/svg+xml";
        }
        if (mime === null) {
          throw new Error(
            `"${params.path}" is not an accepted image type. Save the figure as PNG or SVG (JPEG, WebP and GIF also work).`,
          );
        }
        const limit = mime === "image/svg+xml" ? SVG_LIMIT_BYTES : RASTER_LIMIT_BYTES;
        if (info.size > limit) {
          throw new Error(
            `"${params.path}" is ${formatSize(info.size)}, over the ${formatSize(limit)} limit for ${mime}. Save a smaller figure (lower resolution or SVG).`,
          );
        }
        const head = await readHead(file, HEADER_BYTES);
        const size = mime === "image/svg+xml" ? svgSize(head) : rasterSize(mime, head);

        await mkdir(dir, { recursive: true });

        let stored: StoredFile;
        try {
          stored = await commitCopy(await copyToTemp(file, dir), dir, EXTENSIONS[mime]);
        } catch (error) {
          throw new Error(
            `Could not save the figure's snapshot (${describeError(error)}). Check the disk space and try again.`,
            { cause: error },
          );
        }
        const keep = new Set<string>([stored.path]);
        let added = stored.created ? stored.bytes : 0;

        const scriptFile = params.script ? resolvePath(params.script, ctx.cwd) : undefined;
        const scriptInfo = scriptFile ? await statRegular(scriptFile) : undefined;
        const dataFile = params.data ? resolvePath(params.data, ctx.cwd) : undefined;
        const dataInfo = dataFile ? await statRegular(dataFile) : undefined;
        let scriptSnapshot: string | undefined;
        if (scriptFile && scriptInfo && scriptInfo.size <= SCRIPT_LIMIT_BYTES) {
          try {
            const scriptStored = await commitCopy(
              await copyToTemp(scriptFile, dir),
              dir,
              scriptExtension(scriptFile),
            );
            scriptSnapshot = scriptStored.path;
            keep.add(scriptStored.path);
            if (scriptStored.created) added += scriptStored.bytes;
          } catch {
            scriptSnapshot = undefined;
          }
        }

        await enforceLimit(added, keep);

        const wanted =
          params.look !== false &&
          isRaster(mime) &&
          Array.isArray(ctx.model?.input) &&
          ctx.model.input.includes("image") &&
          size !== undefined &&
          size.width * size.height <= MAX_LOOK_PIXELS;
        const limited = wanted && looks >= MAX_LOOKS_PER_TURN;
        let preview: FigureContentImage | undefined;
        if (wanted && !limited) {
          try {
            const bytes = await readFile(stored.path);
            const resized = await resizeImage(
              new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length),
              mime,
              {
                maxWidth: LOOK_MAX_EDGE,
                maxHeight: LOOK_MAX_EDGE,
                maxBytes: LOOK_MAX_BYTES,
              },
            );
            if (resized) {
              preview = { type: "image", data: resized.data, mimeType: resized.mimeType };
              looks += 1;
            }
          } catch {
            preview = undefined;
          }
        }

        const title =
          clip(params.title, TITLE_MAX) ??
          file
            .split(/[\\/]/)
            .pop()!
            .replace(/\.[^.]*$/, "");
        const caption = clip(params.caption, CAPTION_MAX);
        const dims = size ? `${size.width}×${size.height}, ` : "";
        let text = `Figure shown to the user: "${title}" (${dims}${formatSize(stored.bytes)}).`;
        if (limited) text += " Not looked at: three looks per reply.";
        const figure: Record<string, unknown> = {
          version: 1,
          snapshot: stored.path,
          sha256: stored.sha256,
          mimeType: mime,
          bytes: stored.bytes,
          ...(size ? { width: size.width, height: size.height } : {}),
          title,
          ...(caption ? { caption } : {}),
          source: file,
          ...(scriptFile && scriptInfo ? { script: scriptFile } : {}),
          ...(scriptSnapshot ? { scriptSnapshot } : {}),
          ...(dataFile && dataInfo ? { data: dataFile } : {}),
        };
        const content: FigureResult["content"] = [{ type: "text", text }];
        if (preview) content.push(preview);
        return { content, details: { figure } };
      }

      pi.registerTool({
        name: "show_figure",
        label: "Show figure",
        description:
          "Show an image file (a plot or figure you made) to the user in the conversation, with a title and caption. Keeps a copy of the image and of the script that made it.",
        promptSnippet: "Show a plot or image file to the user in the conversation (show_figure)",
        promptGuidelines: [
          "Call show_figure after you create or change a plot or image the user should see; it appears in the conversation with its caption.",
          "Do not also embed the same file with Markdown image syntax when you call show_figure.",
          "Pass look: false to show_figure when you show several figures in a row or do not need to check the figure yourself.",
          "show_figure gives you a copy of at most three figures per reply; the others are shown to the user only.",
        ],
        executionMode: "sequential",
        parameters: Type.Object({
          path: Type.String({
            description: "The image file: absolute, ~/..., or relative to the working folder",
          }),
          title: Type.Optional(Type.String({ description: "Short title; default the file name" })),
          caption: Type.Optional(Type.String({ description: "One or two sentences, plain text" })),
          script: Type.Optional(
            Type.String({ description: "Path of the script that made the figure" }),
          ),
          data: Type.Optional(Type.String({ description: "Path of the data the figure plots" })),
          look: Type.Optional(
            Type.Boolean({ description: "Attach a preview for you to check (default true)" }),
          ),
        }),
        async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
          return execute(params as FigureParams, ctx);
        },
      });
      pi.on("turn_start", () => {
        looks = 0;
      });
    } catch {
      // L11: a broken load registers nothing and never ends the Pi process.
    }
  };
}

export default createFiguresExtension();
