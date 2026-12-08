import { describe, expect, it } from "vitest";

import { prepareSvgImage, SVG_PALETTE, SVG_THEME_VARS } from "./svg-image.js";

const COLORS: Record<string, string> = Object.fromEntries(
  SVG_THEME_VARS.map((name, i) => [name, `#c${i}`]),
);

function run(source: string, colors: Record<string, string> = COLORS) {
  const r = prepareSvgImage(source, colors);
  if (!r.ok) throw new Error(r.error);
  return { ...r, svg: decodeURIComponent(r.src.slice(r.src.indexOf(",") + 1)) };
}

const wrap = (inner: string, attrs = 'viewBox="0 0 10 10"') =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${inner}</svg>`;

describe("prepareSvgImage substitution", () => {
  it("resolves every palette name, including --c1..--c6", () => {
    for (const [name, prop] of Object.entries(SVG_PALETTE)) {
      expect(run(wrap(`<rect fill="var(${name})"/>`)).svg).toContain(`fill="${COLORS[prop]}"`);
    }
    expect(Object.keys(SVG_PALETTE)).toEqual(expect.arrayContaining(["--c1", "--c6"]));
  });

  it("resolves --pi-color-* to itself", () => {
    const colors = { ...COLORS, "--pi-color-statusMerged": "#abc" };
    expect(run(wrap('<rect fill="var(--pi-color-statusMerged)"/>'), colors).svg).toContain("#abc");
  });

  it("uses the fallback for unknown names, substituting its own var() once", () => {
    expect(run(wrap('<rect fill="var(--nope, #123)"/>')).svg).toContain('fill="#123"');
    expect(run(wrap('<rect fill="var(--nope, var(--accent))"/>')).svg).toContain(
      `fill="${COLORS["--pi-color-accent"]}"`,
    );
    expect(run(wrap('<rect fill="var(--nope, var(--nope2, #456))"/>')).svg).toContain(
      'fill="#456"',
    );
  });

  it("unknown name without fallback becomes the foreground", () => {
    expect(run(wrap('<rect fill="var(--nope)"/>')).svg).toContain(
      `fill="${COLORS["--pi-color-foreground"]}"`,
    );
  });

  it("treats an empty resolved value as unknown", () => {
    const colors = { ...COLORS, "--pi-color-accent": "  " };
    expect(run(wrap('<rect fill="var(--accent, #789)"/>'), colors).svg).toContain('fill="#789"');
    expect(run(wrap('<rect fill="var(--accent)"/>'), colors).svg).toContain(
      `fill="${COLORS["--pi-color-foreground"]}"`,
    );
  });

  it('substitutes inside <style> and style=""', () => {
    const svg = run(
      wrap(
        '<style>.a{fill:var(--accent);stroke:var(--border)}</style><g style="fill: var(--muted)"/>',
      ),
    ).svg;
    expect(svg).toContain(
      `.a{fill:${COLORS["--pi-color-accent"]};stroke:${COLORS["--pi-color-border"]}}`,
    );
    expect(svg).toContain(`style="fill: ${COLORS["--pi-color-foregroundMuted"]}"`);
    expect(svg).not.toContain("var(");
  });
});

describe("prepareSvgImage root tag", () => {
  it("adds color so currentColor resolves to the foreground", () => {
    expect(run(wrap("<text/>")).svg).toContain(`color="${COLORS["--pi-color-foreground"]}"`);
  });

  it("adds xmlns only when missing", () => {
    expect(run('<svg viewBox="0 0 1 1"></svg>').svg).toContain(
      'xmlns="http://www.w3.org/2000/svg"',
    );
    const svg = run(wrap("")).svg;
    expect(svg.match(/xmlns=/g)).toHaveLength(1);
  });

  it("adds xmlns:xlink only when xlink: is used and it is missing", () => {
    expect(run(wrap('<use xlink:href="#a"/>')).svg).toContain(
      'xmlns:xlink="http://www.w3.org/1999/xlink"',
    );
    expect(run(wrap("<rect/>")).svg).not.toContain("xmlns:xlink");
    const present = run(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#a"/></svg>',
    ).svg;
    expect(present.match(/xmlns:xlink=/g)).toHaveLength(1);
  });

  it("leaves existing width/height/color/xmlns untouched", () => {
    const r = run('<svg xmlns="urn:x" width="50" color="red" viewBox="0 0 10 20"><rect/></svg>');
    expect(r.svg.match(/ width=/g)).toHaveLength(1);
    expect(r.svg).toContain('width="50"');
    expect(r.svg).toContain('color="red"');
    expect(r.svg).toContain('xmlns="urn:x"');
    expect(r.svg).not.toContain("height=");
    expect(r.width).toBeUndefined();
  });

  it("derives width/height from a viewBox with commas or extra spaces", () => {
    const a = run(wrap("", 'viewBox="0,0,120,60"'));
    expect([a.width, a.height]).toEqual([120, 60]);
    expect(a.svg).toContain('width="120" height="60"');
    const b = run(wrap("", 'viewBox="  0  0   300.5 , 40 "'));
    expect([b.width, b.height]).toEqual([300.5, 40]);
  });

  it("adds nothing for an unparseable viewBox", () => {
    for (const vb of ["0 0 abc 10", "0 0 10", "0 0 0 10", ""]) {
      const r = run(wrap("", `viewBox="${vb}"`));
      expect(r.width).toBeUndefined();
      expect(r.svg).not.toMatch(/ width=/);
    }
  });

  it("only edits the first <svg>", () => {
    const svg = run(wrap('<svg viewBox="0 0 1 1"/>')).svg;
    expect(svg.match(/color=/g)).toHaveLength(1);
  });
});

describe("prepareSvgImage alt and validation", () => {
  it("takes alt from the first <title>, trimmed, entities untouched", () => {
    expect(run(wrap("<title>\n  A &amp; B \n</title><title>x</title>")).alt).toBe("A &amp; B");
  });

  it("falls back to Diagram", () => {
    expect(run(wrap("<rect/>")).alt).toBe("Diagram");
    expect(run(wrap("<title>  </title>")).alt).toBe("Diagram");
  });

  it("rejects sources over 256 KiB of UTF-8", () => {
    const pad = (n: number) => wrap(`<!--${"é".repeat(n)}-->`);
    expect(prepareSvgImage(pad(131072), COLORS)).toEqual({ ok: false, error: "too_large" });
    expect(prepareSvgImage(pad(1000), COLORS).ok).toBe(true);
  });

  it("rejects plain text and HTML", () => {
    expect(prepareSvgImage("hello", COLORS)).toEqual({ ok: false, error: "not_svg" });
    expect(prepareSvgImage("<html><body><p>x</p></body></html>", COLORS)).toEqual({
      ok: false,
      error: "not_svg",
    });
  });

  it("accepts a prolog, comment and doctype before the root", () => {
    const src = `<?xml version="1.0"?>\n<!-- <svg fake> -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd">\n<svg viewBox="0 0 4 4"><title>T</title></svg>`;
    const r = run(src);
    expect(r.alt).toBe("T");
    expect(r.svg.startsWith("<?xml")).toBe(true);
    expect(r.svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(r.svg).toContain("<!-- <svg fake> -->");
  });

  it("round-trips: the decoded src is the substituted SVG", () => {
    const src =
      '<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5" color="red"><text fill="var(--fg)">é # %</text></svg>';
    const r = run(src);
    expect(r.src.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(r.svg).toBe(src.replace("var(--fg)", COLORS["--pi-color-foreground"] as string));
  });
});
