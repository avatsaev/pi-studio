import assert from "node:assert/strict";
import { test } from "node:test";
import {
  END,
  escapeMdx,
  extractNotes,
  isFragmentPath,
  MAINTENANCE,
  parseFragment,
  previousTag,
  renderFernPages,
  renderNotes,
  START,
} from "./changelog.mjs";

const fragment = (type, products, body) =>
  `---\ntype: ${type}\nproducts: ${products}\n---\n\n${body}\n`;

test("a fragment gives its type, products and body", () => {
  assert.deepEqual(parseFragment("fix-x.md", fragment("fixed", "desktop, daemon", "Fix x.")), {
    name: "fix-x.md",
    type: "fixed",
    products: ["desktop", "daemon"],
    body: "Fix x.",
  });
});

test("a fragment the notes could not render is refused, naming the file", () => {
  const cases = [
    ["Fix.md", fragment("fixed", "desktop", "x"), /lowercase/],
    ["a.md", "type: fixed\n\nx", /front matter/],
    ["a.md", fragment("bug", "desktop", "x"), /type 'bug'/],
    ["a.md", fragment("fixed", "web", "x"), /product 'web'/],
    ["a.md", fragment("fixed", "desktop, desktop", "x"), /twice/],
    ["a.md", "---\ntype: fixed\n---\nx", /'products' is missing/],
    ["a.md", "---\nproducts: desktop\n---\nx", /'type' is missing/],
    ["a.md", "---\ntype: fixed\nproducts: desktop\nscope: ui\n---\nx", /unknown key 'scope'/],
    ["a.md", fragment("fixed", "desktop", ""), /empty/],
    ["a.md", fragment("fixed", "desktop", "## Big\nx"), /heading/],
  ];
  for (const [name, text, why] of cases)
    assert.throws(
      () => parseFragment(name, text),
      (e) => why.test(e.message) && e.message.startsWith(`changes/${name}`),
    );
});

test("the README in changes/ and files elsewhere are not fragments", () => {
  assert.equal(isFragmentPath("changes/fix-x.md"), true);
  assert.equal(isFragmentPath("changes/README.md"), false);
  assert.equal(isFragmentPath("changes/old/fix-x.md"), false);
});

test("the notes keep a product's fragments only, grouped in type order", () => {
  const fragments = [
    parseFragment("a.md", fragment("fixed", "desktop", "Fix a.")),
    parseFragment("b.md", fragment("added", "daemon", "Add b.")),
    parseFragment("c.md", fragment("breaking", "desktop, daemon", "Break c.\n\nMore about c.")),
    parseFragment("d.md", fragment("added", "desktop", "Add d.")),
  ];
  assert.equal(
    renderNotes(fragments, "desktop"),
    `${START}\n## What's changed\n\n### Breaking changes\n\n- Break c.\n\n  More about c.\n\n` +
      `### Added\n\n- Add d.\n\n### Fixed\n\n- Fix a.\n${END}\n`,
  );
});

test("a release without fragments says so", () => {
  assert.match(renderNotes([], "daemon"), /Maintenance release: no user-visible changes\./);
});

test("the previous tag is the product's highest release below the version, compared as numbers", () => {
  const tags = [
    "desktop-v0.3.9",
    "desktop-v0.3.10",
    "desktop-v0.3.11",
    "desktop-updates",
    "daemon-v0.3.12",
    "desktop-v0.4.0-rc.1",
  ];
  assert.equal(previousTag(tags, "desktop", "0.3.11"), "desktop-v0.3.10");
  assert.equal(previousTag(tags, "desktop", "0.3.12"), "desktop-v0.3.11");
  assert.equal(previousTag(tags, "daemon", "0.3.13"), "daemon-v0.3.12");
  assert.equal(previousTag(tags, "daemon", "0.3.12"), undefined);
});

test("the notes are read back from a release body without the heading or what follows", () => {
  const body = `${renderNotes([parseFragment("a.md", fragment("fixed", "daemon", "Fix a."))], "daemon")}\nInstall it.\n`;
  assert.equal(extractNotes(body), "### Fixed\n\n- Fix a.");
  assert.equal(extractNotes("Installers for Linux."), undefined);
});

test("MDX escaping leaves code alone", () => {
  assert.equal(escapeMdx("Open <agentId> {x} `a<b>{c}`"), "Open &lt;agentId> \\{x\\} `a<b>{c}`");
  assert.equal(escapeMdx("```\n<x>{y}\n```\n<z>"), "```\n<x>{y}\n```\n&lt;z>");
});

const releaseBody = (text) =>
  `${START}\n## What's changed\n\n### Fixed\n\n- ${text}\n${END}\n\nInstallers.`;

test("the docs get one page per day, newest release first, skipping releases without notes", () => {
  const maintenance = `${START}\n## What's changed\n\n${MAINTENANCE}\n${END}\n`;
  const pages = renderFernPages([
    {
      tag_name: "daemon-v0.3.24",
      published_at: "2026-12-09T12:09:38Z",
      body: releaseBody("Fix d."),
      html_url: "u1",
    },
    {
      tag_name: "desktop-v0.3.24",
      published_at: "2026-12-09T12:08:13Z",
      body: releaseBody("Fix <a>."),
      html_url: "u2",
    },
    {
      tag_name: "desktop-v0.3.23",
      published_at: "2026-12-08T09:00:00Z",
      body: "Installers.",
      html_url: "u3",
    },
    {
      tag_name: "desktop-updates",
      published_at: "2026-12-09T13:00:00Z",
      body: releaseBody("x"),
      html_url: "u4",
    },
    {
      tag_name: "desktop-v0.3.22",
      published_at: "2026-12-07T09:00:00Z",
      body: maintenance,
      html_url: "u6",
    },
    {
      tag_name: "desktop-v0.3.25",
      published_at: null,
      draft: true,
      body: releaseBody("x"),
      html_url: "u5",
    },
  ]);
  assert.deepEqual([...pages.keys()], ["2026-12-09.mdx"]);
  assert.equal(
    pages.get("2026-12-09.mdx"),
    '---\ntags: ["daemon","desktop"]\n---\n\n' +
      "## Daemon and CLI 0.3.24\n<ChangelogTags>daemon</ChangelogTags>\n\n#### Fixed\n\n- Fix d.\n\n[Release page](u1)\n\n" +
      "## Pi Studio Desktop 0.3.24\n<ChangelogTags>desktop</ChangelogTags>\n\n#### Fixed\n\n- Fix &lt;a>.\n\n[Release page](u2)\n",
  );
});
