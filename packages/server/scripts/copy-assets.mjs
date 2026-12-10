#!/usr/bin/env node
// Copies the non-TypeScript files the compiled code reads from beside itself into `dist/`, since `tsc` only emits
// `.ts` output: `src/python/requirements.lock` (the managed Python's hash-locked requirements, read by
// `python/python-set.ts`). `files: ["dist"]` then ships them in the npm package, and `scripts/build-binary.mjs`
// copies the `dist/` file into the binary's version folder. Run by this package's `build` after `tsc -b`.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const FILES = ["python/requirements.lock"];

for (const file of FILES) {
  const to = new URL(`../dist/${file}`, import.meta.url);
  mkdirSync(dirname(fileURLToPath(to)), { recursive: true });
  copyFileSync(new URL(`../src/${file}`, import.meta.url), to);
}
