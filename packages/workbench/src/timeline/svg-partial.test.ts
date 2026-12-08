import { describe, expect, it } from "vitest";

import { completePartialSvg } from "./svg-partial.js";

const ROOT = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">';
const MARK = ' data-pi-new=""';

/** The completed text of a prefix, without fade marks. */
function complete(source: string): string | undefined {
  return completePartialSvg(source)?.svg;
}

/** Every frame of `source` arriving one character at a time, each fading from the one before. */
function streamFrames(source: string): string[] {
  const frames: string[] = [];
  let end: number | undefined;
  for (let length = 1; length <= source.length; length++) {
    const frame = completePartialSvg(source.slice(0, length), end ?? 0);
    if (!frame || frame.end === end) continue;
    end = frame.end;
    frames.push(frame.svg);
  }
  return frames;
}

describe("completePartialSvg completion", () => {
  it("has nothing to show until the root start tag has arrived", () => {
    expect(complete("")).toBeUndefined();
    expect(complete("<sv")).toBeUndefined();
    expect(complete('<svg viewBox="0 0 10')).toBeUndefined();
    expect(complete('<?xml version="1.0"?>\n<!-- a > b -->\n<svg viewBox="0 0 10 10"')).toBe(
      undefined,
    );
    expect(complete("<div>not an svg</div>")).toBeUndefined();
  });

  it("closes the root as soon as its start tag is whole, keeping what precedes it", () => {
    expect(complete(ROOT)).toBe(`${ROOT}</svg>`);
    const prolog = '<?xml version="1.0"?>\n<!-- note -->\n';
    expect(complete(`${prolog}${ROOT}`)).toBe(`${prolog}${ROOT}</svg>`);
  });

  it("drops a half-written tag and closes every open element, innermost first", () => {
    expect(complete(`${ROOT}<g fill="red"><rect width="4" height="4"/><text x="1`)).toBe(
      `${ROOT}<g fill="red"><rect width="4" height="4"/></g></svg>`,
    );
    expect(complete(`${ROOT}<g><g><circle r="1"/></g><pa`)).toBe(
      `${ROOT}<g><g><circle r="1"/></g></g></svg>`,
    );
    expect(complete(`${ROOT}<g><rect/></`)).toBe(`${ROOT}<g><rect/></g></svg>`);
  });

  it("does not take a `>` inside a quoted attribute value for the end of the tag", () => {
    expect(complete(`${ROOT}<rect/><text data-note="a > b`)).toBe(`${ROOT}<rect/></svg>`);
    expect(complete(`${ROOT}<text data-note='a > b' x="1">hi`)).toBe(
      `${ROOT}<text data-note='a > b' x="1">hi</text></svg>`,
    );
  });

  it("shows text as it is written, without a half-written entity or trailing whitespace", () => {
    expect(complete(`${ROOT}<text>Sign in`)).toBe(`${ROOT}<text>Sign in</text></svg>`);
    expect(complete(`${ROOT}<text>Terms &am`)).toBe(`${ROOT}<text>Terms</text></svg>`);
    expect(complete(`${ROOT}<text>Terms &amp; con`)).toBe(
      `${ROOT}<text>Terms &amp; con</text></svg>`,
    );
    expect(complete(`${ROOT}<rect/>\n  `)).toBe(`${ROOT}<rect/></svg>`);
  });

  it("stops before an unfinished comment, CDATA section or processing instruction", () => {
    expect(complete(`${ROOT}<rect/><!-- <circle/> --`)).toBe(`${ROOT}<rect/></svg>`);
    expect(complete(`${ROOT}<style><![CDATA[ .a > .b { fill: red }`)).toBe(
      `${ROOT}<style></style></svg>`,
    );
    expect(complete(`${ROOT}<rect/><?pi a > b`)).toBe(`${ROOT}<rect/></svg>`);
    const done = `${ROOT}<!-- <g> --><style><![CDATA[ a > b {} ]]></style><rect/>`;
    expect(complete(done)).toBe(`${done}</svg>`);
  });

  it("returns a finished SVG as written and ignores what follows the root", () => {
    const whole = `<!-- c -->\n${ROOT}\n  <g><rect/></g>\n</svg>`;
    expect(completePartialSvg(whole)).toEqual({ svg: whole, end: whole.length });
    expect(completePartialSvg(`${whole}\n\`\``)).toEqual({ svg: whole, end: whole.length });
    expect(complete('<svg viewBox="0 0 1 1"/><rect/>')).toBe('<svg viewBox="0 0 1 1"/>');
  });

  it("reports the same end whether or not the indentation of the next element has arrived", () => {
    const a = completePartialSvg(`${ROOT}\n  <rect/>`);
    const b = completePartialSvg(`${ROOT}\n  <rect/>\n  `);
    const c = completePartialSvg(`${ROOT}\n  <rect/>\n  <circ`);
    expect(a?.end).toBe(`${ROOT}\n  <rect/>`.length);
    expect(b?.end).toBe(a?.end);
    expect(c?.end).toBe(a?.end);
  });

  it("gives up on a source over the size cap", () => {
    expect(complete(`${ROOT}<text>${"x".repeat(256 * 1024)}`)).toBeUndefined();
  });
});

