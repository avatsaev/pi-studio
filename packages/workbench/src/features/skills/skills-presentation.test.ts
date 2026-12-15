import { describe, expect, it } from "vitest";
import {
  detectSkillSource,
  type PiPackageInfo,
  type PreviewSkill,
  type SkillInfo,
  type SkillsInstallResponse,
} from "@av-pi-studio/protocol";
import {
  buildPickRows,
  buildSkillGroups,
  canAdvanceFromSource,
  asListDocument,
  hasItemResults,
  detectedSourceLabel,
  hasNoPickedSkills,
  installDialogStep,
  isPackageSourceKind,
  packageHeaderBadges,
  pickedSkillsNeedReplace,
  resolvePickedSkillNames,
  skillErrorMessage,
  skillRemoveConfirmText,
  updateAllTargetLabel,
} from "./skills-presentation.js";

function skill(overrides: Partial<SkillInfo> & Pick<SkillInfo, "name" | "path">): SkillInfo {
  return {
    enabled: true,
    origin: "agent_dir",
    originLabel: "Pi skills",
    removable: true,
    ...overrides,
  };
}

function pkg(overrides: Partial<PiPackageInfo> & Pick<PiPackageInfo, "source">): PiPackageInfo {
  return {
    kind: "npm",
    identity: overrides.source,
    pinned: false,
    curated: false,
    filtered: true,
    skillCount: 1,
    enabled: true,
    resources: { extensions: 0, skills: 1, prompts: 0, themes: 0 },
    ...overrides,
  };
}

describe("buildSkillGroups", () => {
  it("orders groups: Pi skills, Agent Skills, one per package (packages[] order), Skill paths", () => {
    const skills: SkillInfo[] = [
      skill({
        name: "c",
        path: "/settings/c",
        origin: "settings_path",
        originLabel: "Skill paths",
      }),
      skill({
        name: "b",
        path: "/pkg/b",
        origin: "package",
        originLabel: "pkg",
        packageSource: "npm:foo",
      }),
      skill({ name: "a2", path: "/agents/a2", origin: "agents_dir", originLabel: "Agent Skills" }),
      skill({ name: "a1", path: "/agent/a1", origin: "agent_dir", originLabel: "Pi skills" }),
    ];
    const packages = [pkg({ source: "npm:foo" })];
    const groups = buildSkillGroups(skills, packages);
    expect(groups.map((g) => g.id)).toEqual([
      "agent_dir",
      "agents_dir",
      "package:npm:foo",
      "settings_path",
    ]);
    expect(groups[0]!.label).toBe("Pi skills");
    expect(groups[1]!.label).toBe("Agent Skills");
    expect(groups[2]!.label).toBe("npm:foo");
    expect(groups[2]!.packageInfo).toEqual(packages[0]);
    expect(groups[3]!.label).toBe("Skill paths");
  });

  it("hides empty groups entirely", () => {
    const skills: SkillInfo[] = [
      skill({ name: "a", path: "/agent/a", origin: "agent_dir", originLabel: "Pi skills" }),
    ];
    const groups = buildSkillGroups(skills, []);
    expect(groups.map((g) => g.id)).toEqual(["agent_dir"]);
  });

  it("orders package groups by packages[] order, with unknown packageSources appended after known ones", () => {
    const skills: SkillInfo[] = [
      skill({
        name: "x",
        path: "/p/x",
        origin: "package",
        originLabel: "pkg",
        packageSource: "git:unknown",
      }),
      skill({
        name: "y",
        path: "/p/y",
        origin: "package",
        originLabel: "pkg",
        packageSource: "npm:second",
      }),
      skill({
        name: "z",
        path: "/p/z",
        origin: "package",
        originLabel: "pkg",
        packageSource: "npm:first",
      }),
    ];
    const packages = [pkg({ source: "npm:first" }), pkg({ source: "npm:second" })];
    const groups = buildSkillGroups(skills, packages);
    expect(groups.map((g) => g.id)).toEqual([
      "package:npm:first",
      "package:npm:second",
      "package:git:unknown",
    ]);
    expect(groups[2]!.packageInfo).toBeUndefined();
  });

  it("gives an unrecognized origin string its own group, appended last — never dropped", () => {
    const skills: SkillInfo[] = [
      skill({ name: "a", path: "/agent/a", origin: "agent_dir", originLabel: "Pi skills" }),
      skill({ name: "future", path: "/future/x", origin: "future_origin", originLabel: "Future" }),
    ];
    const groups = buildSkillGroups(skills, []);
    expect(groups.map((g) => g.id)).toEqual(["agent_dir", "future_origin"]);
    expect(groups[1]!.label).toBe("future_origin");
    expect(groups[1]!.rows).toHaveLength(1);
  });
});

