// Decides what `daemon-binaries.yml` may upload to an existing `daemon-v<version>` release.
//
//   node daemon-assets.mjs --dir <archives> --remote <release.json>
//
// A published daemon version is immutable: the desktop app compiles the SHA-256 and size of each archive into its
// build (`desktop/daemon-pin.json`), so replacing a file under a version that is already out breaks every install
// of those app builds ("The file did not match its checksum"). `<release.json>` is `gh api
// repos/<owner>/<repo>/releases/tags/daemon-v<version>`. Prints, one per line, the files of `<archives>` (the four
// archives and `SHA256SUMS`) the release does not have yet. Exits 1, naming the files, when one the release already
// has differs from the local one; the version number was reused for different bytes and must be released again
// under a new one.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const PUBLISHED_FILE = /^(pi-studio-.*\.tar\.gz|SHA256SUMS)$/;

/**
 * The files to upload and the files that conflict.
 * @param {{local: {name: string, sha256: string, size: number}[], remote: {name: string, size: number, digest?: string | null}[]}} options
 */
export function planUpload({ local, remote }) {
  const published = new Map(remote.map((asset) => [asset.name, asset]));
  const upload = [];
  const conflicts = [];
  for (const file of local) {
    const asset = published.get(file.name);
    if (asset === undefined) {
      upload.push(file.name);
      continue;
    }
    // `digest` is `sha256:<hex>`; without one (an old asset) only the size can be compared.
    const same =
      typeof asset.digest === "string" && asset.digest.startsWith("sha256:")
        ? asset.digest.slice("sha256:".length).toLowerCase() === file.sha256
        : asset.size === file.size;
    if (!same) conflicts.push(file.name);
  }
  return { upload, conflicts };
}

/** The name, SHA-256 and size of each published file in `dir`. */
export function localFiles(dir) {
  return readdirSync(dir)
    .filter((name) => PUBLISHED_FILE.test(name))
    .toSorted()
    .map((name) => {
      const bytes = readFileSync(join(dir, name));
      return {
        name,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        size: statSync(join(dir, name)).size,
      };
    });
}

/** Runs a command line; returns the names to upload, throws when a published file differs. */
export function run(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i];
    if (name !== "--dir" && name !== "--remote") throw new Error(`unknown argument "${name}"`);
    if (argv[i + 1] === undefined) throw new Error(`${name} needs a value`);
    options[name.slice(2)] = argv[i + 1];
  }
  for (const required of ["dir", "remote"])
    if (options[required] === undefined) throw new Error(`--${required} is required`);
  const release = JSON.parse(readFileSync(options.remote, "utf8"));
  if (!Array.isArray(release.assets)) throw new Error("the release has no `assets` list");
  const { upload, conflicts } = planUpload({
    local: localFiles(options.dir),
    remote: release.assets,
  });
  if (conflicts.length > 0) {
    throw new Error(
      `this version is already published with different bytes for ${conflicts.join(", ")}. A published daemon version is never replaced: release again under a new version`,
    );
  }
  return upload;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    for (const name of run(process.argv.slice(2))) console.log(name);
  } catch (error) {
    console.error(`daemon-assets: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
