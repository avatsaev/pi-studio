// Pure, zero-dependency parser for the Settings → Extensions install field
// (swe/features/extension-packs-settings.md § Your packages). Shared by the workbench (live feedback
// while the user types) and the daemon (`pi_packages_install_request` re-parses every request and
// never trusts the client). The field takes one Pi package source, or the whole `pi install …`
// command copied from pi.dev, whose leading `$` and `pi install` are dropped.
//
// No filesystem access: a local path is recognized syntactically (absolute or `~`-prefixed);
// whether it exists on the daemon host is checked by the daemon.

/** How Pi will treat the source: an `https://`/`ssh://`/`git://` URL is a git source to Pi. */
export type PiPackageSourceKind = "npm" | "git" | "local";

/** Why an input is not installable. `missing_prefix` comes with a `suggestion`. */
export type PiPackageSourceProblem =
  | "empty"
  | "not_install_command"
  | "local_scope"
  | "unknown_option"
  | "extra_words"
  | "missing_prefix"
  | "relative_path"
  | "unrecognized";

export type ParsedPiPackageSource =
  | {
      ok: true;
      kind: PiPackageSourceKind;
      source: string;
      /** Carries a version or ref (`npm:pkg@1.2.0`, `git:host/o/r@v1`): `pi update` skips it. */
      pinned: boolean;
    }
  | {
      ok: false;
      problem: PiPackageSourceProblem;
      /** The part of the input that was not understood, when there is one. */
      detail?: string;
      /** The source the input most likely meant (`npm:<name>`, `git:git@host:repo`). */
      suggestion?: string;
    };

const SCHEME_GIT_URL_RE = /^(?:https?|ssh|git):\/\/\S+$/i;

/** A version or ref is an `@` in the last path segment, after the `npm:`/`git:` prefix (so a
 *  scope's leading `@` and a `git@host` user part never count). */
function isPinned(source: string): boolean {
  const last =
    source
      .replace(/^(?:npm|git):/, "")
      .split(/[/:]/)
      .pop() ?? "";
  return last.includes("@");
}
/** `git@host:owner/repo` — Pi reads this as a local path unless it carries `git:`. */
const SCP_LIKE_RE = /^git@[^\s:/]+:\S+$/;
/** An npm package name, scoped or not, with an optional `@version`. */
const NPM_NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(?:@[^\s@/]+)?$/i;

/**
 * Parse one install-field input. Accepts `npm:<name>[@<version>]`, `git:<repo>[@<ref>]`, an
 * `http(s)://`/`ssh://`/`git://` URL, or an absolute or `~/` path, alone or after `pi install`
 * (and a leading `$`). Refuses `-l`/`--local` (installs are personal), any other option, more
 * than one source, relative paths, and a bare package name (with a `npm:` suggestion).
 */
export function parsePiPackageSource(input: string): ParsedPiPackageSource {
  let tokens = input
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (tokens[0] === "$") tokens = tokens.slice(1);
  if (tokens[0] === "pi") {
    if (tokens[1] !== "install") {
      return { ok: false, problem: "not_install_command", detail: tokens.slice(0, 2).join(" ") };
    }
    tokens = tokens.slice(2);
  }

  const words: string[] = [];
  for (const token of tokens) {
    if (token === "-l" || token === "--local") return { ok: false, problem: "local_scope" };
    if (token.startsWith("-")) return { ok: false, problem: "unknown_option", detail: token };
    words.push(token);
  }
  const [source, ...extra] = words;
  if (source === undefined) return { ok: false, problem: "empty" };
  if (extra.length > 0) return { ok: false, problem: "extra_words", detail: extra.join(" ") };

  if (/^npm:\S+$/.test(source)) return { ok: true, kind: "npm", source, pinned: isPinned(source) };
  if (/^git:\S+$/.test(source) || SCHEME_GIT_URL_RE.test(source)) {
    return { ok: true, kind: "git", source, pinned: isPinned(source) };
  }
  if (source === "~" || source.startsWith("~/") || source.startsWith("/")) {
    return { ok: true, kind: "local", source, pinned: false };
  }
  if (SCP_LIKE_RE.test(source)) {
    return { ok: false, problem: "missing_prefix", suggestion: `git:${source}` };
  }
  if (source.startsWith(".")) return { ok: false, problem: "relative_path", detail: source };
  if (NPM_NAME_RE.test(source)) {
    return { ok: false, problem: "missing_prefix", suggestion: `npm:${source}` };
  }
  if (source.includes("/") || source.includes("\\")) {
    return { ok: false, problem: "relative_path", detail: source };
  }
  return { ok: false, problem: "unrecognized", detail: source };
}

/** One sentence saying why a parse failed, for the install field and the daemon's answer. */
export function describePiPackageSourceProblem(
  parsed: Extract<ParsedPiPackageSource, { ok: false }>,
): string {
  switch (parsed.problem) {
    case "empty":
      return "Enter a package source, such as npm:pi-web-access.";
    case "not_install_command":
      return `Only a "pi install" command can be pasted here, not "${parsed.detail}".`;
    case "local_scope":
      return "Installs here are personal; project installs (-l, --local) are not supported.";
    case "unknown_option":
      return `The option "${parsed.detail}" is not supported here.`;
    case "extra_words":
      return `Install one package at a time; "${parsed.detail}" was not understood.`;
    case "missing_prefix":
      return `Did you mean ${parsed.suggestion}?`;
    case "relative_path":
      return "Use an absolute path, or one starting with ~/, on the daemon's machine.";
    case "unrecognized":
      return `"${parsed.detail}" is not a package source. Use npm:<name>, git:<repo>, an https:// URL, or a path on the daemon's machine.`;
  }
}