describe("buildSkillGroups — row state", () => {
  it("a shadowed skill is muted, toggle-disabled, and badged with the shadowing entry's originLabel", () => {
    const shadowing = skill({
      name: "dup",
      path: "/agents/dup",
      origin: "agents_dir",
      originLabel: "Agent Skills",
    });
    const shadowed = skill({
      name: "dup",
      path: "/agent/dup",
      origin: "agent_dir",
      originLabel: "Pi skills",
      shadowedBy: "/agents/dup",
    });
    const groups = buildSkillGroups([shadowed, shadowing], []);
    const row = groups.flatMap((g) => g.rows).find((r) => r.skill.path === "/agent/dup")!;
    expect(row.muted).toBe(true);
    expect(row.toggleDisabled).toBe(true);
    expect(row.badges).toContainEqual({ label: "shadowed by Agent Skills", variant: "warning" });
  });

  it("falls back to the raw shadowedBy path when the shadowing entry isn't in the list", () => {
    const shadowed = skill({
      name: "dup",
      path: "/agent/dup",
      origin: "agent_dir",
      originLabel: "Pi skills",
      shadowedBy: "/nowhere/dup",
    });
    const groups = buildSkillGroups([shadowed], []);
    const row = groups[0]!.rows[0]!;
    expect(row.badges).toContainEqual({ label: "shadowed by /nowhere/dup", variant: "warning" });
  });

  it("an unshadowed skill is not muted and carries no shadow badge", () => {
    const row = buildSkillGroups(
      [skill({ name: "a", path: "/agent/a", origin: "agent_dir", originLabel: "Pi skills" })],
      [],
    )[0]!.rows[0]!;
    expect(row.muted).toBe(false);
    expect(row.toggleDisabled).toBe(false);
    expect(row.badges).toEqual([]);
  });

  it("badges symlink target, manual-only, and provenance source", () => {
    const row = buildSkillGroups(
      [
        skill({
          name: "a",
          path: "/agent/a",
          origin: "agent_dir",
          originLabel: "Pi skills",
          symlinkTarget: "/real/a",
          disableModelInvocation: true,
          provenance: { source: "skills_repo" },
        }),
      ],
      [],
    )[0]!.rows[0]!;
    expect(row.badges).toContainEqual({ label: "→ /real/a", variant: "muted" });
    expect(row.badges).toContainEqual({ label: "manual only", variant: "muted" });
    expect(row.badges).toContainEqual({ label: "skills_repo", variant: "muted" });
  });

  it("surfaces warnings verbatim", () => {
    const row = buildSkillGroups(
      [
        skill({
          name: "a",
          path: "/agent/a",
          origin: "agent_dir",
          originLabel: "Pi skills",
          warnings: ["missing description"],
        }),
      ],
      [],
    )[0]!.rows[0]!;
    expect(row.warnings).toEqual(["missing description"]);
  });

  it("tooltips a shared-pattern row (same name under agent_dir and agents_dir)", () => {
    const skills: SkillInfo[] = [
      skill({
        name: "shared",
        path: "/agent/shared",
        origin: "agent_dir",
        originLabel: "Pi skills",
      }),
      skill({
        name: "shared",
        path: "/agents/shared",
        origin: "agents_dir",
        originLabel: "Agent Skills",
      }),
    ];
    const groups = buildSkillGroups(skills, []);
    for (const row of groups.flatMap((g) => g.rows)) {
      expect(row.sharedPatternTooltip).toBe(
        "Pi applies this setting to every 'shared' skill folder.",
      );
    }
  });

  it("no tooltip for a package-origin or uniquely-named row", () => {
    const skills: SkillInfo[] = [
      skill({ name: "solo", path: "/agent/solo", origin: "agent_dir", originLabel: "Pi skills" }),
      skill({
        name: "p",
        path: "/p/p",
        origin: "package",
        originLabel: "pkg",
        packageSource: "npm:x",
      }),
    ];
    const groups = buildSkillGroups(skills, [pkg({ source: "npm:x" })]);
    for (const row of groups.flatMap((g) => g.rows)) {
      expect(row.sharedPatternTooltip).toBeNull();
    }
  });
});

