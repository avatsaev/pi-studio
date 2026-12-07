/**
 * The pure half of the package rows in Settings → Extensions (swe/features/
 * extension-packs-settings.md § Panel layout, § Your packages): what the install field says while
 * the user types, a row's short name and detail line, the confirm texts, and what a finished
 * request says. Tested in `pi-packages-presentation.test.ts`; `PackageRows.tsx` and
 * `YourPackages.tsx` bind them to the DOM.
 */

import {
  describePiPackageSourceProblem,
  parsePiPackageSource,
  type PiPackageInfo,
} from "@av-pi-studio/protocol";

export interface InstallFieldState {
  /** The source the field holds once parsed (`pi install` and `$` dropped); unset: cannot install.
   *  The field's text is still what is sent: the daemon parses it again. */
  source: string | undefined;
  /** What the field says under it: the kind it recognised, or why it cannot install. */
  hint: string | undefined;
  /** Set when the problem has an obvious fix (`npm:<name>`); the panel offers a "Use" button. */
  suggestion: string | undefined;
}

const KIND_HINTS = {
  npm: "npm package",
  git: "git repository",
  local: "Folder on the daemon's machine, registered in place",
} as const;

/** The install field's live feedback. An empty field says nothing and cannot install. */
export function installFieldState(input: string): InstallFieldState {
  if (input.trim().length === 0) {
    return { source: undefined, hint: undefined, suggestion: undefined };
  }
  const parsed = parsePiPackageSource(input);
  if (parsed.ok) {
    const hint = parsed.pinned
      ? `${KIND_HINTS[parsed.kind]}, pinned: Update all leaves it at this version`
      : KIND_HINTS[parsed.kind];
    return { source: parsed.source, hint, suggestion: undefined };
  }
  return {
    source: undefined,
    hint: describePiPackageSourceProblem(parsed),
    suggestion: parsed.suggestion,
  };
}

/** A source as a row shows it: a short `name`, and the parts of the source the detail line adds. */
export interface PackageName {
  kind: PiPackageInfo["kind"];
  name: string;
  /** npm scope (`@juicesharp`). */
  scope?: string;
  /** Where a git repository or folder is (`github.com/me/my-ext`, `../../pkg`). */
  location?: string;
  /** The pinned version or ref. */
  version?: string;
}

function lastSegment(path: string): string {
  const parts = path.split(/[\\/]/).filter((part) => part.length > 0);
  return parts[parts.length - 1] ?? path;
}

