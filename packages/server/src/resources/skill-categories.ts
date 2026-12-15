import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";

import { z } from "zod";

import { isPackageOff, packageEntrySource } from "./package-switch.js";
import { redactSource } from "./spawn-runner.js";
import type { PiPackageEntry, PiPackageSource } from "./toggle-patterns.js";

/**
 * Skill categories (swe/features/skill-categories.md § Package contract, K2–K7, K17): reading a
 * package's category manifest, deriving per-category state from Pi's `skills` filter, and the pure
 * write and reconcile plans over Pi's package entries. Generic over any Pi package — the contract
 * is one `package.json` key and one JSON file, never a package name.
 */

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export interface ManifestCategory {
  id: string;
  /** Trimmed, 1–80 characters. */
  label: string;
  /** Package-relative `/`-separated folders, manifest order; none inside another. */
  folders: string[];
  always: boolean;
  default: boolean;
}

/** A validated version-2 category manifest (the package's "catalog" file). */
export interface CategoryManifest {
  setup?: string;
  categories: ManifestCategory[];
}

/** One category with its state derived from the filter and the listed skills. */
export interface CategoryState {
  id: string;
  label: string;
  always: boolean;
  default: boolean;
  enabled: boolean;
  skillCount: number;
}

export type ManifestRead =
  /** The package does not declare a manifest (no `package.json`, or no `piStudio.skillCategories`). */
  | { status: "none" }
  | { status: "invalid"; reason: string }
  | { status: "ok"; manifest: CategoryManifest };

export const MAX_MANIFEST_BYTES = 64 * 1024;

const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const MANIFEST_VERSION = 2;
const MAX_CATEGORIES = 32;
const MAX_CATEGORY_FOLDERS = 16;
const MAX_FOLDERS = 64;
const MAX_LABEL = 80;
const MAX_SETUP = 200;

// ---------------------------------------------------------------------------
// Filter rule (shared with the writer)
// ---------------------------------------------------------------------------

