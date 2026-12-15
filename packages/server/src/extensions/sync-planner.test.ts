import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { CURATED_PACKS, type CuratedPackCatalog } from "./curated-packs.js";
import type { PiHomeState } from "./extensions-state.js";
import { planRemovals, planSync, type RemovalPlan } from "./sync-planner.js";

// Table-driven coverage of every branch of § Planner's `planEntry` — no I/O, fixture objects only.

const FIXTURE_CATALOG: CuratedPackCatalog = {
  core: {
    title: "Core",
    description: "",
    packages: [
      { source: "npm:a", addedIn: "0.0.1" },
      { source: "npm:b", addedIn: "0.0.1" },
      { source: "npm:c", addedIn: "0.0.1" },
    ],
  },
};

function emptyState(): PiHomeState {
  return { offered: {}, failures: {} };
}

describe("planSync — fresh state", () => {
  it("plans one action per entry, in manifest order, all pending", () => {
    const plan = planSync({
      catalog: FIXTURE_CATALOG,
      packs: [],
      state: emptyState(),
      settingsPackages: [],
    });
    expect(plan.actions).toEqual([
      { identity: "a", pack: "core", source: "npm:a" },
      { identity: "b", pack: "core", source: "npm:b" },
      { identity: "c", pack: "core", source: "npm:c" },
    ]);
    expect(plan.entries.every((e) => e.status === "pending")).toBe(true);
    expect(plan.entries).toHaveLength(3);
  });

  it("the real catalog's three core entries all plan as pending with no selection", () => {
    const plan = planSync({
      catalog: CURATED_PACKS,
      packs: [],
      state: emptyState(),
      settingsPackages: [],
    });
    expect(plan.actions).toHaveLength(3);
    expect(plan.entries.map((e) => e.status)).toEqual(Array(3).fill("pending"));
  });
});

describe("planSync — never installs over an entry already in settings.json (never offered yet)", () => {
  it("pinned entry pre-existing in settings ⇒ user_modified, no action, even though never offered", () => {
    const plan = planSync({
      catalog: FIXTURE_CATALOG,
      packs: [],
      state: emptyState(),
      settingsPackages: ["npm:a@1.2.3", "npm:c"],
    });
    // `a` was pinned by the user before Pi-Studio ever ran here — must never be installed over.
    expect(plan.actions).toEqual([{ identity: "b", pack: "core", source: "npm:b" }]);
    expect(plan.entries.find((e) => e.identity === "a")?.status).toBe("user_modified");
    expect(plan.entries.find((e) => e.identity === "b")?.status).toBe("pending");
    // `c` is byte-identical to what Pi-Studio would install, but it wasn't Pi-Studio that put it
    // there (never offered) — still adopted as theirs, not silently claimed as ours.
    expect(plan.entries.find((e) => e.identity === "c")?.status).toBe("user_modified");
  });

  it("object-form entry pre-existing in settings ⇒ user_modified, no action", () => {
    const plan = planSync({
      catalog: FIXTURE_CATALOG,
      packs: [],
      state: emptyState(),
      settingsPackages: [{ source: "npm:a", disabledTools: ["x"] }],
    });
    expect(plan.actions).toEqual([
      { identity: "b", pack: "core", source: "npm:b" },
      { identity: "c", pack: "core", source: "npm:c" },
    ]);
    expect(plan.entries.find((e) => e.identity === "a")?.status).toBe("user_modified");
  });

  it("an unrelated foreign package in settings never blocks the normal pending+action path", () => {
    const plan = planSync({
      catalog: FIXTURE_CATALOG,
      packs: [],
      state: emptyState(),
      settingsPackages: ["npm:totally-unrelated-package"],
    });
    expect(plan.actions).toEqual([
      { identity: "a", pack: "core", source: "npm:a" },
      { identity: "b", pack: "core", source: "npm:b" },
      { identity: "c", pack: "core", source: "npm:c" },
    ]);
    expect(plan.entries.every((e) => e.status === "pending")).toBe(true);
  });
});

