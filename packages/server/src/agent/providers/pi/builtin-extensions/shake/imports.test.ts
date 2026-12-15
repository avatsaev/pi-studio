import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const FOLDER = dirname(fileURLToPath(import.meta.url));

/** Runtime module specifiers (`import type` is erased by the compiler, so it is not a load-time dependency). */
function runtimeSpecifiers(source: string): string[] {
  const found: string[] = [];
  const pattern =
    /^\s*(?:import|export)\s+(?!type\b)[^;]*?\sfrom\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/gm;
  for (const match of source.matchAll(pattern)) found.push(match[1] ?? match[2] ?? match[3] ?? "");
  return found;
}

const allowed = (specifier: string): boolean =>
  specifier.startsWith("node:") || specifier.startsWith("./") || specifier.startsWith("../");

describe("shake modules are loadable by a Pi extension", () => {
  const modules = readdirSync(FOLDER).filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
  );

  it("finds the engine modules", () => {
    expect(modules).toEqual(expect.arrayContaining(["plan.ts", "regions.ts", "text.ts"]));
  });

  it.each(modules)("%s imports only node: built-ins and relative paths", (file) => {
    const specifiers = runtimeSpecifiers(readFileSync(join(FOLDER, file), "utf8"));
    expect(specifiers.filter((specifier) => !allowed(specifier))).toEqual([]);
  });

  it("flags a workspace package import and ignores type-only ones", () => {
    const source = `import type { A } from "@earendil-works/x";\nimport { b } from "@av-pi-studio/protocol";\nimport { c } from "./c.js";`;
    expect(runtimeSpecifiers(source).filter((specifier) => !allowed(specifier))).toEqual([
      "@av-pi-studio/protocol",
    ]);
  });
});
