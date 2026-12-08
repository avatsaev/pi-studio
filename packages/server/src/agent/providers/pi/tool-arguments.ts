import type { ArgumentsCut, ImageAttachment } from "@av-pi-studio/protocol";

/**
 * Bounds what a tool call carries over the wire (features/extension-tool-calls.md § `ToolCallDetail`,
 * § Behavior & algorithms): its arguments, trimmed INSIDE the value so they stay valid JSON the client
 * can lay out field by field (arguments and result details alike), and its result's images, capped by count and size. Pure; the Pi event
 * mapper applies both.
 */

/** Longest string a tool call's arguments carry, in UTF-8 bytes; a longer one is cut at a whole character. */
export const STRING_CAP = 8 * 1024;
/** Largest a tool call's arguments get, as compact JSON in UTF-8 bytes. */
export const TOTAL_CAP = 64 * 1024;
/** Most images of a tool result the daemon carries. */
export const MAX_IMAGES = 4;
/** Largest base64 `data` of one carried image, in characters. */
export const MAX_IMAGE_BYTES = 1024 * 1024;

type Json = unknown;
type Container = Json[] | Record<string, Json>;

/** RFC 6901 reference token: `~` and `/` escaped. */
function pointerToken(key: string | number): string {
  return String(key).replaceAll("~", "~0").replaceAll("/", "~1");
}

function isObject(value: Json): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** UTF-8 byte length of `value` as compact JSON (`null` for what JSON cannot hold, as in an array). */
function jsonBytes(value: Json): number {
  return Buffer.byteLength(JSON.stringify(value) ?? "null");
}

/** `text` cut to at most `maxBytes` of UTF-8, at a whole character. */
function cutString(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, "utf8");
  let end = maxBytes;
  // A continuation byte (10xxxxxx) at `end` means the character starting before it does not fit.
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString("utf8");
}

class CutLog {
  private readonly byPath = new Map<string, ArgumentsCut>();

  add(path: string, field: "omittedBytes" | "omittedItems" | "omittedFields", count: number): void {
    const cut = this.byPath.get(path) ?? { path };
    cut[field] = (cut[field] ?? 0) + count;
    this.byPath.set(path, cut);
  }

  /** Forget cuts inside `prefix`'s subtree: what they pointed at was dropped. */
  forgetUnder(prefix: string): void {
    for (const path of this.byPath.keys()) {
      if (path === prefix || path.startsWith(`${prefix}/`)) this.byPath.delete(path);
    }
  }

  list(): ArgumentsCut[] | undefined {
    return this.byPath.size > 0 ? [...this.byPath.values()] : undefined;
  }
}

/** Copy of `value` with every string leaf over {@link STRING_CAP} cut; each cut is logged. */
function cutStrings(value: Json, path: string, log: CutLog): Json {
  if (typeof value === "string") {
    const size = Buffer.byteLength(value);
    if (size <= STRING_CAP) return value;
    const kept = cutString(value, STRING_CAP);
    log.add(path, "omittedBytes", size - Buffer.byteLength(kept));
    return kept;
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => cutStrings(item, `${path}/${index}`, log));
  }
  if (isObject(value)) {
    const copy: Record<string, Json> = {};
    for (const [key, field] of Object.entries(value)) {
      copy[key] = cutStrings(field, `${path}/${pointerToken(key)}`, log);
    }
    return copy;
  }
  return value;
}

interface Found {
  path: string;
  container: Container;
  bytes: number;
}

/** The array (`arrays`) or object with fields that serialises largest, first in document order on a tie. */
function largest(root: Json, arrays: boolean): Found | undefined {
  let best: Found | undefined;
  const visit = (value: Json, path: string): void => {
    const isArray = Array.isArray(value);
    if (!isArray && !isObject(value)) return;
    const children = isArray ? value : Object.values(value);
    if (isArray === arrays && children.length > 0) {
      const bytes = jsonBytes(value);
      if (!best || bytes > best.bytes) best = { path, container: value, bytes };
    }
    if (isArray) {
      value.forEach((item, index) => visit(item, `${path}/${index}`));
    } else {
      for (const [key, field] of Object.entries(value))
        visit(field, `${path}/${pointerToken(key)}`);
    }
  };
  visit(root, "");
  return best;
}

