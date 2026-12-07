import { describe, expect, it } from "vitest";

import { describePiPackageSourceProblem, parsePiPackageSource } from "./pi-package-source.js";

describe("parsePiPackageSource", () => {
  const accepted: Array<[input: string, kind: string, source: string, pinned: boolean]> = [
    ["npm:pi-deltabox", "npm", "npm:pi-deltabox", false],
    ["npm:@scope/pkg", "npm", "npm:@scope/pkg", false],
    ["npm:@scope/pkg@1.2.0", "npm", "npm:@scope/pkg@1.2.0", true],
    ["git:github.com/o/r", "git", "git:github.com/o/r", false],
    ["git:github.com/o/r@v1", "git", "git:github.com/o/r@v1", true],
    ["git:git@github.com:o/r", "git", "git:git@github.com:o/r", false],
    ["https://github.com/o/r", "git", "https://github.com/o/r", false],
    ["ssh://git@example.com/o/r.git", "git", "ssh://git@example.com/o/r.git", false],
    ["/srv/pi-tools", "local", "/srv/pi-tools", false],
    ["~/pi-tools", "local", "~/pi-tools", false],
    // The command copied from pi.dev, with or without its prompt, and stray whitespace.
    ["pi install npm:pi-deltabox", "npm", "npm:pi-deltabox", false],
    ["$ pi install npm:pi-deltabox", "npm", "npm:pi-deltabox", false],
    ["  pi   install\tgit:github.com/o/r  ", "git", "git:github.com/o/r", false],
  ];

  it.each(accepted)("accepts %j as %s %s (pinned %s)", (input, kind, source, pinned) => {
    expect(parsePiPackageSource(input)).toEqual({ ok: true, kind, source, pinned });
  });

  const refused: Array<[input: string, problem: string, extra?: Record<string, string>]> = [
    ["", "empty"],
    ["pi install", "empty"],
    ["pi remove npm:x", "not_install_command", { detail: "pi remove" }],
    ["pi install -l npm:x", "local_scope"],
    ["pi install npm:x --local", "local_scope"],
    ["pi install --force npm:x", "unknown_option", { detail: "--force" }],
    ["npm:a npm:b", "extra_words", { detail: "npm:b" }],
    ["pi-deltabox", "missing_prefix", { suggestion: "npm:pi-deltabox" }],
    ["@scope/pkg@2.0.0", "missing_prefix", { suggestion: "npm:@scope/pkg@2.0.0" }],
    ["git@github.com:o/r.git", "missing_prefix", { suggestion: "git:git@github.com:o/r.git" }],
    ["./pkg", "relative_path", { detail: "./pkg" }],
    ["owner/repo", "relative_path", { detail: "owner/repo" }],
    ["what?", "unrecognized", { detail: "what?" }],
  ];

  it.each(refused)("refuses %j as %s", (input, problem, extra) => {
    expect(parsePiPackageSource(input)).toEqual({ ok: false, problem, ...extra });
  });
});

describe("describePiPackageSourceProblem", () => {
  it("offers the suggestion and names what was not understood", () => {
    const missing = parsePiPackageSource("pi-deltabox");
    const extra = parsePiPackageSource("npm:a npm:b");
    if (missing.ok || extra.ok) throw new Error("expected refusals");
    expect(describePiPackageSourceProblem(missing)).toBe("Did you mean npm:pi-deltabox?");
    expect(describePiPackageSourceProblem(extra)).toContain('"npm:b"');
  });
});