describe("packageHeaderBadges", () => {
  it("always includes the kind badge", () => {
    expect(packageHeaderBadges(pkg({ source: "npm:x" }))).toEqual([
      { label: "npm", variant: "muted" },
    ]);
  });

  it("adds curated and pinned badges when set", () => {
    expect(
      packageHeaderBadges(pkg({ source: "git:x", kind: "git", curated: true, pinned: true })),
    ).toEqual([
      { label: "git", variant: "muted" },
      { label: "curated", variant: "success" },
      { label: "pinned", variant: "muted" },
    ]);
  });
});

describe("buildSkillGroups — search", () => {
  const skills: SkillInfo[] = [
    skill({
      name: "alpha",
      path: "/a",
      origin: "agent_dir",
      originLabel: "Pi skills",
      description: "first tool",
    }),
    skill({ name: "beta", path: "/b", origin: "agent_dir", originLabel: "Pi skills" }),
    skill({
      name: "gamma",
      path: "/c",
      origin: "agents_dir",
      originLabel: "Agent Skills",
      description: "ALPHA helper",
    }),
  ];
  const groups = buildSkillGroups(skills, []);

  const search = (query: string) => buildSkillGroups(skills, [], query);

  it("an empty query returns every group unchanged", () => {
    expect(search("")).toEqual(groups);
    expect(search("   ")).toEqual(groups);
  });

  it("matches name case-insensitively", () => {
    const filtered = search("ALPHA");
    expect(filtered.flatMap((g) => g.rows.map((r) => r.skill.name))).toEqual(
      expect.arrayContaining(["alpha", "gamma"]),
    );
  });

  it("matches description too, and drops groups left with no rows", () => {
    const filtered = search("helper");
    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.id).toBe("agents_dir");
    expect(filtered[0]!.rows.map((r) => r.skill.name)).toEqual(["gamma"]);
  });

  it("no matches yields no groups", () => {
    expect(search("nope")).toEqual([]);
  });

  it("a matching row keeps the state derived from the whole list", () => {
    const shadowed = skill({
      name: "dup",
      path: "/agent/dup",
      origin: "agent_dir",
      originLabel: "Pi skills",
      description: "needle",
      shadowedBy: "/agents/dup",
    });
    const shadowing = skill({
      name: "dup",
      path: "/agents/dup",
      origin: "agents_dir",
      originLabel: "Agent Skills",
    });
    const row = buildSkillGroups([shadowed, shadowing], [], "needle")[0]!.rows[0]!;
    expect(row.badges).toContainEqual({ label: "shadowed by Agent Skills", variant: "warning" });
    expect(row.sharedPatternTooltip).not.toBeNull();
  });
});

const cat = (
  id: string,
  over: Partial<{ always: boolean; enabled: boolean; skillCount: number }> = {},
) => ({
  id,
  label: id.toUpperCase(),
  always: false,
  default: true,
  enabled: true,
  skillCount: 0,
  ...over,
});

