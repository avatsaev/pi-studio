import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openPiResources } from "./pi-sdk.js";
import { applyPackageToggle, type PiPackageSource } from "./toggle-patterns.js";

/**
 * The Pi filter behaviour the skill-category storage relies on (swe/features/skill-categories.md § Ground truth,
 * proofs P1-P6 and P8): a fixture package shaped like pi-molagent, listed as a local package entry of a temporary
 * agent folder, resolved by Pi's own `DefaultPackageManager`. Nothing here touches ~/.pi or ~/.pi-studio.
 * P7 (`pi install` / `pi update --extensions` keep an object entry's `skills` array) is not a unit test: it needs
 * the Pi CLI process.
 */

const ONE = "packs/a/one/SKILL.md";
const TWO = "packs/a/p/two/SKILL.md";
const THREE = "packs/a/p/q/three/SKILL.md";
const SIBLING_PREFIX = "packs/ab/p/q/sibling/SKILL.md";
const OTHER_B = "packs/b/p/q/other/SKILL.md";
const CORE = "packs/core/p/q/core-skill/SKILL.md";
const ALL = [ONE, TWO, THREE, SIBLING_PREFIX, OTHER_B, CORE];
const EXTENSION = "ext/index.ts";

let root: string;
let pkgRoot: string;
let agentDir: string;
let cwd: string;

function writeSkill(rel: string): void {
  const path = join(pkgRoot, rel);
  mkdirSync(dirname(path), { recursive: true });
  const name = dirname(rel).split("/").pop()!;
  writeFileSync(
    path,
    `---\nname: ${name}\ndescription: Fixture skill ${name}.\n---\n\n# ${name}\n`,
  );
}

/** Write the agent folder's settings with one local package entry carrying `skills` (absent: a bare string). */
function writeSettings(skills?: string[]): void {
  const entry: PiPackageSource = skills === undefined ? pkgRoot : { source: pkgRoot, skills };
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ packages: [entry] }, null, 2));
}

interface Listing {
  /** `SKILL.md` path relative to the package root -> enabled, for every skill the package lists. */
  skills: Map<string, boolean>;
  /** Extension file path relative to the package root -> enabled. */
  extensions: Map<string, boolean>;
}

async function list(): Promise<Listing> {
  const { packages } = await openPiResources(agentDir, cwd);
  const resolved = await packages.resolve();
  const rel = (path: string): string => relative(pkgRoot, path).split("\\").join("/");
  const fromPackage = (items: typeof resolved.skills): Map<string, boolean> =>
    new Map(
      items.filter((r) => r.metadata.source === pkgRoot).map((r) => [rel(r.path), r.enabled]),
    );
  return { skills: fromPackage(resolved.skills), extensions: fromPackage(resolved.extensions) };
}

