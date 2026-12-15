import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { builtinExtensionPaths } from "./paths.js";

describe("builtinExtensionPaths", () => {
  it("on Node, is the compiled file beside this module", () => {
    expect(
      builtinExtensionPaths(
        { isBinary: false, execPath: "/usr/bin/node" },
        "file:///srv/server/dist/agent/providers/pi/builtin-extensions/paths.js",
      ),
    ).toEqual([
      "/srv/server/dist/agent/providers/pi/builtin-extensions/figures.js",
      "/srv/server/dist/agent/providers/pi/builtin-extensions/maintenance.js",
    ]);
  });

  it("in the single binary, is the file in the version folder beside the executable", () => {
    expect(
      builtinExtensionPaths(
        { isBinary: true, execPath: "/home/u/.pi-studio/bin/versions/1.2.3/pi-studio" },
        "file:///$bunfs/root/anything.js",
      ),
    ).toEqual([
      join("/home/u/.pi-studio/bin/versions/1.2.3", "builtin-extensions", "figures.js"),
      join("/home/u/.pi-studio/bin/versions/1.2.3", "builtin-extensions", "maintenance.js"),
    ]);
  });
});