describe("planSync — steady state (already offered and untouched)", () => {
  it("zero actions, every entry 'installed' — a normal boot after the first is a no-op", () => {
    const state: PiHomeState = {
      offered: {
        a: { installedSpec: "npm:a", atVersion: "0.0.1", at: "2026-01-01T00:00:00Z" },
        b: { installedSpec: "npm:b", atVersion: "0.0.1", at: "2026-01-01T00:00:00Z" },
        c: { installedSpec: "npm:c", atVersion: "0.0.1", at: "2026-01-01T00:00:00Z" },
      },
      failures: {},
    };
    const plan = planSync({
      catalog: FIXTURE_CATALOG,
      packs: [],
      state,
      settingsPackages: ["npm:a", "npm:b", "npm:c"],
    });
    expect(plan.actions).toEqual([]);
    expect(plan.entries.map((e) => e.status)).toEqual(["installed", "installed", "installed"]);
  });
});

describe("planSync — terminal, reporting-only statuses", () => {
  const singleEntryCatalog: CuratedPackCatalog = {
    core: { title: "Core", description: "", packages: [{ source: "npm:a", addedIn: "0.0.1" }] },
  };
  const offeredState: PiHomeState = {
    offered: { a: { installedSpec: "npm:a", atVersion: "0.0.1", at: "2026-01-01T00:00:00Z" } },
    failures: {},
  };

  it("offered + absent from settings ⇒ user_removed, no action (a `pi remove` sticks forever)", () => {
    const plan = planSync({
      catalog: singleEntryCatalog,
      packs: [],
      state: offeredState,
      settingsPackages: [],
    });
    expect(plan.actions).toEqual([]);
    expect(plan.entries[0]?.status).toBe("user_removed");
  });

  it("offered + settings entry differs by a version pin ⇒ user_modified, no action", () => {
    const plan = planSync({
      catalog: singleEntryCatalog,
      packs: [],
      state: offeredState,
      settingsPackages: ["npm:a@1.2.3"],
    });
    expect(plan.actions).toEqual([]);
    expect(plan.entries[0]?.status).toBe("user_modified");
  });

  it("offered + object entry with only source and skills ⇒ installed, no action", () => {
    const plan = planSync({
      catalog: singleEntryCatalog,
      packs: [],
      state: offeredState,
      settingsPackages: [{ source: "npm:a", skills: ["+skills/x"] }],
    });
    expect(plan.actions).toEqual([]);
    expect(plan.entries[0]?.status).toBe("installed");
  });

  it("offered + object entry with every type [] (switched off) ⇒ user_modified", () => {
    const plan = planSync({
      catalog: singleEntryCatalog,
      packs: [],
      state: offeredState,
      settingsPackages: [{ source: "npm:a", extensions: [], skills: [], prompts: [], themes: [] }],
    });
    expect(plan.entries[0]?.status).toBe("user_modified");
  });

  it("offered + object entry with skills and a repinned source ⇒ user_modified", () => {
    const plan = planSync({
      catalog: singleEntryCatalog,
      packs: [],
      state: offeredState,
      settingsPackages: [{ source: "npm:a@1.2.3", skills: [] }],
    });
    expect(plan.entries[0]?.status).toBe("user_modified");
  });

  it("offered + settings entry in object form ⇒ user_modified, no action, even if .source byte-matches", () => {
    const plan = planSync({
      catalog: singleEntryCatalog,
      packs: [],
      state: offeredState,
      settingsPackages: [{ source: "npm:a", disabledTools: ["x"] }],
    });
    expect(plan.actions).toEqual([]);
    expect(plan.entries[0]?.status).toBe("user_modified");
  });
});

