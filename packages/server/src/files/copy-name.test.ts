import { describe, expect, it } from "vitest";

import { copyName } from "./copy-name.js";

const takenSet =
  (...names: string[]) =>
  (n: string) =>
    names.includes(n);

describe("copyName", () => {
  it("keeps a free name", () => {
    expect(copyName("a.txt", false, takenSet())).toBe("a.txt");
  });
  it("numbers files before the extension", () => {
    expect(copyName("a.txt", false, takenSet("a.txt"))).toBe("a copy.txt");
    expect(copyName("a.txt", false, takenSet("a.txt", "a copy.txt"))).toBe("a copy 2.txt");
  });
  it("does not split folders or dotfiles", () => {
    expect(copyName("v1.2", true, takenSet("v1.2"))).toBe("v1.2 copy");
    expect(copyName(".env", false, takenSet(".env"))).toBe(".env copy");
  });
});
