import { describe, expect, it } from "vitest";
import type { SkillsListResponse } from "@av-pi-studio/protocol";
import { applyOptimisticCategoryToggle, applyOptimisticSkillToggle } from "./use-skills.js";

const skill = (name: string, source: string, category: string, enabled: boolean) => ({
  name,
  path: `/p/${source}/${name}`,
  enabled,
  origin: "package",
  originLabel: "Pack",
  packageSource: source,
  category,
  removable: false,
});
const cat = (id: string, enabled: boolean) => ({
  id,
  label: id,
  always: false,
  default: true,
  enabled,
  skillCount: 1,
});

function categoryResponse(): SkillsListResponse {
  const pkg = (source: string) => ({
    source,
    kind: "npm" as const,
    identity: source,
    pinned: false,
    curated: false,
    filtered: false,
    skillCount: 2,
    enabled: true,
    resources: { extensions: 0, skills: 2, prompts: 0, themes: 0 },
    skillCategories: { categories: [cat("qm", true), cat("md", true)] },
  });
  return {
    type: "skills_list_response",
    requestId: "r",
    ok: true,
    skills: [skill("a", "A", "qm", true), skill("b", "A", "md", true), skill("c", "B", "qm", true)],
    packages: [pkg("A"), pkg("B")],
  };
}

describe("applyOptimisticCategoryToggle", () => {
  it("switches only that package's category and its skills", () => {
    const next = applyOptimisticCategoryToggle(categoryResponse(), "A", "qm", false);
    expect(next.skills.map((s) => s.enabled)).toEqual([false, true, true]);
    const [a, b] = next.packages;
    expect(a!.skillCategories!.categories.map((c) => c.enabled)).toEqual([false, true]);
    expect(b!.skillCategories!.categories.map((c) => c.enabled)).toEqual([true, true]);
  });

  it("does not mutate its input, so the caller can restore it as the rollback", () => {
    const original = categoryResponse();
    const snapshot = JSON.parse(JSON.stringify(original));
    applyOptimisticCategoryToggle(original, "A", "qm", false);
    expect(original).toEqual(snapshot);
  });

  it("leaves a package without categories alone", () => {
    const original = categoryResponse();
    delete original.packages[0]!.skillCategories;
    const next = applyOptimisticCategoryToggle(original, "A", "qm", false);
    expect(next.packages[0]).toBe(original.packages[0]);
  });
});

function response(): SkillsListResponse {
  return {
    type: "skills_list_response",
    requestId: "req-1",
    ok: true,
    skills: [
      {
        name: "a",
        path: "/agent/a",
        enabled: false,
        origin: "agent_dir",
        originLabel: "Pi skills",
        removable: true,
      },
      {
        name: "b",
        path: "/agent/b",
        enabled: true,
        origin: "agent_dir",
        originLabel: "Pi skills",
        removable: true,
      },
    ],
    packages: [],
  };
}

describe("applyOptimisticSkillToggle", () => {
  it("flips only the targeted skill's enabled field", () => {
    const next = applyOptimisticSkillToggle(response(), "/agent/a", true);
    expect(next.skills.find((s) => s.path === "/agent/a")!.enabled).toBe(true);
    expect(next.skills.find((s) => s.path === "/agent/b")!.enabled).toBe(true);
  });

  it("is a no-op when the path isn't found", () => {
    const original = response();
    const next = applyOptimisticSkillToggle(original, "/nowhere", true);
    expect(next.skills).toEqual(original.skills);
  });

  it("does not mutate the input response", () => {
    const original = response();
    const snapshot = JSON.parse(JSON.stringify(original));
    applyOptimisticSkillToggle(original, "/agent/a", true);
    expect(original).toEqual(snapshot);
  });

  it("preserves every other top-level field (ok, packages, …)", () => {
    const original = response();
    const next = applyOptimisticSkillToggle(original, "/agent/a", true);
    expect(next.ok).toBe(original.ok);
    expect(next.packages).toBe(original.packages);
  });
});