describe("planSync — deprecated tombstones", () => {
  const deprecatedCatalog: CuratedPackCatalog = {
    core: {
      title: "Core",
      description: "",
      packages: [{ source: "npm:a", addedIn: "0.0.1", deprecated: true }],
    },
  };

  it("never offered ⇒ deprecated, no action", () => {
    const plan = planSync({
      catalog: deprecatedCatalog,
      packs: [],
      state: emptyState(),
      settingsPackages: [],
    });
    expect(plan.actions).toEqual([]);
    expect(plan.entries[0]?.status).toBe("deprecated");
  });

  it("already offered-and-installed ⇒ still deprecated, no action (checked before offered lookup)", () => {
    const state: PiHomeState = {
      offered: { a: { installedSpec: "npm:a", atVersion: "0.0.1", at: "2026-01-01T00:00:00Z" } },
      failures: {},
    };
    const plan = planSync({
      catalog: deprecatedCatalog,
      packs: [],
      state,
      settingsPackages: ["npm:a"],
    });
    expect(plan.actions).toEqual([]);
    expect(plan.entries[0]?.status).toBe("deprecated");
  });
});

describe("planSync — failed entries retry unconditionally", () => {
  it("a pending entry with a failures record ⇒ status 'failed', action still planned", () => {
    const singleEntryCatalog: CuratedPackCatalog = {
      core: { title: "Core", description: "", packages: [{ source: "npm:a", addedIn: "0.0.1" }] },
    };
    const state: PiHomeState = {
      offered: {},
      failures: {
        a: { source: "npm:a", reason: "not_found", message: "404", attempts: 2, at: "x" },
      },
    };
    const plan = planSync({
      catalog: singleEntryCatalog,
      packs: [],
      state,
      settingsPackages: [],
    });
    expect(plan.actions).toEqual([{ identity: "a", pack: "core", source: "npm:a" }]);
    expect(plan.entries[0]?.status).toBe("failed");
  });
});

describe("planSync — user's own packages are invisible", () => {
  it("identities in settingsPackages not present in the manifest never appear in entries", () => {
    const plan = planSync({
      catalog: FIXTURE_CATALOG,
      packs: [],
      state: emptyState(),
      settingsPackages: [
        "npm:not-curated-at-all",
        { source: "npm:also-not-curated" },
        "./local/path",
      ],
    });
    expect(plan.entries.map((e) => e.identity)).toEqual(["a", "b", "c"]);
  });
});

describe("planSync — corrupt state fail-safe", () => {
  it("state 'unreadable' ⇒ zero actions", () => {
    const plan = planSync({
      catalog: FIXTURE_CATALOG,
      packs: [],
      state: "unreadable",
      settingsPackages: [],
    });
    expect(plan.actions).toEqual([]);
  });
});

describe("planSync — pack selection", () => {
  const twoPackCatalog: CuratedPackCatalog = {
    core: { title: "Core", description: "", packages: [{ source: "npm:a", addedIn: "0.0.1" }] },
    swe: { title: "SWE", description: "", packages: [{ source: "npm:b", addedIn: "0.0.1" }] },
  };

  it("unknown selected slug is ignored; core is always included even when packs is empty", () => {
    const plan = planSync({
      catalog: twoPackCatalog,
      packs: ["nope"],
      state: emptyState(),
      settingsPackages: [],
    });
    expect(plan.entries.map((e) => e.identity)).toEqual(["a"]);
  });

  it("selecting an extra pack adds its entries alongside core's", () => {
    const plan = planSync({
      catalog: twoPackCatalog,
      packs: ["swe"],
      state: emptyState(),
      settingsPackages: [],
    });
    expect(plan.entries.map((e) => e.identity)).toEqual(["a", "b"]);
  });
});

