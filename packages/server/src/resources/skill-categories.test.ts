import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  applyCategoryChanges,
  categoryOfSkill,
  categoryRule,
  categoryStates,
  planCategoryWrite,
  readCategoryManifest,
  reconcileCategoryRules,
  reconcileEntries,
  type CategoryManifest,
} from "./skill-categories.js";
import type { PiPackageSource } from "./toggle-patterns.js";

type Raw = Record<string, unknown>;

function validManifest(): Raw {
  return {
    catalog: 2,
    setup: "  Run the setup.  ",
    fields: [{ id: "ignored", folder: "anything" }],
    categories: [
      { id: "core", label: " Core ", folders: ["packs/core"], always: true },
      { id: "dynamics", label: "Dynamics", folders: ["packs/md", "packs/ff"], default: true },
      { id: "mc", label: "Monte Carlo", folders: ["packs/mc"] },
      { id: "later", label: "Later", folders: ["packs/later"] },
    ],
  };
}

/** A package root holding `package.json` declaring `declared` and, unless `manifest` is
 *  undefined, the manifest file (a string is written verbatim). */
function packageWith(
  manifest: Raw | string | undefined,
  declared: unknown = "catalog.json",
): string {
  const root = mkdtempSync(join(tmpdir(), "pi-studio-categories-"));
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ piStudio: { skillCategories: declared } }),
  );
  if (manifest !== undefined && typeof declared === "string" && !declared.startsWith("/")) {
    const path = join(root, declared);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, typeof manifest === "string" ? manifest : JSON.stringify(manifest));
  }
  return root;
}

function mutated(change: (m: Raw) => void): Raw {
  const m = validManifest();
  change(m);
  return m;
}

