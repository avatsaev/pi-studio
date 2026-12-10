#!/usr/bin/env node
// The changelog: one fragment file per user-visible change in `changes/` (format in
// changes/README.md), written in the pull request that makes the change. Nothing is committed back
// at release time: a release's notes are the fragments added between the product's previous release
// tag and the commit released (tested by `changelog-test.mjs`).
//
//   check --base <ref> [--allow-none]           every fragment parses, and the change adds one (CI:
//                                               changelog.yml; `--allow-none` = label `no-changelog`)
//   notes --product <p> --version <v> --to <ref> the release body's "What's changed" section, on
//                                               stdout (desktop-release.yml, daemon-binaries.yml)
//   fern --out <dir> [--repo <owner/name>]      the docs' changelog pages from the published GitHub
//                                               releases (`npm run docs:changelog`, needs `gh`)

import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { compare, PLAIN_VERSION } from "./version.mjs";

/** The products a fragment can name; each is released under the tag `<product>-v<version>`. */
export const PRODUCTS = {
  desktop: "Pi Studio Desktop",
  daemon: "Daemon and CLI",
};

/** Fragment types, in the order their sections appear in the notes. */
export const TYPES = {
  breaking: "Breaking changes",
  added: "Added",
  changed: "Changed",
  fixed: "Fixed",
  removed: "Removed",
};

export const FRAGMENT_DIR = "changes";
const FRAGMENT_NAME = /^[a-z0-9][a-z0-9-]*\.md$/;
export const START = "<!-- changes:start -->";
export const END = "<!-- changes:end -->";
export const MAINTENANCE = "Maintenance release: no user-visible changes.";

/** Whether `path` (repository-relative) is a fragment file; `changes/README.md` is not. */
export function isFragmentPath(path) {
  const parts = path.split("/");
  return parts.length === 2 && parts[0] === FRAGMENT_DIR && parts[1] !== "README.md";
}

/**
 * `{name, type, products, body}` of the fragment `name` (its file name). Throws, naming the file,
 * on anything the notes could not render: a bad name, missing or unknown keys, an unknown type or
 * product, an empty body, a heading in the body (it is rendered inside a list).
 */
export function parseFragment(name, text) {
  const fail = (why) => {
    throw new Error(`${FRAGMENT_DIR}/${name}: ${why} (format: ${FRAGMENT_DIR}/README.md)`);
  };
  if (!FRAGMENT_NAME.test(name))
    fail("the name must be lowercase letters, digits and dashes, ending in .md");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  if (!match) fail("it must start with a front matter block between two '---' lines");
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const field = /^([a-z]+):\s*(.*)$/.exec(line);
    if (!field) fail(`'${line}' is not 'key: value'`);
    if (field[1] !== "type" && field[1] !== "products") fail(`unknown key '${field[1]}'`);
    if (field[1] in fields) fail(`'${field[1]}' is given twice`);
    fields[field[1]] = field[2].trim();
  }
  const type = fields.type;
  if (type === undefined) fail("'type' is missing");
  if (!(type in TYPES)) fail(`type '${type}' is not one of ${Object.keys(TYPES).join(", ")}`);
  if (fields.products === undefined) fail("'products' is missing");
  const products = fields.products.split(",").map((p) => p.trim());
  for (const product of products)
    if (!(product in PRODUCTS))
      fail(`product '${product}' is not one of ${Object.keys(PRODUCTS).join(", ")}`);
  if (new Set(products).size !== products.length) fail("a product is named twice");
  const body = match[2].trim();
  if (body === "") fail("the description is empty");
  if (/^#/m.test(body)) fail("the description must not hold a heading");
  return { name, type, products, body };
}

/** A fragment's body as one list item: the first line after `- `, the rest indented under it. */
function listItem(body) {
  return body
    .split(/\r?\n/)
    .map((line, i) => (i === 0 ? `- ${line}` : line.trim() === "" ? "" : `  ${line}`))
    .join("\n");
}

/**
 * The "What's changed" section of `product`'s release from `fragments`, between the markers the
 * docs' changelog reads. Sections follow `TYPES`; entries keep the order given.
 */
export function renderNotes(fragments, product) {
  const mine = fragments.filter((f) => f.products.includes(product));
  const sections = Object.entries(TYPES)
    .map(([type, title]) => {
      const entries = mine.filter((f) => f.type === type);
      return entries.length === 0
        ? ""
        : `### ${title}\n\n${entries.map((f) => listItem(f.body)).join("\n")}`;
    })
    .filter((s) => s !== "");
  const content = sections.length === 0 ? MAINTENANCE : sections.join("\n\n");
  return `${START}\n## What's changed\n\n${content}\n${END}\n`;
}

/** The tag of `product`'s release just below `version`, from all of the repository's `tags`, or `undefined`. */
export function previousTag(tags, product, version) {
  const prefix = `${product}-v`;
  return tags
    .filter((t) => t.startsWith(prefix) && PLAIN_VERSION.test(t.slice(prefix.length)))
    .map((t) => t.slice(prefix.length))
    .filter((v) => compare(v, version) < 0)
    .toSorted((a, b) => compare(b, a))
    .map((v) => `${prefix}${v}`)[0];
}

/** The part of a release body between the markers, without its "What's changed" heading, or `undefined`. */
export function extractNotes(body) {
  const start = body.indexOf(START);
  const end = body.indexOf(END);
  if (start === -1 || end < start) return undefined;
  return body
    .slice(start + START.length, end)
    .replace(/^\s*## What's changed\s*/, "")
    .trim();
}

/** `text` made safe for MDX: `<`, `{` and `}` escaped outside code spans and fenced blocks. */
export function escapeMdx(text) {
  let fenced = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*```/.test(line)) {
        fenced = !fenced;
        return line;
      }
      if (fenced) return line;
      return line
        .split(/(`+[^`]*`+)/)
        .map((part, i) =>
          i % 2 === 1 ? part : part.replace(/</g, "&lt;").replace(/[{}]/g, (c) => `\\${c}`),
        )
        .join("");
    })
    .join("\n");
}

