import { join } from "node:path";

/**
 * Where the managed Python will be (swe/features/managed-python.md P5). The daemon gives every Pi process this
 * path whether or not the environment exists: a process started during the install sees the interpreter as soon
 * as `current` is switched. A leaf module, so the provider registry need not load the installer.
 */

/** Environment variable of every Pi process: the managed interpreter's fixed path (`managedPythonPath(home)`). */
export const PYTHON_ENV = "PI_STUDIO_PYTHON";

/** `$PI_STUDIO_HOME/python/current/bin/python`: the `current` link of the ready environment, then its interpreter. */
export function managedPythonPath(home: string): string {
  return join(home, "python", "current", "bin", "python");
}