describe("readCategoryManifest", () => {
  it("reads a valid manifest in order, trimming labels and setup, ignoring a top-level fields key", async () => {
    const read = await readCategoryManifest(packageWith(validManifest()));
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    expect(read.manifest.setup).toBe("Run the setup.");
    expect(
      read.manifest.categories.map((c) => [c.id, c.label, c.folders, c.always, c.default]),
    ).toEqual([
      ["core", "Core", ["packs/core"], true, false],
      ["dynamics", "Dynamics", ["packs/md", "packs/ff"], false, true],
      ["mc", "Monte Carlo", ["packs/mc"], false, false],
      ["later", "Later", ["packs/later"], false, false],
    ]);
  });

  it("is `none` without package.json, without the piStudio key, or with a broken package.json", async () => {
    const root = mkdtempSync(join(tmpdir(), "pi-studio-categories-"));
    expect((await readCategoryManifest(root)).status).toBe("none");
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "x", pi: {} }));
    expect((await readCategoryManifest(root)).status).toBe("none");
    writeFileSync(join(root, "package.json"), "{");
    expect((await readCategoryManifest(root)).status).toBe("none");
  });

  it("accepts a manifest in a subfolder without setup", async () => {
    const read = await readCategoryManifest(
      packageWith(
        mutated((m) => delete m.setup),
        "meta/cat.json",
      ),
    );
    expect(read.status).toBe("ok");
    if (read.status === "ok") expect(read.manifest.setup).toBeUndefined();
  });

  it.each<[string, () => string]>([
    ["version 1", () => packageWith(mutated((m) => (m.catalog = 1)))],
    ["no version", () => packageWith(mutated((m) => delete m.catalog))],
    ["a missing file", () => packageWith(undefined)],
    ["a non-JSON file", () => packageWith("{nope")],
    ["an absolute path", () => packageWith(validManifest(), "/etc/catalog.json")],
    ["a path leaving the root", () => packageWith(validManifest(), "../catalog.json")],
    ["a non-string path", () => packageWith(validManifest(), 7)],
    [
      "a file over 64 KiB",
      () => packageWith(JSON.stringify({ ...validManifest(), pad: "x".repeat(70_000) })),
    ],
    ["no categories", () => packageWith(mutated((m) => (m.categories = [])))],
    [
      "33 categories",
      () =>
        packageWith(
          mutated(
            (m) =>
              (m.categories = Array.from({ length: 33 }, (_, i) => ({
                id: `c${i}`,
                label: "C",
                folders: [`p/c${i}`],
              }))),
          ),
        ),
    ],
    [
      "65 folders",
      () =>
        packageWith(
          mutated(
            (m) =>
              (m.categories = Array.from({ length: 5 }, (_, c) => ({
                id: `c${c}`,
                label: "C",
                folders: Array.from({ length: 13 }, (_unused, f) => `p/c${c}/f${f}`),
              }))),
          ),
        ),
    ],
    [
      "a category with 17 folders",
      () =>
        packageWith(
          mutated(
            (m) =>
              (m.categories = [
                { id: "a", label: "A", folders: Array.from({ length: 17 }, (_, i) => `p/f${i}`) },
              ]),
          ),
        ),
    ],
    [
      "a category without folders",
      () => packageWith(mutated((m) => (m.categories = [{ id: "a", label: "A", folders: [] }]))),
    ],
    [
      "a duplicate category id",
      () =>
        packageWith(
          mutated(
            (m) =>
              (m.categories = [
                { id: "a", label: "A", folders: ["x"] },
                { id: "a", label: "B", folders: ["y"] },
              ]),
          ),
        ),
    ],
    [
      "a bad category id",
      () =>
        packageWith(
          mutated((m) => (m.categories = [{ id: "Bad_Id", label: "A", folders: ["x"] }])),
        ),
    ],
    [
      "a blank label",
      () =>
        packageWith(mutated((m) => (m.categories = [{ id: "a", label: "  ", folders: ["x"] }]))),
    ],
    [
      "an 81-character label",
      () =>
        packageWith(
          mutated((m) => (m.categories = [{ id: "a", label: "x".repeat(81), folders: ["x"] }])),
        ),
    ],
    [
      "a non-boolean default",
      () =>
        packageWith(
          mutated(
            (m) => (m.categories = [{ id: "a", label: "A", folders: ["x"], default: "yes" }]),
          ),
        ),
    ],
    ["an empty setup", () => packageWith(mutated((m) => (m.setup = "   ")))],
    ["a 201-character setup", () => packageWith(mutated((m) => (m.setup = "x".repeat(201))))],
    ...[
      "/abs",
      "a/",
      "a/../b",
      "./a",
      "a//b",
      "a b",
      "packs/@(a|b)",
      "a/*",
      "a/?",
      "a/[x]",
      "a/{b}",
      "!a",
      "+a",
      "a\\b",
    ].map((folder): [string, () => string] => [
      `folder ${JSON.stringify(folder)}`,
      () =>
        packageWith(mutated((m) => (m.categories = [{ id: "a", label: "A", folders: [folder] }]))),
    ]),
    [
      "the same folder twice",
      () =>
        packageWith(
          mutated(
            (m) =>
              (m.categories = [
                { id: "a", label: "A", folders: ["x"] },
                { id: "b", label: "B", folders: ["x"] },
              ]),
          ),
        ),
    ],
    [
      "a folder inside another",
      () =>
        packageWith(
          mutated(
            (m) =>
              (m.categories = [
                { id: "a", label: "A", folders: ["packs"] },
                { id: "b", label: "B", folders: ["packs/b"] },
              ]),
          ),
        ),
    ],
  ])("is invalid for %s", async (_name, make) => {
    expect((await readCategoryManifest(make())).status).toBe("invalid");
  });

  it("follows a symlink inside the root and rejects one leaving it", async () => {
    const inside = packageWith(validManifest(), "real.json");
    writeFileSync(
      join(inside, "package.json"),
      JSON.stringify({ piStudio: { skillCategories: "link.json" } }),
    );
    symlinkSync(join(inside, "real.json"), join(inside, "link.json"));
    expect((await readCategoryManifest(inside)).status).toBe("ok");

    const elsewhere = mkdtempSync(join(tmpdir(), "pi-studio-categories-out-"));
    writeFileSync(join(elsewhere, "catalog.json"), JSON.stringify(validManifest()));
    const outside = packageWith(undefined);
    symlinkSync(join(elsewhere, "catalog.json"), join(outside, "catalog.json"));
    const read = await readCategoryManifest(outside);
    expect(read).toEqual({ status: "invalid", reason: "manifest path leaves the package root" });
  });
});

