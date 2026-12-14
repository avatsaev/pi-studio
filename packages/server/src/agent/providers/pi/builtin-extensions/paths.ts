import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { currentRuntime, type SelfRuntime } from "../../../../runtime/self.js";

/** The folder inside the binary's version folder that holds the extensions (`scripts/build-binary.mjs` copies them there). */
export const BINARY_EXTENSIONS_FOLDER = "builtin-extensions";

/**
 * The extension files the daemon loads into every Pi session with `-e`
 * (swe/features/timeline-figures.md § Daemon). On Node (npm, Docker, a checkout) they are the compiled files
 * beside this module; in the single binary the compiled module has no folder of its own, so they are the files
 * the build copied into the version folder beside the executable (the `shake/` modules beside `figures.js`
 * too: `scripts/build-binary.mjs` copies them with it, so a relative import resolves in both layouts). `moduleUrl` is injectable for tests.
 */
export function builtinExtensionPaths(
  runtime: SelfRuntime = currentRuntime(),
  moduleUrl: string = import.meta.url,
): string[] {
  if (runtime.isBinary) {
    return [join(dirname(runtime.execPath), BINARY_EXTENSIONS_FOLDER, "figures.js")];
  }
  return [fileURLToPath(new URL("./figures.js", moduleUrl))];
}
