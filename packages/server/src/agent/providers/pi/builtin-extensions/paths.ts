import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { currentRuntime, type SelfRuntime } from "../../../../runtime/self.js";

/** The folder inside the binary's version folder that holds the extensions (`scripts/build-binary.mjs` copies them there). */
export const BINARY_EXTENSIONS_FOLDER = "builtin-extensions";

const EXTENSION_FILES = ["figures.js", "maintenance.js"];

/**
 * The extension files the daemon loads into every Pi session with `-e`: `figures.js` (swe/features/timeline-figures.md
 * § Daemon) and `maintenance.js` (swe/features/context-shake.md § Automatic maintenance). On Node (npm, Docker, a
 * checkout) they are the compiled files beside this module; in the single binary the compiled module has no folder of
 * its own, so they are the files the build copied into the version folder beside the executable (the `shake/` modules
 * beside them too: `scripts/build-binary.mjs` copies them with it, so a relative import resolves in both layouts).
 * `moduleUrl` is injectable for tests.
 */
export function builtinExtensionPaths(
  runtime: SelfRuntime = currentRuntime(),
  moduleUrl: string = import.meta.url,
): string[] {
  if (runtime.isBinary) {
    const folder = join(dirname(runtime.execPath), BINARY_EXTENSIONS_FOLDER);
    return EXTENSION_FILES.map((file) => join(folder, file));
  }
  return EXTENSION_FILES.map((file) => fileURLToPath(new URL(`./${file}`, moduleUrl)));
}