describe("completePartialSvg fade marks", () => {
  it("marks nothing and injects no style without fadeFrom", () => {
    const svg = complete(`${ROOT}<rect/><g><circle/>`);
    expect(svg).not.toContain("data-pi-new");
    expect(svg).not.toContain("<style>");
  });

  it("marks the elements that start at or after fadeFrom, never the root", () => {
    const source = `${ROOT}<rect/><circle r="1"/><path d="M0 0"/>`;
    const first = completePartialSvg(`${ROOT}<rect/><circ`, 0);
    expect(first?.svg).toContain(`<rect${MARK}/>`);
    expect(first?.svg).not.toContain(`<svg${MARK}`);
    const second = completePartialSvg(source, first?.end);
    expect(second?.svg).toContain("<rect/>");
    expect(second?.svg).toContain(`<circle${MARK} r="1"/>`);
    expect(second?.svg).toContain(`<path${MARK} d="M0 0"/>`);
  });

  it("puts the fade rule right after the root start tag, only when something is marked", () => {
    const marked = completePartialSvg(`${ROOT}<rect/>`, 0)?.svg ?? "";
    expect(marked.startsWith(`${ROOT}<style>@keyframes `)).toBe(true);
    expect(marked).toContain("[data-pi-new]{animation:");
    const settled = completePartialSvg(`${ROOT}<rect/>`, `${ROOT}<rect/>`.length);
    expect(settled?.svg).toBe(`${ROOT}<rect/></svg>`);
  });

  it("marks a new group once, not the elements inside it", () => {
    const svg = completePartialSvg(`${ROOT}<g><rect/><g><circle/></g></g><path/>`, 0)?.svg;
    expect(svg).toContain(`<g${MARK}><rect/><g><circle/></g></g><path${MARK}/>`);
  });

  it("marks what is added later to a group that is already shown", () => {
    const shown = completePartialSvg(`${ROOT}<g><rect/>`, 0);
    const svg = completePartialSvg(`${ROOT}<g><rect/><circle/>`, shown?.end)?.svg;
    expect(svg).toContain(`</style><g><rect/><circle${MARK}/></g></svg>`);
  });

  it("leaves definitions, styles and titles unmarked, with everything inside them", () => {
    const svg = completePartialSvg(
      `${ROOT}<title>T</title><defs><marker id="a"><path/></marker></defs><style>.a{}</style><rect/>`,
      0,
    )?.svg;
    expect(svg?.match(/data-pi-new/g)).toHaveLength(2); // the rule's selector and <rect>
    expect(svg).toContain(`<rect${MARK}/>`);
  });

  it("streamed a character at a time, every frame is whole and every element fades in once", () => {
    const source = `${ROOT}
  <defs><marker id="arrow" viewBox="0 0 4 4"><path d="M0 0L4 2L0 4z"/></marker></defs>
  <!-- card -->
  <g id="card" data-note="a > b">
    <rect id="frame" width="8" height="6" fill="none" stroke="var(--border)"/>
    <text id="label" x="1" y="2">Terms &amp; conditions</text>
  </g>
  <line id="link" x1="0" y1="9" x2="9" y2="9" marker-end="url(#arrow)"/>
</svg>`;
    const frames = streamFrames(source);
    expect(frames.length).toBeGreaterThan(5);
    for (const frame of frames) {
      // A whole document is its own completion: nothing left open, nothing cut.
      expect(completePartialSvg(frame)).toEqual({ svg: frame, end: frame.length });
    }
    for (const id of ["card", "link"]) {
      expect(frames.filter((frame) => frame.includes(`${MARK} id="${id}"`))).toHaveLength(1);
    }
    // Inside a group that was already on screen, its children are the new elements.
    for (const id of ["frame", "label"]) {
      expect(frames.filter((frame) => frame.includes(`${MARK} id="${id}"`))).toHaveLength(1);
    }
    expect(frames.some((frame) => frame.includes(`marker${MARK}`))).toBe(false);
    expect(completePartialSvg(source)).toEqual({ svg: source, end: source.length });
  });
});