const MANIFEST: CategoryManifest = {
  categories: [
    { id: "core", label: "Core", folders: ["packs/core"], always: true, default: true },
    { id: "chem", label: "Chem", folders: ["packs/qc", "packs/dft"], always: false, default: true },
    { id: "md", label: "MD", folders: ["packs/md"], always: false, default: false },
    { id: "later", label: "Later", folders: ["packs/later"], always: false, default: false },
  ],
};
const QC = "!packs/qc/**";
const DFT = "!packs/dft/**";
const MD = "!packs/md/**";
const LATER = "!packs/later/**";

describe("categoryOfSkill", () => {
  it("matches a folder prefix at any depth, else undefined", () => {
    expect(categoryOfSkill("packs/qc/pack/skill/SKILL.md", MANIFEST)).toBe("chem");
    expect(categoryOfSkill("packs/dft/SKILL.md", MANIFEST)).toBe("chem");
    expect(categoryOfSkill("packs\\core\\a\\SKILL.md", MANIFEST)).toBe("core");
    expect(categoryOfSkill("packs/qcx/a/SKILL.md", MANIFEST)).toBeUndefined();
    expect(categoryOfSkill("other/a/SKILL.md", MANIFEST)).toBeUndefined();
  });
});

describe("categoryStates", () => {
  const skills = [{ category: "core" }, { category: "chem" }, { category: "chem" }, {}];

  it("is on without a filter, counting skills per category and 0 for an empty one", () => {
    expect(
      categoryStates(MANIFEST, undefined, skills).map((s) => [s.id, s.enabled, s.skillCount]),
    ).toEqual([
      ["core", true, 1],
      ["chem", true, 2],
      ["md", true, 0],
      ["later", true, 0],
    ]);
  });

  it("is off when any folder of the category has its exact rule; never for always; user globs ignored", () => {
    const states = categoryStates(
      MANIFEST,
      [DFT, "!packs/core/**", "!packs/md/**/*", "!packs/md"],
      skills,
    );
    expect(states.map((s) => [s.id, s.enabled])).toEqual([
      ["core", true],
      ["chem", false],
      ["md", true],
      ["later", true],
    ]);
  });

  it("builds the rule as !<folder>/**", () => {
    expect(categoryRule("packs/quantum-chemistry")).toBe("!packs/quantum-chemistry/**");
  });
});

describe("applyCategoryChanges", () => {
  it("off adds one rule per folder, upgrading a bare string, in manifest order", () => {
    expect(applyCategoryChanges("/p", MANIFEST, { md: false, chem: false })).toEqual({
      source: "/p",
      skills: [QC, DFT, MD],
    });
  });

  it("an empty category's switch still writes its rule (every category has a folder)", () => {
    expect(applyCategoryChanges("/p", MANIFEST, { later: false })).toEqual({
      source: "/p",
      skills: [LATER],
    });
  });

  it("off drops +p under an off folder, keeps -p and a +p elsewhere, and other patterns in place", () => {
    const entry = {
      source: "/p",
      skills: ["my/**", "+packs/qc/a/SKILL.md", "-packs/qc/b/SKILL.md", "+packs/qcx/SKILL.md", QC],
    };
    expect(applyCategoryChanges(entry, MANIFEST, { chem: false })).toEqual({
      source: "/p",
      skills: ["my/**", "-packs/qc/b/SKILL.md", "+packs/qcx/SKILL.md", QC, DFT],
    });
  });

  it("on removes the rules; an emptied filter is removed and a lone source collapses", () => {
    expect(
      applyCategoryChanges({ source: "/p", skills: ["a/**", QC, DFT, MD] }, MANIFEST, {
        chem: true,
      }),
    ).toEqual({ source: "/p", skills: ["a/**", MD] });
    expect(
      applyCategoryChanges({ source: "/p", skills: [QC, DFT] }, MANIFEST, { chem: true }),
    ).toBe("/p");
    expect(
      applyCategoryChanges({ source: "/p", skills: [MD], extensions: ["x"] }, MANIFEST, {
        md: true,
      }),
    ).toEqual({ source: "/p", extensions: ["x"] });
  });

  it("returns undefined when nothing moves, and completes a partial category not named", () => {
    expect(applyCategoryChanges("/p", MANIFEST, { md: true })).toBeUndefined();
    expect(
      applyCategoryChanges({ source: "/p", skills: [QC, DFT] }, MANIFEST, { chem: false }),
    ).toBeUndefined();
    expect(applyCategoryChanges({ source: "/p", skills: [QC] }, MANIFEST, {})).toEqual({
      source: "/p",
      skills: [QC, DFT],
    });
  });
});