function enabledSkills(listing: Listing): string[] {
  return [...listing.skills].filter(([, on]) => on).map(([rel]) => rel);
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "category-filters-")));
  pkgRoot = join(root, "pkg");
  agentDir = join(root, "agent");
  cwd = join(root, "cwd");
  for (const dir of [pkgRoot, agentDir, cwd]) mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(pkgRoot, "package.json"),
    JSON.stringify({
      name: "fixture-pack",
      version: "1.0.0",
      pi: { skills: ["./packs"], extensions: [`./${EXTENSION}`] },
    }),
  );
  mkdirSync(join(pkgRoot, "ext"), { recursive: true });
  writeFileSync(join(pkgRoot, EXTENSION), "export default function () {}\n");
  for (const rel of ALL) writeSkill(rel);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("Pi package skill filter with folder rules (skill-categories P1-P6, P8)", () => {
  it("lists every fixture skill enabled when the entry carries no filter", async () => {
    writeSettings();
    const listing = await list();
    expect([...listing.skills.keys()].toSorted()).toEqual(ALL.toSorted());
    expect(enabledSkills(listing).toSorted()).toEqual(ALL.toSorted());
  });

  it("P1: !<folder>/** excludes skills one, two and three levels below the folder, and nothing else", async () => {
    writeSettings(["!packs/a/**"]);
    const listing = await list();
    expect(listing.skills.get(ONE)).toBe(false);
    expect(listing.skills.get(TWO)).toBe(false);
    expect(listing.skills.get(THREE)).toBe(false);
    // `packs/ab` shares a name prefix with `packs/a` and must stay on
    expect(enabledSkills(listing).toSorted()).toEqual([SIBLING_PREFIX, OTHER_B, CORE].toSorted());
  });

  it("P2: +<rel> re-includes a skill that !<folder>/** excluded", async () => {
    writeSettings(["!packs/a/**", `+${TWO}`]);
    const listing = await list();
    expect(listing.skills.get(TWO)).toBe(true);
    expect(listing.skills.get(ONE)).toBe(false);
    expect(listing.skills.get(THREE)).toBe(false);
  });

  it("P3: -<rel> excludes a skill whatever + and ! say", async () => {
    // `-` wins over `+`, whichever comes first in the array
    writeSettings([`+${TWO}`, `-${TWO}`]);
    expect((await list()).skills.get(TWO)).toBe(false);
    writeSettings([`-${TWO}`, `+${TWO}`]);
    expect((await list()).skills.get(TWO)).toBe(false);
    // and over the absence of any exclusion
    writeSettings([`-${OTHER_B}`]);
    const listing = await list();
    expect(listing.skills.get(OTHER_B)).toBe(false);
    expect(listing.skills.get(CORE)).toBe(true);
    // and with `!` and `+` both present
    writeSettings(["!packs/a/**", `+${THREE}`, `-${THREE}`]);
    expect((await list()).skills.get(THREE)).toBe(false);
  });

  it("P4: a rule for a missing folder changes nothing; a skill created there afterwards is excluded", async () => {
    writeSettings(["!packs/later/**"]);
    const before = await list();
    expect(enabledSkills(before).toSorted()).toEqual(ALL.toSorted());
    const created = "packs/later/p/q/new-skill/SKILL.md";
    writeSkill(created);
    const after = await list();
    expect(after.skills.get(created)).toBe(false);
    expect(enabledSkills(after).toSorted()).toEqual(ALL.toSorted());
  });

  it("P5: skills: [] excludes every skill of the package", async () => {
    writeSettings([]);
    const listing = await list();
    expect([...listing.skills.keys()].toSorted()).toEqual(ALL.toSorted());
    expect(enabledSkills(listing)).toEqual([]);
  });

  it("P6: the package's extension still loads with a skills filter", async () => {
    for (const skills of [["!packs/a/**"], []]) {
      writeSettings(skills);
      const listing = await list();
      expect([...listing.extensions]).toEqual([[EXTENSION, true]]);
    }
  });

  it("P8: applyPackageToggle on another skill keeps the ! rule in place and in order", async () => {
    const rules = ["!packs/a/**", "!packs/b/**"];
    const start: PiPackageSource[] = [{ source: pkgRoot, skills: [...rules, `-${CORE}`] }];

    // toggling a skill under no rule's folder: appended, the rules are untouched and first
    const off = applyPackageToggle(start, pkgRoot, SIBLING_PREFIX, false);
    expect(off).toEqual([
      { source: pkgRoot, skills: [...rules, `-${CORE}`, `-${SIBLING_PREFIX}`] },
    ]);

    // toggling an existing per-skill entry replaces only that entry
    const on = applyPackageToggle(off, pkgRoot, CORE, true);
    expect(on).toEqual([{ source: pkgRoot, skills: [...rules, `-${SIBLING_PREFIX}`, `+${CORE}`] }]);

    // a toggle on a skill whose pattern is not a rule's stripped text never matches a rule (`packs/a/**`)
    const inside = applyPackageToggle(start, pkgRoot, ONE, false);
    expect(inside).toEqual([{ source: pkgRoot, skills: [...rules, `-${CORE}`, `-${ONE}`] }]);

    // and the written array filters as expected through Pi
    writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ packages: off }, null, 2));
    const listing = await list();
    expect(listing.skills.get(ONE)).toBe(false);
    expect(listing.skills.get(OTHER_B)).toBe(false);
    expect(listing.skills.get(CORE)).toBe(false);
    expect(listing.skills.get(SIBLING_PREFIX)).toBe(false);
    expect(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")).packages).toEqual(off);
  });
});