/** The Pi `skills` filter rule that excludes every skill under `folder`. Compared exactly. */
export function categoryRule(folder: string): string {
  return `!${folder}/**`;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const packageJsonSchema = z.object({
  piStudio: z.object({ skillCategories: z.unknown() }).optional(),
});

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/**
 * `package.json` → `piStudio.skillCategories` → the manifest file, validated. Never throws. The
 * file's real path (symlinks resolved) must be inside the package root's.
 */
export async function readCategoryManifest(packageRoot: string): Promise<ManifestRead> {
  let declared: unknown;
  try {
    const parsed = packageJsonSchema.safeParse(
      JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8")),
    );
    declared = parsed.success ? parsed.data.piStudio?.skillCategories : undefined;
  } catch {
    return { status: "none" };
  }
  if (declared === undefined) return { status: "none" };
  if (typeof declared !== "string" || declared.trim() === "" || isAbsolute(declared)) {
    return { status: "invalid", reason: "piStudio.skillCategories is not a relative file path" };
  }

  let text: string;
  try {
    const path = resolve(packageRoot, declared);
    const [realRoot, realFile] = await Promise.all([realpath(packageRoot), realpath(path)]);
    if (!isInside(realRoot, realFile)) {
      return { status: "invalid", reason: "manifest path leaves the package root" };
    }
    if ((await stat(realFile)).size > MAX_MANIFEST_BYTES) {
      return { status: "invalid", reason: "manifest file is larger than 64 KiB" };
    }
    text = await readFile(realFile, "utf8");
  } catch {
    return { status: "invalid", reason: "manifest file is missing or unreadable" };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { status: "invalid", reason: "manifest file is not valid JSON" };
  }
  const parsed = parseManifest(raw);
  return typeof parsed === "string"
    ? { status: "invalid", reason: parsed }
    : { status: "ok", manifest: parsed };
}

const idSchema = z.string().regex(ID_RE);

const folderSchema = z
  .string()
  .refine(
    (folder) =>
      folder.split("/").every((seg) => SEGMENT_RE.test(seg) && seg !== "." && seg !== ".."),
    "folder must be a relative /-separated path of [A-Za-z0-9._-] segments",
  );

const manifestSchema = z.object({
  catalog: z.literal(MANIFEST_VERSION),
  setup: z.string().trim().min(1).max(MAX_SETUP).optional(),
  categories: z
    .array(
      z.object({
        id: idSchema,
        label: z.string().trim().min(1).max(MAX_LABEL),
        folders: z.array(folderSchema).min(1).max(MAX_CATEGORY_FOLDERS),
        always: z.boolean().optional(),
        default: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(MAX_CATEGORIES),
});

/** Validates § Package contract; returns the manifest or the first violated rule. */
function parseManifest(raw: unknown): CategoryManifest | string {
  const result = manifestSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    return issue === undefined
      ? "manifest is invalid"
      : `${issue.path.join(".")}: ${issue.message}`;
  }
  const { setup, categories } = result.data;

  const ids = new Set<string>();
  for (const c of categories) {
    if (ids.has(c.id)) return `duplicate category id ${c.id}`;
    ids.add(c.id);
  }
  const folders = categories.flatMap((c) => c.folders);
  if (folders.length > MAX_FOLDERS) return `more than ${MAX_FOLDERS} folders`;
  for (const a of folders) {
    for (const b of folders) {
      if (a !== b && b.startsWith(`${a}/`)) return `folders ${a} and ${b} are nested`;
    }
  }
  if (new Set(folders).size !== folders.length) return "a folder is listed twice";

  const out = categories.map((c) => ({
    id: c.id,
    label: c.label,
    folders: c.folders,
    always: c.always === true,
    default: c.default === true,
  }));
  return setup === undefined ? { categories: out } : { setup, categories: out };
}

// ---------------------------------------------------------------------------
// Derivation
// ---------------------------------------------------------------------------

/**
 * The category of a skill: the one with a folder that is a path prefix of `relPath` (the
 * `SKILL.md` path relative to the package root). `undefined` when no folder matches.
 */
export function categoryOfSkill(relPath: string, manifest: CategoryManifest): string | undefined {
  const path = relPath.replaceAll("\\", "/");
  return manifest.categories.find((c) => c.folders.some((f) => path.startsWith(`${f}/`)))?.id;
}

/**
 * Per category, in manifest order: `enabled` (always, or none of its folders has its exact rule in
 * `skillsFilter` — the user's own globs never count) and `skillCount` (`skills` carry the category
 * id, whatever their own switch).
 */
export function categoryStates(
  manifest: CategoryManifest,
  skillsFilter: readonly string[] | undefined,
  skills: readonly { category?: string }[],
): CategoryState[] {
  const present = new Set(skillsFilter ?? []);
  const counts = new Map<string, number>();
  for (const skill of skills) {
    if (skill.category !== undefined)
      counts.set(skill.category, (counts.get(skill.category) ?? 0) + 1);
  }
  return manifest.categories.map((c) => ({
    id: c.id,
    label: c.label,
    always: c.always,
    default: c.default,
    enabled: c.always || !c.folders.some((f) => present.has(categoryRule(f))),
    skillCount: counts.get(c.id) ?? 0,
  }));
}

// ---------------------------------------------------------------------------
// Writing (§ Storage algorithm, K4–K7)
// ---------------------------------------------------------------------------

function isUnder(pattern: string, folders: readonly string[]): boolean {
  return pattern.startsWith("+") && folders.some((f) => pattern.startsWith(`+${f}/`));
}

function sameArray(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/**
 * K5 reconcile: a non-`always` category with any of its exact rules in `skills` is off, so its
 * missing rules are added and every `+p` under its folders is dropped. Every other pattern keeps
 * its place and order. Returns `skills` itself when nothing moves.
 */
export function reconcileCategoryRules(skills: string[], manifest: CategoryManifest): string[] {
  let result = skills;
  for (const category of manifest.categories) {
    if (category.always) continue;
    const rules = category.folders.map(categoryRule);
    if (!rules.some((rule) => result.includes(rule))) continue;
    const kept = result.filter((pattern) => !isUnder(pattern, category.folders));
    const missing = rules.filter((rule) => !kept.includes(rule));
    if (kept.length !== result.length || missing.length > 0) result = [...kept, ...missing];
  }
  return result;
}

/**
 * Applies `changes` (category id → on) to a package entry's `skills` filter and reconciles it.
 * Only `skills` is written: an empty array is removed (`[]` would disable every skill) and an
 * entry with no filter array left collapses to its bare source. A bare-string entry is upgraded
 * to `{source, skills}` only when a rule is added. Returns `undefined` when nothing moves.
 * Ids must be valid (unknown and `always` ids are refused by {@link planCategoryWrite}).
 */
export function applyCategoryChanges(
  entry: PiPackageSource,
  manifest: CategoryManifest,
  changes: Readonly<Record<string, boolean>>,
): PiPackageSource | undefined {
  const original = typeof entry === "string" ? undefined : entry.skills;
  let skills = [...(original ?? [])];

  for (const category of manifest.categories) {
    const on = changes[category.id];
    if (on === undefined) continue;
    const rules = category.folders.map(categoryRule);
    if (on) {
      skills = skills.filter((pattern) => !rules.includes(pattern));
    } else {
      skills = skills.filter((pattern) => !isUnder(pattern, category.folders));
      for (const rule of rules) if (!skills.includes(rule)) skills.push(rule);
    }
  }
  skills = reconcileCategoryRules(skills, manifest);

  if (sameArray(skills, original ?? [])) return undefined;

  const next: PiPackageEntry = typeof entry === "string" ? { source: entry } : { ...entry };
  if (skills.length > 0) next.skills = skills;
  else delete next.skills;
  return Object.keys(next).length === 1 ? next.source : next;
}

export type CategoryWriteError = "not_found" | "no_categories" | "invalid_category" | "package_off";

export type CategoryWritePlan =
  | { error: CategoryWriteError; message?: string }
  /** `entries` is the input array itself when nothing moves. */
  | { entries: PiPackageSource[] };

/**
 * `skills_set_categories_request` over Pi's package entries (§ Storage algorithm). `source` is
 * matched redacted, like the wire's sources; `manifest` is that package's, if it has a valid one.
 * Errors in this order: `not_found`, `no_categories`, `invalid_category` (`message` names the id,
 * K23), `package_off`.
 */
export function planCategoryWrite(
  entries: readonly PiPackageSource[],
  source: string,
  manifest: CategoryManifest | undefined,
  changes: Readonly<Record<string, boolean>>,
): CategoryWritePlan {
  const requested = redactSource(source);
  const index = entries.findIndex((entry) => redactSource(packageEntrySource(entry)) === requested);
  const entry = entries[index];
  if (entry === undefined) return { error: "not_found" };
  if (manifest === undefined) return { error: "no_categories" };
  for (const id of Object.keys(changes)) {
    const category = manifest.categories.find((c) => c.id === id);
    if (category === undefined)
      return { error: "invalid_category", message: `unknown category ${id}` };
    if (category.always)
      return { error: "invalid_category", message: `category ${id} is always on` };
  }
  if (isPackageOff(entry)) return { error: "package_off" };

  const updated = applyCategoryChanges(entry, manifest, changes);
  if (updated === undefined) return { entries: entries as PiPackageSource[] };
  const next = [...entries];
  next[index] = updated;
  return { entries: next };
}

/**
 * K5 reconcile over every entry: an object entry that is not switched off and whose package has a
 * manifest (`manifestOf(source)`) gets its off categories' missing rules. Returns `entries` itself
 * when nothing changes.
 */
export function reconcileEntries(
  entries: readonly PiPackageSource[],
  manifestOf: (source: string) => CategoryManifest | undefined,
): readonly PiPackageSource[] {
  let result: PiPackageSource[] | undefined;
  entries.forEach((entry, index) => {
    if (typeof entry === "string" || entry.skills === undefined || isPackageOff(entry)) return;
    const manifest = manifestOf(entry.source);
    if (manifest === undefined) return;
    const reconciled = reconcileCategoryRules(entry.skills, manifest);
    if (reconciled === entry.skills) return;
    result ??= [...entries];
    result[index] = { ...entry, skills: reconciled };
  });
  return result ?? entries;
}