/** The kind as Pi reads a `settings.json` source: `npm:`, then `git:` or a URL, else a folder. */
export function sourceKind(source: string): PiPackageInfo["kind"] {
  if (source.startsWith("npm:")) return "npm";
  if (source.startsWith("git:") || /^[a-z][a-z0-9+.-]*:\/\//i.test(source)) return "git";
  return "local";
}

/** `npm:@juicesharp/rpiv-todo@2.1.0` → `rpiv-todo`, scope `@juicesharp`, version `2.1.0`;
 *  `git:github.com/me/my-ext@v1` → `my-ext` at `github.com/me/my-ext`, version `v1`;
 *  a folder → its last segment, at the path as written. */
export function packageName(source: string): PackageName {
  const kind = sourceKind(source);
  if (kind === "npm") {
    const spec = source.slice("npm:".length);
    const at = spec.indexOf("@", spec.startsWith("@") ? 1 : 0);
    const name = at > 0 ? spec.slice(0, at) : spec;
    const version = at > 0 ? spec.slice(at + 1) : undefined;
    const slash = name.startsWith("@") ? name.indexOf("/") : -1;
    return {
      kind,
      name: slash > 0 ? name.slice(slash + 1) : name,
      ...(slash > 0 ? { scope: name.slice(0, slash) } : {}),
      ...(version ? { version } : {}),
    };
  }
  if (kind === "git") {
    const rest = source.replace(/^git:/, "").replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
    const cut = rest.lastIndexOf("/");
    const at = rest.indexOf("@", cut + 1);
    const repo = (at > cut ? rest.slice(0, at) : rest)
      .replace(/\.git$/, "")
      .replace(/^[^@/]*@/, "");
    const version = at > cut ? rest.slice(at + 1) : undefined;
    return { kind, name: lastSegment(repo), location: repo, ...(version ? { version } : {}) };
  }
  return { kind, name: lastSegment(source), location: source };
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** "2 extensions · 3 skills"; what Pi loads from the package now. */
export function resourceSummary(pkg: PiPackageInfo): string {
  if (!pkg.enabled) return "Off: Pi loads nothing from it";
  const { extensions, skills, prompts, themes } = pkg.resources;
  const parts = [
    extensions > 0 ? plural(extensions, "extension") : undefined,
    skills > 0 ? plural(skills, "skill") : undefined,
    prompts > 0 ? plural(prompts, "prompt") : undefined,
    themes > 0 ? plural(themes, "theme") : undefined,
  ].filter((part): part is string => part !== undefined);
  return parts.length > 0 ? parts.join(" · ") : "Nothing to load";
}

const KIND_LABELS = { npm: "npm", git: "git", local: "Folder" } as const;

/** The muted line under a row's name: kind, scope or location, pin, then what Pi loads from it
 *  (`pkg` absent: a pack entry that is not installed, so only the source parts). */
export function packageDetail(source: string, pkg?: PiPackageInfo): string {
  const name = packageName(source);
  const parts: string[] = [KIND_LABELS[name.kind]];
  if (name.scope) parts.push(name.scope);
  if (name.location) parts.push(name.location);
  if (name.version && (pkg?.pinned ?? true)) parts.push(`pinned ${name.version}`);
  if (pkg) {
    const summary = resourceSummary(pkg);
    parts.push(summary.charAt(0).toLowerCase() + summary.slice(1));
  }
  return parts.join(" · ");
}

/** The confirm before installing: a package's extensions run as code with the daemon's rights. */
export function installConfirmText(source: string): string {
  return (
    `Install ${source}? A Pi package can include extensions, which run as code on the ` +
    "daemon's machine with your user's permissions. Install only packages you trust."
  );
}

/** The confirm before uninstalling: names what goes with it, and that a pack does not bring it
 *  back. */
export function uninstallConfirmText(pkg: PiPackageInfo): string {
  const summary = resourceSummary(pkg);
  const what = pkg.enabled && summary !== "Nothing to load" ? ` (${summary})` : "";
  const pack = pkg.curated ? " The next sync does not reinstall it." : "";
  return `Uninstall ${packageName(pkg.source).name}${what} from this daemon?${pack} Agents already running keep it until they restart.`;
}

/** A package request in flight; `source` is the package it concerns (for an install, the source
 *  the field parsed to). */
export type PiPackageOperation =
  | { kind: "install"; source: string }
  | { kind: "remove"; source: string }
  | { kind: "toggle"; source: string; enabled: boolean };

/** The toast a request that worked shows. */
export function packageSuccessText(operation: PiPackageOperation): string {
  const { name } = packageName(operation.source);
  switch (operation.kind) {
    case "install":
      return `Installed ${name}. New agent sessions load it.`;
    case "remove":
      return `Uninstalled ${name}.`;
    case "toggle":
      return `${name} switched ${operation.enabled ? "on" : "off"}. New agent sessions pick it up.`;
  }
}

/** The row a failure shows under: its package while that package is listed; `undefined` (under
 *  the install field) for a package that is not, such as an install that failed. */
export function failureRowSource(
  source: string,
  packages: readonly PiPackageInfo[],
): string | undefined {
  return packages.some((pkg) => pkg.source === source) ? source : undefined;
}

const ERROR_TEXT: Record<string, string> = {
  not_found: "That package is no longer installed.",
  spawn_failed: "The daemon could not start pi.",
  timeout: "pi did not finish in time.",
  install_failed: "pi install failed.",
  remove_failed: "pi remove failed.",
  settings_unreadable: "Pi's settings.json cannot be read.",
};

/** The line an answer shows: the daemon's own sentence first, then a known code, then the code. */
export function packageErrorText(answer: { error?: string; message?: string }): string {
  if (answer.message) return answer.message;
  if (answer.error) return ERROR_TEXT[answer.error] ?? answer.error;
  return "The request failed.";
}