describe("reconcileCategoryRules", () => {
  it("completes partial rules and drops +p under them, the same array when nothing moves", () => {
    expect(reconcileCategoryRules([QC, "+packs/dft/a/SKILL.md", "k"], MANIFEST)).toEqual([
      QC,
      "k",
      DFT,
    ]);
    const same = [QC, DFT, "+packs/md/a/SKILL.md"];
    expect(reconcileCategoryRules(same, MANIFEST)).toBe(same);
  });

  it("never touches an always category", () => {
    const skills = ["!packs/core/**", "+packs/core/a/SKILL.md"];
    expect(reconcileCategoryRules(skills, MANIFEST)).toBe(skills);
  });
});

describe("planCategoryWrite", () => {
  const off = { source: "/off", extensions: [], skills: [], prompts: [], themes: [] };
  const entries: PiPackageSource[] = ["/other", "/p", off];

  it("writes only the matching entry and keeps the array when nothing moves", () => {
    expect(planCategoryWrite(entries, "/p", MANIFEST, { md: false })).toEqual({
      entries: ["/other", { source: "/p", skills: [MD] }, off],
    });
    const plan = planCategoryWrite(entries, "/p", MANIFEST, { md: true });
    expect("entries" in plan && plan.entries).toBe(entries);
  });

  it("matches the source redacted", () => {
    const secret = ["https://user:tok@host/r.git"];
    expect(planCategoryWrite(secret, "https://host/r.git", MANIFEST, { md: false })).toEqual({
      entries: [{ source: "https://user:tok@host/r.git", skills: [MD] }],
    });
  });

  it("refuses in order: not_found, no_categories, invalid_category with the id, package_off", () => {
    expect(planCategoryWrite(entries, "/nope", MANIFEST, {})).toEqual({ error: "not_found" });
    expect(planCategoryWrite(entries, "/p", undefined, {})).toEqual({ error: "no_categories" });
    expect(planCategoryWrite(entries, "/p", MANIFEST, { md: true, nope: false })).toEqual({
      error: "invalid_category",
      message: "unknown category nope",
    });
    expect(planCategoryWrite(entries, "/p", MANIFEST, { core: false })).toEqual({
      error: "invalid_category",
      message: "category core is always on",
    });
    expect(planCategoryWrite(entries, "/off", MANIFEST, { md: false })).toEqual({
      error: "package_off",
    });
  });
});

describe("reconcileEntries", () => {
  it("completes off categories of object entries with a manifest; skips bare, off and unknown ones", () => {
    const off = { source: "/off", extensions: [], skills: [], prompts: [], themes: [] };
    const partial = { source: "/p", skills: [QC], extensions: ["e"] };
    const entries: PiPackageSource[] = [
      "/bare",
      off,
      partial,
      { source: "/unknown", skills: [QC] },
    ];
    const manifestOf = (source: string): CategoryManifest | undefined =>
      source === "/unknown" ? undefined : MANIFEST;
    expect(reconcileEntries(entries, manifestOf)).toEqual([
      "/bare",
      off,
      { source: "/p", skills: [QC, DFT], extensions: ["e"] },
      { source: "/unknown", skills: [QC] },
    ]);
  });

  it("returns the input array when nothing changes", () => {
    const entries: PiPackageSource[] = [{ source: "/p", skills: [QC, DFT] }];
    expect(reconcileEntries(entries, () => MANIFEST)).toBe(entries);
  });
});
