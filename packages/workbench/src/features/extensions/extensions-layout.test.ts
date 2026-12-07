import { describe, expect, it } from "vitest";
import type { ExtensionPackInfo, PiPackageInfo } from "@av-pi-studio/protocol";
import { entryBadge, extensionsLayout, packSummary } from "./extensions-layout.js";

function entry(identity: string, status: string) {
  return { source: `npm:${identity}`, identity, addedIn: "0.0.1", status };
}

function pkg(identity: string): PiPackageInfo {
  return {
    source: `npm:${identity}`,
    kind: "npm",
    identity,
    pinned: false,
    curated: false,
    filtered: false,
    skillCount: 0,
    enabled: true,
    resources: { extensions: 1, skills: 0, prompts: 0, themes: 0 },
  };
}

const PACKS: ExtensionPackInfo[] = [
  {
    id: "core",
    title: "Core",
    description: "Basics",
    packages: [entry("web", "installed"), entry("todo", "pending"), entry("ask", "failed")],
  },
  {
    id: "science",
    title: "Science",
    description: "Molecules",
    packages: [entry("mol", "not_selected")],
  },
];

describe("extensionsLayout", () => {
  it("shows a package under its added pack and nowhere else", () => {
    const layout = extensionsLayout({ packs: PACKS, selected: [] }, [pkg("web"), pkg("mine")]);
    expect(layout.packs[0]!.rows.map((row) => row.pkg?.identity)).toEqual([
      "web",
      undefined,
      undefined,
    ]);
    expect(layout.yours.map((p) => p.identity)).toEqual(["mine"]);
  });

  it("leaves a package of a pack not added in Your packages", () => {
    const layout = extensionsLayout({ packs: PACKS, selected: [] }, [pkg("mol")]);
    expect(layout.packs[1]!.added).toBe(false);
    expect(layout.yours.map((p) => p.identity)).toEqual(["mol"]);
    expect(extensionsLayout({ packs: PACKS, selected: ["science"] }, [pkg("mol")]).yours).toEqual(
      [],
    );
  });

  it("counts what Install missing installs and opens only packs that need it", () => {
    const layout = extensionsLayout({ packs: PACKS, selected: [] }, [pkg("web")]);
    expect(layout.missing).toBe(2);
    expect(layout.packs.map((view) => view.attention)).toEqual([true, false]);
    expect(layout.packs[0]!.installed).toBe(1);
  });

  it("goes by the packs' own status while the package list is not there", () => {
    const layout = extensionsLayout({ packs: PACKS, selected: [] }, undefined);
    expect(layout.packs[0]!.installed).toBe(1);
    expect(layout.missing).toBe(2);
    expect(layout.yours).toEqual([]);
  });
});

describe("packSummary", () => {
  it("says how much of an added pack is installed, or the size of one not added", () => {
    const layout = extensionsLayout({ packs: PACKS, selected: [] }, [pkg("web")]);
    expect(packSummary(layout.packs[0]!)).toBe("Basics · 1 of 3 installed");
    expect(packSummary(layout.packs[1]!)).toBe("Molecules · 1 package");
  });
});

describe("entryBadge", () => {
  it("says why a pack entry is missing", () => {
    expect(entryBadge("pending").label).toBe("Not installed");
    expect(entryBadge("failed")).toEqual({ label: "Install failed", tone: "danger" });
    expect(entryBadge("user_removed").label).toBe("Removed by you");
  });
});