describe("category groups", () => {
  const pkgSkill = (name: string, category?: string): SkillInfo =>
    skill({
      name,
      path: `/p/${name}`,
      origin: "package",
      originLabel: "pkg",
      packageSource: "npm:cat",
      category,
    });
  const catPkg = pkg({
    source: "npm:cat",
    skillCategories: {
      categories: [
        cat("core", { always: true, skillCount: 2 }),
        cat("bio", { skillCount: 1 }),
        cat("chem", { enabled: false, skillCount: 18 }),
        cat("empty", { skillCount: 0 }),
        cat("one", { enabled: false, skillCount: 1 }),
      ],
    },
  });
  const skills = [
    pkgSkill("zeta", "core"),
    pkgSkill("alpha", "core"),
    pkgSkill("dna", "bio"),
    pkgSkill("benzene", "chem"),
    pkgSkill("loose"),
  ];
  const group = (query?: string) => buildSkillGroups(skills, [catPkg], query)[0]!;

  it("builds categories in catalog order with sorted skills and other skills", () => {
    const g = group();
    expect(g.categories!.map((c) => c.id)).toEqual(["core", "bio", "chem", "empty", "one"]);
    expect(g.categories![0]!.skills.map((r) => r.skill.name)).toEqual(["alpha", "zeta"]);
    expect(g.otherSkills!.map((r) => r.skill.name)).toEqual(["loose"]);
    expect(g.rows).toHaveLength(5);
  });

  it("always row: label suffix, count text", () => {
    const core = group().categories![0]!;
    expect(core.label).toBe("CORE (always on)");
    expect(core.countText).toBe("2 skills");
  });

  it("on category has no count; empty on shows emptyText", () => {
    const [, bio, , empty] = group().categories!;
    expect(bio!.countText).toBeNull();
    expect(bio!.emptyText).toBeNull();
    expect(empty!.emptyText).toBe("No skills yet.");
  });

  it("off category is collapsed with a count text, singular for one", () => {
    const [, , chem, , one] = group().categories!;
    expect(chem!.countText).toBe("18 skills");
    expect(chem!.emptyText).toBeNull();
    expect(one!.countText).toBe("1 skill");
  });

  it("packages without categories stay flat", () => {
    const g = buildSkillGroups([pkgSkill("a")], [pkg({ source: "npm:cat" })])[0]!;
    expect(g.categories).toBeUndefined();
    expect(g.otherSkills).toBeUndefined();
    expect(g.rows).toHaveLength(1);
  });

  it("search keeps matching skills, hides categories without a match", () => {
    const filtered = group("dna");
    expect(filtered.categories!.map((c) => c.id)).toEqual(["bio"]);
    expect(filtered.categories![0]!.countText).toBeNull();
    expect(filtered.otherSkills).toEqual([]);
    expect(filtered.rows.map((r) => r.skill.name)).toEqual(["dna"]);
  });

  it("search in an off category shows a match count", () => {
    const filtered = group("benz");
    const chem = filtered.categories![0]!;
    expect(chem.id).toBe("chem");
    expect(chem.countText).toBe("1 match");
    expect(chem.skills.map((r) => r.skill.name)).toEqual(["benzene"]);
  });

  it("search matching only other skills drops all categories", () => {
    const filtered = group("loose");
    expect(filtered.categories).toEqual([]);
    expect(filtered.otherSkills!.map((r) => r.skill.name)).toEqual(["loose"]);
  });

  it("search in an always category keeps its skill count", () => {
    const core = group("zeta").categories![0]!;
    expect(core.id).toBe("core");
    expect(core.countText).toBe("2 skills");
    expect(core.emptyText).toBeNull();
    expect(core.skills.map((r) => r.skill.name)).toEqual(["zeta"]);
  });

  it("a switched-off package's group says its categories are locked", () => {
    expect(group().categoriesLocked).toBe(false);
    const off = buildSkillGroups(skills, [{ ...catPkg, enabled: false }])[0]!;
    expect(off.categoriesLocked).toBe(true);
    expect(off.categories!.map((c) => c.id)).toEqual(["core", "bio", "chem", "empty", "one"]);
  });
});

describe("skillErrorMessage", () => {
  it("returns null for no error", () => {
    expect(skillErrorMessage(undefined)).toBeNull();
  });

  it("prefers the response's own message when present", () => {
    expect(
      skillErrorMessage("settings_unreadable", "Can't read /home/u/.agent/settings.json."),
    ).toBe("Can't read /home/u/.agent/settings.json.");
  });

  it("maps a known error code to a friendlier message when no message is given", () => {
    expect(skillErrorMessage("settings_unreadable")).toMatch(/settings\.json/);
    expect(skillErrorMessage("timeout")).toBe("Timed out.");
  });

  it("maps the skill-category error codes to their texts", () => {
    expect(skillErrorMessage("category_off")).toBe("Turn its category on first.");
    expect(skillErrorMessage("package_off")).toBe(
      "This package is switched off in Settings → Extensions.",
    );
    expect(skillErrorMessage("no_categories")).toBe(
      "This package no longer lists skill categories.",
    );
  });

  it("invalid_category shows the daemon's message", () => {
    expect(skillErrorMessage("invalid_category", "Unknown category 'x'.")).toBe(
      "Unknown category 'x'.",
    );
  });

  it("renders an unknown error string verbatim", () => {
    expect(skillErrorMessage("some_future_error")).toBe("some_future_error");
  });
});

