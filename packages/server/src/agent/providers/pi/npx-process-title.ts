/**
 * Mirrors npm 11's npx-cli option boundary and npm's process.title normalization.
 * npm strips CLI configuration options, joins the positional args and runs @npmcli/redact's
 * redactLog over them. Never inspect a title by suffix or redact the observed title a second
 * time: unrelated children must still block. This pure mirror does not spawn npm, load its
 * private modules, log argv or depend on a global npm installation. Real-npx regression tests
 * pin it. Unknown options fail closed; recheck these tables when npm changes its CLI grammar.
 * Source: npm/bin/npx-cli.js, @npmcli/config/lib/definitions, @npmcli/redact/lib/{index,utils}.js.
 */
const BOOLEAN_OPTIONS = new Set(
  "all allow-same-version audit bin-links browser bypass-2fa color commit-hooks dangerously-allow-all-scripts description dev diff-ignore-all-space diff-name-only diff-no-prefix diff-text dry-run engine-strict expect-results force foreground-scripts format-package-lock fund git-tag-version global global-style if-present ignore-scripts include-staged include-workspace-root include-attestations init-private install-links json legacy-bundling legacy-peer-deps link long offline omit-lockfile-registry-resolved optional package-lock package-lock-only parseable allow-scripts-pending allow-scripts-pin prefer-dedupe prefer-offline prefer-online production progress provenance read-only rebuild-bundle save save-bundle save-dev save-exact save-optional save-peer save-prod packages-all shrinkwrap sign-git-commit sign-git-tag strict-peer-deps strict-allow-scripts strict-ssl timing unicode update-notifier usage version versions workspaces workspaces-update yes".split(
    " ",
  ),
);
const VALUE_OPTIONS = new Set(
  "_auth access allow-directory allow-file allow-git allow-remote allow-scripts also audit-level auth-type before ca cache cache-max cache-min cafile call cert cidr cpu depth diff diff-dst-prefix diff-src-prefix diff-unified editor expect-result-count expires fetch-retries fetch-retry-factor fetch-retry-maxtimeout fetch-retry-mintimeout fetch-timeout git globalconfig heading https-proxy include init-author-email init-author-name init-author-url init-license init-module init-type init-version init.author.email init.author.name init.author.url init.license init.module init.version install-strategy key libc local-address location lockfile-version loglevel logs-dir logs-max name maxsockets message min-release-age min-release-age-exclude node-gyp node-options noproxy omit only orgs os otp package pack-destination packages prefix preid provenance-file proxy registry replace-registry-host save-prefix sbom-format sbom-type scope scopes packages-and-scopes-permission orgs-permission password token-description script-shell searchexclude searchlimit searchopts searchstaleness shell tag tag-version-prefix umask user-agent userconfig viewer which workspace".split(
    " ",
  ),
);
const SHORTHANDS: Record<string, readonly string[]> = {
  "enjoy-by": ["--before"],
  d: ["--loglevel", "info"],
  dd: ["--loglevel", "verbose"],
  ddd: ["--loglevel", "silly"],
  quiet: ["--loglevel", "warn"],
  q: ["--loglevel", "warn"],
  s: ["--loglevel", "silent"],
  silent: ["--loglevel", "silent"],
  verbose: ["--loglevel", "verbose"],
  desc: ["--description"],
  help: ["--usage"],
  local: ["--no-global"],
  n: ["--no-yes"],
  no: ["--no-yes"],
  porcelain: ["--parseable"],
  readonly: ["--read-only"],
  reg: ["--registry"],
  iwr: ["--include-workspace-root"],
  ws: ["--workspaces"],
  a: ["--all"],
  c: ["--call"],
  f: ["--force"],
  g: ["--global"],
  L: ["--location"],
  l: ["--long"],
  m: ["--message"],
  p: ["--package"],
  C: ["--prefix"],
  S: ["--save"],
  B: ["--save-bundle"],
  D: ["--save-dev"],
  E: ["--save-exact"],
  O: ["--save-optional"],
  P: ["--save-prod"],
  "?": ["--usage"],
  H: ["--usage"],
  h: ["--usage"],
  v: ["--version"],
  w: ["--workspace"],
  y: ["--yes"],
  shell: ["--script-shell"],
  "no-install": ["--yes=false"],
};

/** npm positional args after npx has protected the first non-option and everything after it. */
function positionals(args: readonly string[]): string[] | undefined {
  const pending = [...args];
  while (pending.length > 0) {
    const arg = pending.shift()!;
    if (arg === "--") return pending;
    if (!arg.startsWith("-")) return [arg, ...pending];
    const [rawKey, ...values] = arg.replace(/^-+/, "").split("=");
    const key = rawKey!;
    const shorthand = Object.hasOwn(SHORTHANDS, key) ? SHORTHANDS[key] : undefined;
    if (shorthand) {
      pending.unshift(...shorthand, ...(values.length ? [values.join("=")] : []));
      continue;
    }
    const unnegated = key.replace(/^no-/, "");
    if (BOOLEAN_OPTIONS.has(unnegated)) {
      continue;
    }
    if (!VALUE_OPTIONS.has(key)) return undefined;
    if (values.length === 0) {
      if (!pending.length || pending[0]!.startsWith("-")) return undefined;
      pending.shift();
    }
  }
  return [];
}

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** npm's redactLog splits each positional on whitespace and '=', retaining those separators. */
function redactPositional(arg: string): string {
  return arg
    .split(/([\s=])/)
    .map((value) => {
      try {
        const url = new URL(value);
        if (url.password) {
          const variants = (part: string): string =>
            [...new Set([part, encodeURIComponent(part), decodeURIComponent(part)])]
              .map(escapeRegex)
              .join("|");
          const pattern = new RegExp(
            "^(" +
              variants(url.protocol) +
              ")//(" +
              variants(url.username) +
              "):(?:" +
              variants(url.password) +
              ")",
          );
          value = value.replace(pattern, "$1//$2:***");
        }
      } catch {
        /* Not a URL (or not safely decodable), just as in npm. */
      }
      return value
        .replace(/\b(npms?_)[a-zA-Z0-9]{36,48}\b/gi, "npm_***")
        .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "***");
    })
    .join("");
}

export function npxProcessTitle(args: readonly string[]): string | undefined {
  const remaining = positionals(args);
  return remaining && ["npm", "exec", ...remaining.map(redactPositional)].join(" ").trim();
}
