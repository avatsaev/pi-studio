/**
 * Pure theme substitution for agent-authored SVG diagrams (`SvgBlock`). An SVG shown through
 * `<img>` cannot see the page's CSS, so the workbench palette reaches it by substituting
 * `var(--name)` references with resolved colours before the SVG becomes a `data:` URL.
 * See swe/features/svg-diagram-rendering.md § Palette / § Substitution.
 */

/** Largest accepted SVG source, in UTF-8 bytes. */
export const MAX_SVG_BYTES = 256 * 1024;

const FOREGROUND_VAR = "--pi-color-foreground";
const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";
const PI_COLOR_PREFIX = "pi-color-";

/** Palette name (as the agent writes `var(--name)`) -> workbench CSS custom property. */
export const SVG_PALETTE: Readonly<Record<string, string>> = {
  "--fg": "--pi-color-foreground",
  "--muted": "--pi-color-foregroundMuted",
  "--border": "--pi-color-border",
  "--surface": "--pi-color-surface2",
  "--accent": "--pi-color-accent",
  "--success": "--pi-color-statusSuccess",
  "--warning": "--pi-color-statusWarning",
  "--error": "--pi-color-statusDanger",
  "--c1": "--pi-color-accent",
  "--c2": "--pi-color-statusInfo",
  "--c3": "--pi-color-statusSuccess",
  "--c4": "--pi-color-statusWarning",
  "--c5": "--pi-color-statusMerged",
  "--c6": "--pi-color-statusDanger",
};

/** Custom properties a caller must read into `colors` for `prepareSvgImage`. */
export const SVG_THEME_VARS: readonly string[] = [...new Set(Object.values(SVG_PALETTE))];

/** A themed SVG as an `<img>` takes it. */
export interface SvgImage {
  src: string;
  alt: string;
  width?: number;
  height?: number;
}

export type PreparedSvg = ({ ok: true } & SvgImage) | { ok: false; error: "too_large" | "not_svg" };

/** Reads `SVG_THEME_VARS` from the live computed style of the document root. */
export function readSvgThemeColors(): Record<string, string> {
  const computed = getComputedStyle(document.documentElement);
  const colors: Record<string, string> = {};
  for (const name of SVG_THEME_VARS) colors[name] = computed.getPropertyValue(name).trim();
  return colors;
}

/** Optional XML prolog, comments, doctype and whitespace that may precede the root element. */
const PRELUDE = /(?:\s+|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*(?:\[[\s\S]*?\])?\s*>)*/iy;
const ROOT_TAG = /<svg\b[^>]*>/iy;

/** The root `<svg …>` start tag, once the source holds all of it. */
export function findRootTag(source: string): { index: number; tag: string } | undefined {
  PRELUDE.lastIndex = 0;
  PRELUDE.test(source);
  ROOT_TAG.lastIndex = PRELUDE.lastIndex;
  const match = ROOT_TAG.exec(source);
  return match ? { index: match.index, tag: match[0] } : undefined;
}

function resolveColor(colors: Readonly<Record<string, string>>, key: string): string {
  return colors[key]?.trim() ?? "";
}

/** Resolves one `var()` body (the text between the parentheses). */
function resolveVar(
  body: string,
  colors: Readonly<Record<string, string>>,
  fallbackDepth: number,
): string {
  const comma = body.indexOf(",");
  const name = (comma < 0 ? body : body.slice(0, comma)).trim();
  const fallback = comma < 0 ? undefined : body.slice(comma + 1).trim();
  let value = "";
  if (Object.hasOwn(SVG_PALETTE, name)) value = resolveColor(colors, SVG_PALETTE[name] as string);
  else if (name.startsWith(`--${PI_COLOR_PREFIX}`)) value = resolveColor(colors, name);
  if (value) return value;
  if (fallback) return fallbackDepth > 0 ? substituteVars(fallback, colors, 0) : fallback;
  return resolveColor(colors, FOREGROUND_VAR) || "currentColor";
}

/** Replaces every `var(--NAME[, FALLBACK])`; a fallback's own `var()` is substituted once. */
function substituteVars(
  text: string,
  colors: Readonly<Record<string, string>>,
  fallbackDepth: number,
): string {
  let out = "";
  let pos = 0;
  const opener = /var\(/gi;
  for (;;) {
    opener.lastIndex = pos;
    const start = opener.exec(text);
    if (!start) break;
    let depth = 1;
    let i = start.index + start[0].length;
    for (; i < text.length && depth > 0; i++) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")") depth--;
    }
    if (depth > 0) break; // unbalanced: leave the remainder untouched
    out += text.slice(pos, start.index);
    out += resolveVar(text.slice(start.index + start[0].length, i - 1), colors, fallbackDepth);
    pos = i;
  }
  return out + text.slice(pos);
}

function hasAttr(tag: string, name: string): boolean {
  return new RegExp(`\\s${name}\\s*=`, "i").test(tag);
}

/** Width/height from a `viewBox`'s 3rd/4th numbers, or undefined when it does not parse. */
function sizeFromViewBox(tag: string): { width: number; height: number } | undefined {
  const match = /\sviewBox\s*=\s*(["'])(.*?)\1/i.exec(tag);
  if (!match) return undefined;
  const parts = (match[2] as string).trim().split(/[\s,]+/);
  if (parts.length !== 4) return undefined;
  const nums = parts.map(Number);
  if (!nums.every((n) => Number.isFinite(n))) return undefined;
  const width = nums[2] as number;
  const height = nums[3] as number;
  return width > 0 && height > 0 ? { width, height } : undefined;
}

/**
 * Turns SVG source and the page's resolved colours (`{ cssVarName: value }`) into a themed
 * `data:` image URL, or the reason it cannot.
 */
export function prepareSvgImage(
  source: string,
  colors: Readonly<Record<string, string>>,
): PreparedSvg {
  if (new TextEncoder().encode(source).length > MAX_SVG_BYTES) {
    return { ok: false, error: "too_large" };
  }
  if (!findRootTag(source)) return { ok: false, error: "not_svg" };

  const substituted = substituteVars(source, colors, 1);
  const root = findRootTag(substituted);
  if (!root) return { ok: false, error: "not_svg" };

  const additions: string[] = [];
  let width: number | undefined;
  let height: number | undefined;
  if (!hasAttr(root.tag, "xmlns")) additions.push(`xmlns="${SVG_NS}"`);
  if (/xlink:/i.test(substituted) && !hasAttr(root.tag, "xmlns:xlink")) {
    additions.push(`xmlns:xlink="${XLINK_NS}"`);
  }
  if (!hasAttr(root.tag, "color")) {
    const fg = resolveColor(colors, FOREGROUND_VAR);
    if (fg) additions.push(`color="${fg.replace(/"/g, "&quot;")}"`);
  }
  if (!hasAttr(root.tag, "width") && !hasAttr(root.tag, "height")) {
    const size = sizeFromViewBox(root.tag);
    if (size) {
      ({ width, height } = size);
      additions.push(`width="${width}"`, `height="${height}"`);
    }
  }

  const nameEnd = root.index + "<svg".length;
  const out =
    additions.length === 0
      ? substituted
      : `${substituted.slice(0, nameEnd)} ${additions.join(" ")}${substituted.slice(nameEnd)}`;

  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(substituted)?.[1]?.trim();
  const result: PreparedSvg = {
    ok: true,
    src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(out)}`,
    alt: title || "Diagram",
  };
  if (width !== undefined && height !== undefined) {
    result.width = width;
    result.height = height;
  }
  return result;
}