describe("skillRemoveConfirmText", () => {
  function removableSkill(overrides: Partial<SkillInfo> & Pick<SkillInfo, "name" | "path">) {
    return skill({ removable: true, ...overrides });
  }

  it("symlink: 'Removes the link only; <target> is kept.'", () => {
    const row = removableSkill({
      name: "a",
      path: "/agent/a",
      origin: "agent_dir",
      originLabel: "Pi skills",
      symlinkTarget: "/real/a",
    });
    expect(skillRemoveConfirmText(row)).toBe("Removes the link only; /real/a is kept.");
  });

  it("Agent Skills with provenance: \"Removes '<name>' for every agent on this machine.\"", () => {
    const row = removableSkill({
      name: "dup",
      path: "/agents/dup",
      origin: "agents_dir",
      originLabel: "Agent Skills",
      provenance: { source: "skills_repo" },
    });
    expect(skillRemoveConfirmText(row)).toBe("Removes 'dup' for every agent on this machine.");
  });

  it("skill path: names the settings entry removal and that sibling skills from the same folder stop loading", () => {
    const row = removableSkill({
      name: "s",
      path: "/settings/s",
      origin: "settings_path",
      originLabel: "Skill paths",
    });
    expect(skillRemoveConfirmText(row)).toBe(
      "Removes the Pi settings entry that provides /settings/s (other skills from the same folder stop loading too); files are kept.",
    );
  });

  it("plain dir: 'Deletes <path>.'", () => {
    const row = removableSkill({
      name: "a",
      path: "/agent/a",
      origin: "agent_dir",
      originLabel: "Pi skills",
    });
    expect(skillRemoveConfirmText(row)).toBe("Deletes /agent/a.");
  });

  it("an agents_dir skill with no provenance falls through to the plain-dir wording", () => {
    const row = removableSkill({
      name: "hand",
      path: "/agents/hand",
      origin: "agents_dir",
      originLabel: "Agent Skills",
    });
    expect(skillRemoveConfirmText(row)).toBe("Deletes /agents/hand.");
  });

  it("a symlinked entry is reported as a symlink regardless of origin", () => {
    const row = removableSkill({
      name: "s",
      path: "/settings/s",
      origin: "settings_path",
      originLabel: "Skill paths",
      symlinkTarget: "/real/s",
    });
    expect(skillRemoveConfirmText(row)).toBe("Removes the link only; /real/s is kept.");
  });
});

describe("updateAllTargetLabel", () => {
  it("maps the known target", () => {
    expect(updateAllTargetLabel("agent-skills")).toBe("Agent Skills");
  });

  it("renders an unknown target verbatim", () => {
    expect(updateAllTargetLabel("future-engine")).toBe("future-engine");
  });
});

function previewSkill(overrides: Partial<PreviewSkill> & Pick<PreviewSkill, "name">): PreviewSkill {
  return { relPath: `skills/${overrides.name}`, valid: true, exists: false, ...overrides };
}

describe("detectedSourceLabel", () => {
  it("labels each recognized kind", () => {
    expect(detectedSourceLabel(detectSkillSource("npm:some-pack"))).toBe("npm package");
    expect(detectedSourceLabel(detectSkillSource("git:https://example.com/x.git"))).toBe(
      "git package",
    );
    expect(detectedSourceLabel(detectSkillSource("vercel-labs/agent-skills"))).toBe(
      "Agent Skills repo",
    );
    expect(detectedSourceLabel(detectSkillSource("/abs/path"))).toBe("Folder on daemon host");
  });

  it("labels unrecognized input", () => {
    expect(detectedSourceLabel(detectSkillSource("not a valid source"))).toBe("Unrecognized");
    expect(detectedSourceLabel(null)).toBe("Unrecognized");
  });
});

describe("isPackageSourceKind", () => {
  it("true only for pi_npm/pi_git", () => {
    expect(isPackageSourceKind("pi_npm")).toBe(true);
    expect(isPackageSourceKind("pi_git")).toBe(true);
    expect(isPackageSourceKind("skills_repo")).toBe(false);
    expect(isPackageSourceKind("local_path")).toBe(false);
  });
});

describe("canAdvanceFromSource — Next disabled for unrecognised input", () => {
  it("false for unrecognized input", () => {
    expect(canAdvanceFromSource(detectSkillSource("not a valid source"))).toBe(false);
    expect(canAdvanceFromSource(null)).toBe(false);
  });

  it("true for an Agent Skills repo or folder, false for a Pi package (Extensions installs it)", () => {
    expect(canAdvanceFromSource(detectSkillSource("owner/repo"))).toBe(true);
    expect(canAdvanceFromSource(detectSkillSource("npm:some-pack"))).toBe(false);
    expect(canAdvanceFromSource(detectSkillSource("git:github.com/o/r"))).toBe(false);
  });
});