describe("planSync — no I/O", () => {
  it("sync-planner.ts's own source imports no node:fs/node:child_process (this test file imports none either)", () => {
    const source = readFileSync(new URL("./sync-planner.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from "node:(fs|child_process)"/);
  });

  it("never mutates the settingsPackages input array", () => {
    const settingsPackages = Object.freeze(["npm:a"]);
    expect(() =>
      planSync({
        catalog: FIXTURE_CATALOG,
        packs: [],
        state: {
          offered: { a: { installedSpec: "npm:a", atVersion: "0.0.1", at: "x" } },
          failures: {},
        },
        settingsPackages,
      }),
    ).not.toThrow();
  });
});

describe("planRemovals", () => {
  const catalog: CuratedPackCatalog = {
    ...FIXTURE_CATALOG,
    extra: {
      title: "Extra",
      description: "",
      packages: [
        { source: "npm:x", addedIn: "0.0.1" },
        { source: "git:github.com/o/y", addedIn: "0.0.1" },
        { source: "npm:old", addedIn: "0.0.1", deprecated: true },
      ],
    },
  };
  const offeredX = { installedSpec: "npm:x", atVersion: "0.0.1", at: "t" };
  const offeredY = { installedSpec: "git:github.com/o/y", atVersion: "0.0.1", at: "t" };

  function remove(
    state: PiHomeState,
    settingsPackages: unknown[],
    dropped: string[] = ["extra"],
  ): RemovalPlan {
    return planRemovals({ catalog, dropped, state, settingsPackages });
  }

  it("an offered entry that settings.json still holds byte for byte is removed with its installed spec", () => {
    const plan = remove({ offered: { x: offeredX, "github.com/o/y": offeredY }, failures: {} }, [
      "npm:x",
      "git:github.com/o/y",
    ]);
    expect(plan.removals).toEqual([
      { identity: "x", pack: "extra", source: "npm:x", spec: "npm:x" },
      {
        identity: "github.com/o/y",
        pack: "extra",
        source: "git:github.com/o/y",
        spec: "git:github.com/o/y",
      },
    ]);
    expect(plan.kept).toEqual([]);
    expect(plan.forget).toEqual([]);
  });

  it("a skills-only object entry is removed; a switched-off one is kept", () => {
    const plan = remove({ offered: { x: offeredX, "github.com/o/y": offeredY }, failures: {} }, [
      { source: "npm:x", skills: ["-skills/a"] },
      { source: "git:github.com/o/y", extensions: [], skills: [], prompts: [], themes: [] },
    ]);
    expect(plan.removals.map((r) => r.identity)).toEqual(["x"]);
    expect(plan.kept.map((k) => k.identity)).toEqual(["github.com/o/y"]);
  });

  it("a repinned or object-form entry is kept and its records forgotten, never removed", () => {
    const plan = remove({ offered: { x: offeredX, "github.com/o/y": offeredY }, failures: {} }, [
      "npm:x@1.2.3",
      { source: "git:github.com/o/y", extensions: ["e"] },
    ]);
    expect(plan.removals).toEqual([]);
    expect(plan.kept.map((k) => k.identity)).toEqual(["x", "github.com/o/y"]);
    expect(plan.forget).toEqual(["x", "github.com/o/y"]);
  });

  it("an entry the person installed before Pi Studio offered it is kept: theirs, so not removed", () => {
    const plan = remove({ offered: {}, failures: {} }, ["npm:x"]);
    expect(plan.removals).toEqual([]);
    expect(plan.kept).toEqual([{ identity: "x", pack: "extra", source: "npm:x" }]);
  });

  it("user_removed, pending and failed entries have nothing to remove: forgotten, not kept", () => {
    const plan = remove(
      {
        offered: { x: offeredX }, // offered, absent from settings: the person removed it
        failures: {
          "github.com/o/y": {
            source: "git:github.com/o/y",
            reason: "x",
            message: "",
            attempts: 1,
            at: "t",
          },
        },
      },
      [],
    );
    expect(plan.removals).toEqual([]);
    expect(plan.kept).toEqual([]);
    expect(plan.forget).toEqual(["x", "github.com/o/y"]);
  });

  it("a deprecated entry is a tombstone: untouched, never removed, kept or forgotten", () => {
    const plan = remove(
      { offered: { old: { installedSpec: "npm:old", atVersion: "0.0.1", at: "t" } }, failures: {} },
      ["npm:old"],
    );
    expect(plan.removals.map((r) => r.identity)).not.toContain("old");
    expect(plan.kept.map((r) => r.identity)).not.toContain("old");
    expect(plan.forget).not.toContain("old");
  });

  it("core, unknown slugs and prototype names plan nothing", () => {
    const state: PiHomeState = {
      offered: { a: { installedSpec: "npm:a", atVersion: "0.0.1", at: "t" } },
      failures: {},
    };
    const plan = remove(state, ["npm:a"], ["core", "molagent", "constructor"]);
    expect(plan).toEqual({ removals: [], kept: [], forget: [] });
  });
});