/**
 * The docs' changelog pages: file name (`YYYY-MM-DD.mdx`) → content, one page per day, newest
 * release first within a day. `releases` are GitHub releases (`tag_name`, `published_at`, `body`,
 * `html_url`, `draft`); only published `<product>-v<version>` releases with notes count, and a
 * maintenance release (no user-visible change) is left out.
 */
export function renderFernPages(releases) {
  const days = new Map();
  for (const release of releases) {
    if (release.draft || !release.published_at) continue;
    const tag = /^([a-z]+)-v(\d+\.\d+\.\d+)$/.exec(release.tag_name);
    if (!tag || !(tag[1] in PRODUCTS)) continue;
    const notes = extractNotes(release.body ?? "");
    if (notes === undefined || notes === MAINTENANCE) continue;
    const day = release.published_at.slice(0, 10);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push({
      product: tag[1],
      version: tag[2],
      at: release.published_at,
      notes,
      url: release.html_url,
    });
  }
  const pages = new Map();
  for (const [day, entries] of days) {
    entries.sort((a, b) => b.at.localeCompare(a.at));
    const tags = [...new Set(entries.map((e) => e.product))].toSorted();
    const sections = entries.map(
      (e) =>
        `## ${PRODUCTS[e.product]} ${e.version}\n<ChangelogTags>${e.product}</ChangelogTags>\n\n` +
        `${escapeMdx(e.notes.replace(/^### /gm, "#### "))}\n\n[Release page](${e.url})`,
    );
    pages.set(
      `${day}.mdx`,
      `---\ntags: ${JSON.stringify(tags)}\n---\n\n${sections.join("\n\n")}\n`,
    );
  }
  return pages;
}

// ---------------------------------------------------------------------------------------------- CLI

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

const lines = (text) => text.split("\n").filter((l) => l !== "");

/** The fragments added between `from` (exclusive; `undefined` = the beginning) and `to`, read at `to`. */
function fragmentsAdded(from, to) {
  const paths =
    from === undefined
      ? lines(git("ls-tree", "-r", "--name-only", to, "--", FRAGMENT_DIR))
      : lines(
          git(
            "diff",
            "--name-only",
            "--no-renames",
            "--diff-filter=A",
            from,
            to,
            "--",
            FRAGMENT_DIR,
          ),
        );
  return paths
    .filter(isFragmentPath)
    .map((path) => parseFragment(path.split("/")[1], git("show", `${to}:${path}`)));
}

function options(args, known) {
  const out = {};
  for (let i = 0; i < args.length; i += 1) {
    const key = args[i].replace(/^--/, "");
    if (!known.includes(key)) throw new Error(`unknown option ${args[i]}`);
    if (key === "allow-none") out[key] = true;
    else out[key] = args[(i += 1)];
  }
  return out;
}

function check({ base, "allow-none": allowNone }) {
  if (!base) throw new Error("check needs --base <ref>");
  const names = readdirSync(FRAGMENT_DIR).filter((n) => n !== "README.md");
  for (const name of names) parseFragment(name, readFileSync(join(FRAGMENT_DIR, name), "utf8"));
  const added = fragmentsAdded(git("merge-base", base, "HEAD").trim(), "HEAD");
  if (added.length > 0) {
    console.log(`${added.length} changelog fragment(s): ${added.map((f) => f.name).join(", ")}`);
  } else if (allowNone) {
    console.log("no changelog fragment (label no-changelog)");
  } else {
    throw new Error(
      `this change adds no file to ${FRAGMENT_DIR}/. Describe each user-visible change in one ` +
        `(format: ${FRAGMENT_DIR}/README.md), or label the pull request no-changelog when nothing a user sees changes.`,
    );
  }
}

function printNotes({ product, version, to }) {
  if (!(product in PRODUCTS))
    throw new Error(`--product must be one of ${Object.keys(PRODUCTS).join(", ")}`);
  if (!version || !to) throw new Error("notes needs --version and --to");
  const from = previousTag(lines(git("tag", "-l")), product, version);
  process.stdout.write(renderNotes(fragmentsAdded(from, to), product));
}

function fern({ out, repo }) {
  if (!out) throw new Error("fern needs --out <dir>");
  const target = repo ?? "{owner}/{repo}";
  const pages = JSON.parse(
    execFileSync("gh", ["api", "--paginate", "--slurp", `repos/${target}/releases?per_page=100`], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    }),
  );
  const rendered = renderFernPages(pages.flat());
  mkdirSync(out, { recursive: true });
  for (const name of readdirSync(out))
    if (/^\d{4}-\d{2}-\d{2}\.mdx$/.test(name) && !rendered.has(name)) rmSync(join(out, name));
  for (const [name, content] of rendered) writeFileSync(join(out, name), content);
  console.log(`${rendered.size} changelog page(s) in ${out}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === "check") check(options(args, ["base", "allow-none"]));
    else if (command === "notes") printNotes(options(args, ["product", "version", "to"]));
    else if (command === "fern") fern(options(args, ["out", "repo"]));
    else
      throw new Error(
        "usage: changelog.mjs check|notes|fern [options] (see the head of this file)",
      );
  } catch (error) {
    console.error(`changelog: ${error.message}`);
    process.exit(1);
  }
}
