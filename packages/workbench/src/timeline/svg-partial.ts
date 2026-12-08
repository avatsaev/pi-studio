/**
 * Pure completion of an SVG the model is still writing (`StreamingSvgBlock`): the source so far,
 * cut where its last whole construct ends and with every open element closed, so the browser can
 * draw it at each step. Elements that entered since the previous frame get a marker attribute and
 * one injected rule fades them in: the image is replaced whole on every frame, so the page's CSS
 * cannot animate what is new inside it. See swe/features/svg-diagram-rendering.md § Live rendering.
 */

import { findRootTag, MAX_SVG_BYTES } from "./svg-image.js";

export interface PartialSvg {
  /** Well-formed SVG for the source up to `end`. */
  svg: string;
  /** Source offset the frame stops at; an element that starts at or after it is new to the next frame. */
  end: number;
}

/** How long a new element takes to fade in. */
const SVG_FADE_MS = 200;
/** Least time between two frames; longer than the fade, so a frame never cuts one short. */
export const SVG_FRAME_INTERVAL_MS = 300;

/** Marks an element that entered with this frame. */
const NEW_ATTR = "data-pi-new";
const FADE_STYLE = `<style>@keyframes pi-svg-in{from{opacity:0}}[${NEW_ATTR}]{animation:pi-svg-in ${SVG_FADE_MS}ms ease-out}</style>`;

/** Elements that draw nothing where they stand: neither they nor what they hold is faded. */
const UNPAINTED: Readonly<Record<string, true>> = {
  defs: true,
  style: true,
  title: true,
  desc: true,
  metadata: true,
  linearGradient: true,
  radialGradient: true,
  clipPath: true,
  mask: true,
  marker: true,
  pattern: true,
  symbol: true,
  filter: true,
};

const COMMENT = /<!--[\s\S]*?-->/y;
const CDATA = /<!\[CDATA\[[\s\S]*?\]\]>/y;
const INSTRUCTION = /<\?[\s\S]*?\?>/y;
const END_TAG = /<\/[^\s>]+\s*>/y;
/** A start tag whose closing `>` is outside every quoted attribute value: name, then attributes. */
const START_TAG = /<([^\s/>!?]+)((?:[^>"']|"[^"]*"|'[^']*')*)>/y;

/** Offset after `pattern` matched at `pos`, or -1. */
function matchEnd(pattern: RegExp, source: string, pos: number): number {
  pattern.lastIndex = pos;
  return pattern.test(source) ? pattern.lastIndex : -1;
}

/**
 * Completes `source`, or returns undefined until its root start tag has arrived. With `fadeFrom`
 * (the previous frame's `end`, 0 for the first frame), elements that start at or after it are
 * marked to fade in; without it the frame carries no marks, and a frame whose root has closed is
 * then the source text itself.
 */
export function completePartialSvg(source: string, fadeFrom?: number): PartialSvg | undefined {
  if (source.length > MAX_SVG_BYTES) return undefined;
  const root = findRootTag(source);
  if (!root) return undefined;
  START_TAG.lastIndex = root.index;
  const rootTag = START_TAG.exec(source);
  if (!rootTag) return undefined;

  const bodyStart = START_TAG.lastIndex;
  const open: string[] = [];
  /** Offsets, each just after a new element's name, where the marker goes. */
  const marks: number[] = [];
  /** Depth of the outermost open element that is new or unpainted, or -1: nothing inside it is marked. */
  let quietDepth = -1;
  let pos = bodyStart;
  if (!(rootTag[2] as string).endsWith("/")) open.push(rootTag[1] as string);

  while (open.length > 0 && pos < source.length) {
    if (source[pos] !== "<") {
      const lt = source.indexOf("<", pos);
      if (lt < 0) {
        // Trailing text is shown as it is written, up to a half-written entity.
        const amp = source.lastIndexOf("&");
        pos = amp >= pos && !source.includes(";", amp) ? amp : source.length;
        break;
      }
      pos = lt;
      continue;
    }
    let after = matchEnd(COMMENT, source, pos);
    if (after < 0) after = matchEnd(CDATA, source, pos);
    if (after < 0) after = matchEnd(INSTRUCTION, source, pos);
    if (after >= 0) {
      pos = after;
      continue;
    }
    after = matchEnd(END_TAG, source, pos);
    if (after >= 0) {
      open.pop();
      if (quietDepth === open.length) quietDepth = -1;
      pos = after;
      continue;
    }
    START_TAG.lastIndex = pos;
    const tag = START_TAG.exec(source);
    if (!tag) break; // half-written: the frame stops before it
    const name = tag[1] as string;
    const unpainted = Object.hasOwn(UNPAINTED, name);
    const isNew = fadeFrom !== undefined && pos >= fadeFrom && quietDepth < 0 && !unpainted;
    if (isNew) marks.push(pos + 1 + name.length);
    if (!(tag[2] as string).endsWith("/")) {
      if (quietDepth < 0 && (isNew || unpainted)) quietDepth = open.length;
      open.push(name);
    }
    pos = START_TAG.lastIndex;
  }

  // Whitespace between elements draws nothing: without it in `end`, indentation alone is no new frame.
  let end = pos;
  while (end > bodyStart && /\s/.test(source[end - 1] as string)) end--;

  let svg = source.slice(0, bodyStart);
  let from = bodyStart;
  if (marks.length > 0) svg += FADE_STYLE;
  for (const at of marks) {
    svg += `${source.slice(from, at)} ${NEW_ATTR}=""`;
    from = at;
  }
  svg += source.slice(from, end);
  for (let i = open.length - 1; i >= 0; i--) svg += `</${open[i]}>`;
  return { svg, end };
}