/**
 * Drops items from the end of `found.container` (an array) or fields from its end (an object) until
 * `root`, currently `size` bytes, fits {@link TOTAL_CAP} or the container is empty. Returns the size
 * afterwards.
 */
function shrink(root: Json, found: Found, size: number, log: CutLog): number {
  const { container, path } = found;
  const isArray = Array.isArray(container);
  const entries: [string | number, number][] = isArray
    ? container.map((item, index): [number, number] => [index, jsonBytes(item)])
    : Object.entries(container).map(([key, field]): [string, number] => [
        key,
        Buffer.byteLength(JSON.stringify(key)) + 1 + jsonBytes(field),
      ]);
  let excess = size - TOTAL_CAP;
  let dropped = 0;
  while (excess > 0 && dropped < entries.length) {
    // Each dropped entry takes its own bytes and one separator with it.
    excess -= entries[entries.length - 1 - dropped]![1] + 1;
    dropped++;
  }
  if (dropped === 0) return size;
  const kept = entries.length - dropped;
  for (const [key] of entries.slice(kept)) {
    log.forgetUnder(`${path}/${pointerToken(key)}`);
    if (!isArray) delete (container as Record<string, Json>)[key as string];
  }
  if (isArray) container.length = kept;
  log.add(path, isArray ? "omittedItems" : "omittedFields", dropped);
  return jsonBytes(root);
}

/**
 * Bounds a JSON value a tool call carries (its arguments, its result details) for the wire: strings over {@link STRING_CAP} are cut at a whole
 * character; if the value is still over {@link TOTAL_CAP} the longest array loses items from its end
 * (first in document order on a tie) until it fits, then, as a last resort, object fields past the
 * budget are dropped. The result is always a valid JSON value; every trim is reported once per path
 * as a JSON Pointer with what was left out. A value under both caps is returned as is.
 */
export function trimJson(value: unknown): { value: unknown; cuts?: ArgumentsCut[] } {
  const json = JSON.stringify(value);
  // Total bytes at most the string cap: no leaf is over it and the whole is under the total cap.
  if (json === undefined || Buffer.byteLength(json) <= STRING_CAP) return { value };

  const log = new CutLog();
  const root = cutStrings(value, "", log);
  let size = jsonBytes(root);
  for (const arrays of [true, false]) {
    while (size > TOTAL_CAP) {
      const found = largest(root, arrays);
      if (!found) break;
      size = shrink(root, found, size, log);
    }
  }
  const cuts = log.list();
  return cuts ? { value: root, cuts } : { value: root };
}

/**
 * Image blocks of a tool result's `content`, in order: at most `max`, each with at most `maxBytes` of
 * base64 data. A block over the count or the size is left out and counted in `omitted`; a block with
 * no `data` or `mimeType` is skipped and not counted.
 */
export function pickImages(
  content: unknown,
  max: number = MAX_IMAGES,
  maxBytes: number = MAX_IMAGE_BYTES,
): { images?: ImageAttachment[]; omitted?: number } {
  if (!Array.isArray(content)) return {};
  const images: ImageAttachment[] = [];
  let omitted = 0;
  for (const block of content) {
    if (!isObject(block) || block.type !== "image") continue;
    const { data, mimeType } = block;
    if (typeof data !== "string" || typeof mimeType !== "string" || !data || !mimeType) continue;
    if (images.length < max && data.length <= maxBytes) images.push({ mimeType, data });
    else omitted++;
  }
  return {
    ...(images.length > 0 ? { images } : {}),
    ...(omitted > 0 ? { omitted } : {}),
  };
}