describe("installDialogStep — step transitions", () => {
  const idle = {
    previewPending: false,
    previewResult: null,
    installPending: false,
    installResult: null,
  };

  it("idle state is 'source'", () => {
    expect(installDialogStep(idle)).toBe("source");
  });

  it("a pending preview is 'previewing'", () => {
    expect(installDialogStep({ ...idle, previewPending: true })).toBe("previewing");
  });

  it("a settled preview with no install yet is 'pick'", () => {
    expect(installDialogStep({ ...idle, previewResult: { skills: [] } })).toBe("pick");
  });

  it("a pending install is 'running' — package kinds reach this directly from 'source'", () => {
    expect(installDialogStep({ ...idle, installPending: true })).toBe("running");
    expect(
      installDialogStep({ ...idle, previewResult: { skills: [] }, installPending: true }),
    ).toBe("running");
  });

  it("a settled install is 'results', even over a stale previewPending flag", () => {
    const result: SkillsInstallResponse = {
      type: "skills_install_response",
      requestId: "r1",
      ok: true,
      results: [],
      skills: [],
      packages: [],
    };
    expect(installDialogStep({ ...idle, installResult: result })).toBe("results");
    expect(installDialogStep({ ...idle, previewPending: true, installResult: result })).toBe(
      "results",
    );
  });
});

describe("buildPickRows — default-checked = valid", () => {
  it("checks valid rows and leaves invalid rows unchecked", () => {
    const rows = buildPickRows([
      previewSkill({ name: "good" }),
      previewSkill({ name: "bad", valid: false }),
    ]);
    expect(rows).toEqual([
      { skill: expect.objectContaining({ name: "good" }), checked: true, replace: false },
      { skill: expect.objectContaining({ name: "bad" }), checked: false, replace: false },
    ]);
  });
});

describe("resolvePickedSkillNames / pickedSkillsNeedReplace — replace gating", () => {
  it("sends checked, valid, non-existing rows", () => {
    const rows = buildPickRows([previewSkill({ name: "a" }), previewSkill({ name: "b" })]);
    expect(resolvePickedSkillNames(rows)).toEqual(["a", "b"]);
    expect(pickedSkillsNeedReplace(rows)).toBe(false);
  });

  it("excludes an existing row until its own Replace checkbox is checked", () => {
    const rows = buildPickRows([previewSkill({ name: "dup", exists: true })]);
    expect(resolvePickedSkillNames(rows)).toEqual([]);
    expect(hasNoPickedSkills(rows)).toBe(true);

    const replaced = rows.map((row) => ({ ...row, replace: true }));
    expect(resolvePickedSkillNames(replaced)).toEqual(["dup"]);
    expect(pickedSkillsNeedReplace(replaced)).toBe(true);
  });

  it("an unchecked valid row is excluded regardless of exists/replace", () => {
    const rows = buildPickRows([previewSkill({ name: "a" })]).map((row) => ({
      ...row,
      checked: false,
    }));
    expect(resolvePickedSkillNames(rows)).toEqual([]);
  });

  it("an invalid row is never sent even if forced checked/replace", () => {
    const rows = [
      {
        skill: previewSkill({ name: "bad", valid: false, exists: true }),
        checked: true,
        replace: true,
      },
    ];
    expect(resolvePickedSkillNames(rows)).toEqual([]);
    expect(pickedSkillsNeedReplace(rows)).toBe(false);
  });

  it("replace is scoped to existing rows only — a mix of new + replaced existing both send", () => {
    const rows = [
      { skill: previewSkill({ name: "new" }), checked: true, replace: false },
      { skill: previewSkill({ name: "dup", exists: true }), checked: true, replace: true },
    ];
    expect(resolvePickedSkillNames(rows)).toEqual(["new", "dup"]);
    expect(pickedSkillsNeedReplace(rows)).toBe(true);
  });
});

describe("hasItemResults", () => {
  it("an ok:false answer that still carries item results is shown as results, not as an error banner", () => {
    expect(
      hasItemResults({ results: [{ target: "npm:x", ok: false, error: "install_failed" }] }),
    ).toBe(true);
  });

  it("an answer with no item results is a request-level failure", () => {
    expect(hasItemResults({ results: [] })).toBe(false);
  });
});

describe("asListDocument", () => {
  it("marks a partially-failed install/update answer ok so the panel keeps rendering the list", () => {
    const failed = { ok: false, error: "install_failed", message: "x", skills: [], packages: [] };
    expect(asListDocument(failed)).toMatchObject({ ok: true, skills: [], packages: [] });
    expect(asListDocument(failed).error).toBeUndefined();
  });
});
