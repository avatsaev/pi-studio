import { describe, expect, it } from "vitest";
import type { PiPackageInfo } from "@av-pi-studio/protocol";

import {
  failureRowSource,
  installFieldState,
  packageDetail,
  packageErrorText,
  packageName,
  packageSuccessText,
  resourceSummary,
  uninstallConfirmText,
} from "./pi-packages-presentation.js";

function pkg(overrides: Partial<PiPackageInfo> = {}): PiPackageInfo {
  return {
    source: "npm:pi-deltabox",
    kind: "npm",
    identity: "pi-deltabox",
    pinned: false,
    curated: false,
    filtered: false,
    skillCount: 0,
    enabled: true,
    resources: { extensions: 0, skills: 0, prompts: 0, themes: 0 },
    ...overrides,
  };
}

describe("installFieldState", () => {
  it("says nothing for an empty field and cannot install", () => {
    expect(installFieldState("  ")).toEqual({
      source: undefined,
      hint: undefined,
      suggestion: undefined,
    });
  });

  it("accepts a source or the pasted pi.dev command, naming its kind", () => {
    expect(installFieldState("npm:pi-deltabox")).toMatchObject({
      source: "npm:pi-deltabox",
      hint: "npm package",
    });
    expect(installFieldState("$ pi install npm:pi-deltabox")).toMatchObject({
      source: "npm:pi-deltabox",
      hint: "npm package",
    });
  });

  it("warns that a pinned source is skipped by Update all", () => {
    expect(installFieldState("npm:pi-deltabox@1.2.0").hint).toBe(
      "npm package, pinned: Update all leaves it at this version",
    );
  });

  it("refuses a bare name with the npm: fix as a suggestion", () => {
    expect(installFieldState("pi-deltabox")).toEqual({
      source: undefined,
      hint: "Did you mean npm:pi-deltabox?",
      suggestion: "npm:pi-deltabox",
    });
  });
});

describe("resourceSummary", () => {
  it("lists what Pi loads, skipping empty types and pluralizing", () => {
    expect(
      resourceSummary(pkg({ resources: { extensions: 1, skills: 3, prompts: 0, themes: 2 } })),
    ).toBe("1 extension · 3 skills · 2 themes");
  });

  it("says when a package is off or brings nothing", () => {
    expect(resourceSummary(pkg({ enabled: false }))).toBe("Off: Pi loads nothing from it");
    expect(resourceSummary(pkg())).toBe("Nothing to load");
  });
});

describe("packageName", () => {
  it("shortens an npm source to its name, keeping scope and version apart", () => {
    expect(packageName("npm:pi-web-access")).toEqual({ kind: "npm", name: "pi-web-access" });
    expect(packageName("npm:@juicesharp/rpiv-todo@2.1.0")).toEqual({
      kind: "npm",
      name: "rpiv-todo",
      scope: "@juicesharp",
      version: "2.1.0",
    });
  });

  it("names a git repository by its last segment, with where it is and its ref", () => {
    expect(packageName("git:github.com/me/my-ext@v1")).toEqual({
      kind: "git",
      name: "my-ext",
      location: "github.com/me/my-ext",
      version: "v1",
    });
    expect(packageName("https://github.com/me/my-ext.git")).toEqual({
      kind: "git",
      name: "my-ext",
      location: "github.com/me/my-ext",
    });
  });

  it("names a folder by its last segment, relative or absolute", () => {
    expect(packageName("../../../pkg")).toEqual({
      kind: "local",
      name: "pkg",
      location: "../../../pkg",
    });
    expect(packageName("/home/me/pi/pkg/")).toMatchObject({ name: "pkg" });
  });
});

describe("packageDetail", () => {
  it("puts kind, scope or location, pin and what Pi loads on one line", () => {
    expect(
      packageDetail(
        "npm:pi-deltabox@1.2.0",
        pkg({ pinned: true, resources: { extensions: 2, skills: 1, prompts: 0, themes: 0 } }),
      ),
    ).toBe("npm · pinned 1.2.0 · 2 extensions · 1 skill");
    expect(packageDetail("/home/me/pi/pkg", pkg({ kind: "local", enabled: false }))).toBe(
      "Folder · /home/me/pi/pkg · off: Pi loads nothing from it",
    );
  });

  it("shows only the source parts for a pack entry that is not installed", () => {
    expect(packageDetail("npm:@juicesharp/rpiv-ask-user-question")).toBe("npm · @juicesharp");
  });
});

describe("uninstallConfirmText", () => {
  it("names what goes with the package, and that a pack does not reinstall it", () => {
    expect(
      uninstallConfirmText(
        pkg({ curated: true, resources: { extensions: 2, skills: 0, prompts: 0, themes: 0 } }),
      ),
    ).toBe(
      "Uninstall pi-deltabox (2 extensions) from this daemon? The next sync does not reinstall it. Agents already running keep it until they restart.",
    );
  });

  it("leaves out the summary when the package is off or brings nothing", () => {
    expect(uninstallConfirmText(pkg({ enabled: false }))).toBe(
      "Uninstall pi-deltabox from this daemon? Agents already running keep it until they restart.",
    );
  });
});

describe("packageSuccessText", () => {
  it("names the package by its short name", () => {
    expect(packageSuccessText({ kind: "install", source: "npm:pi-deltabox@1.2.0" })).toBe(
      "Installed pi-deltabox. New agent sessions load it.",
    );
    expect(packageSuccessText({ kind: "remove", source: "../../pkg" })).toBe("Uninstalled pkg.");
    expect(packageSuccessText({ kind: "toggle", source: "npm:pi-deltabox", enabled: false })).toBe(
      "pi-deltabox switched off. New agent sessions pick it up.",
    );
  });
});

describe("failureRowSource", () => {
  it("puts a failure under its package's row while it is listed, else under the field", () => {
    expect(failureRowSource("npm:pi-deltabox", [pkg()])).toBe("npm:pi-deltabox");
    expect(failureRowSource("npm:pi-deltabox", [])).toBeUndefined();
  });
});

describe("packageErrorText", () => {
  it("prefers the daemon's sentence, then a known code, then the code itself", () => {
    expect(packageErrorText({ error: "invalid_source", message: "Did you mean npm:x?" })).toBe(
      "Did you mean npm:x?",
    );
    expect(packageErrorText({ error: "install_failed" })).toBe("pi install failed.");
    expect(packageErrorText({ error: "future_code" })).toBe("future_code");
    expect(packageErrorText({})).toBe("The request failed.");
  });
});
